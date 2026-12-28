package http_controller

import (
	"errors"
	"net/http"

	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type PushController struct {
	pushService *service.PushService
}

func NewPushController(pushService *service.PushService) *PushController {
	return &PushController{pushService: pushService}
}

func (ctl *PushController) GetVAPIDPublicKey(c *gin.Context) {
	if _, ok := middleware.GetCurrentUserID(c); !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}
	utils.OK(c, ctl.pushService.GetVAPIDPublicKey())
}

func (ctl *PushController) Subscribe(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.SubscribePushRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40040, "Web Push 订阅参数不合法")
		return
	}

	if err := ctl.pushService.Subscribe(c.Request.Context(), userID, req, c.Request.UserAgent()); err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidPushEndpoint):
			utils.Fail(c, http.StatusBadRequest, 40041, err.Error())
		case errors.Is(err, service.ErrPushDisabled):
			utils.Fail(c, http.StatusServiceUnavailable, 50340, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50040, "登记离线唤醒订阅失败")
		}
		return
	}

	utils.OK(c, gin.H{"subscribed": true})
}

func (ctl *PushController) Unsubscribe(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.UnsubscribePushRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40042, "缺少需要取消的订阅端点")
		return
	}

	if err := ctl.pushService.Unsubscribe(c.Request.Context(), userID, req.Endpoint); err != nil {
		if errors.Is(err, service.ErrInvalidPushEndpoint) {
			utils.Fail(c, http.StatusBadRequest, 40042, err.Error())
			return
		}
		utils.Fail(c, http.StatusInternalServerError, 50041, "取消离线唤醒订阅失败")
		return
	}

	utils.OK(c, gin.H{"unsubscribed": true})
}
