package service

import (
	"context"
	"errors"
	"strings"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"
	"Chat/src/pkg/metrics"
	"Chat/src/theValidator"
	"Chat/src/utils"
)

var (
	ErrInvalidUsername     = errors.New("用户名需为 3-32 位字母、数字或下划线")
	ErrWeakPassword        = errors.New("密码长度至少为 8 位")
	ErrUsernameTaken       = errors.New("用户名已被占用")
	ErrInvalidCredentials  = errors.New("用户名或密码错误")
	ErrInvalidRefreshToken = errors.New("刷新令牌无效或已过期")
	ErrOldPasswordMismatch = errors.New("原密码不正确")
	ErrSamePassword        = errors.New("新密码不能与原密码相同")
)

type AuthService struct {
	userDAO           dao.UserDAO
	jwtManager        *utils.JWTManager
	onPasswordChanged func(ctx context.Context, userID uint64)
}

func NewAuthService(userDAO dao.UserDAO, jwtManager *utils.JWTManager) *AuthService {
	return &AuthService{
		userDAO:    userDAO,
		jwtManager: jwtManager,
	}
}

func (s *AuthService) SetOnPasswordChanged(fn func(ctx context.Context, userID uint64)) {
	s.onPasswordChanged = fn
}

// ValidateAccessTokenState checks that the authenticated user still exists and their JWT token_version
// matches the live database token_version (immediately revoking access after account deletion or password change).
func (s *AuthService) ValidateAccessTokenState(ctx context.Context, userID uint64, tokenVersion uint64) bool {
	if s == nil || s.userDAO == nil || userID == 0 {
		return false
	}
	user, err := s.userDAO.FindByID(ctx, userID)
	if err != nil || user == nil {
		return false
	}
	if tokenVersion == 0 {
		tokenVersion = 1
	}
	return tokenVersion == effectiveUserTokenVersion(user)
}

func effectiveUserTokenVersion(user *http_model.User) uint64 {
	if user == nil || user.TokenVersion == 0 {
		return 1
	}
	return user.TokenVersion
}

func (s *AuthService) Register(ctx context.Context, req http_model.RegisterRequest) (*http_model.AuthResponse, error) {
	username := strings.TrimSpace(req.Username)
	if !theValidator.IsValidUsername(username) {
		return nil, ErrInvalidUsername
	}
	if len(req.Password) < 8 {
		return nil, ErrWeakPassword
	}

	nickname := strings.TrimSpace(req.Nickname)
	if nickname == "" {
		nickname = username
	}

	passwordHash, err := utils.HashPassword(req.Password)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("密码哈希计算失败",
				"module", "auth",
				"op", "register",
				"err", err,
				"username", username,
			)
		}
		return nil, err
	}

	user := &http_model.User{
		Username:              username,
		PasswordHash:          passwordHash,
		Nickname:              nickname,
		AllowSearchByUsername: true,
		TokenVersion:          1,
	}
	if err := s.userDAO.Create(ctx, user); err != nil {
		if errors.Is(err, dao.ErrUserAlreadyExists) {
			return nil, ErrUsernameTaken
		}
		if global.Logger != nil {
			global.Logger.Errorw("创建用户失败",
				"module", "auth",
				"op", "register",
				"err", err,
				"username", username,
			)
		}
		return nil, err
	}

	accessToken, refreshToken, expiresIn, err := s.jwtManager.GenerateTokenPair(user.ID, user.Username, effectiveUserTokenVersion(user))
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("签发注册令牌失败",
				"module", "auth",
				"op", "register",
				"err", err,
				"user_id", user.ID,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("用户注册成功",
			"module", "auth",
			"op", "register",
			"user_id", user.ID,
			"username", user.Username,
		)
	}

	return &http_model.AuthResponse{
		User: http_model.ToUserProfile(user),
		Tokens: http_model.TokenPair{
			AccessToken:  accessToken,
			RefreshToken: refreshToken,
			ExpiresIn:    expiresIn,
		},
	}, nil
}

func (s *AuthService) Login(ctx context.Context, req http_model.LoginRequest) (*http_model.AuthResponse, error) {
	username := strings.TrimSpace(req.Username)
	user, err := s.userDAO.FindByUsername(ctx, username)
	if err != nil {
		if errors.Is(err, dao.ErrUserNotFound) {
			metrics.AuthLoginAttemptsTotal.WithLabelValues("failed").Inc()
			return nil, ErrInvalidCredentials
		}
		if global.Logger != nil {
			global.Logger.Errorw("查询登录用户失败",
				"module", "auth",
				"op", "login",
				"err", err,
				"username", username,
			)
		}
		return nil, err
	}

	if !utils.VerifyPassword(user.PasswordHash, req.Password) {
		metrics.AuthLoginAttemptsTotal.WithLabelValues("failed").Inc()
		if global.Logger != nil {
			global.Logger.Warnw("登录密码校验失败",
				"module", "auth",
				"op", "login",
				"user_id", user.ID,
				"username", user.Username,
			)
		}
		return nil, ErrInvalidCredentials
	}

	accessToken, refreshToken, expiresIn, err := s.jwtManager.GenerateTokenPair(user.ID, user.Username, effectiveUserTokenVersion(user))
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("签发登录令牌失败",
				"module", "auth",
				"op", "login",
				"err", err,
				"user_id", user.ID,
			)
		}
		return nil, err
	}

	metrics.AuthLoginAttemptsTotal.WithLabelValues("success").Inc()
	if global.Logger != nil {
		global.Logger.Infow("用户登录成功",
			"module", "auth",
			"op", "login",
			"user_id", user.ID,
			"username", user.Username,
		)
	}

	return &http_model.AuthResponse{
		User: http_model.ToUserProfile(user),
		Tokens: http_model.TokenPair{
			AccessToken:  accessToken,
			RefreshToken: refreshToken,
			ExpiresIn:    expiresIn,
		},
	}, nil
}

func (s *AuthService) Refresh(ctx context.Context, req http_model.RefreshTokenRequest) (*http_model.TokenPair, error) {
	claims, err := s.jwtManager.ParseToken(strings.TrimSpace(req.RefreshToken), utils.TokenTypeRefresh)
	if err != nil {
		return nil, ErrInvalidRefreshToken
	}

	user, err := s.userDAO.FindByID(ctx, claims.UserID)
	if err != nil {
		if errors.Is(err, dao.ErrUserNotFound) {
			return nil, ErrInvalidRefreshToken
		}
		return nil, err
	}

	if claims.EffectiveTokenVersion() != effectiveUserTokenVersion(user) {
		if global.Logger != nil {
			global.Logger.Warnw("刷新令牌版本已失效（用户已修改密码）",
				"module", "auth",
				"op", "refresh",
				"user_id", user.ID,
				"token_version", claims.EffectiveTokenVersion(),
				"current_version", effectiveUserTokenVersion(user),
			)
		}
		return nil, ErrInvalidRefreshToken
	}

	accessToken, refreshToken, expiresIn, err := s.jwtManager.GenerateTokenPair(user.ID, user.Username, effectiveUserTokenVersion(user))
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("刷新令牌签发失败",
				"module", "auth",
				"op", "refresh",
				"err", err,
				"user_id", user.ID,
			)
		}
		return nil, err
	}

	return &http_model.TokenPair{
		AccessToken:  accessToken,
		RefreshToken: refreshToken,
		ExpiresIn:    expiresIn,
	}, nil
}

func (s *AuthService) ChangePassword(ctx context.Context, userID uint64, req http_model.ChangePasswordRequest) (*http_model.TokenPair, error) {
	if len(req.NewPassword) < 8 {
		return nil, ErrWeakPassword
	}
	if req.OldPassword == req.NewPassword {
		return nil, ErrSamePassword
	}

	user, err := s.userDAO.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if !utils.VerifyPassword(user.PasswordHash, req.OldPassword) {
		return nil, ErrOldPasswordMismatch
	}

	newHash, err := utils.HashPassword(req.NewPassword)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("新密码哈希计算失败",
				"module", "auth",
				"op", "change_password",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}

	if err := s.userDAO.UpdatePasswordHash(ctx, userID, newHash); err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("更新用户密码失败",
				"module", "auth",
				"op", "change_password",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}

	nextVersion := effectiveUserTokenVersion(user) + 1
	if updatedUser, findErr := s.userDAO.FindByID(ctx, userID); findErr == nil && updatedUser != nil {
		nextVersion = effectiveUserTokenVersion(updatedUser)
	}

	if s.onPasswordChanged != nil {
		s.onPasswordChanged(ctx, userID)
	}

	var rotated *http_model.TokenPair
	if s.jwtManager != nil {
		accessToken, refreshToken, expiresIn, tokErr := s.jwtManager.GenerateTokenPair(user.ID, user.Username, nextVersion)
		if tokErr != nil {
			if global.Logger != nil {
				global.Logger.Errorw("修改密码后签发轮换令牌失败",
					"module", "auth",
					"op", "change_password",
					"err", tokErr,
					"user_id", userID,
				)
			}
			return nil, tokErr
		}
		rotated = &http_model.TokenPair{
			AccessToken:  accessToken,
			RefreshToken: refreshToken,
			ExpiresIn:    expiresIn,
		}
	}

	if global.Logger != nil {
		global.Logger.Infow("用户修改密码成功并已轮换访问令牌版本",
			"module", "auth",
			"op", "change_password",
			"user_id", userID,
			"token_version", nextVersion,
		)
	}
	return rotated, nil
}
