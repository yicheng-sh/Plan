package service

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"
	"Chat/src/theValidator"
)

var (
	ErrNicknameInvalid = errors.New("昵称长度需在 1-64 个字符之间")
	ErrBioTooLong      = errors.New("个人简介不能超过 120 个字符")
)

type UserService struct {
	userDAO dao.UserDAO
}

func NewUserService(userDAO dao.UserDAO) *UserService {
	return &UserService{userDAO: userDAO}
}

func (s *UserService) GetMe(ctx context.Context, userID uint64) (*http_model.UserProfile, error) {
	user, err := s.userDAO.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	profile := http_model.ToUserProfile(user)
	return &profile, nil
}

func (s *UserService) UpdateMe(ctx context.Context, userID uint64, req http_model.UpdateProfileRequest) (*http_model.UserProfile, error) {
	updates := make(map[string]interface{})

	if req.Nickname != nil {
		trimmed := strings.TrimSpace(*req.Nickname)
		length := utf8.RuneCountInString(trimmed)
		if length < 1 || length > 64 {
			return nil, ErrNicknameInvalid
		}
		updates["nickname"] = trimmed
	}
	if req.AvatarURL != nil {
		updates["avatar_url"] = strings.TrimSpace(*req.AvatarURL)
	}
	if req.Bio != nil {
		trimmed := strings.TrimSpace(*req.Bio)
		if utf8.RuneCountInString(trimmed) > 120 {
			return nil, ErrBioTooLong
		}
		updates["bio"] = trimmed
	}
	if req.HideOnline != nil {
		updates["hide_online"] = *req.HideOnline
	}
	if req.HideReadReceipt != nil {
		updates["hide_read_receipt"] = *req.HideReadReceipt
	}

	updated, err := s.userDAO.UpdateProfile(ctx, userID, updates)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("更新个人资料失败",
				"module", "user",
				"op", "update_me",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("更新个人资料成功",
			"module", "user",
			"op", "update_me",
			"user_id", userID,
		)
	}
	profile := http_model.ToUserProfile(updated)
	return &profile, nil
}

// SearchByExactUsername performs strict exact-match lookup by username (no fuzzy or list enumeration).
func (s *UserService) SearchByExactUsername(ctx context.Context, requesterID uint64, username string) (*http_model.PublicUserSummary, error) {
	exact := strings.TrimSpace(username)
	if !theValidator.IsValidUsername(exact) {
		return nil, ErrInvalidUsername
	}

	user, err := s.userDAO.FindByUsername(ctx, exact)
	if err != nil {
		if errors.Is(err, dao.ErrUserNotFound) {
			return nil, dao.ErrUserNotFound
		}
		if global.Logger != nil {
			global.Logger.Errorw("精确搜索用户失败",
				"module", "user",
				"op", "search_exact",
				"err", err,
				"user_id", requesterID,
			)
		}
		return nil, err
	}

	summary := http_model.ToPublicUserSummary(user)
	return &summary, nil
}
