package theWebsocket

import (
	"context"
	"net/http"
	"strings"

	"Chat/src/api/websocket_controller"
	"Chat/src/global"
	"Chat/src/middleware"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
)

type WSHandler struct {
	hub            *Hub
	controller     *websocket_controller.WSController
	jwtManager     *utils.JWTManager
	stateValidator middleware.AccessTokenStateValidator
	upgrader       websocket.Upgrader
}

func NewWSHandler(
	hub *Hub,
	controller *websocket_controller.WSController,
	jwtManager *utils.JWTManager,
	validators ...middleware.AccessTokenStateValidator,
) *WSHandler {
	var validator middleware.AccessTokenStateValidator
	if len(validators) > 0 {
		validator = validators[0]
	}
	return &WSHandler{
		hub:            hub,
		controller:     controller,
		jwtManager:     jwtManager,
		stateValidator: validator,
		upgrader: websocket.Upgrader{
			ReadBufferSize:  4096,
			WriteBufferSize: 4096,
			CheckOrigin: func(r *http.Request) bool {
				// Clients may connect from self-hosted custom Server URL origins; auth is strictly enforced via JWT.
				return true
			},
		},
	}
}

// ServeWS authenticates `/ws?token=<JWT>` and upgrades the connection to WebSocket.
func (h *WSHandler) ServeWS(c *gin.Context) {
	token := strings.TrimSpace(c.Query("token"))
	if token == "" {
		authHeader := c.GetHeader("Authorization")
		if strings.HasPrefix(authHeader, "Bearer ") {
			token = strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
		}
	}
	if token == "" {
		utils.Fail(c, http.StatusUnauthorized, 40101, "缺少 WebSocket 认证令牌")
		return
	}

	claims, err := h.jwtManager.ParseToken(token, utils.TokenTypeAccess)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Warnw("WebSocket JWT 鉴权失败",
				"module", "ws_router",
				"op", "serve_ws",
				"err", err,
			)
		}
		utils.Fail(c, http.StatusUnauthorized, 40102, "WebSocket 认证令牌无效或已过期")
		return
	}

	if h.stateValidator != nil && !h.stateValidator.ValidateAccessTokenState(c.Request.Context(), claims.UserID, claims.EffectiveTokenVersion()) {
		if global.Logger != nil {
			global.Logger.Warnw("WebSocket JWT 已被吊销：账号已注销或密码已变更",
				"module", "ws_router",
				"op", "serve_ws_revoked",
				"user_id", claims.UserID,
			)
		}
		utils.Fail(c, http.StatusUnauthorized, 40102, "WebSocket 认证令牌已失效，请重新登录")
		return
	}

	conn, err := h.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("升级 WebSocket 连接失败",
				"module", "ws_router",
				"op", "upgrade",
				"err", err,
				"user_id", claims.UserID,
			)
		}
		return
	}

	client := NewClient(claims.UserID, h.hub, h.controller, conn)
	h.hub.Register(client)

	if global.Logger != nil {
		global.Logger.Infow("WebSocket 客户端已建立连接",
			"module", "ws_router",
			"op", "connect",
			"user_id", claims.UserID,
		)
	}

	go client.WritePump()
	go func() {
		defer func() {
			if r := recover(); r != nil && global.Logger != nil {
				global.Logger.Errorw("WebSocket 上线补偿协程异常",
					"module", "ws_router",
					"op", "on_connect",
					"recover", r,
					"user_id", claims.UserID,
				)
			}
		}()
		h.controller.OnConnect(context.Background(), claims.UserID)
	}()

	client.ReadPump()
}
