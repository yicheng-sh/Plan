package test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"mime/multipart"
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

func setupAvatarTestEnv(t *testing.T) (*gin.Engine, *fakeObjectStorage) {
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
	if err := db.AutoMigrate(&http_model.User{}, &http_model.Contact{}); err != nil {
		t.Fatalf("failed to migrate tables: %v", err)
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.TestMode},
		JWT: config.JWTConfig{
			Secret:           "test-jwt-secret-key-for-avatar-v14-stage2-min-32b",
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
	storage := &fakeObjectStorage{}
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	userService := service.NewUserService(userDAO, storage)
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
	return engine, storage
}

func makeSamplePNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for y := 0; y < 8; y++ {
		for x := 0; x < 8; x++ {
			img.Set(x, y, color.RGBA{R: 51, G: 144, B: 236, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png encode failed: %v", err)
	}
	return buf.Bytes()
}

func makeSampleJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatalf("jpeg encode failed: %v", err)
	}
	return buf.Bytes()
}

func makeSampleWebP() []byte {
	// Minimal valid RIFF/WEBP VP8L header bytes (> 12 bytes)
	return []byte{
		'R', 'I', 'F', 'F',
		0x1A, 0x00, 0x00, 0x00,
		'W', 'E', 'B', 'P',
		'V', 'P', '8', 'L',
		0x0D, 0x00, 0x00, 0x00,
		0x2F, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
	}
}

func doMultipartAvatarUpload(t *testing.T, r *gin.Engine, token string, filename string, payload []byte) (*httptest.ResponseRecorder, apiEnvelope) {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("CreateFormFile failed: %v", err)
	}
	if _, err := part.Write(payload); err != nil {
		t.Fatalf("part.Write failed: %v", err)
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("writer.Close failed: %v", err)
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/users/me/avatar", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	var env apiEnvelope
	_ = json.Unmarshal(w.Body.Bytes(), &env)
	return w, env
}

func TestAvatarUploadServeAndReplaceCleanup(t *testing.T) {
	r, storage := setupAvatarTestEnv(t)
	alice := registerTestUser(t, r, "alice_av1", "Alice")

	// 1. Upload PNG avatar
	pngBytes := makeSamplePNG(t)
	w, env := doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "avatar.png", pngBytes)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 for valid png upload, got %d (%s)", w.Code, w.Body.String())
	}
	var profile1 http_model.UserProfile
	if err := json.Unmarshal(env.Data, &profile1); err != nil {
		t.Fatalf("unmarshal profile failed: %v", err)
	}
	expectedPrefix := fmt.Sprintf("/api/v1/users/avatar/%d/", alice.User.ID)
	if !strings.HasPrefix(profile1.AvatarURL, expectedPrefix) || !strings.HasSuffix(profile1.AvatarURL, ".png") {
		t.Fatalf("unexpected avatar_url: %s", profile1.AvatarURL)
	}

	// 2. Public GET without Authorization header (simulating <img> tag)
	getReq := httptest.NewRequest(http.MethodGet, profile1.AvatarURL, nil)
	getW := httptest.NewRecorder()
	r.ServeHTTP(getW, getReq)
	if getW.Code != http.StatusOK {
		t.Fatalf("expected 200 for public avatar get, got %d (%s)", getW.Code, getW.Body.String())
	}
	if ct := getW.Header().Get("Content-Type"); ct != "image/png" {
		t.Fatalf("expected Content-Type image/png, got %q", ct)
	}
	if nosniff := getW.Header().Get("X-Content-Type-Options"); nosniff != "nosniff" {
		t.Fatalf("expected X-Content-Type-Options nosniff, got %q", nosniff)
	}
	if cc := getW.Header().Get("Cache-Control"); !strings.Contains(cc, "max-age=86400") {
		t.Fatalf("expected Cache-Control with max-age=86400, got %q", cc)
	}
	if !bytes.Equal(getW.Body.Bytes(), pngBytes) {
		t.Fatalf("served avatar bytes mismatch")
	}

	// 3. Upload WebP avatar and verify old PNG is asynchronously cleaned up
	webpBytes := makeSampleWebP()
	w2, env2 := doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "avatar.webp", webpBytes)
	if w2.Code != http.StatusOK {
		t.Fatalf("expected 200 for webp upload, got %d (%s)", w2.Code, w2.Body.String())
	}
	var profile2 http_model.UserProfile
	_ = json.Unmarshal(env2.Data, &profile2)
	if !strings.HasSuffix(profile2.AvatarURL, ".webp") {
		t.Fatalf("expected .webp avatar_url, got %s", profile2.AvatarURL)
	}

	getW2 := httptest.NewRecorder()
	r.ServeHTTP(getW2, httptest.NewRequest(http.MethodGet, profile2.AvatarURL, nil))
	if getW2.Code != http.StatusOK || getW2.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("expected 200 image/webp, got %d %q", getW2.Code, getW2.Header().Get("Content-Type"))
	}

	// Wait briefly for async old-avatar cleanup goroutine
	oldFilename := strings.TrimPrefix(profile1.AvatarURL, expectedPrefix)
	expectedRemovedKey := fmt.Sprintf("avatars/%d/%s", alice.User.ID, oldFilename)
	cleaned := false
	for i := 0; i < 40; i++ {
		storage.mu.Lock()
		for _, k := range storage.removed {
			if k == expectedRemovedKey {
				cleaned = true
				break
			}
		}
		storage.mu.Unlock()
		if cleaned {
			break
		}
		time.Sleep(15 * time.Millisecond)
	}
	if !cleaned {
		t.Fatalf("expected old avatar object %s to be removed asynchronously", expectedRemovedKey)
	}

	// 4. Upload JPEG avatar
	jpegBytes := makeSampleJPEG(t)
	w3, env3 := doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "avatar.jpg", jpegBytes)
	if w3.Code != http.StatusOK {
		t.Fatalf("expected 200 for jpeg upload, got %d (%s)", w3.Code, w3.Body.String())
	}
	var profile3 http_model.UserProfile
	_ = json.Unmarshal(env3.Data, &profile3)
	if !strings.HasSuffix(profile3.AvatarURL, ".jpg") {
		t.Fatalf("expected .jpg avatar_url, got %s", profile3.AvatarURL)
	}

	// 5. Non-existent avatar returns 404
	missingW := httptest.NewRecorder()
	r.ServeHTTP(missingW, httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/v1/users/avatar/%d/abcdef1234567890.png", alice.User.ID), nil))
	if missingW.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing avatar, got %d", missingW.Code)
	}
}

func TestAvatarUploadRejectsOversizedAndSpoofedMIME(t *testing.T) {
	r, _ := setupAvatarTestEnv(t)
	alice := registerTestUser(t, r, "alice_av2", "Alice")

	// Unauthenticated upload rejected with 401
	w, _ := doMultipartAvatarUpload(t, r, "", "a.png", makeSamplePNG(t))
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated upload, got %d", w.Code)
	}

	// Empty file rejected with 400
	w, _ = doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "empty.png", []byte{})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty file, got %d", w.Code)
	}

	// > 2MB payload rejected with 400
	oversized := make([]byte, service.MaxAvatarSizeBytes+1024)
	copy(oversized, makeSamplePNG(t))
	w, _ = doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "huge.png", oversized)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for oversized >2MB upload, got %d (%s)", w.Code, w.Body.String())
	}

	// Spoofed .png containing HTML/XSS rejected with 400
	htmlPayload := []byte("<html><body><script>alert(1)</script></body></html>")
	w, _ = doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "spoofed.png", htmlPayload)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for spoofed HTML-as-PNG upload, got %d (%s)", w.Code, w.Body.String())
	}

	// SVG rejected with 400
	svgPayload := []byte(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`)
	w, _ = doMultipartAvatarUpload(t, r, alice.Tokens.AccessToken, "icon.svg", svgPayload)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for SVG upload, got %d", w.Code)
	}
}

func TestAvatarGetRejectsPathTraversalAndBadParams(t *testing.T) {
	r, _ := setupAvatarTestEnv(t)

	badPaths := []string{
		"/api/v1/users/avatar/0/abcdef1234567890.png",
		"/api/v1/users/avatar/notanumber/abcdef1234567890.png",
		"/api/v1/users/avatar/1/evil.svg",
		"/api/v1/users/avatar/1/short.png",
		"/api/v1/users/avatar/1/bad..name.png",
		"/api/v1/users/avatar/1/..%2F..%2Fetc%2Fpasswd",
	}

	for _, p := range badPaths {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, p, nil))
		if w.Code != http.StatusBadRequest && w.Code != http.StatusNotFound && w.Code != http.StatusUnauthorized {
			t.Fatalf("path %q: expected 400/404/401, got %d (%s)", p, w.Code, w.Body.String())
		}
		if w.Code == http.StatusOK {
			t.Fatalf("path %q must never return 200", p)
		}
	}
}

func TestUpdateMeAvatarURLProtocolWhitelist(t *testing.T) {
	r, _ := setupAvatarTestEnv(t)
	alice := registerTestUser(t, r, "alice_av3", "Alice")

	illegalURLs := []string{
		"javascript:alert(1)",
		"JAVASCRIPT:alert(1)",
		"data:image/svg+xml;base64,PHN2Zy8+",
		"vbscript:msgbox(1)",
		"file:///etc/passwd",
		"/etc/passwd",
		"/api/v1/users/avatar/../../etc/passwd",
		"/api/v1/users/avatar/1/evil.svg",
		"//evil.example.com/x.png",
	}
	for _, raw := range illegalURLs {
		w, _ := doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]string{
			"avatar_url": raw,
		}, alice.Tokens.AccessToken)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("PATCH avatar_url=%q expected 400, got %d (%s)", raw, w.Code, w.Body.String())
		}
		wPut, _ := doJSONRequest(t, r, http.MethodPut, "/api/v1/users/me", map[string]string{
			"avatar_url": raw,
		}, alice.Tokens.AccessToken)
		if wPut.Code != http.StatusBadRequest {
			t.Fatalf("PUT avatar_url=%q expected 400, got %d (%s)", raw, wPut.Code, wPut.Body.String())
		}
	}

	validURLs := []string{
		"https://cdn.example.com/avatars/alice.png",
		"http://localhost:8090/avatars/alice.jpg",
		fmt.Sprintf("/api/v1/users/avatar/%d/abcdef1234567890.webp", alice.User.ID),
		"",
	}
	for _, raw := range validURLs {
		w, env := doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]string{
			"avatar_url": raw,
		}, alice.Tokens.AccessToken)
		if w.Code != http.StatusOK {
			t.Fatalf("PATCH avatar_url=%q expected 200, got %d (%s)", raw, w.Code, w.Body.String())
		}
		var profile http_model.UserProfile
		_ = json.Unmarshal(env.Data, &profile)
		if profile.AvatarURL != raw {
			t.Fatalf("expected persisted avatar_url=%q, got %q", raw, profile.AvatarURL)
		}
	}
}
