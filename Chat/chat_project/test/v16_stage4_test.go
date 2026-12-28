package test

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/dao/wsdao"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"
	"Chat/src/router"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/golang-jwt/jwt/v5"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

type capturedPushRequest struct {
	Method        string
	URL           string
	Path          string
	Authorization string
	TTL           string
	Urgency       string
	BodyBytes     []byte
}

func setupStage4PushEnv(t *testing.T) (*gin.Engine, *gorm.DB, *service.PushService, *service.WebSocketService, *stage3SinkRecorder) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	global.Logger = zap.NewNop().Sugar()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open sqlite: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(
		&http_model.User{},
		&http_model.Contact{},
		&http_model.PushSubscription{},
		&webSocket_model.OfflineMessage{},
	); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-v16-stage4-web-push-min32b",
			AccessTTLMinutes: 30,
			RefreshTTLHours:  168,
			Whitelist: []string{
				"/api/v1/health",
				"/api/v1/auth/register",
				"/api/v1/auth/login",
				"/api/v1/auth/refresh",
				"/metrics",
			},
		},
		RateLimit: config.RateLimitConfig{
			LoginMaxAttempts:   100,
			LoginWindowSeconds: 60,
			APIMaxRequests:     500,
			APIWindowSeconds:   60,
		},
		CORS: config.CORSConfig{AllowOrigins: []string{"*"}},
		Push: config.PushConfig{
			Subject: "mailto:push-test@cipherchat.local",
		},
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	pushDAO := dao.NewGormPushDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)

	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO)
	pushService, err := service.NewPushService(pushDAO, cfg.Push)
	if err != nil {
		t.Fatalf("NewPushService failed: %v", err)
	}
	sink := newStage3SinkRecorder()
	wsService := service.NewWebSocketService(wsDAO, sink, contactDAO)
	wsService.SetWakeupNotifier(pushService)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		PushService:    pushService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine, db, pushService, wsService, sink
}

func decodeVAPIDPublicKey(t *testing.T, pubB64 string) *ecdsa.PublicKey {
	t.Helper()
	raw, err := base64.RawURLEncoding.DecodeString(pubB64)
	if err != nil {
		t.Fatalf("decode VAPID public key failed: %v", err)
	}
	if len(raw) != 65 || raw[0] != 0x04 {
		t.Fatalf("expected 65-byte uncompressed P-256 point (0x04 || X || Y), got len=%d first=0x%02x", len(raw), raw[0])
	}
	curve := elliptic.P256()
	x := new(big.Int).SetBytes(raw[1:33])
	y := new(big.Int).SetBytes(raw[33:65])
	if !curve.IsOnCurve(x, y) {
		t.Fatalf("decoded VAPID public key point is not on P-256 curve")
	}
	return &ecdsa.PublicKey{Curve: curve, X: x, Y: y}
}

func TestV16Stage4ZeroPayloadVAPIDPushSSRFGuardAnd410Cleanup(t *testing.T) {
	r, db, pushSvc, wsSvc, sink := setupStage4PushEnv(t)

	alice := registerTestUser(t, r, "push_alice", "Alice")
	bob := registerTestUser(t, r, "push_bob", "Bob")

	// 1. GET /api/v1/push/vapid-public-key returns valid 65-byte uncompressed P-256 key
	w, env := doJSONRequest(t, r, http.MethodGet, "/api/v1/push/vapid-public-key", nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("get vapid key failed: %d %s", w.Code, w.Body.String())
	}
	var keyResp http_model.VAPIDPublicKeyResponse
	if err := json.Unmarshal(env.Data, &keyResp); err != nil {
		t.Fatalf("unmarshal vapid key failed: %v", err)
	}
	if !keyResp.Enabled || keyResp.PublicKey == "" {
		t.Fatalf("expected enabled VAPID public key, got %+v", keyResp)
	}
	ecdsaPub := decodeVAPIDPublicKey(t, keyResp.PublicKey)

	// 2. SSRF guard MUST strictly reject plain HTTP, localhost, and private / link-local IP endpoints
	for _, badEndpoint := range []string{
		"http://wpush.example.com/wpush/v2/insecure-http",
		"https://localhost:8443/wpush",
		"https://127.0.0.1/wpush",
		"https://192.168.1.10/wpush",
		"https://169.254.169.254/latest/meta-data",
	} {
		w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/push/subscribe", http_model.SubscribePushRequest{
			Endpoint: badEndpoint,
		}, bob.Tokens.AccessToken)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 SSRF rejection for %q, got %d %s", badEndpoint, w.Code, w.Body.String())
		}
	}

	// 3. Attach deterministic in-memory HTTPS RoundTripper simulating a public Web Push Gateway
	var mu sync.Mutex
	var captured []capturedPushRequest
	returnStatus := http.StatusCreated
	wakeupCh := make(chan struct{}, 4)

	pushSvc.SetHTTPTransport(roundTripFunc(func(req *http.Request) (*http.Response, error) {
		var body []byte
		if req.Body != nil {
			body, _ = io.ReadAll(req.Body)
			_ = req.Body.Close()
		}
		mu.Lock()
		captured = append(captured, capturedPushRequest{
			Method:        req.Method,
			URL:           req.URL.String(),
			Path:          req.URL.Path,
			Authorization: req.Header.Get("Authorization"),
			TTL:           req.Header.Get("TTL"),
			Urgency:       req.Header.Get("Urgency"),
			BodyBytes:     body,
		})
		status := returnStatus
		mu.Unlock()
		wakeupCh <- struct{}{}
		return &http.Response{
			StatusCode: status,
			Body:       io.NopCloser(bytes.NewReader(nil)),
			Header:     make(http.Header),
		}, nil
	}))

	const gatewayOrigin = "https://wpush.example.com"
	subEndpoint := gatewayOrigin + "/wpush/v2/sub-token-bob"
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/push/subscribe", http_model.SubscribePushRequest{
		Endpoint: subEndpoint,
		Keys: http_model.PushSubscriptionKeysDTO{
			P256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
			Auth:   "tBHItJI5svbpez7KI4CCXg",
		},
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("subscribe failed: %d %s", w.Code, w.Body.String())
	}

	// 4. Bob is offline; Alice sends E2EE message -> triggers 0-byte zero-knowledge VAPID wakeup!
	sink.online[alice.User.ID] = true
	sink.online[bob.User.ID] = false

	wsSvc.HandleMsgSend(context.Background(), alice.User.ID, "req-push-1", webSocket_model.MsgSendPayload{
		ClientMsgID:  "cli_push_001",
		ToUserID:     bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "U2VjcmV0RW52ZWxvcGVDaXBoZXJ0ZXh0",
	})

	select {
	case <-wakeupCh:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for async 0-byte Web Push wakeup")
	}

	mu.Lock()
	if len(captured) != 1 {
		mu.Unlock()
		t.Fatalf("expected 1 push request, got %d", len(captured))
	}
	got := captured[0]
	mu.Unlock()

	// Verify ZERO-KNOWLEDGE 0-byte body & RFC 8030 / RFC 8292 headers
	if got.Method != http.MethodPost || got.Path != "/wpush/v2/sub-token-bob" {
		t.Fatalf("unexpected push request method/path: %+v", got)
	}
	if len(got.BodyBytes) != 0 {
		t.Fatalf("ZERO-KNOWLEDGE VIOLATION: expected 0-byte push body, got %d bytes", len(got.BodyBytes))
	}
	if got.TTL != "86400" || got.Urgency != "high" {
		t.Fatalf("expected TTL=86400 Urgency=high, got TTL=%q Urgency=%q", got.TTL, got.Urgency)
	}
	if !strings.HasPrefix(got.Authorization, "vapid t=") {
		t.Fatalf("expected RFC 8292 Authorization: vapid t=..., k=..., got %q", got.Authorization)
	}

	// Parse and verify ES256 VAPID JWT signature against server public key
	parts := strings.Split(strings.TrimPrefix(got.Authorization, "vapid "), ",")
	if len(parts) != 2 {
		t.Fatalf("malformed vapid header: %q", got.Authorization)
	}
	jwtStr := strings.TrimPrefix(strings.TrimSpace(parts[0]), "t=")
	kParam := strings.TrimPrefix(strings.TrimSpace(parts[1]), "k=")
	if kParam != keyResp.PublicKey {
		t.Fatalf("expected k=%q to match VAPID public key %q", kParam, keyResp.PublicKey)
	}

	parsedToken, err := jwt.Parse(jwtStr, func(tok *jwt.Token) (interface{}, error) {
		if tok.Method != jwt.SigningMethodES256 {
			t.Fatalf("expected ES256 signing method, got %v", tok.Header["alg"])
		}
		return ecdsaPub, nil
	})
	if err != nil || !parsedToken.Valid {
		t.Fatalf("VAPID ES256 JWT verification failed: %v", err)
	}
	claims, ok := parsedToken.Claims.(jwt.MapClaims)
	if !ok {
		t.Fatalf("expected MapClaims")
	}
	if claims["aud"] != gatewayOrigin {
		t.Fatalf("expected aud=%q, got %v", gatewayOrigin, claims["aud"])
	}
	if claims["sub"] != "mailto:push-test@cipherchat.local" {
		t.Fatalf("expected sub=mailto:push-test@cipherchat.local, got %v", claims["sub"])
	}

	// 5. Simulate Push Gateway returning 410 Gone -> subscription row MUST be auto-purged
	mu.Lock()
	returnStatus = http.StatusGone
	mu.Unlock()

	if err := pushSvc.NotifyWakeupSync(context.Background(), bob.User.ID); err != nil {
		t.Fatalf("NotifyWakeupSync on 410 Gone returned unexpected error: %v", err)
	}
	<-wakeupCh

	var subCount int64
	db.Model(&http_model.PushSubscription{}).Where("user_id = ?", bob.User.ID).Count(&subCount)
	if subCount != 0 {
		t.Fatalf("expected stale subscription to be physically deleted on 410 Gone, got %d remaining", subCount)
	}
}
