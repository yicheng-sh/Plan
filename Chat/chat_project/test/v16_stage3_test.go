package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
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
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

type stage3SinkRecorder struct {
	online map[uint64]bool
	frames map[uint64][]webSocket_model.WSFrame
}

func newStage3SinkRecorder() *stage3SinkRecorder {
	return &stage3SinkRecorder{
		online: make(map[uint64]bool),
		frames: make(map[uint64][]webSocket_model.WSFrame),
	}
}

func (r *stage3SinkRecorder) SendToUser(userID uint64, frame webSocket_model.WSFrame) bool {
	r.frames[userID] = append(r.frames[userID], frame)
	return r.online[userID]
}

func (r *stage3SinkRecorder) IsUserOnline(userID uint64) bool {
	return r.online[userID]
}

func (r *stage3SinkRecorder) SetUserOnline(_ context.Context, userID uint64, _ bool) {
	r.online[userID] = true
}

func (r *stage3SinkRecorder) SetUserOffline(_ context.Context, userID uint64, _ bool) {
	r.online[userID] = false
}

func (r *stage3SinkRecorder) RefreshPresenceTTL(_ context.Context, _ uint64, _ bool) {}

func (r *stage3SinkRecorder) GetLastSeen(_ context.Context, _ uint64) int64 {
	return 0
}

func setupStage3FullEnv(t *testing.T) (*gin.Engine, *gorm.DB, *fakeObjectStorage, *[]uint64) {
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
		&webSocket_model.OfflineMessage{},
		&crypto_model.DeviceKey{},
		&crypto_model.OneTimePreKey{},
	); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-v16-stage3-account-delete-32b",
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
		Media: config.MediaConfig{
			MaxFileSizeMB:     50,
			RetentionDays:     7,
			PresignTTLMinutes: 15,
		},
	}

	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	keyDAO := dao.NewGormKeyDAO(db)
	mediaDAO := dao.NewGormMediaDAO(db)
	storage := &fakeObjectStorage{}
	var disconnectedUsers []uint64

	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO, storage)
	userService.SetOnUserDeleted(func(_ context.Context, uid uint64) {
		disconnectedUsers = append(disconnectedUsers, uid)
	})
	contactService := service.NewContactService(contactDAO, userDAO)
	keyService := service.NewKeyService(keyDAO)
	mediaService := service.NewMediaService(mediaDAO, contactDAO, storage, cfg.Media)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		KeyService:     keyService,
		MediaService:   mediaService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine, db, storage, &disconnectedUsers
}

func TestV16Stage3DeleteAccountCascadeAndWrongPasswordGuard(t *testing.T) {
	r, db, storage, disconnectedUsers := setupStage3FullEnv(t)

	alice := registerTestUser(t, r, "del_alice", "Alice")
	bob := registerTestUser(t, r, "del_bob", "Bob")

	// 1. Seed bidirectional contacts & friend request
	now := time.Now()
	if err := db.Create(&http_model.Contact{UserID: alice.User.ID, PeerID: bob.User.ID, Status: http_model.ContactStatusNormal, CreatedAt: now}).Error; err != nil {
		t.Fatalf("seed contact 1 failed: %v", err)
	}
	if err := db.Create(&http_model.Contact{UserID: bob.User.ID, PeerID: alice.User.ID, Status: http_model.ContactStatusNormal, CreatedAt: now}).Error; err != nil {
		t.Fatalf("seed contact 2 failed: %v", err)
	}
	if err := db.Create(&http_model.FriendRequest{FromUserID: alice.User.ID, ToUserID: bob.User.ID, Status: http_model.FriendRequestStatusAccepted, CreatedAt: now, UpdatedAt: now}).Error; err != nil {
		t.Fatalf("seed friend request failed: %v", err)
	}

	// 2. Seed Signal public keys
	w, _ := doJSONRequest(t, r, http.MethodPut, "/api/v1/keys/bundle", crypto_model.UploadKeyBundleRequest{
		RegistrationID:  7788,
		IdentityPubKey:  makeFakeBase64Key("alice-id"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("alice-spk"),
		SignedPreKeySig: makeFakeBase64Key("alice-sig"),
		OneTimePreKeys: []crypto_model.OneTimePreKeyDTO{
			{KeyID: 1, PublicKey: makeFakeBase64Key("alice-otpk-1")},
		},
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("upload bundle failed: %d %s", w.Code, w.Body.String())
	}

	// 3. Seed encrypted media object + site-owned avatar in fake storage
	mediaKey := "cipher/v16-alice-obj.bin"
	_ = storage.PutObject(context.Background(), mediaKey, []byte("encrypted-blob"), "application/octet-stream")
	if err := db.Create(&http_model.MediaObject{
		ObjectKey:  mediaKey,
		UploaderID: alice.User.ID,
		SizeBytes:  14,
		ExpiresAt:  now.Add(24 * time.Hour),
		CreatedAt:  now,
	}).Error; err != nil {
		t.Fatalf("seed media_object failed: %v", err)
	}

	avatarFile := "abcdef1234567890.png"
	avatarKey := fmt.Sprintf("avatars/%d/%s", alice.User.ID, avatarFile)
	_ = storage.PutObject(context.Background(), avatarKey, makeSamplePNG(t), "image/png")
	if err := db.Model(&http_model.User{}).Where("id = ?", alice.User.ID).
		Update("avatar_url", fmt.Sprintf("/api/v1/users/avatar/%d/%s", alice.User.ID, avatarFile)).Error; err != nil {
		t.Fatalf("update avatar_url failed: %v", err)
	}

	// 4. Seed bidirectional offline messages
	if err := db.Create(&webSocket_model.OfflineMessage{
		ServerMsgID:  "srv_1",
		ClientMsgID:  "cli_1",
		SenderID:     alice.User.ID,
		ReceiverID:   bob.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "Y2lwaGVydGV4dDE=",
		CreatedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed offline msg 1 failed: %v", err)
	}
	if err := db.Create(&webSocket_model.OfflineMessage{
		ServerMsgID:  "srv_2",
		ClientMsgID:  "cli_2",
		SenderID:     bob.User.ID,
		ReceiverID:   alice.User.ID,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "Y2lwaGVydGV4dDI=",
		CreatedAt:    now,
	}).Error; err != nil {
		t.Fatalf("seed offline msg 2 failed: %v", err)
	}

	// 5. Wrong password MUST be rejected (HTTP 400, code 40011) and keep all records intact
	w, env := doJSONRequest(t, r, http.MethodDelete, "/api/v1/users/me", http_model.DeleteAccountRequest{
		Password: "wrong_password_123",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest || env.Code != 40011 {
		t.Fatalf("expected 400/40011 on wrong password, got status=%d code=%d body=%s", w.Code, env.Code, w.Body.String())
	}
	var userCount int64
	db.Model(&http_model.User{}).Where("id = ?", alice.User.ID).Count(&userCount)
	if userCount != 1 {
		t.Fatalf("alice must still exist after wrong password attempt")
	}

	// 6. Correct password MUST cascade-delete everything and invoke WS disconnect hook
	w, _ = doJSONRequest(t, r, http.MethodDelete, "/api/v1/users/me", http_model.DeleteAccountRequest{
		Password: "StrongPassword!123",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("delete account failed: status=%d body=%s", w.Code, w.Body.String())
	}

	assertZeroCount := func(name string, model interface{}, query string, args ...interface{}) {
		t.Helper()
		var cnt int64
		if err := db.Model(model).Where(query, args...).Count(&cnt).Error; err != nil {
			t.Fatalf("count %s failed: %v", name, err)
		}
		if cnt != 0 {
			t.Fatalf("expected 0 rows in %s for deleted user, got %d", name, cnt)
		}
	}

	assertZeroCount("users", &http_model.User{}, "id = ?", alice.User.ID)
	assertZeroCount("contacts", &http_model.Contact{}, "user_id = ? OR peer_id = ?", alice.User.ID, alice.User.ID)
	assertZeroCount("friend_requests", &http_model.FriendRequest{}, "from_user_id = ? OR to_user_id = ?", alice.User.ID, alice.User.ID)
	assertZeroCount("device_keys", &crypto_model.DeviceKey{}, "user_id = ?", alice.User.ID)
	assertZeroCount("one_time_prekeys", &crypto_model.OneTimePreKey{}, "user_id = ?", alice.User.ID)
	assertZeroCount("media_objects", &http_model.MediaObject{}, "uploader_id = ?", alice.User.ID)
	assertZeroCount("offline_messages", &webSocket_model.OfflineMessage{}, "sender_id = ? OR receiver_id = ?", alice.User.ID, alice.User.ID)

	if _, _, err := storage.GetObject(context.Background(), mediaKey); err == nil {
		t.Fatalf("expected encrypted media blob %q to be deleted from object storage", mediaKey)
	}
	if _, _, err := storage.GetObject(context.Background(), avatarKey); err == nil {
		t.Fatalf("expected avatar blob %q to be deleted from object storage", avatarKey)
	}
	if len(*disconnectedUsers) != 1 || (*disconnectedUsers)[0] != alice.User.ID {
		t.Fatalf("expected onUserDeleted hook to disconnect user %d, got %+v", alice.User.ID, *disconnectedUsers)
	}

	// Bob himself remains intact
	db.Model(&http_model.User{}).Where("id = ?", bob.User.ID).Count(&userCount)
	if userCount != 1 {
		t.Fatalf("peer bob must remain intact after alice deletes her account")
	}
}

func TestV16Stage3WSIdempotentResendBeforeAndAfterClientAck(t *testing.T) {
	global.Logger = zap.NewNop().Sugar()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite failed: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}, &webSocket_model.OfflineMessage{}); err != nil {
		t.Fatalf("migrate failed: %v", err)
	}

	sink := newStage3SinkRecorder()
	sink.online[1] = true
	sink.online[2] = true

	wsDAO := wsdao.NewGormWSDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	svc := service.NewWebSocketService(wsDAO, sink, contactDAO)
	ctx := context.Background()

	sendPayload := webSocket_model.MsgSendPayload{
		ClientMsgID:  "weak_net_msg_001",
		ToUserID:     2,
		EnvelopeType: webSocket_model.EnvelopeTypeSignal,
		Ciphertext:   "YmFzZTY0LWNpcGhlcnRleHQ=",
	}

	// 1. Initial send persists 1 row and delivers 1 frame to Bob
	svc.HandleMsgSend(ctx, 1, "req-1", sendPayload)

	var offlineCount int64
	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 1 {
		t.Fatalf("expected 1 offline row, got %d", offlineCount)
	}
	if len(sink.frames[2]) != 1 {
		t.Fatalf("expected 1 msg.deliver to Bob, got %d", len(sink.frames[2]))
	}

	var firstDeliver webSocket_model.MsgDeliverPayload
	if err := json.Unmarshal(sink.frames[2][0].Payload, &firstDeliver); err != nil {
		t.Fatalf("unmarshal deliver failed: %v", err)
	}

	// 2. Duplicate resend BEFORE Bob ACKs keeps offline row count == 1 and reuses same ServerMsgID
	svc.HandleMsgSend(ctx, 1, "req-2", sendPayload)
	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 1 {
		t.Fatalf("expected offline row count to remain 1 after pre-ACK resend, got %d", offlineCount)
	}

	// 3. Bob sends client_delivered ACK -> physically deletes offline row
	svc.HandleMsgAck(ctx, 2, webSocket_model.MsgAckPayload{
		ServerMsgID: firstDeliver.ServerMsgID,
		ClientMsgID: firstDeliver.ClientMsgID,
		AckType:     webSocket_model.AckTypeClientDelivered,
	})
	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 0 {
		t.Fatalf("expected 0 offline rows after client_delivered ACK, got %d", offlineCount)
	}
	deliverCountAfterAck := len(sink.frames[2])

	// 4. Late weak-network resend from Alice AFTER Bob already ACKed MUST NOT re-insert or re-deliver to Bob!
	sink.frames[1] = nil
	svc.HandleMsgSend(ctx, 1, "req-3", sendPayload)

	db.Model(&webSocket_model.OfflineMessage{}).Count(&offlineCount)
	if offlineCount != 0 {
		t.Fatalf("expected 0 offline rows after post-ACK duplicate resend, got %d", offlineCount)
	}
	if len(sink.frames[2]) != deliverCountAfterAck {
		t.Fatalf("expected zero duplicate msg.deliver frames to Bob after post-ACK resend")
	}
	if len(sink.frames[1]) != 1 || sink.frames[1][0].Type != webSocket_model.EventMsgAck {
		t.Fatalf("expected immediate msg.ack to Alice on post-ACK duplicate resend, got %+v", sink.frames[1])
	}
	var ackPayload webSocket_model.MsgAckPayload
	if err := json.Unmarshal(sink.frames[1][0].Payload, &ackPayload); err != nil {
		t.Fatalf("unmarshal ack failed: %v", err)
	}
	if ackPayload.AckType != webSocket_model.AckTypeClientDelivered || ackPayload.ServerMsgID != firstDeliver.ServerMsgID {
		t.Fatalf("expected client_delivered ACK with original ServerMsgID %q, got %+v", firstDeliver.ServerMsgID, ackPayload)
	}
}
