package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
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

type fakeObjectStorage struct {
	mu      sync.Mutex
	removed []string
}

func (f *fakeObjectStorage) PresignPutObject(_ context.Context, objectKey string, _ time.Duration) (string, error) {
	return "https://minio.local/chat-media/" + objectKey + "?op=put&sig=test", nil
}

func (f *fakeObjectStorage) PresignGetObject(_ context.Context, objectKey string, _ time.Duration) (string, error) {
	return "https://minio.local/chat-media/" + objectKey + "?op=get&sig=test", nil
}

func (f *fakeObjectStorage) RemoveObject(_ context.Context, objectKey string) error {
	f.mu.Lock()
	f.removed = append(f.removed, objectKey)
	f.mu.Unlock()
	return nil
}

func setupModule6TestEnv(t *testing.T) (*gin.Engine, *gorm.DB, *service.MediaService, *fakeObjectStorage) {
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
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}, &http_model.MediaObject{}); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-module6-at-least-32-bytes",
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
	mediaDAO := dao.NewGormMediaDAO(db)
	storage := &fakeObjectStorage{}
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO)
	contactService := service.NewContactService(contactDAO, userDAO)
	mediaService := service.NewMediaService(mediaDAO, contactDAO, storage, cfg.Media)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		MediaService:   mediaService,
	})
	if err != nil {
		t.Fatalf("SetupRouter failed: %v", err)
	}
	return engine, db, mediaService, storage
}

func TestMediaPresignUploadDownloadAndLimit(t *testing.T) {
	r, _, _, _ := setupModule6TestEnv(t)
	alice := registerTestUser(t, r, "alice_m6", "Alice")
	bob := registerTestUser(t, r, "bob_m6", "Bob")
	carol := registerTestUser(t, r, "carol_m6", "Carol")

	// Reject 0 bytes
	w, _ := doJSONRequest(t, r, http.MethodPost, "/api/v1/media/presign-upload", map[string]uint64{
		"size_bytes": 0,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for 0 size_bytes, got %d", w.Code)
	}

	// Reject > 50MB
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/media/presign-upload", map[string]uint64{
		"size_bytes": 50*1024*1024 + 1,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for > 50MB upload, got %d", w.Code)
	}

	// Valid upload presign (1 MB) by Alice
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/media/presign-upload", map[string]uint64{
		"size_bytes": 1024 * 1024,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid presign upload, got %d (%s)", w.Code, w.Body.String())
	}
	var upResp http_model.PresignUploadResponse
	if err := json.Unmarshal(env.Data, &upResp); err != nil {
		t.Fatalf("unmarshal presign upload failed: %v", err)
	}
	if !strings.HasSuffix(upResp.ObjectKey, ".enc") || !strings.Contains(upResp.UploadURL, upResp.ObjectKey) {
		t.Fatalf("unexpected presign upload response: %+v", upResp)
	}

	// Uploader Alice can download her own encrypted media
	w, _ = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/media/presign-download/%s", upResp.ObjectKey), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for uploader own download, got %d (%s)", w.Code, w.Body.String())
	}

	// Non-contact Carol is rejected with 403 Forbidden (IDOR protection)
	w, _ = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/media/presign-download/%s", upResp.ObjectKey), nil, carol.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-contact download, got %d (%s)", w.Code, w.Body.String())
	}

	// Alice adds Bob as a normal contact -> Bob can download Alice's encrypted media
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]uint64{
		"peer_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusCreated && w.Code != http.StatusOK {
		t.Fatalf("failed to add bob contact: %d (%s)", w.Code, w.Body.String())
	}

	w, env = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/media/presign-download/%s", upResp.ObjectKey), nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for contact presign download, got %d (%s)", w.Code, w.Body.String())
	}
	var dlResp http_model.PresignDownloadResponse
	_ = json.Unmarshal(env.Data, &dlResp)
	if dlResp.ObjectKey != upResp.ObjectKey || dlResp.SizeBytes != 1024*1024 || !strings.Contains(dlResp.DownloadURL, "op=get") {
		t.Fatalf("unexpected presign download response: %+v", dlResp)
	}

	// Alice blocks Bob -> Bob is now rejected with 403 Forbidden
	w, _ = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", bob.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to block bob: %d (%s)", w.Code, w.Body.String())
	}
	w, _ = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/media/presign-download/%s", upResp.ObjectKey), nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for blocked contact download, got %d (%s)", w.Code, w.Body.String())
	}

	// Unknown object key returns 404
	w, _ = doJSONRequest(t, r, http.MethodGet, "/api/v1/media/presign-download/nonexistent-object-key.enc", nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for unknown object_key, got %d", w.Code)
	}
}

func TestMediaExpiredCleanupRemovesMinIOAndDBRecord(t *testing.T) {
	_, db, mediaService, storage := setupModule6TestEnv(t)

	expiredObj := http_model.MediaObject{
		ObjectKey:  "expired-blob-1111.enc",
		UploaderID: 1,
		SizeBytes:  2048,
		ExpiresAt:  time.Now().Add(-2 * time.Hour),
		CreatedAt:  time.Now().Add(-8 * 24 * time.Hour),
	}
	activeObj := http_model.MediaObject{
		ObjectKey:  "active-blob-2222.enc",
		UploaderID: 1,
		SizeBytes:  4096,
		ExpiresAt:  time.Now().Add(5 * 24 * time.Hour),
		CreatedAt:  time.Now(),
	}
	if err := db.Create(&expiredObj).Error; err != nil {
		t.Fatalf("insert expired media failed: %v", err)
	}
	if err := db.Create(&activeObj).Error; err != nil {
		t.Fatalf("insert active media failed: %v", err)
	}

	deleted, err := mediaService.CleanupExpiredMedia(context.Background())
	if err != nil {
		t.Fatalf("CleanupExpiredMedia failed: %v", err)
	}
	if deleted != 1 {
		t.Fatalf("expected 1 expired media deleted, got %d", deleted)
	}
	if len(storage.removed) != 1 || storage.removed[0] != "expired-blob-1111.enc" {
		t.Fatalf("expected expired object removed from MinIO storage, got %+v", storage.removed)
	}

	var remaining int64
	db.Model(&http_model.MediaObject{}).Count(&remaining)
	if remaining != 1 {
		t.Fatalf("expected 1 active media object remaining in DB, got %d", remaining)
	}
}
