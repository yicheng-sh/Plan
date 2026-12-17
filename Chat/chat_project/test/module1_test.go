package test

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/router"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

type apiEnvelope struct {
	Code    int             `json:"code"`
	Message string          `json:"message"`
	Data    json.RawMessage `json:"data"`
}

func setupModule1TestRouter(t *testing.T, loginMaxAttempts int) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)

	// Silence noisy logs during unit tests while keeping global.Logger non-nil.
	global.Logger = zap.NewNop().Sugar()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open in-memory sqlite: %v", err)
	}
	if err := db.AutoMigrate(&http_model.User{}); err != nil {
		t.Fatalf("failed to migrate users table: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{
			Mode: gin.TestMode,
		},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-module1-at-least-32-bytes",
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
			LoginMaxAttempts:   loginMaxAttempts,
			LoginWindowSeconds: 60,
			APIMaxRequests:     500,
			APIWindowSeconds:   60,
		},
		CORS: config.CORSConfig{
			AllowOrigins: []string{"*"},
		},
	}

	userDAO := dao.NewGormUserDAO(db)
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:      cfg,
		JWTManager:  jwtManager,
		RateLimiter: rateLimiter,
		AuthService: authService,
		UserService: userService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine
}

func doJSONRequest(t *testing.T, r http.Handler, method, path string, body interface{}, token string) (*httptest.ResponseRecorder, apiEnvelope) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode json body failed: %v", err)
		}
	}

	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	var env apiEnvelope
	if w.Body.Len() > 0 && strings.HasPrefix(w.Header().Get("Content-Type"), "application/json") {
		if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
			t.Fatalf("unmarshal response failed: %v (raw=%s)", err, w.Body.String())
		}
	}
	return w, env
}

func TestHealthAndMetrics(t *testing.T) {
	r := setupModule1TestRouter(t, 20)

	w, env := doJSONRequest(t, r, http.MethodGet, "/api/v1/health", nil, "")
	if w.Code != http.StatusOK || env.Code != 0 {
		t.Fatalf("expected 200/0 from health, got %d/%d (%s)", w.Code, env.Code, w.Body.String())
	}

	req := httptest.NewRequest(http.MethodGet, "/metrics", nil)
	mw := httptest.NewRecorder()
	r.ServeHTTP(mw, req)
	if mw.Code != http.StatusOK || !strings.Contains(mw.Body.String(), "chat_http_requests_total") {
		t.Fatalf("expected /metrics to expose chat_http_requests_total, got status=%d", mw.Code)
	}
}

func TestRegisterAndDuplicateRejection(t *testing.T) {
	r := setupModule1TestRouter(t, 20)

	// Invalid username (too short)
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "ab",
		"password": "password123",
	}, "")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for short username, got %d", w.Code)
	}

	// Weak password (< 8 chars)
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "alice_01",
		"password": "short",
	}, "")
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for short password, got %d", w.Code)
	}

	// Valid registration
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "alice_01",
		"password": "StrongPassword!1",
		"nickname": "Alice",
	}, "")
	if w.Code != http.StatusCreated || env.Code != 0 {
		t.Fatalf("expected 201 for valid register, got %d (%s)", w.Code, w.Body.String())
	}

	var authResp http_model.AuthResponse
	if err := json.Unmarshal(env.Data, &authResp); err != nil {
		t.Fatalf("unmarshal auth response failed: %v", err)
	}
	if authResp.User.Username != "alice_01" || authResp.User.Nickname != "Alice" {
		t.Fatalf("unexpected user profile: %+v", authResp.User)
	}
	if authResp.Tokens.AccessToken == "" || authResp.Tokens.RefreshToken == "" {
		t.Fatalf("expected non-empty access and refresh tokens")
	}

	// Duplicate username rejected with 409
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "alice_01",
		"password": "AnotherPassword!2",
	}, "")
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 for duplicate username, got %d", w.Code)
	}
}

func TestLoginRefreshAndJWTGuard(t *testing.T) {
	r := setupModule1TestRouter(t, 20)

	// Register user
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "bob_secure",
		"password": "MySecretPassword88",
	}, "")
	if w.Code != http.StatusCreated {
		t.Fatalf("register failed: %d", w.Code)
	}

	// Wrong password fails
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "bob_secure",
		"password": "WrongPassword99",
	}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for wrong password, got %d", w.Code)
	}

	// Correct login succeeds
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "bob_secure",
		"password": "MySecretPassword88",
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for login, got %d (%s)", w.Code, w.Body.String())
	}

	var loginResp http_model.AuthResponse
	if err := json.Unmarshal(env.Data, &loginResp); err != nil {
		t.Fatalf("unmarshal loginResp failed: %v", err)
	}

	// Protected route without token fails
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", w.Code)
	}

	// Protected route with refresh token instead of access token fails
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, loginResp.Tokens.RefreshToken)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 when using refresh token as access token, got %d", w.Code)
	}

	// Protected route with valid access token succeeds
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, loginResp.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 with access token, got %d", w.Code)
	}

	// Refresh endpoint rejects access token
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": loginResp.Tokens.AccessToken,
	}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 when passing access token to refresh, got %d", w.Code)
	}

	// Refresh endpoint accepts refresh token and returns fresh pair
	w, env = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": loginResp.Tokens.RefreshToken,
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for refresh, got %d (%s)", w.Code, w.Body.String())
	}
	var refreshed http_model.TokenPair
	if err := json.Unmarshal(env.Data, &refreshed); err != nil {
		t.Fatalf("unmarshal refreshed tokens failed: %v", err)
	}
	if refreshed.AccessToken == "" || refreshed.RefreshToken == "" {
		t.Fatalf("expected refreshed token pair")
	}
}

func TestProfileUpdateAndChangePassword(t *testing.T) {
	r := setupModule1TestRouter(t, 20)

	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": "carol_dev",
		"password": "InitialPass123",
	}, "")
	if w.Code != http.StatusCreated {
		t.Fatalf("register failed: %d", w.Code)
	}
	var authResp http_model.AuthResponse
	_ = json.Unmarshal(env.Data, &authResp)
	token := authResp.Tokens.AccessToken

	// Bio > 120 chars rejected
	longBio := strings.Repeat("测", 121)
	w, _ = doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"bio": longBio,
	}, token)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for bio > 120 chars, got %d", w.Code)
	}

	// Valid profile update
	w, env = doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"nickname":          "卡罗尔",
		"bio":               "隐私优先，端对端加密",
		"hide_online":       true,
		"hide_read_receipt": true,
	}, token)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for update profile, got %d (%s)", w.Code, w.Body.String())
	}
	var updated http_model.UserProfile
	if err := json.Unmarshal(env.Data, &updated); err != nil {
		t.Fatalf("unmarshal updated profile failed: %v", err)
	}
	if updated.Nickname != "卡罗尔" || !updated.HideOnline || !updated.HideReadReceipt {
		t.Fatalf("unexpected updated profile: %+v", updated)
	}

	// Change password with wrong old password rejected
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/change-password", map[string]string{
		"old_password": "NotTheOldPassword",
		"new_password": "NewStrongPass456",
	}, token)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for mismatched old password, got %d", w.Code)
	}

	// Change password succeeds
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/change-password", map[string]string{
		"old_password": "InitialPass123",
		"new_password": "NewStrongPass456",
	}, token)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for change password, got %d (%s)", w.Code, w.Body.String())
	}

	// Old password no longer logs in
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "carol_dev",
		"password": "InitialPass123",
	}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 with old password after change, got %d", w.Code)
	}

	// New password logs in successfully
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "carol_dev",
		"password": "NewStrongPass456",
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 with new password after change, got %d", w.Code)
	}
}

func TestLoginRateLimit(t *testing.T) {
	r := setupModule1TestRouter(t, 3)

	for i := 0; i < 3; i++ {
		w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
			"username": "ghost_user",
			"password": "badpassword",
		}, "")
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: expected 401, got %d", i+1, w.Code)
		}
	}

	// 4th attempt should trigger rate limit 429
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "ghost_user",
		"password": "badpassword",
	}, "")
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 on 4th login attempt, got %d", w.Code)
	}
}

func TestLoadDefaultConfigYAML(t *testing.T) {
	cfg, err := config.Load("../src/config/config.example.yaml")
	if err != nil {
		t.Fatalf("failed to load default config.example.yaml: %v", err)
	}
	if cfg.Server.Port != 8090 {
		t.Fatalf("expected default server port 8090, got %d", cfg.Server.Port)
	}
	if cfg.MinIO.SecretKey != "minioadmin123" {
		t.Fatalf("expected default MinIO secret_key minioadmin123, got %s", cfg.MinIO.SecretKey)
	}
	if len(cfg.JWT.Whitelist) < 4 {
		t.Fatalf("expected jwt.whitelist entries in config.example.yaml, got %v", cfg.JWT.Whitelist)
	}
}

func TestRateLimiterMemoryFallbackExpiredCleanup(t *testing.T) {
	rl := middleware.NewRateLimiter(nil)
	ctx := context.Background()

	// Insert 3 short-lived keys and 1 long-lived key
	for _, k := range []string{"k1", "k2", "k3"} {
		ok, err := rl.Allow(ctx, k, 2, 100*time.Millisecond)
		if err != nil || !ok {
			t.Fatalf("expected initial allow for %s", k)
		}
	}
	if ok, _ := rl.Allow(ctx, "long_key", 2, 10*time.Second); !ok {
		t.Fatalf("expected initial allow for long_key")
	}
	if got := rl.MemoryBucketCount(); got != 4 {
		t.Fatalf("expected 4 active buckets before cleanup, got %d", got)
	}

	// Simulate time advancing past short-lived expiry while long_key remains active
	removed := rl.CleanupExpiredMemoryBuckets(time.Now().Add(500 * time.Millisecond))
	if removed != 3 {
		t.Fatalf("expected 3 expired buckets purged, got %d", removed)
	}
	if got := rl.MemoryBucketCount(); got != 1 {
		t.Fatalf("expected 1 active bucket remaining, got %d", got)
	}

	// Simulate time advancing past long_key expiry
	removed = rl.CleanupExpiredMemoryBuckets(time.Now().Add(15 * time.Second))
	if removed != 1 || rl.MemoryBucketCount() != 0 {
		t.Fatalf("expected all expired buckets purged, removed=%d remaining=%d", removed, rl.MemoryBucketCount())
	}
}
