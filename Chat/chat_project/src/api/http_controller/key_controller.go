package http_controller

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"Chat/src/middleware"
	"Chat/src/model/crypto_model"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type KeyController struct {
	keyService *service.KeyService
}

func NewKeyController(keyService *service.KeyService) *KeyController {
	return &KeyController{keyService: keyService}
}

func (ctl *KeyController) UploadBundle(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req crypto_model.UploadKeyBundleRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40030, "公钥包请求参数格式无效")
		return
	}

	remaining, err := ctl.keyService.UploadBundle(c.Request.Context(), userID, req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrInvalidKeyBundle), errors.Is(err, service.ErrTooManyPreKeys):
			utils.Fail(c, http.StatusBadRequest, 40030, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50030, "上传公钥包失败")
		}
		return
	}

	utils.OK(c, crypto_model.PreKeyCountResponse{RemainingCount: remaining})
}

func (ctl *KeyController) GetPeerBundle(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	targetID, err := strconv.ParseUint(c.Param("user_id"), 10, 64)
	if err != nil || targetID == 0 {
		utils.Fail(c, http.StatusBadRequest, 40031, "无效的目标用户 ID")
		return
	}

	readonlyParam := strings.TrimSpace(c.Query("readonly"))
	isReadOnly := readonlyParam == "1" || strings.EqualFold(readonlyParam, "true")

	var bundle *crypto_model.PreKeyBundleResponse
	if isReadOnly {
		bundle, err = ctl.keyService.GetPeerBundleReadOnly(c.Request.Context(), userID, targetID)
	} else {
		bundle, err = ctl.keyService.ConsumePeerBundle(c.Request.Context(), userID, targetID)
	}
	if err != nil {
		switch {
		case errors.Is(err, service.ErrKeyBundleNotFound):
			utils.Fail(c, http.StatusNotFound, 40430, err.Error())
		case errors.Is(err, service.ErrInvalidKeyBundle):
			utils.Fail(c, http.StatusBadRequest, 40031, err.Error())
		default:
			utils.Fail(c, http.StatusInternalServerError, 50031, "拉取对方公钥包失败")
		}
		return
	}

	utils.OK(c, bundle)
}

func (ctl *KeyController) GetPreKeyCount(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	count, err := ctl.keyService.GetPreKeyCount(c.Request.Context(), userID)
	if err != nil {
		utils.Fail(c, http.StatusInternalServerError, 50032, "查询一次性预密钥数量失败")
		return
	}

	utils.OK(c, crypto_model.PreKeyCountResponse{RemainingCount: count})
}
