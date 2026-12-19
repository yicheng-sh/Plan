package http_controller

import (
	"net/http"

	"Chat/src/middleware"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type RTCController struct {
	rtcService *service.RTCService
}

func NewRTCController(rtcService *service.RTCService) *RTCController {
	return &RTCController{rtcService: rtcService}
}

// GetICEServers returns standard WebRTC STUN/TURN servers (with ephemeral TURN credentials when configured).
func (ctl *RTCController) GetICEServers(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	resp := ctl.rtcService.GetICEServers(userID)
	utils.OK(c, resp)
}
