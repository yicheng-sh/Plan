package http

import (
	"Chat/src/api/http_controller"
	"Chat/src/config"
	"Chat/src/middleware"

	"github.com/gin-gonic/gin"
)

type Handlers struct {
	Health  *http_controller.HealthController
	Auth    *http_controller.AuthController
	User    *http_controller.UserController
	Contact *http_controller.ContactController
	Key     *http_controller.KeyController
	Media   *http_controller.MediaController
	RTC     *http_controller.RTCController
	Push    *http_controller.PushController
}

// RegisterRoutes binds HTTP API routes under /api/v1.
func RegisterRoutes(v1 *gin.RouterGroup, h Handlers, limiter *middleware.RateLimiter, rlCfg config.RateLimitConfig) {
	v1.GET("/health", h.Health.Health)

	auth := v1.Group("/auth")
	{
		auth.POST("/register", limiter.LimitByIP("register", rlCfg.LoginMaxAttempts, rlCfg.LoginWindowSeconds), h.Auth.Register)
		auth.POST("/login", limiter.LimitByIP("login", rlCfg.LoginMaxAttempts, rlCfg.LoginWindowSeconds), h.Auth.Login)
		auth.POST("/refresh", h.Auth.Refresh)
		auth.POST("/change-password", h.Auth.ChangePassword)
	}

	users := v1.Group("/users")
	{
		users.GET("/me", h.User.GetMe)
		users.PATCH("/me", h.User.UpdateMe)
		users.PUT("/me", h.User.UpdateMe)
		users.DELETE("/me", h.User.DeleteMe)
		users.POST("/me/avatar", h.User.UploadAvatar)
		users.GET("/avatar/:userId/:filename", h.User.GetAvatar)
		users.GET("/search", h.User.SearchByUsername)
	}

	if h.Contact != nil {
		contacts := v1.Group("/contacts")
		{
			contacts.GET("", h.Contact.List)
			contacts.POST("", h.Contact.Add)
			contacts.POST("/requests", h.Contact.CreateRequest)
			contacts.GET("/requests", h.Contact.ListRequests)
			contacts.POST("/requests/:id/respond", h.Contact.RespondRequest)
			contacts.PATCH("/:peer_id", h.Contact.UpdateStatus)
			contacts.DELETE("/:peer_id", h.Contact.Delete)
		}
	}

	if h.Key != nil {
		keys := v1.Group("/keys")
		{
			keys.PUT("/bundle", h.Key.UploadBundle)
			keys.GET("/bundle/:user_id", h.Key.GetPeerBundle)
			keys.GET("/prekey-count", h.Key.GetPreKeyCount)
		}
	}

	if h.Media != nil {
		media := v1.Group("/media")
		{
			media.POST("/presign-upload", h.Media.PresignUpload)
			media.GET("/presign-download/:object_key", h.Media.PresignDownload)
		}
	}

	if h.RTC != nil {
		rtc := v1.Group("/rtc")
		{
			rtc.GET("/ice-servers", h.RTC.GetICEServers)
		}
	}

	if h.Push != nil {
		push := v1.Group("/push")
		{
			push.GET("/vapid-public-key", h.Push.GetVAPIDPublicKey)
			push.POST("/subscribe", h.Push.Subscribe)
			push.DELETE("/unsubscribe", h.Push.Unsubscribe)
			push.POST("/unsubscribe", h.Push.Unsubscribe)
		}
	}
}
