package router

import (
	"Chat/src/api/http_controller"
	"Chat/src/api/websocket_controller"
	"Chat/src/config"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/pkg/metrics"
	httprouter "Chat/src/router/http"
	"Chat/src/router/theWebsocket"
	"Chat/src/service"
	"Chat/src/theValidator"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type Dependencies struct {
	Config         *config.Config
	JWTManager     *utils.JWTManager
	RateLimiter    *middleware.RateLimiter
	AuthService    *service.AuthService
	UserService    *service.UserService
	ContactService *service.ContactService
	KeyService     *service.KeyService
	MediaService   *service.MediaService
	RTCService     *service.RTCService
	PushService    *service.PushService
	WSHub          *theWebsocket.Hub
	WSService      *service.WebSocketService
}

// SetupRouter initializes Gin engine, middlewares, metrics, HTTP routes, and custom validators.
func SetupRouter(deps Dependencies) (*gin.Engine, error) {
	if deps.Config.Server.Mode != "" {
		gin.SetMode(deps.Config.Server.Mode)
	}

	r := gin.New()
	r.Use(middleware.RecoveryMiddleware())
	r.Use(middleware.CORSMiddleware(deps.Config.CORS.AllowOrigins))
	r.Use(metrics.PrometheusMiddleware())

	// Prometheus metrics endpoint (also whitelisted)
	r.GET("/metrics", metrics.Handler())

	var tokenValidator middleware.AccessTokenStateValidator
	if deps.AuthService != nil {
		tokenValidator = deps.AuthService
	}

	// WebSocket gateway endpoint (/ws?token=<JWT>)
	if deps.WSHub != nil && deps.WSService != nil {
		wsCtl := websocket_controller.NewWSController(deps.WSService)
		wsHandler := theWebsocket.NewWSHandler(deps.WSHub, wsCtl, deps.JWTManager, tokenValidator)
		r.GET("/ws", wsHandler.ServeWS)
	}

	// API v1 group protected by global rate limiter + JWT whitelist middleware
	v1 := r.Group("/api/v1")
	v1.Use(deps.RateLimiter.LimitByIP("api", deps.Config.RateLimit.APIMaxRequests, deps.Config.RateLimit.APIWindowSeconds))
	v1.Use(middleware.AuthMiddleware(deps.JWTManager, deps.Config.JWT.Whitelist, tokenValidator))

	handlers := httprouter.Handlers{
		Health: http_controller.NewHealthController(),
		Auth:   http_controller.NewAuthController(deps.AuthService),
		User:   http_controller.NewUserController(deps.UserService),
	}
	if deps.ContactService != nil {
		handlers.Contact = http_controller.NewContactController(deps.ContactService)
	}
	if deps.KeyService != nil {
		handlers.Key = http_controller.NewKeyController(deps.KeyService)
	}
	if deps.MediaService != nil {
		handlers.Media = http_controller.NewMediaController(deps.MediaService)
	}
	if deps.RTCService != nil {
		handlers.RTC = http_controller.NewRTCController(deps.RTCService)
	}
	if deps.PushService != nil {
		handlers.Push = http_controller.NewPushController(deps.PushService)
	}
	httprouter.RegisterRoutes(v1, handlers, deps.RateLimiter, deps.Config.RateLimit)

	// Register custom validators at the end of SetupRouter per AGENTS.md
	if err := theValidator.RegisterCustomValidators(); err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("注册自定义参数校验器失败",
				"module", "router",
				"op", "setup_router",
				"err", err,
			)
		}
		return nil, err
	}

	return r, nil
}
