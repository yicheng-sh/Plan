package main

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"syscall"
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
	"gorm.io/gorm"
)

// Standalone in-memory E2EE server for local Playwright E2E smoke testing without Docker/MySQL/Redis.
func main() {
	if _, err := global.InitLogger("release"); err != nil {
		os.Exit(1)
	}
	defer func() {
		if r := recover(); r != nil && global.Logger != nil {
			global.Logger.Errorw("E2E 测试服务异常",
				"module", "e2e_server",
				"op", "main",
				"recover", r,
			)
		}
		_ = global.Logger.Sync()
	}()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		global.Logger.Errorw("打开内存 SQLite 失败", "module", "e2e_server", "op", "init_db", "err", err)
		os.Exit(1)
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
		global.Logger.Errorw("迁移 E2E 测试表结构失败", "module", "e2e_server", "op", "auto_migrate", "err", err)
		os.Exit(1)
	}

	port := os.Getenv("E2E_BACKEND_PORT")
	if port == "" {
		port = "18090"
	}

	cfg := &config.Config{
		Server: config.ServerConfig{Mode: gin.ReleaseMode},
		JWT: config.JWTConfig{
			Secret:           "e2e-smoke-test-jwt-secret-key-min-32-bytes-long",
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
			LoginMaxAttempts:   500,
			LoginWindowSeconds: 60,
			APIMaxRequests:     5000,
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
	pushDAO := dao.NewGormPushDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)

	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(nil)
	authService := service.NewAuthService(userDAO, jwtManager)
	memStorage := service.NewMemoryObjectStorage()
	userService := service.NewUserService(userDAO, memStorage)
	wsHub := theWebsocket.NewHub(nil)
	userService.SetOnUserDeleted(wsHub.DisconnectUser)
	contactService := service.NewContactService(contactDAO, userDAO, wsHub)
	keyService := service.NewKeyService(keyDAO)
	rtcService := service.NewRTCService(cfg.RTC)
	pushService, _ := service.NewPushService(pushDAO, cfg.Push)
	wsService := service.NewWebSocketService(wsDAO, wsHub, contactDAO)
	wsService.SetWakeupNotifier(pushService)

	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		KeyService:     keyService,
		RTCService:     rtcService,
		PushService:    pushService,
		WSHub:          wsHub,
		WSService:      wsService,
	})
	if err != nil {
		global.Logger.Errorw("初始化 E2E 路由失败", "module", "e2e_server", "op", "setup_router", "err", err)
		os.Exit(1)
	}

	srv := &http.Server{
		Addr:    "127.0.0.1:" + port,
		Handler: engine,
	}

	go func() {
		global.Logger.Infow("E2E 测试后端已启动", "module", "e2e_server", "op", "listen", "addr", srv.Addr)
		_ = srv.ListenAndServe()
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit

	wsHub.CloseAll()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
