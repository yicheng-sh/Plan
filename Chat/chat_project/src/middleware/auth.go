package middleware

import (
	"context"
	"net/http"
	"strings"

	"Chat/src/global"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

const (
	ContextUserIDKey       = "user_id"
	ContextUsernameKey     = "username"
	ContextTokenVersionKey = "token_version"
)

// AccessTokenStateValidator verifies live account existence and token_version against DB state.
type AccessTokenStateValidator interface {
	ValidateAccessTokenState(ctx context.Context, userID uint64, tokenVersion uint64) bool
}

// AuthMiddleware verifies JWT Access Token for routes not listed in jwt.whitelist.
func AuthMiddleware(jwtManager *utils.JWTManager, whitelist []string, validators ...AccessTokenStateValidator) gin.HandlerFunc {
	var stateValidator AccessTokenStateValidator
	if len(validators) > 0 {
		stateValidator = validators[0]
	}

	whiteSet := make(map[string]struct{}, len(whitelist))
	var whitePrefixes []string
	for _, p := range whitelist {
		trimmed := strings.TrimSpace(p)
		if trimmed == "" {
			continue
		}
		if strings.HasSuffix(trimmed, "/") {
			whitePrefixes = append(whitePrefixes, trimmed)
		} else {
			whiteSet[trimmed] = struct{}{}
		}
	}

	return func(c *gin.Context) {
		path := c.Request.URL.Path
		if _, allowed := whiteSet[path]; allowed {
			c.Next()
			return
		}
		// Public avatar read endpoint (<img> tags cannot attach Authorization header).
		if (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead) &&
			strings.HasPrefix(path, "/api/v1/users/avatar/") &&
			!strings.Contains(path, "..") {
			c.Next()
			return
		}
		for _, prefix := range whitePrefixes {
			if strings.HasPrefix(path, prefix) && !strings.Contains(path, "..") {
				c.Next()
				return
			}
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

		if stateValidator != nil && !stateValidator.ValidateAccessTokenState(c.Request.Context(), claims.UserID, claims.EffectiveTokenVersion()) {
			if global.Logger != nil {
				global.Logger.Warnw("JWT 鉴权被吊销：账号已注销或密码已变更",
					"module", "middleware",
					"op", "auth_revoked",
					"user_id", claims.UserID,
					"path", path,
				)
			}
			utils.Fail(c, http.StatusUnauthorized, 40102, "身份认证令牌已失效，请重新登录")
			c.Abort()
			return
		}

		c.Set(ContextUserIDKey, claims.UserID)
		c.Set(ContextUsernameKey, claims.Username)
		c.Set(ContextTokenVersionKey, claims.EffectiveTokenVersion())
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
