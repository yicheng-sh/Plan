package service

import (
	"context"
	"errors"
	"strings"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"
	"Chat/src/theValidator"
)

var (
	ErrCannotAddSelf        = errors.New("不能将自己添加为联系人")
	ErrCannotBlockSelf      = errors.New("不能拉黑自己")
	ErrContactTargetInvalid = errors.New("请提供有效的目标用户 ID 或精确用户名")
	ErrInvalidContactStatus = errors.New("联系人状态仅支持正常(1)或拉黑(2)")
)

type ContactService struct {
	contactDAO dao.ContactDAO
	userDAO    dao.UserDAO
}

func NewContactService(contactDAO dao.ContactDAO, userDAO dao.UserDAO) *ContactService {
	return &ContactService{
		contactDAO: contactDAO,
		userDAO:    userDAO,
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
	}
	if err != nil {
		return nil, false, err
	}

	if peer.ID == userID {
		return nil, false, ErrCannotAddSelf
	}

	contact, created, err := s.contactDAO.AddIdempotent(ctx, userID, peer.ID)
	if err != nil {
		if global.Logger != nil {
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
