package test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"testing"

	"Chat/src/config"
	"Chat/src/dao"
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

type captureContactNotifier struct {
	mu     sync.Mutex
	frames map[uint64][]webSocket_model.WSFrame
}

func newCaptureContactNotifier() *captureContactNotifier {
	return &captureContactNotifier{
		frames: make(map[uint64][]webSocket_model.WSFrame),
	}
}

func (c *captureContactNotifier) SendToUser(userID uint64, frame webSocket_model.WSFrame) bool {
	c.mu.Lock()
	c.frames[userID] = append(c.frames[userID], frame)
	c.mu.Unlock()
	return true
}

func (c *captureContactNotifier) FramesFor(userID uint64) []webSocket_model.WSFrame {
	c.mu.Lock()
	defer c.mu.Unlock()
	cp := make([]webSocket_model.WSFrame, len(c.frames[userID]))
	copy(cp, c.frames[userID])
	return cp
}

func setupFriendRequestTestEnv(t *testing.T) (*gin.Engine, *captureContactNotifier) {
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
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}, &http_model.FriendRequest{}); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-friend-requests-v14-stage3",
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
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	notifier := newCaptureContactNotifier()
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO, notifier)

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
	return engine, notifier
}

func TestFriendRequestCreateDuplicateAcceptAndWSPush(t *testing.T) {
	r, notifier := setupFriendRequestTestEnv(t)
	alice := registerTestUser(t, r, "alice_fr1", "Alice")
	bob := registerTestUser(t, r, "bob_fr1", "Bob")
	carol := registerTestUser(t, r, "carol_fr1", "Carol")

	// Self-request rejected with 400
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": alice.User.ID,
		"message":    "hi me",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for self request, got %d", w.Code)
	}

	// Alice sends friend request to Bob
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
		"message":    "Hi Bob, let's chat securely!",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201 for friend request, got %d (%s)", w.Code, w.Body.String())
	}
	var createResp http_model.CreateFriendRequestResponse
	if err := json.Unmarshal(env.Data, &createResp); err != nil {
		t.Fatalf("unmarshal create response failed: %v", err)
	}
	if createResp.AutoAccepted || createResp.Request.Status != http_model.FriendRequestStatusPending {
		t.Fatalf("unexpected create response: %+v", createResp)
	}

	// Bob received realtime WS contact_request push
	bobFrames := notifier.FramesFor(bob.User.ID)
	if len(bobFrames) != 1 || bobFrames[0].Type != webSocket_model.EventContactRequest {
		t.Fatalf("expected 1 contact_request WS frame for Bob, got %+v", bobFrames)
	}

	// Duplicate pending request rejected with 409
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
		"message":    "duplicate",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 for duplicate pending request, got %d (%s)", w.Code, w.Body.String())
	}

	// Bob lists incoming requests
	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts/requests", nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 listing requests, got %d", w.Code)
	}
	var listResp http_model.FriendRequestListResponse
	_ = json.Unmarshal(env.Data, &listResp)
	if len(listResp.Incoming) != 1 || listResp.Incoming[0].ID != createResp.Request.ID {
		t.Fatalf("expected Alice's request in Bob's incoming list, got %+v", listResp)
	}

	// Carol cannot respond to Bob's request (403)
	w, _ = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/contacts/requests/%d/respond", createResp.Request.ID), map[string]string{
		"action": "accept",
	}, carol.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for unrelated user responding, got %d", w.Code)
	}

	// Bob accepts request -> mutual contacts created in one transaction + Alice gets WS contact_accepted
	w, env = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/contacts/requests/%d/respond", createResp.Request.ID), map[string]string{
		"action": "accept",
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on accept, got %d (%s)", w.Code, w.Body.String())
	}
	var respondResp http_model.RespondFriendRequestResponse
	_ = json.Unmarshal(env.Data, &respondResp)
	if respondResp.Request.Status != http_model.FriendRequestStatusAccepted || respondResp.Contact == nil || respondResp.Contact.PeerID != alice.User.ID {
		t.Fatalf("unexpected accept response: %+v", respondResp)
	}

	// Verify Alice & Bob both have each other in /api/v1/contacts
	wA, envA := doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts", nil, alice.Tokens.AccessToken)
	var aliceContacts []http_model.ContactItem
	_ = json.Unmarshal(envA.Data, &aliceContacts)
	if wA.Code != http.StatusOK || len(aliceContacts) != 1 || aliceContacts[0].PeerID != bob.User.ID {
		t.Fatalf("expected Bob in Alice's contacts, got %+v", aliceContacts)
	}

	wB, envB := doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts", nil, bob.Tokens.AccessToken)
	var bobContacts []http_model.ContactItem
	_ = json.Unmarshal(envB.Data, &bobContacts)
	if wB.Code != http.StatusOK || len(bobContacts) != 1 || bobContacts[0].PeerID != alice.User.ID {
		t.Fatalf("expected Alice in Bob's contacts, got %+v", bobContacts)
	}

	// Alice received WS contact_accepted push
	aliceFrames := notifier.FramesFor(alice.User.ID)
	if len(aliceFrames) != 1 || aliceFrames[0].Type != webSocket_model.EventContactAccepted {
		t.Fatalf("expected 1 contact_accepted WS frame for Alice, got %+v", aliceFrames)
	}

	// Already mutual contacts cannot send new friend request (409)
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 when already mutual contacts, got %d", w.Code)
	}
}

func TestFriendRequestRejectReRequestAndMutualAutoAccept(t *testing.T) {
	r, notifier := setupFriendRequestTestEnv(t)
	alice := registerTestUser(t, r, "alice_fr2", "Alice")
	bob := registerTestUser(t, r, "bob_fr2", "Bob")

	// Alice sends request -> Bob rejects
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
		"message":    "first try",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d", w.Code)
	}
	var cr http_model.CreateFriendRequestResponse
	_ = json.Unmarshal(env.Data, &cr)

	w, _ = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/contacts/requests/%d/respond", cr.Request.ID), map[string]string{
		"action": "reject",
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on reject, got %d", w.Code)
	}

	// Re-responding rejected request fails with 409
	w, _ = doJSONRequest(t, r, http.MethodPost, fmt.Sprintf("/api/v1/contacts/requests/%d/respond", cr.Request.ID), map[string]string{
		"action": "accept",
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 on re-responding rejected request, got %d", w.Code)
	}

	// Alice can re-send after rejection
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
		"message":    "second try",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201 on re-request after rejection, got %d (%s)", w.Code, w.Body.String())
	}

	// Now Bob sends request to Alice while Alice's request is pending -> auto-accepted mutually!
	w, env = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": alice.User.ID,
		"message":    "mutual!",
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on mutual auto-accept, got %d (%s)", w.Code, w.Body.String())
	}
	var autoResp http_model.CreateFriendRequestResponse
	_ = json.Unmarshal(env.Data, &autoResp)
	if !autoResp.AutoAccepted || autoResp.Contact == nil || autoResp.Contact.PeerID != alice.User.ID {
		t.Fatalf("expected auto_accepted=true with Alice contact, got %+v", autoResp)
	}

	// Alice gets WS contact_accepted notification
	aliceFrames := notifier.FramesFor(alice.User.ID)
	if len(aliceFrames) != 1 || aliceFrames[0].Type != webSocket_model.EventContactAccepted {
		t.Fatalf("expected contact_accepted WS notification for Alice, got %+v", aliceFrames)
	}
}

func TestAllowSearchByUsernameAndBlockedFriendRequest(t *testing.T) {
	r, _ := setupFriendRequestTestEnv(t)
	alice := registerTestUser(t, r, "alice_fr3", "Alice")
	bob := registerTestUser(t, r, "bob_fr3", "Bob")

	// Default allow_search_by_username is true
	w, _ := doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search?username=bob_fr3", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 searching bob by default, got %d", w.Code)
	}

	// Bob disables username search
	w, env := doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]bool{
		"allow_search_by_username": false,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 disabling allow_search_by_username, got %d (%s)", w.Code, w.Body.String())
	}
	var bobProfile http_model.UserProfile
	_ = json.Unmarshal(env.Data, &bobProfile)
	if bobProfile.AllowSearchByUsername {
		t.Fatalf("expected allow_search_by_username=false in profile")
	}

	// Alice searching bob now receives 404
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/search?username=bob_fr3", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when target disabled username search, got %d", w.Code)
	}

	// Bob blocks Alice -> Alice sending friend request by user_id is rejected with 403
	w, _ = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", alice.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 blocking alice, got %d", w.Code)
	}
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when blocked user sends friend request, got %d (%s)", w.Code, w.Body.String())
	}
}
