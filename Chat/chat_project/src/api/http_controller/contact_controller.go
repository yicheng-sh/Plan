package http_controller

import (
	"errors"
	"net/http"
	"strconv"

	"Chat/src/dao"
	"Chat/src/middleware"
	"Chat/src/model/http_model"
	"Chat/src/service"
	"Chat/src/utils"

	"github.com/gin-gonic/gin"
)

type ContactController struct {
	contactService *service.ContactService
}

func NewContactController(contactService *service.ContactService) *ContactController {
	return &ContactController{contactService: contactService}
}

func (ctl *ContactController) List(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	items, err := ctl.contactService.ListContacts(c.Request.Context(), userID)
	if err != nil {
		utils.Fail(c, http.StatusInternalServerError, 50008, "获取联系人列表失败")
		return
	}

	utils.OK(c, items)
}

func (ctl *ContactController) Add(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	var req http_model.AddContactRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40008, "请求参数不合法")
		return
	}

	item, created, err := ctl.contactService.AddContact(c.Request.Context(), userID, req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrContactTargetInvalid), errors.Is(err, service.ErrCannotAddSelf):
			utils.Fail(c, http.StatusBadRequest, 40008, err.Error())
		case errors.Is(err, dao.ErrUserNotFound):
			utils.Fail(c, http.StatusNotFound, 40402, "目标用户不存在")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50009, "添加联系人失败")
		}
		return
	}

	if created {
		utils.Created(c, item)
		return
	}
	utils.OK(c, item)
}

func (ctl *ContactController) UpdateStatus(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	peerID, err := strconv.ParseUint(c.Param("peer_id"), 10, 64)
	if err != nil || peerID == 0 {
		utils.Fail(c, http.StatusBadRequest, 40009, "无效的联系人 ID")
		return
	}

	var req http_model.UpdateContactStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		utils.Fail(c, http.StatusBadRequest, 40009, "联系人状态参数无效（1=正常，2=已拉黑）")
		return
	}

	item, err := ctl.contactService.UpdateContactStatus(c.Request.Context(), userID, peerID, req.Status)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrCannotBlockSelf), errors.Is(err, service.ErrInvalidContactStatus), errors.Is(err, service.ErrContactTargetInvalid):
			utils.Fail(c, http.StatusBadRequest, 40009, err.Error())
		case errors.Is(err, dao.ErrUserNotFound), errors.Is(err, dao.ErrContactNotFound):
			utils.Fail(c, http.StatusNotFound, 40403, "联系人不存在")
		default:
			utils.Fail(c, http.StatusInternalServerError, 50010, "更新联系人状态失败")
		}
		return
	}

	utils.OK(c, item)
}

func (ctl *ContactController) Delete(c *gin.Context) {
	userID, ok := middleware.GetCurrentUserID(c)
	if !ok {
		utils.Fail(c, http.StatusUnauthorized, 40101, "未登录")
		return
	}

	peerID, err := strconv.ParseUint(c.Param("peer_id"), 10, 64)
	if err != nil || peerID == 0 {
		utils.Fail(c, http.StatusBadRequest, 40010, "无效的联系人 ID")
		return
	}

	if err := ctl.contactService.DeleteContact(c.Request.Context(), userID, peerID); err != nil {
		if errors.Is(err, dao.ErrContactNotFound) {
			utils.Fail(c, http.StatusNotFound, 40403, "联系人不存在")
			return
		}
		utils.Fail(c, http.StatusInternalServerError, 50011, "移除联系人失败")
		return
	}

	utils.OK(c, gin.H{"deleted": true, "peer_id": peerID})
}
