package test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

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

func setupModule2TestRouter(t *testing.T) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	global.Logger = zap.NewNop().Sugar()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open in-memory sqlite: %v", err)
	}
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-module2-at-least-32-bytes",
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
			LoginMaxAttempts:   50,
			LoginWindowSeconds: 60,
			APIMaxRequests:     500,
			APIWindowSeconds:   60,
		},
		CORS: config.CORSConfig{AllowOrigins: []string{"*"}},
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine
}

func registerTestUser(t *testing.T, r http.Handler, username, nickname string) http_model.AuthResponse {
	t.Helper()
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/register", map[string]string{
		"username": username,
		"password": "StrongPassword!123",
		"nickname": nickname,
	}, "")
	if w.Code != http.StatusCreated {
		t.Fatalf("register %s failed: %d (%s)", username, w.Code, w.Body.String())
	}
	var resp http_model.AuthResponse
	if err := json.Unmarshal(env.Data, &resp); err != nil {
		t.Fatalf("unmarshal auth response failed: %v", err)
	}
	return resp
}

func TestExactUsernameSearchNoEnumeration(t *testing.T) {
	r := setupModule2TestRouter(t)
	alice := registerTestUser(t, r, "alice_e2ee", "Alice")
	bob := registerTestUser(t, r, "bob_e2ee", "Bob")

	// Exact match returns Bob's public summary
	w, env := doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search?username=bob_e2ee", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK || env.Code != 0 {
		t.Fatalf("expected 200 for exact match, got %d (%s)", w.Code, w.Body.String())
	}
	var summary http_model.PublicUserSummary
	if err := json.Unmarshal(env.Data, &summary); err != nil {
		t.Fatalf("unmarshal summary failed: %v", err)
	}
	if summary.ID != bob.User.ID || summary.Username != "bob_e2ee" || summary.Nickname != "Bob" {
		t.Fatalf("unexpected search summary: %+v", summary)
	}

	// Prefix/partial match must NOT match
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search?username=bob_e2", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for partial username, got %d", w.Code)
	}

	// SQL wildcard / invalid characters must be rejected with 400
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search?username=bob%25", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for wildcard username, got %d", w.Code)
	}

	// Missing username query rejected with 400
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty username query, got %d", w.Code)
	}
}

func TestContactsAddIdempotentBlockAndDelete(t *testing.T) {
	r := setupModule2TestRouter(t)
	alice := registerTestUser(t, r, "alice_c", "Alice")
	bob := registerTestUser(t, r, "bob_c", "Bob")
	carol := registerTestUser(t, r, "carol_c", "Carol")

	// Reject adding self
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"peer_id": alice.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 when adding self, got %d", w.Code)
	}

	// Reject non-existent user
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"peer_id": 999999,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown peer, got %d", w.Code)
	}

	// First add by peer_id -> 201 Created
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"peer_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201 on first add, got %d (%s)", w.Code, w.Body.String())
	}
	var added http_model.ContactItem
	_ = json.Unmarshal(env.Data, &added)
	if added.PeerID != bob.User.ID || added.Status != http_model.ContactStatusNormal {
		t.Fatalf("unexpected added contact: %+v", added)
	}

	// Second add same peer -> idempotent 200 OK
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"peer_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on idempotent add, got %d (%s)", w.Code, w.Body.String())
	}

	// Add Carol by exact username
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"username": carol.User.Username,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201 adding carol by username, got %d (%s)", w.Code, w.Body.String())
	}

	// List contacts should contain exactly 2 unique entries (bob, carol)
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 listing contacts, got %d", w.Code)
	}
	var list []http_model.ContactItem
	if err := json.Unmarshal(env.Data, &list); err != nil {
		t.Fatalf("unmarshal contact list failed: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("expected 2 contacts, got %d: %+v", len(list), list)
	}

	// Invalid status rejected with 400
	w, _ = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), map[string]int{
		"status": 9,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid status, got %d", w.Code)
	}

	// Block Bob (status = 2)
	w, env = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 blocking bob, got %d (%s)", w.Code, w.Body.String())
	}
	var blocked http_model.ContactItem
	_ = json.Unmarshal(env.Data, &blocked)
	if blocked.Status != http_model.ContactStatusBlocked {
		t.Fatalf("expected blocked status 2, got %d", blocked.Status)
	}

	// Verify block persisted in GET /contacts
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts", nil, alice.Tokens.AccessToken)
	_ = json.Unmarshal(env.Data, &list)
	foundBlocked := false
	for _, item := range list {
		if item.PeerID == bob.User.ID && item.Status == http_model.ContactStatusBlocked {
			foundBlocked = true
		}
	}
	if !foundBlocked {
		t.Fatalf("expected bob to be persisted as blocked in contacts list: %+v", list)
	}

	// Unblock Bob (status = 1)
	w, env = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), map[string]int8{
		"status": http_model.ContactStatusNormal,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 unblocking bob, got %d", w.Code)
	}
	var unblocked http_model.ContactItem
	_ = json.Unmarshal(env.Data, &unblocked)
	if unblocked.Status != http_model.ContactStatusNormal {
		t.Fatalf("expected normal status 1 after unblock, got %d", unblocked.Status)
	}

	// Delete Bob from contacts
	w, _ = doJSONRequest(t, r, http.MethodDelete, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 deleting contact, got %d", w.Code)
	}

	// Second delete returns 404
	w, _ = doJSONRequest(t, r, http.MethodDelete, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 deleting already removed contact, got %d", w.Code)
	}
}
