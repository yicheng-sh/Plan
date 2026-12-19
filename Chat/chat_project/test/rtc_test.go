package test

import (
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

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
	"go.uber.org/zap"
	"gorm.io/gorm"
)

type rtcFakeWSSink struct {
	mu     sync.Mutex
	online map[uint64]bool
	frames map[uint64][]webSocket_model.WSFrame
}

func newRTCFakeWSSink() *rtcFakeWSSink {
	return &rtcFakeWSSink{
		online: make(map[uint64]bool),
		frames: make(map[uint64][]webSocket_model.WSFrame),
	}
}

func (f *rtcFakeWSSink) SetOnline(userID uint64, on bool) {
	f.mu.Lock()
	f.online[userID] = on
	f.mu.Unlock()
}

func (f *rtcFakeWSSink) SendToUser(userID uint64, frame webSocket_model.WSFrame) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.online[userID] {
		return false
	}
	f.frames[userID] = append(f.frames[userID], frame)
	return true
}

func (f *rtcFakeWSSink) IsUserOnline(userID uint64) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.online[userID]
}

func (f *rtcFakeWSSink) SetUserOnline(_ context.Context, userID uint64, _ bool)  { f.SetOnline(userID, true) }
func (f *rtcFakeWSSink) SetUserOffline(_ context.Context, userID uint64, _ bool) { f.SetOnline(userID, false) }
func (f *rtcFakeWSSink) RefreshPresenceTTL(_ context.Context, _ uint64, _ bool)  {}
func (f *rtcFakeWSSink) GetLastSeen(_ context.Context, _ uint64) int64           { return 0 }

func (f *rtcFakeWSSink) DrainFrames(userID uint64) []webSocket_model.WSFrame {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]webSocket_model.WSFrame, len(f.frames[userID]))
	copy(out, f.frames[userID])
	f.frames[userID] = nil
	return out
}

func setupRTCTestEnv(t *testing.T, rtcCfg config.RTCConfig) (*gin.Engine, *gorm.DB, *service.WebSocketService, *rtcFakeWSSink) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	global.Logger = zap.NewNop().Sugar()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite failed: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}, &webSocket_model.OfflineMessage{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-v15-stage1-rtc-min-32b",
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
		RTC:  rtcCfg,
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)
	sink := newRTCFakeWSSink()
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO)
	rtcService := service.NewRTCService(cfg.RTC)
	wsService := service.NewWebSocketService(wsDAO, sink, contactDAO)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		RTCService:     rtcService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine, db, wsService, sink
}

func makeMutualContacts(t *testing.T, r *gin.Engine, u1, u2 http_model.AuthResponse) {
	t.Helper()
	w1, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]uint64{"peer_id": u2.User.ID}, u1.Tokens.AccessToken)
	if w1.Code != http.StatusCreated && w1.Code != http.StatusOK {
		t.Fatalf("u1 add u2 failed: %d", w1.Code)
	}
	w2, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]uint64{"peer_id": u1.User.ID}, u2.Tokens.AccessToken)
	if w2.Code != http.StatusCreated && w2.Code != http.StatusOK {
		t.Fatalf("u2 add u1 failed: %d", w2.Code)
	}
}

func TestCallSignalRelayForMutualContactsAndAntiSpoof(t *testing.T) {
	r, db, wsService, sink := setupRTCTestEnv(t, config.RTCConfig{})
	alice := registerTestUser(t, r, "alice_rtc1", "Alice")
	bob := registerTestUser(t, r, "bob_rtc1", "Bob")
	makeMutualContacts(t, r, alice, bob)

	sink.SetOnline(alice.User.ID, true)
	sink.SetOnline(bob.User.ID, true)

	// 1. Online mutual friends: forwards signal and force-overwrites spoofed FromUserID
	wsService.HandleCallSignal(context.Background(), alice.User.ID, "req-1", webSocket_model.CallSignalPayload{
		CallID:       "call-uuid-1",
		ToUserID:     bob.User.ID,
		FromUserID:   999999, // spoofed!
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "U2lnbmFsRW5jcnlwdGVkU0RQ",
	})

	bobFrames := sink.DrainFrames(bob.User.ID)
	if len(bobFrames) != 1 || bobFrames[0].Type != webSocket_model.EventCallSignal {
		t.Fatalf("expected 1 call.signal frame for bob, got %+v", bobFrames)
	}
	var delivered webSocket_model.CallSignalPayload
	if err := json.Unmarshal(bobFrames[0].Payload, &delivered); err != nil {
		t.Fatalf("unmarshal delivered call.signal failed: %v", err)
	}
	if delivered.FromUserID != alice.User.ID {
		t.Fatalf("expected server to force FromUserID=%d, got %d", alice.User.ID, delivered.FromUserID)
	}
	if delivered.CallID != "call-uuid-1" || delivered.Ciphertext != "U2lnbmFsRW5jcnlwdGVkU0RQ" {
		t.Fatalf("unexpected forwarded call payload: %+v", delivered)
	}

	// Verify ZERO rows persisted in offline_messages
	var offlineCount int64
	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 0 {
		t.Fatalf("call.signal must never write to offline_messages, found %d rows", offlineCount)
	}

	// 2. Self-call rejected with error 40031
	wsService.HandleCallSignal(context.Background(), alice.User.ID, "req-self", webSocket_model.CallSignalPayload{
		CallID:     "call-self",
		ToUserID:   alice.User.ID,
		Ciphertext: "abc",
	})
	selfFrames := sink.DrainFrames(alice.User.ID)
	if len(selfFrames) != 1 || selfFrames[0].Type != webSocket_model.EventError {
		t.Fatalf("expected error frame for self-call, got %+v", selfFrames)
	}

	// 3. Oversized ciphertext (> 64KB) rejected with error 40032
	hugeCipher := strings.Repeat("A", service.MaxCallSignalCiphertextBytes+1)
	wsService.HandleCallSignal(context.Background(), alice.User.ID, "req-huge", webSocket_model.CallSignalPayload{
		CallID:     "call-huge",
		ToUserID:   bob.User.ID,
		Ciphertext: hugeCipher,
	})
	if len(sink.DrainFrames(bob.User.ID)) != 0 {
		t.Fatalf("oversized call.signal must not be forwarded to bob")
	}
	hugeErrFrames := sink.DrainFrames(alice.User.ID)
	if len(hugeErrFrames) != 1 || hugeErrFrames[0].Type != webSocket_model.EventError {
		t.Fatalf("expected error frame for oversized ciphertext, got %+v", hugeErrFrames)
	}
}

func TestCallSignalNonFriendBlockedAndPeerOfflineNeverQueued(t *testing.T) {
	r, db, wsService, sink := setupRTCTestEnv(t, config.RTCConfig{})
	alice := registerTestUser(t, r, "alice_rtc2", "Alice")
	bob := registerTestUser(t, r, "bob_rtc2", "Bob")
	stranger := registerTestUser(t, r, "stranger_rtc2", "Stranger")

	sink.SetOnline(alice.User.ID, true)
	sink.SetOnline(bob.User.ID, true)
	sink.SetOnline(stranger.User.ID, true)

	// 1. Stranger cannot call Alice (not mutual contacts)
	wsService.HandleCallSignal(context.Background(), stranger.User.ID, "req-stranger", webSocket_model.CallSignalPayload{
		CallID:     "call-stranger",
		ToUserID:   alice.User.ID,
		Ciphertext: "ZW5jcnlwdGVk",
	})
	if len(sink.DrainFrames(alice.User.ID)) != 0 {
		t.Fatalf("stranger call.signal must not reach alice")
	}
	strangerFrames := sink.DrainFrames(stranger.User.ID)
	if len(strangerFrames) == 0 {
		t.Fatalf("expected rejection response for stranger")
	}

	// 2. Mutual friends, then Bob blocks Alice -> blocked
	makeMutualContacts(t, r, alice, bob)
	wBlock, _ := doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", alice.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, bob.Tokens.AccessToken)
	if wBlock.Code != http.StatusOK {
		t.Fatalf("block failed: %d", wBlock.Code)
	}
	wsService.HandleCallSignal(context.Background(), alice.User.ID, "req-blocked", webSocket_model.CallSignalPayload{
		CallID:     "call-blocked",
		ToUserID:   bob.User.ID,
		Ciphertext: "ZW5jcnlwdGVk",
	})
	if len(sink.DrainFrames(bob.User.ID)) != 0 {
		t.Fatalf("blocked call.signal must not reach bob")
	}
	_ = sink.DrainFrames(alice.User.ID)

	// 3. Unblock Bob, take Bob offline -> returns call.signal.result peer_offline and writes 0 offline_messages
	wUnblock, _ := doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", alice.User.ID), map[string]int8{
		"status": http_model.ContactStatusNormal,
	}, bob.Tokens.AccessToken)
	if wUnblock.Code != http.StatusOK {
		t.Fatalf("unblock failed: %d", wUnblock.Code)
	}
	sink.SetOnline(bob.User.ID, false)

	wsService.HandleCallSignal(context.Background(), alice.User.ID, "req-offline", webSocket_model.CallSignalPayload{
		CallID:     "call-offline-1",
		ToUserID:   bob.User.ID,
		Ciphertext: "ZW5jcnlwdGVk",
	})
	aliceFrames := sink.DrainFrames(alice.User.ID)
	if len(aliceFrames) != 1 || aliceFrames[0].Type != webSocket_model.EventCallSignalResult {
		t.Fatalf("expected call.signal.result for offline peer, got %+v", aliceFrames)
	}
	var resPayload webSocket_model.CallSignalResultPayload
	_ = json.Unmarshal(aliceFrames[0].Payload, &resPayload)
	if resPayload.Status != "peer_offline" || resPayload.CallID != "call-offline-1" {
		t.Fatalf("expected status=peer_offline, got %+v", resPayload)
	}

	var offlineCount int64
	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 0 {
		t.Fatalf("offline call.signal must never be queued in offline_messages, got %d", offlineCount)
	}
}

func TestRTCICEServersAuthStaticAndEphemeralHMACTurn(t *testing.T) {
	// Case A: static TURN credentials
	rStatic, _, _, _ := setupRTCTestEnv(t, config.RTCConfig{
		StunURLs:       []string{"stun:stun.example.org:3478"},
		TurnURLs:       []string{"turn:turn.example.org:3478?transport=udp"},
		TurnUsername:   "static_user",
		TurnCredential: "static_pass",
		TurnTTLSeconds: 1800,
	})
	alice := registerTestUser(t, rStatic, "alice_ice1", "Alice")

	// Unauthenticated request rejected with 401
	wUnauth, _ := doJSONRequest(t, rStatic, http.MethodGet, "/api/v1/rtc/ice-servers", nil, "")
	if wUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated ice-servers, got %d", wUnauth.Code)
	}

	w, env := doJSONRequest(t, rStatic, http.MethodGet, "/api/v1/rtc/ice-servers", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for static ice-servers, got %d (%s)", w.Code, w.Body.String())
	}
	var staticResp service.ICEServersResponse
	if err := json.Unmarshal(env.Data, &staticResp); err != nil {
		t.Fatalf("unmarshal staticResp failed: %v", err)
	}
	if len(staticResp.ICEServers) != 2 || staticResp.ICEServers[1].Username != "static_user" || staticResp.ICEServers[1].Credential != "static_pass" {
		t.Fatalf("unexpected static ICE servers: %+v", staticResp)
	}

	// Case B: Coturn shared-secret ephemeral HMAC-SHA1 credentials
	secret := "coturn-super-secret-auth-key"
	rHMAC, _, _, _ := setupRTCTestEnv(t, config.RTCConfig{
		StunURLs:         []string{"stun:stun.example.org:3478"},
		TurnURLs:         []string{"turns:turn.example.org:5349?transport=tcp"},
		TurnSharedSecret: secret,
		TurnTTLSeconds:   3600,
	})
	bob := registerTestUser(t, rHMAC, "bob_ice2", "Bob")

	w2, env2 := doJSONRequest(t, rHMAC, http.MethodGet, "/api/v1/rtc/ice-servers", nil, bob.Tokens.AccessToken)
	if w2.Code != http.StatusOK {
		t.Fatalf("expected 200 for hmac ice-servers, got %d (%s)", w2.Code, w2.Body.String())
	}
	var hmacResp service.ICEServersResponse
	if err := json.Unmarshal(env2.Data, &hmacResp); err != nil {
		t.Fatalf("unmarshal hmacResp failed: %v", err)
	}
	if len(hmacResp.ICEServers) != 2 {
		t.Fatalf("expected 2 ICE entries (STUN+TURN), got %+v", hmacResp)
	}
	turn := hmacResp.ICEServers[1]
	if !strings.HasSuffix(turn.Username, fmt.Sprintf(":%d", bob.User.ID)) {
		t.Fatalf("expected ephemeral username <expiry>:%d, got %q", bob.User.ID, turn.Username)
	}
	mac := hmac.New(sha1.New, []byte(secret))
	_, _ = mac.Write([]byte(turn.Username))
	expectedCred := base64.StdEncoding.EncodeToString(mac.Sum(nil))
	if turn.Credential != expectedCred {
		t.Fatalf("HMAC-SHA1 credential mismatch: expected %q, got %q", expectedCred, turn.Credential)
	}
}
