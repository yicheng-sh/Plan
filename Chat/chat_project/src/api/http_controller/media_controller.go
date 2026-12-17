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

type MediaController struct {
	mediaService *service.MediaService
}

func NewMediaController(mediaService *service.MediaService) *MediaController {
	return &MediaController{mediaService: mediaService}
}

func (ctl *MediaController) PresignUpload(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.PresignUploadRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40040, "请提供有效的文件字节大小（必须大于 0）")
		return
	}

	resp, err := ctl.mediaService.PresignUpload(c.Request.Context(), userID, req.SizeBytes)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrMediaInvalidSize), errors.Is(err, service.ErrMediaFileTooLarge):
			utils.Fail(c, http.StatusBadRequest, 40041, err.Error())
		case errors.Is(err, service.ErrMediaStorageUnavailable):
			utils.Fail(c, http.StatusServiceUnavailable, 50340, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50040, "生成上传地址失败")
		}
		return
	}

	utils.OK(c, resp)
}

func (ctl *MediaController) PresignDownload(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	objectKey := c.Param("object_key")
	resp, err := ctl.mediaService.PresignDownload(c.Request.Context(), userID, objectKey)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrMediaInvalidKey):
			utils.Fail(c, http.StatusBadRequest, 40042, err.Error())
		case errors.Is(err, service.ErrMediaForbidden):
			utils.Fail(c, http.StatusForbidden, 40340, err.Error())
		case errors.Is(err, dao.ErrMediaNotFound):
			utils.Fail(c, http.StatusNotFound, 40440, "加密媒体文件不存在")
		case errors.Is(err, service.ErrMediaExpired):
			utils.Fail(c, http.StatusGone, 41040, err.Error())
		case errors.Is(err, service.ErrMediaStorageUnavailable):
			utils.Fail(c, http.StatusServiceUnavailable, 50340, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50041, "生成下载地址失败")
		}
		return
	}

	utils.OK(c, resp)
}
