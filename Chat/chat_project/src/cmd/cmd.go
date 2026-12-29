package cmd

import (
	"context"
	"errors"
	"fmt"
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

	"github.com/robfig/cron/v3"
)

// Start boots the Chat backend strictly following AGENTS.md startup sequence:
// Logger -> Config -> MySQL -> Redis -> MinIO -> DAO/Service -> Router -> Cron -> HTTP + Graceful Shutdown.
func Start() {
	// 1. Bootstrap logger first (default dev mode until config is loaded)
	if _, err := global.InitLogger("debug"); err != nil {
		os.Exit(1)
	}
	defer func() {
		if r := recover(); r != nil && global.Logger != nil {
			global.Logger.Errorw("服务启动过程发生未捕获异常",
				"module", "cmd",
				"op", "start",
				"recover", r,
			)
		}
		if global.Logger != nil {
			_ = global.Logger.Sync()
		}
	}()

	// 2. Load config.yaml + env overrides
	cfg, err := config.Load(os.Getenv("CHAT_CONFIG_PATH"))
	if err != nil {
		global.Logger.Errorw("加载配置文件失败",
			"module", "cmd",
			"op", "load_config",
			"err", err,
		)
		os.Exit(1)
	}
	global.Config = cfg

	// Re-init logger if running in release mode
	if cfg.Server.Mode == "release" {
		if _, err := global.InitLogger(cfg.Server.Mode); err != nil {
			os.Exit(1)
		}
	}

	// 3. Init MySQL + schema migration
	db, err := global.InitMySQL(cfg.MySQL)
	if err != nil {
		global.Logger.Errorw("初始化 MySQL 连接失败",
			"module", "cmd",
			"op", "init_mysql",
			"err", err,
		)
		os.Exit(1)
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
		global.Logger.Errorw("自动迁移数据库表结构失败",
			"module", "cmd",
			"op", "auto_migrate",
			"err", err,
		)
		os.Exit(1)
	}
	global.Logger.Infow("MySQL 初始化完成",
		"module", "cmd",
		"op", "init_mysql",
		"database", cfg.MySQL.Database,
	)

	// 4. Init Redis
	rdb, err := global.InitRedis(cfg.Redis)
	if err != nil {
		global.Logger.Errorw("初始化 Redis 连接失败",
			"module", "cmd",
			"op", "init_redis",
			"err", err,
			"addr", cfg.Redis.Addr,
		)
		os.Exit(1)
	}
	global.Logger.Infow("Redis 初始化完成",
		"module", "cmd",
		"op", "init_redis",
		"addr", cfg.Redis.Addr,
	)

	// 5. Init MinIO (non-fatal warning in Module 1 if MinIO is warming up, but attempt init per startup sequence)
	if _, err := global.InitMinIO(cfg.MinIO); err != nil {
		global.Logger.Warnw("初始化 MinIO 失败，媒体上传功能将暂不可用",
			"module", "cmd",
			"op", "init_minio",
			"err", err,
			"endpoint", cfg.MinIO.Endpoint,
		)
	} else {
		global.Logger.Infow("MinIO 初始化完成",
			"module", "cmd",
			"op", "init_minio",
			"bucket", cfg.MinIO.Bucket,
		)
	}

	// 6. Inject DAO / Service / Security managers
	userDAO := dao.NewGormUserDAO(db)
	contactDAO := dao.NewGormContactDAO(db)
	keyDAO := dao.NewGormKeyDAO(db)
	mediaDAO := dao.NewGormMediaDAO(db)
	pushDAO := dao.NewGormPushDAO(db)
	wsDAO := wsdao.NewGormWSDAO(db)
	jwtManager := utils.NewJWTManager(cfg.JWT.Secret, cfg.JWT.AccessTTLMinutes, cfg.JWT.RefreshTTLHours)
	rateLimiter := middleware.NewRateLimiter(rdb)
	authService := service.NewAuthService(userDAO, jwtManager)
	mediaStorage := service.NewMinIOObjectStorage(global.MinIO, cfg.MinIO)
	userService := service.NewUserService(userDAO, mediaStorage)
	wsHub := theWebsocket.NewHub(rdb)
	authService.SetOnPasswordChanged(wsHub.DisconnectUser)
	userService.SetOnUserDeleted(wsHub.DisconnectUser)
	contactService := service.NewContactService(contactDAO, userDAO, wsHub)
	keyService := service.NewKeyService(keyDAO)
	mediaService := service.NewMediaService(mediaDAO, contactDAO, mediaStorage, cfg.Media)
	rtcService := service.NewRTCService(cfg.RTC)
	pushService, err := service.NewPushService(pushDAO, cfg.Push)
	if err != nil {
		global.Logger.Errorw("初始化 Web Push 离线唤醒服务失败",
			"module", "cmd",
			"op", "init_push",
			"err", err,
		)
		os.Exit(1)
	}
	wsService := service.NewWebSocketService(wsDAO, wsHub, contactDAO)
	wsService.SetWakeupNotifier(pushService)

	// 7. Setup Gin Router
	engine, err := router.SetupRouter(router.Dependencies{
		Config:         cfg,
		JWTManager:     jwtManager,
		RateLimiter:    rateLimiter,
		AuthService:    authService,
		UserService:    userService,
		ContactService: contactService,
		KeyService:     keyService,
		MediaService:   mediaService,
		RTCService:     rtcService,
		PushService:    pushService,
		WSHub:          wsHub,
		WSService:      wsService,
	})
	if err != nil {
		global.Logger.Errorw("初始化路由失败",
			"module", "cmd",
			"op", "setup_router",
			"err", err,
		)
		os.Exit(1)
	}

	// 8. Start cron scheduler (Module 3: cleanup offline_messages > 30 days)
	scheduler := cron.New()
	if _, err := scheduler.AddFunc("0 3 * * *", func() {
		defer func() {
			if r := recover(); r != nil && global.Logger != nil {
				global.Logger.Errorw("定时清理超期离线密文任务异常",
					"module", "cmd",
					"op", "cron_cleanup_offline",
					"recover", r,
				)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		_, _ = wsService.CleanupExpiredOfflineMessages(ctx, 30)
	}); err != nil {
		global.Logger.Errorw("注册离线密文清理定时任务失败",
			"module", "cmd",
			"op", "start_cron",
			"err", err,
		)
	}
	if _, err := scheduler.AddFunc("0 * * * *", func() {
		defer func() {
			if r := recover(); r != nil && global.Logger != nil {
				global.Logger.Errorw("定时清理过期加密媒体任务异常",
					"module", "cmd",
					"op", "cron_cleanup_media",
					"recover", r,
				)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		_, _ = mediaService.CleanupExpiredMedia(ctx)
	}); err != nil {
		global.Logger.Errorw("注册加密媒体清理定时任务失败",
			"module", "cmd",
			"op", "start_cron",
			"err", err,
		)
	}
	scheduler.Start()
	global.Logger.Infow("定时任务调度器已启动",
		"module", "cmd",
		"op", "start_cron",
	)

	// 9. Start HTTP server with graceful shutdown
	addr := fmt.Sprintf("%s:%d", cfg.Server.Host, cfg.Server.Port)
	srv := &http.Server{
		Addr:         addr,
		Handler:      engine,
		ReadTimeout:  time.Duration(cfg.Server.ReadTimeoutSec) * time.Second,
		WriteTimeout: time.Duration(cfg.Server.WriteTimeoutSec) * time.Second,
	}

	go func() {
		defer func() {
			if r := recover(); r != nil {
				global.Logger.Errorw("HTTP 服务协程异常",
					"module", "cmd",
					"op", "http_serve",
					"recover", r,
				)
			}
		}()
		global.Logger.Infow("Chat HTTP 服务启动监听",
			"module", "cmd",
			"op", "http_serve",
			"addr", addr,
		)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			global.Logger.Errorw("HTTP 服务异常退出",
				"module", "cmd",
				"op", "http_serve",
				"err", err,
			)
		}
	}()

	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	sig := <-quit

	global.Logger.Infow("收到退出信号，开始优雅关闭服务",
		"module", "cmd",
		"op", "shutdown",
		"signal", sig.String(),
	)

	cronCtx := scheduler.Stop()
	<-cronCtx.Done()

	wsHub.CloseAll()

	shutdownCtx, cancel := context.WithTimeout(context.Background(), time.Duration(cfg.Server.ShutdownTimeoutSec)*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		global.Logger.Errorw("HTTP 服务优雅关闭失败",
			"module", "cmd",
			"op", "shutdown",
			"err", err,
		)
	}

	if global.Redis != nil {
		_ = global.Redis.Close()
	}
	if global.DB != nil {
		if sqlDB, err := global.DB.DB(); err == nil {
			_ = sqlDB.Close()
		}
	}

	global.Logger.Infow("Chat 服务已完成优雅关闭",
		"module", "cmd",
		"op", "shutdown",
	)
}
