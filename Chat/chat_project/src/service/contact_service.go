package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"
	"Chat/src/theValidator"
)

var (
	ErrCannotAddSelf            = errors.New("不能将自己添加为联系人")
	ErrCannotBlockSelf          = errors.New("不能拉黑自己")
	ErrContactTargetInvalid     = errors.New("请提供有效的目标用户 ID 或精确用户名")
	ErrInvalidContactStatus     = errors.New("联系人状态仅支持正常(1)或拉黑(2)")
	ErrFriendRequestMsgTooLong  = errors.New("验证消息不能超过 120 个字符")
	ErrFriendRequestActionValid = errors.New("审批操作仅支持 accept 或 reject")
)

// ContactRealtimeNotifier pushes lightweight contact request notifications to online users.
type ContactRealtimeNotifier interface {
	SendToUser(userID uint64, frame webSocket_model.WSFrame) bool
}

type ContactService struct {
	contactDAO dao.ContactDAO
	userDAO    dao.UserDAO
	notifier   ContactRealtimeNotifier
}

func NewContactService(contactDAO dao.ContactDAO, userDAO dao.UserDAO, notifier ...ContactRealtimeNotifier) *ContactService {
	var sink ContactRealtimeNotifier
	if len(notifier) > 0 {
		sink = notifier[0]
	}
	return &ContactService{
		contactDAO: contactDAO,
		userDAO:    userDAO,
		notifier:   sink,
	}
}

func (s *ContactService) ListContacts(ctx context.Context, userID uint64) ([]http_model.ContactItem, error) {
	items, err := s.contactDAO.ListByUserID(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("查询联系人列表失败",
				"module", "contact",
				"op", "list",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}
	return items, nil
}

// AddContact preserves backwards compatibility for POST /api/v1/contacts alongside the V1.4 friend-request flow,
// while strictly enforcing AllowSearchByUsername privacy and bidirectional ErrContactBlocked checks.
func (s *ContactService) AddContact(ctx context.Context, userID uint64, req http_model.AddContactRequest) (*http_model.ContactItem, bool, error) {
	var peer *http_model.User
	var err error

	if req.PeerID > 0 {
		peer, err = s.userDAO.FindByID(ctx, req.PeerID)
	} else {
		exact := strings.TrimSpace(req.Username)
		if !theValidator.IsValidUsername(exact) {
			return nil, false, ErrContactTargetInvalid
		}
		peer, err = s.userDAO.FindByUsername(ctx, exact)
		if err == nil && peer.ID != userID && !peer.AllowSearchByUsername {
			return nil, false, dao.ErrUserNotFound
		}
	}
	if err != nil {
		return nil, false, err
	}

	if peer.ID == userID {
		return nil, false, ErrCannotAddSelf
	}

	contact, created, err := s.contactDAO.AddIdempotent(ctx, userID, peer.ID)
	if err != nil {
		if !errors.Is(err, dao.ErrContactBlocked) && global.Logger != nil {
			global.Logger.Errorw("添加联系人失败",
				"module", "contact",
				"op", "add",
				"err", err,
				"user_id", userID,
				"peer_id", peer.ID,
			)
		}
		return nil, false, err
	}

	if global.Logger != nil {
		global.Logger.Infow("添加联系人完成",
			"module", "contact",
			"op", "add",
			"user_id", userID,
			"peer_id", peer.ID,
			"created", created,
		)
	}

	return &http_model.ContactItem{
		PeerID:    peer.ID,
		Username:  peer.Username,
		Nickname:  peer.Nickname,
		AvatarURL: peer.AvatarURL,
		Bio:       peer.Bio,
		Status:    contact.Status,
		CreatedAt: contact.CreatedAt,
	}, created, nil
}

func (s *ContactService) UpdateContactStatus(ctx context.Context, userID, peerID uint64, status int8) (*http_model.ContactItem, error) {
	if peerID == 0 {
		return nil, ErrContactTargetInvalid
	}
	if peerID == userID {
		return nil, ErrCannotBlockSelf
	}
	if status != http_model.ContactStatusNormal && status != http_model.ContactStatusBlocked {
		return nil, ErrInvalidContactStatus
	}

	peer, err := s.userDAO.FindByID(ctx, peerID)
	if err != nil {
		return nil, err
	}

	contact, err := s.contactDAO.UpdateStatus(ctx, userID, peerID, status)
	if err != nil {
		if !errors.Is(err, dao.ErrContactNotFound) && global.Logger != nil {
			global.Logger.Errorw("更新联系人状态失败",
				"module", "contact",
				"op", "update_status",
				"err", err,
				"user_id", userID,
				"peer_id", peerID,
				"status", status,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("更新联系人状态成功",
			"module", "contact",
			"op", "update_status",
			"user_id", userID,
			"peer_id", peerID,
			"status", status,
		)
	}

	return &http_model.ContactItem{
		PeerID:    peer.ID,
		Username:  peer.Username,
		Nickname:  peer.Nickname,
		AvatarURL: peer.AvatarURL,
		Bio:       peer.Bio,
		Status:    contact.Status,
		CreatedAt: contact.CreatedAt,
	}, nil
}

func (s *ContactService) DeleteContact(ctx context.Context, userID, peerID uint64) error {
	if peerID == 0 {
		return ErrContactTargetInvalid
	}
	if err := s.contactDAO.Delete(ctx, userID, peerID); err != nil {
		if !errors.Is(err, dao.ErrContactNotFound) && global.Logger != nil {
			global.Logger.Errorw("删除联系人失败",
				"module", "contact",
				"op", "delete",
				"err", err,
				"user_id", userID,
				"peer_id", peerID,
			)
		}
		return err
	}

	if global.Logger != nil {
		global.Logger.Infow("删除联系人成功",
			"module", "contact",
			"op", "delete",
			"user_id", userID,
			"peer_id", peerID,
		)
	}
	return nil
}

func (s *ContactService) CreateFriendRequest(
	ctx context.Context,
	userID uint64,
	req http_model.CreateFriendRequestPayload,
) (*http_model.CreateFriendRequestResponse, error) {
	msg := strings.TrimSpace(req.Message)
	if utf8.RuneCountInString(msg) > 120 {
		return nil, ErrFriendRequestMsgTooLong
	}

	var peer *http_model.User
	var err error
	if req.ToUserID > 0 {
		peer, err = s.userDAO.FindByID(ctx, req.ToUserID)
	} else {
		exact := strings.TrimSpace(req.Username)
		if !theValidator.IsValidUsername(exact) {
			return nil, ErrContactTargetInvalid
		}
		peer, err = s.userDAO.FindByUsername(ctx, exact)
		if err == nil && peer.ID != userID && !peer.AllowSearchByUsername {
			return nil, dao.ErrUserNotFound
		}
	}
	if err != nil {
		return nil, err
	}
	if peer.ID == userID {
		return nil, ErrCannotAddSelf
	}

	me, err := s.userDAO.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}

	fr, autoAccepted, err := s.contactDAO.CreateOrAutoAcceptFriendRequest(ctx, userID, peer.ID, msg)
	if err != nil {
		if !errors.Is(err, dao.ErrFriendRequestAlreadyPending) &&
			!errors.Is(err, dao.ErrAlreadyMutualContacts) &&
			!errors.Is(err, dao.ErrContactBlocked) &&
			global.Logger != nil {
			global.Logger.Errorw("发起好友申请失败",
				"module", "contact",
				"op", "create_request",
				"err", err,
				"user_id", userID,
				"peer_id", peer.ID,
			)
		}
		return nil, err
	}

	item := http_model.FriendRequestItem{
		ID:         fr.ID,
		FromUserID: fr.FromUserID,
		ToUserID:   fr.ToUserID,
		PeerID:     peer.ID,
		Username:   peer.Username,
		Nickname:   peer.Nickname,
		AvatarURL:  peer.AvatarURL,
		Bio:        peer.Bio,
		Message:    fr.Message,
		Status:     fr.Status,
		CreatedAt:  fr.CreatedAt,
		UpdatedAt:  fr.UpdatedAt,
	}

	resp := &http_model.CreateFriendRequestResponse{
		Request:      item,
		AutoAccepted: autoAccepted,
	}

	if autoAccepted {
		resp.Contact = &http_model.ContactItem{
			PeerID:    peer.ID,
			Username:  peer.Username,
			Nickname:  peer.Nickname,
			AvatarURL: peer.AvatarURL,
			Bio:       peer.Bio,
			Status:    http_model.ContactStatusNormal,
			CreatedAt: fr.UpdatedAt,
		}
		s.pushContactAccepted(peer.ID, fr.ID, me)
	} else {
		s.pushContactRequest(peer.ID, fr, me)
	}

	if global.Logger != nil {
		global.Logger.Infow("处理好友申请完成",
			"module", "contact",
			"op", "create_request",
			"user_id", userID,
			"peer_id", peer.ID,
			"request_id", fr.ID,
			"auto_accepted", autoAccepted,
		)
	}
	return resp, nil
}

func (s *ContactService) ListFriendRequests(ctx context.Context, userID uint64) (*http_model.FriendRequestListResponse, error) {
	incoming, err := s.contactDAO.ListIncomingFriendRequests(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("查询收到的好友申请失败",
				"module", "contact",
				"op", "list_requests",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}
	outgoing, err := s.contactDAO.ListOutgoingFriendRequests(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("查询发出的好友申请失败",
				"module", "contact",
				"op", "list_requests",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}
	return &http_model.FriendRequestListResponse{
		Incoming: incoming,
		Outgoing: outgoing,
	}, nil
}

func (s *ContactService) RespondFriendRequest(
	ctx context.Context,
	userID, requestID uint64,
	action string,
) (*http_model.RespondFriendRequestResponse, error) {
	normalized := strings.ToLower(strings.TrimSpace(action))
	if normalized != "accept" && normalized != "reject" {
		return nil, ErrFriendRequestActionValid
	}
	accept := normalized == "accept"

	fr, err := s.contactDAO.RespondFriendRequest(ctx, userID, requestID, accept)
	if err != nil {
		if !errors.Is(err, dao.ErrFriendRequestNotFound) &&
			!errors.Is(err, dao.ErrFriendRequestForbidden) &&
			!errors.Is(err, dao.ErrFriendRequestNotPending) &&
			!errors.Is(err, dao.ErrContactBlocked) &&
			global.Logger != nil {
			global.Logger.Errorw("审批好友申请失败",
				"module", "contact",
				"op", "respond_request",
				"err", err,
				"user_id", userID,
				"request_id", requestID,
				"action", normalized,
			)
		}
		return nil, err
	}

	requester, err := s.userDAO.FindByID(ctx, fr.FromUserID)
	if err != nil {
		return nil, err
	}

	item := http_model.FriendRequestItem{
		ID:         fr.ID,
		FromUserID: fr.FromUserID,
		ToUserID:   fr.ToUserID,
		PeerID:     requester.ID,
		Username:   requester.Username,
		Nickname:   requester.Nickname,
		AvatarURL:  requester.AvatarURL,
		Bio:        requester.Bio,
		Message:    fr.Message,
		Status:     fr.Status,
		CreatedAt:  fr.CreatedAt,
		UpdatedAt:  fr.UpdatedAt,
	}

	resp := &http_model.RespondFriendRequestResponse{
		Request: item,
	}
	if accept {
		resp.Contact = &http_model.ContactItem{
			PeerID:    requester.ID,
			Username:  requester.Username,
			Nickname:  requester.Nickname,
			AvatarURL: requester.AvatarURL,
			Bio:       requester.Bio,
			Status:    http_model.ContactStatusNormal,
			CreatedAt: fr.UpdatedAt,
		}
		if me, meErr := s.userDAO.FindByID(ctx, userID); meErr == nil {
			s.pushContactAccepted(requester.ID, fr.ID, me)
		}
	}

	if global.Logger != nil {
		global.Logger.Infow("好友申请审批完成",
			"module", "contact",
			"op", "respond_request",
			"user_id", userID,
			"request_id", requestID,
			"action", normalized,
		)
	}
	return resp, nil
}

func (s *ContactService) pushContactRequest(targetUserID uint64, fr *http_model.FriendRequest, fromUser *http_model.User) {
	if s.notifier == nil || fr == nil || fromUser == nil {
		return
	}
	raw, err := json.Marshal(webSocket_model.ContactRequestEventPayload{
		RequestID:  fr.ID,
		FromUserID: fromUser.ID,
		Username:   fromUser.Username,
		Nickname:   fromUser.Nickname,
		AvatarURL:  fromUser.AvatarURL,
		Message:    fr.Message,
		CreatedAt:  fr.CreatedAt.UnixMilli(),
	})
	if err != nil {
		return
	}
	s.notifier.SendToUser(targetUserID, webSocket_model.WSFrame{
		Type:    webSocket_model.EventContactRequest,
		Payload: raw,
	})
}

func (s *ContactService) pushContactAccepted(targetUserID uint64, requestID uint64, accepter *http_model.User) {
	if s.notifier == nil || accepter == nil {
		return
	}
	raw, err := json.Marshal(webSocket_model.ContactAcceptedEventPayload{
		RequestID:  requestID,
		PeerID:     accepter.ID,
		Username:   accepter.Username,
		Nickname:   accepter.Nickname,
		AvatarURL:  accepter.AvatarURL,
		AcceptedAt: time.Now().UnixMilli(),
	})
	if err != nil {
		return
	}
	s.notifier.SendToUser(targetUserID, webSocket_model.WSFrame{
		Type:    webSocket_model.EventContactAccepted,
		Payload: raw,
	})
}
