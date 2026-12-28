package http_controller

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"Chat/src/dao"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

const avatarMultipartOverheadBytes = 64 * 1024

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
		case errors.Is(err, service.ErrNicknameInvalid),
			errors.Is(err, service.ErrBioTooLong),
			errors.Is(err, service.ErrInvalidAvatarURL):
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

func (ctl *UserController) UploadAvatar(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.MaxAvatarSizeBytes+avatarMultipartOverheadBytes)

	fileHeader, err := c.FormFile("file")
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			utils.Fail(c, http.StatusBadRequest, 40008, service.ErrAvatarTooLarge.Error())
			return
		}
		utils.Fail(c, http.StatusBadRequest, 40008, "请上传头像图片文件（字段名 file）")
		return
	}
	if fileHeader.Size > service.MaxAvatarSizeBytes {
		utils.Fail(c, http.StatusBadRequest, 40008, service.ErrAvatarTooLarge.Error())
		return
	}

	f, err := fileHeader.Open()
	if err != nil {
		utils.Fail(c, http.StatusBadRequest, 40008, "读取上传文件失败")
		return
	}
	defer func() {
		_ = f.Close()
	}()

	data, err := io.ReadAll(io.LimitReader(f, service.MaxAvatarSizeBytes+1))
	if err != nil {
		utils.Fail(c, http.StatusBadRequest, 40008, "读取上传文件内容失败")
		return
	}

	profile, err := ctl.userService.UploadAvatar(c.Request.Context(), userID, data)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrAvatarEmpty),
			errors.Is(err, service.ErrAvatarTooLarge),
			errors.Is(err, service.ErrAvatarUnsupportedType):
			utils.Fail(c, http.StatusBadRequest, 40008, err.Error())
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40401, "用户不存在")
		case errors.Is(err, service.ErrMediaStorageUnavailable):
			utils.Fail(c, http.StatusServiceUnavailable, 50301, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50008, "头像上传失败")
		}
		return
	}

	utils.OK(c, profile)
}

func (ctl *UserController) GetAvatar(c *gin.Context) {
	userID, err := strconv.ParseUint(c.Param("userId"), 10, 64)
	if err != nil || userID == 0 {
		utils.Fail(c, http.StatusBadRequest, 40009, service.ErrInvalidAvatarParams.Error())
		return
	}
	filename := c.Param("filename")

	data, contentType, err := ctl.userService.GetAvatar(c.Request.Context(), userID, filename)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidAvatarParams):
			utils.Fail(c, http.StatusBadRequest, 40009, err.Error())
		case errors.Is(err, service.ErrAvatarNotFound):
			utils.Fail(c, http.StatusNotFound, 40409, err.Error())
		case errors.Is(err, service.ErrMediaStorageUnavailable):
			utils.Fail(c, http.StatusServiceUnavailable, 50301, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50009, "读取头像失败")
		}
		return
	}

	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "public, max-age=86400")
	c.Data(http.StatusOK, contentType, data)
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

func (ctl *UserController) DeleteMe(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.DeleteAccountRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40010, "请输入当前登录密码以确认注销账号")
		return
	}

	if err := ctl.userService.DeleteAccount(c.Request.Context(), userID, req.Password); err != nil {
		switch {
		case errors.Is(err, service.ErrAccountPasswordMismatch):
			utils.Fail(c, http.StatusBadRequest, 40011, err.Error())
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40401, "用户不存在")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50010, "注销账号失败，请稍后重试")
		}
		return
	}

	utils.OK(c, gin.H{"deleted": true})
}
