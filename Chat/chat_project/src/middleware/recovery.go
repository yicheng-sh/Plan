package middleware

import (
	"net/http"

	"Chat/src/global"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

// RecoveryMiddleware catches panics and logs them with global.Logger.Errorw and recover field.
func RecoveryMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if r := recover(); r != nil {
				if global.Logger != nil {
					global.Logger.Errorw("HTTP 请求发生未捕获异常",
						"module", "middleware",
						"op", "recovery",
						"recover", r,
						"method", c.Request.Method,
						"path", c.Request.URL.Path,
					)
				}
				utils.Fail(c, http.StatusInternalServerError, 50000, "服务器内部错误")
				c.Abort()
			}
		}()
		c.Next()
	}
}
