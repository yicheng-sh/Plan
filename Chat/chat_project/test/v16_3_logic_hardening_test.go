package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/dao/wsdao"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/model/crypto_model"
	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"
	"Chat/src/router"
	"Chat/src/router/theWebsocket"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

func setupV163LogicTestEnv(t *testing.T) (*gin.Engine, *gorm.DB, *[]uint64) {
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
		&http_model.FriendRequest{},
		&http_model.MediaObject{},
		&http_model.PushSubscription{},
		&webSocket_model.OfflineMessage{},
		&crypto_model.DeviceKey{},
		&crypto_model.OneTimePreKey{},
	); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-v16-3-logic-hardening-32bytes",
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

	var kickedUsers []uint64
	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)
	wsHub := theWebsocket.NewHub(nil)

	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	authService.SetOnPasswordChanged(func(ctx context.Context, uid uint64) {
		kickedUsers = append(kickedUsers, uid)
		wsHub.DisconnectUser(ctx, uid)
	})
	userService := service.NewUserService(userDAO)
	userService.SetOnUserDeleted(func(ctx context.Context, uid uint64) {
		kickedUsers = append(kickedUsers, uid)
		wsHub.DisconnectUser(ctx, uid)
	})
	contactService := service.NewContactService(contactDAO, userDAO, wsHub)
	wsService := service.NewWebSocketService(wsDAO, wsHub, contactDAO)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		WSHub:          wsHub,
		WSService:      wsService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine, db, &kickedUsers
}

func TestV163PasswordChangeRevokesOldAccessAndWSTokensWhileIssuingRotatedTokens(t *testing.T) {
	r, _, kicked := setupV163LogicTestEnv(t)

	alice := registerTestUser(t, r, "alice_v163", "Alice")
	oldAccess := alice.Tokens.AccessToken

	// Pre-change access token succeeds on protected endpoint
	w, _ := doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, oldAccess)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 before password change, got %d", w.Code)
	}

	// Change password -> disconnects stale WS sessions and returns rotated v2 tokens
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/change-password", map[string]string{
		"old_password": "StrongPassword!123",
		"new_password": "RotatedPassword!789",
	}, oldAccess)
	if w.Code != http.StatusOK || env.Code != 0 {
		t.Fatalf("expected 200/0 on change-password, got %d/%d (%s)", w.Code, env.Code, w.Body.String())
	}

	var changeResp struct {
		Updated bool                 `json:"updated"`
		Tokens  http_model.TokenPair `json:"tokens"`
	}
	if err := json.Unmarshal(env.Data, &changeResp); err != nil {
		t.Fatalf("unmarshal change-password response failed: %v", err)
	}
	if !changeResp.Updated || changeResp.Tokens.AccessToken == "" || changeResp.Tokens.RefreshToken == "" {
		t.Fatalf("expected rotated tokens in change-password response, got %+v", changeResp)
	}
	if len(*kicked) != 1 || (*kicked)[0] != alice.User.ID {
		t.Fatalf("expected onPasswordChanged hook to kick user %d, got %+v", alice.User.ID, *kicked)
	}

	// Old access token is IMMEDIATELY rejected on both HTTP API and /ws upgrade
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, oldAccess)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for pre-change access token on HTTP API, got %d", w.Code)
	}

	wsReq := httptest.NewRequest(http.MethodGet, "/ws?token="+oldAccess, nil)
	wsRec := httptest.NewRecorder()
	r.ServeHTTP(wsRec, wsReq)
	if wsRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for pre-change access token on /ws endpoint, got %d", wsRec.Code)
	}

	// Rotated access token & refresh token work immediately for the active device
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/users/me", nil, changeResp.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 with rotated access token, got %d (%s)", w.Code, w.Body.String())
	}
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": changeResp.Tokens.RefreshToken,
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 refreshing rotated refresh token, got %d (%s)", w.Code, w.Body.String())
	}
}

func TestV163AccountDeletionImmediatelyRevokesPreExistingAccessAndWSTokens(t *testing.T) {
	r, _, _ := setupV163LogicTestEnv(t)

	bob := registerTestUser(t, r, "bob_del_v163", "Bob")
	bobToken := bob.Tokens.AccessToken

	w, _ := doJSONRequest(t, r, http.MethodDelete, "/api/v1/users/me", map[string]string{
		"password": "StrongPassword!123",
	}, bobToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on delete account, got %d (%s)", w.Code, w.Body.String())
	}

	// Deleted user's pre-existing JWT must be rejected immediately across HTTP & WS
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts", nil, bobToken)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on /api/v1/contacts after account deletion, got %d", w.Code)
	}

	wsReq := httptest.NewRequest(http.MethodGet, "/ws?token="+bobToken, nil)
	wsRec := httptest.NewRecorder()
	r.ServeHTTP(wsRec, wsReq)
	if wsRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 on /ws after account deletion, got %d", wsRec.Code)
	}
}

func TestV163BlockContactAutoRejectsPendingFriendRequestsAndControlOfflineUpsert(t *testing.T) {
	r, db, _ := setupV163LogicTestEnv(t)

	alice := registerTestUser(t, r, "alice_blk_v163", "Alice")
	spammer := registerTestUser(t, r, "spammer_v163", "Spammer")

	// Spammer sends a pending friend request to Alice
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts/requests", map[string]interface{}{
		"to_user_id": alice.User.ID,
		"message":    "add me",
	}, spammer.Tokens.AccessToken)
	if w.Code != http.StatusCreated && w.Code != http.StatusOK {
		t.Fatalf("create friend request failed: %d (%s)", w.Code, w.Body.String())
	}

	// Alice blocks Spammer directly -> pending friend request must be automatically rejected
	blockPath := fmt.Sprintf("/api/v1/contacts/%d", spammer.User.ID)
	w, _ = doJSONRequest(t, r, http.MethodPatch, blockPath, map[string]interface{}{
		"status": http_model.ContactStatusBlocked,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 blocking user, got %d (%s)", w.Code, w.Body.String())
	}

	w, env := doJSONRequest(t, r, http.MethodGet, "/api/v1/contacts/requests", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 listing friend requests, got %d", w.Code)
	}
	var reqList http_model.FriendRequestListResponse
	if err := json.Unmarshal(env.Data, &reqList); err != nil {
		t.Fatalf("unmarshal friend request list failed: %v", err)
	}
	for _, item := range reqList.Incoming {
		if item.FromUserID == spammer.User.ID && item.Status == http_model.FriendRequestStatusPending {
			t.Fatalf("expected pending friend request from blocked user to be auto-rejected, still pending: %+v", item)
		}
	}

	// Control event upsert in WSDAO updates ciphertext in place while Signal ciphertext stays immutable
	wsDAO := wsdao.NewGormWSDAO(db)
	ctx := context.Background()
	now := time.Now()
	_, inserted1, err := wsDAO.SaveOfflineMessage(ctx, &webSocket_model.OfflineMessage{
		ServerMsgID:  "srv-ctrl-1",
		ClientMsgID:  "burn_read:msg-1",
		SenderID:     alice.User.ID,
		ReceiverID:   spammer.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeControl,
		Ciphertext:   `{"action":"burn_read","up_to_msg_id":"msg-1","burn_only":true}`,
		CreatedAt:    now,
	})
	if err != nil || !inserted1 {
		t.Fatalf("expected first control save to insert, got inserted=%v err=%v", inserted1, err)
	}

	updatedCtrl, inserted2, err := wsDAO.SaveOfflineMessage(ctx, &webSocket_model.OfflineMessage{
		ServerMsgID:  "srv-ctrl-2",
		ClientMsgID:  "burn_read:msg-1",
		SenderID:     alice.User.ID,
		ReceiverID:   spammer.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeControl,
		Ciphertext:   `{"action":"burn_read","up_to_msg_id":"msg-1","burn_only":false}`,
		CreatedAt:    now.Add(time.Second),
	})
	if err != nil || inserted2 {
		t.Fatalf("expected second control save to upsert existing row, got inserted=%v err=%v", inserted2, err)
	}
	if updatedCtrl.Ciphertext != `{"action":"burn_read","up_to_msg_id":"msg-1","burn_only":false}` {
		t.Fatalf("expected control ciphertext updated in place, got %s", updatedCtrl.Ciphertext)
	}
}
