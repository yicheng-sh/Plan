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

type AuthController struct {
	authService *service.AuthService
}

func NewAuthController(authService *service.AuthService) *AuthController {
	return &AuthController{authService: authService}
}

func (ctl *AuthController) Register(c *gin.Context) {
	var req http_model.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40001, "注册参数不合法：用户名需为 3-32 位字母/数字/下划线，密码至少 8 位")
		return
	}

	resp, err := ctl.authService.Register(c.Request.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidUsername), errors.Is(err, service.ErrWeakPassword):
			utils.Fail(c, http.StatusBadRequest, 40001, err.Error())
		case errors.Is(err, service.ErrUsernameTaken):
			utils.Fail(c, http.StatusConflict, 40901, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50001, "注册失败，请稍后重试")
		}
		return
	}

	utils.Created(c, resp)
}

func (ctl *AuthController) Login(c *gin.Context) {
	var req http_model.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40002, "请输入有效的用户名和密码")
		return
	}

	resp, err := ctl.authService.Login(c.Request.Context(), req)
	if err != nil {
		if errors.Is(err, service.ErrInvalidCredentials) {
			utils.Fail(c, http.StatusUnauthorized, 40103, err.Error())
			return
		}
		utils.Fail(c, http.StatusInternalServerError, 50002, "登录失败，请稍后重试")
		return
	}

	utils.OK(c, resp)
}

func (ctl *AuthController) Refresh(c *gin.Context) {
	var req http_model.RefreshTokenRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40003, "缺少刷新令牌")
		return
	}

	tokens, err := ctl.authService.Refresh(c.Request.Context(), req)
	if err != nil {
		if errors.Is(err, service.ErrInvalidRefreshToken) {
			utils.Fail(c, http.StatusUnauthorized, 40104, err.Error())
			return
		}
		utils.Fail(c, http.StatusInternalServerError, 50003, "刷新令牌失败")
		return
	}

	utils.OK(c, tokens)
}

func (ctl *AuthController) ChangePassword(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40004, "密码参数不合法，新密码至少 8 位")
		return
	}

	tokens, err := ctl.authService.ChangePassword(c.Request.Context(), userID, req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrWeakPassword), errors.Is(err, service.ErrSamePassword):
			utils.Fail(c, http.StatusBadRequest, 40004, err.Error())
		case errors.Is(err, service.ErrOldPasswordMismatch):
			utils.Fail(c, http.StatusBadRequest, 40005, err.Error())
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40401, "用户不存在")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50004, "修改密码失败")
		}
		return
	}

	resp := gin.H{"updated": true}
	if tokens != nil {
		resp["tokens"] = tokens
	}
	utils.OK(c, resp)
}
