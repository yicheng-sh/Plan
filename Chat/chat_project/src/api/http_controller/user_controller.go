package http_controller

import (
	"errors"
	"net/http"

	"Chat/src/dao"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type UserController struct {
	userService *service.UserService
}

func NewUserController(userService *service.UserService) *UserController {
	return &UserController{userService: userService}
}

func (ctl *UserController) GetMe(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	profile, err := ctl.userService.GetMe(c.Request.Context(), userID)
	if err != nil {
		if errors.Is(err, dao.ErrUserNotFound) {
			utils.Fail(c, http.StatusNotFound, 40401, "用户不存在")
			return
		}
		utils.Fail(c, http.StatusInternalServerError, 50005, "获取用户信息失败")
		return
	}

	utils.OK(c, profile)
}

func (ctl *UserController) UpdateMe(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.UpdateProfileRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40006, "资料参数不合法：昵称 1-64 字，简介不超过 120 字")
		return
	}

	profile, err := ctl.userService.UpdateMe(c.Request.Context(), userID, req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrNicknameInvalid), errors.Is(err, service.ErrBioTooLong):
			utils.Fail(c, http.StatusBadRequest, 40006, err.Error())
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40401, "用户不存在")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50006, "更新个人资料失败")
		}
		return
	}

	utils.OK(c, profile)
}

func (ctl *UserController) SearchByUsername(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	username := c.Query("username")
	summary, err := ctl.userService.SearchByExactUsername(c.Request.Context(), userID, username)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidUsername):
			utils.Fail(c, http.StatusBadRequest, 40007, "请输入完整的精确用户名（3-32 位字母、数字或下划线）")
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40402, "未找到该用户")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50007, "搜索用户失败")
		}
		return
	}

	utils.OK(c, summary)
}
