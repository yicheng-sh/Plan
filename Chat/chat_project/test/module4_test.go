package test

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/model/crypto_model"
	"Chat/src/model/http_model"
	"Chat/src/router"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

func setupModule4TestRouter(t *testing.T) *gin.Engine {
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
		&crypto_model.DeviceKey{},
		&crypto_model.OneTimePreKey{},
	); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-module4-at-least-32-bytes",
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
			APIMaxRequests:     2000,
			APIWindowSeconds:   60,
		},
		CORS: config.CORSConfig{AllowOrigins: []string{"*"}},
	}

	userDAO := dao.NewGormUserDAO(db)
	keyDAO := dao.NewGormKeyDAO(db)
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	keyService := service.NewKeyService(keyDAO)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:      cfg,
		JWTManager:  jwtManager,
		RateLimiter: rateLimiter,
		AuthService: authService,
		UserService: userService,
		KeyService:  keyService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine
}

func makeFakeBase64Key(label string) string {
	return base64.StdEncoding.EncodeToString([]byte(label))
}

func TestKeyBundleUploadReplenishAndConcurrentPreKeyConsumption(t *testing.T) {
	r := setupModule4TestRouter(t)
	alice := registerTestUser(t, r, "alice_k1", "Alice")
	bob := registerTestUser(t, r, "bob_k1", "Bob")

	// Before upload, fetching Bob's bundle returns 404
	w, _ := doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 before bundle upload, got %d", w.Code)
	}

	// Bob uploads Identity Key + Signed PreKey + 20 OneTimePreKeys
	const totalOTPK = 20
	preKeys := make([]crypto_model.OneTimePreKeyDTO, 0, totalOTPK)
	for i := uint32(1); i <= totalOTPK; i++ {
		preKeys = append(preKeys, crypto_model.OneTimePreKeyDTO{
			KeyID:     i,
			PublicKey: makeFakeBase64Key(fmt.Sprintf("bob-otpk-%d", i)),
		})
	}

	w, env := doJSONRequest(t, r, http.MethodPut, "/api/v1/keys/bundle", crypto_model.UploadKeyBundleRequest{
		RegistrationID:  12345,
		IdentityPubKey:  makeFakeBase64Key("bob-identity-pub"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("bob-signed-prekey-pub"),
		SignedPreKeySig: makeFakeBase64Key("bob-signed-prekey-sig"),
		OneTimePreKeys:  preKeys,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 uploading key bundle, got %d (%s)", w.Code, w.Body.String())
	}

	var countResp crypto_model.PreKeyCountResponse
	_ = json.Unmarshal(env.Data, &countResp)
	if countResp.RemainingCount != totalOTPK {
		t.Fatalf("expected %d remaining prekeys, got %d", totalOTPK, countResp.RemainingCount)
	}

	// Verify GET /api/v1/keys/prekey-count
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for prekey-count, got %d", w.Code)
	}
	_ = json.Unmarshal(env.Data, &countResp)
	if countResp.RemainingCount != totalOTPK {
		t.Fatalf("expected %d from prekey-count, got %d", totalOTPK, countResp.RemainingCount)
	}

	// Concurrently consume all 20 OneTimePreKeys across 20 goroutines -> zero duplicates allowed!
	var wg sync.WaitGroup
	var mu sync.Mutex
	consumedIDs := make(map[uint32]int)
	errCh := make(chan error, totalOTPK)

	for i := 0; i < totalOTPK; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			rw, renv := doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
			if rw.Code != http.StatusOK {
				errCh <- fmt.Errorf("expected 200 consuming bundle, got %d (%s)", rw.Code, rw.Body.String())
				return
			}
			var bundle crypto_model.PreKeyBundleResponse
			if err := json.Unmarshal(renv.Data, &bundle); err != nil {
				errCh <- err
				return
			}
			if bundle.OneTimePreKey == nil {
				errCh <- fmt.Errorf("expected non-nil OneTimePreKey during concurrent consumption")
				return
			}
			mu.Lock()
			consumedIDs[bundle.OneTimePreKey.KeyID]++
			mu.Unlock()
		}()
	}
	wg.Wait()
	close(errCh)

	for err := range errCh {
		t.Fatalf("concurrent consume error: %v", err)
	}
	if len(consumedIDs) != totalOTPK {
		t.Fatalf("expected %d distinct OneTimePreKey IDs consumed, got %d: %+v", totalOTPK, len(consumedIDs), consumedIDs)
	}
	for id, hits := range consumedIDs {
		if hits != 1 {
			t.Fatalf("OneTimePreKey key_id=%d was consumed %d times (race condition!)", id, hits)
		}
	}

	// Pool is now empty: prekey-count must be 0
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, bob.Tokens.AccessToken)
	_ = json.Unmarshal(env.Data, &countResp)
	if countResp.RemainingCount != 0 {
		t.Fatalf("expected 0 remaining prekeys after exhaustion, got %d", countResp.RemainingCount)
	}

	// Fetching bundle when OTPK pool is empty still succeeds with OneTimePreKey == nil (X3DH fallback)
	w, env = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on depleted bundle fetch, got %d", w.Code)
	}
	var depletedBundle crypto_model.PreKeyBundleResponse
	_ = json.Unmarshal(env.Data, &depletedBundle)
	if depletedBundle.OneTimePreKey != nil {
		t.Fatalf("expected nil OneTimePreKey when depleted, got %+v", depletedBundle.OneTimePreKey)
	}
	if depletedBundle.IdentityPubKey == "" || depletedBundle.SignedPreKeyPub == "" {
		t.Fatalf("expected identity and signed prekey to remain present")
	}

	// Replenish 5 new OneTimePreKeys without re-sending device_keys
	replenish := []crypto_model.OneTimePreKeyDTO{
		{KeyID: 101, PublicKey: makeFakeBase64Key("otpk-101")},
		{KeyID: 102, PublicKey: makeFakeBase64Key("otpk-102")},
		{KeyID: 103, PublicKey: makeFakeBase64Key("otpk-103")},
		{KeyID: 104, PublicKey: makeFakeBase64Key("otpk-104")},
		{KeyID: 105, PublicKey: makeFakeBase64Key("otpk-105")},
	}
	w, env = doJSONRequest(t, r, http.MethodPut, "/api/v1/keys/bundle", crypto_model.UploadKeyBundleRequest{
		OneTimePreKeys: replenish,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 replenishing prekeys, got %d (%s)", w.Code, w.Body.String())
	}
	_ = json.Unmarshal(env.Data, &countResp)
	if countResp.RemainingCount != 5 {
		t.Fatalf("expected 5 remaining prekeys after replenish, got %d", countResp.RemainingCount)
	}
}
