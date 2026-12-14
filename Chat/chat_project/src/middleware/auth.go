package middleware

import (
	"net/http"
	"strings"

	"Chat/src/global"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

const (
	ContextUserIDKey   = "user_id"
	ContextUsernameKey = "username"
)

// AuthMiddleware verifies JWT Access Token for routes not listed in jwt.whitelist.
func AuthMiddleware(jwtManager *utils.JWTManager, whitelist []string) gin.HandlerFunc {
	whiteSet := make(map[string]struct{}, len(whitelist))
	for _, p := range whitelist {
		whiteSet[strings.TrimSpace(p)] = struct{}{}
	}

	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if _, allowed := whiteSet[path]; allowed {
			c.Next()
			return
		}

		authHeader := c.GetHeader("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			utils.Fail(c, http.StatusUnauthorized, 40101, "未提供有效的身份认证令牌")
			c.Abort()
			return
		}

		tokenStr := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		claims, err := jwtManager.ParseToken(tokenStr, utils.TokenTypeAccess)
		if err != nil {
			if global.Logger != nil {
				global.Logger.Warnw("JWT 鉴权失败",
					"module", "middleware",
					"op", "auth",
					"err", err,
					"path", path,
				)
			}
			utils.Fail(c, http.StatusUnauthorized, 40102, "身份认证令牌无效或已过期")
			c.Abort()
			return
		}

		c.Set(ContextUserIDKey, claims.UserID)
		c.Set(ContextUsernameKey, claims.Username)
		c.Next()
	}
}

// GetCurrentUserID extracts authenticated user_id from gin.Context.
func GetCurrentUserID(c *gin.Context) (uint64, bool) {
	val, exists := c.Get(ContextUserIDKey)
	if !exists {
		return 0, false
	}
	uid, ok := val.(uint64)
	return uid, ok
}
