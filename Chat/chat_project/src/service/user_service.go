package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"
	"Chat/src/theValidator"
	"Chat/src/utils"

	"github.com/google/uuid"
)

const (
	MaxAvatarSizeBytes   = 2 * 1024 * 1024 // 2MB
	avatarPublicPrefix   = "/api/v1/users/avatar/"
	avatarCleanupTimeout = 10 * time.Second
)

var (
	ErrNicknameInvalid         = errors.New("昵称长度需在 1-64 个字符之间")
	ErrBioTooLong              = errors.New("个人简介不能超过 120 个字符")
	ErrInvalidAvatarURL        = errors.New("头像地址仅支持 https://、http:// 或本站上传路径")
	ErrAvatarEmpty             = errors.New("头像文件不能为空")
	ErrAvatarTooLarge          = errors.New("头像文件大小不能超过 2MB")
	ErrAvatarUnsupportedType   = errors.New("仅支持 JPEG、PNG 或 WebP 格式的头像图片")
	ErrAvatarNotFound          = errors.New("头像不存在")
	ErrInvalidAvatarParams     = errors.New("无效的头像请求参数")
	ErrAccountPasswordMismatch = errors.New("当前登录密码不正确")

	avatarFilenameRegex = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,96}\.(jpg|jpeg|png|webp)$`)
	jpegMagicPrefix     = []byte{0xFF, 0xD8, 0xFF}
	pngMagicPrefix      = []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
)

type UserService struct {
	userDAO       dao.UserDAO
	storage       ObjectStorage
	onUserDeleted func(ctx context.Context, userID uint64)
}

func NewUserService(userDAO dao.UserDAO, storage ...ObjectStorage) *UserService {
	var st ObjectStorage
	if len(storage) > 0 {
		st = storage[0]
	}
	return &UserService{
		userDAO: userDAO,
		storage: st,
	}
}

func (s *UserService) SetOnUserDeleted(fn func(ctx context.Context, userID uint64)) {
	s.onUserDeleted = fn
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

	var prevAvatarURL string
	avatarChanging := false
	if req.AvatarURL != nil {
		validatedURL, err := ValidateAvatarURL(*req.AvatarURL)
		if err != nil {
			return nil, err
		}
		if existing, findErr := s.userDAO.FindByID(ctx, userID); findErr == nil {
			prevAvatarURL = existing.AvatarURL
		}
		updates["avatar_url"] = validatedURL
		avatarChanging = true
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
	if req.AllowSearchByUsername != nil {
		updates["allow_search_by_username"] = *req.AllowSearchByUsername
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

	if avatarChanging && prevAvatarURL != updated.AvatarURL {
		s.cleanupOldAvatarAsync(userID, prevAvatarURL, "")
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

// UploadAvatar validates magic bytes and size (<=2MB), stores the avatar in MinIO/ObjectStorage,
// updates users.avatar_url to a stable relative path, and asynchronously cleans up any previous site-owned avatar.
func (s *UserService) UploadAvatar(ctx context.Context, userID uint64, data []byte) (*http_model.UserProfile, error) {
	if s.storage == nil {
		return nil, ErrMediaStorageUnavailable
	}
	if len(data) == 0 {
		return nil, ErrAvatarEmpty
	}
	if len(data) > MaxAvatarSizeBytes {
		return nil, ErrAvatarTooLarge
	}

	contentType, ext, ok := detectAvatarImageFormat(data)
	if !ok {
		return nil, ErrAvatarUnsupportedType
	}

	existing, err := s.userDAO.FindByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	prevAvatarURL := existing.AvatarURL

	filename := strings.ReplaceAll(uuid.NewString(), "-", "") + ext
	objectKey := fmt.Sprintf("avatars/%d/%s", userID, filename)
	publicURL := fmt.Sprintf("%s%d/%s", avatarPublicPrefix, userID, filename)

	if err := s.storage.PutObject(ctx, objectKey, data, contentType); err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("写入头像对象到对象存储失败",
				"module", "user",
				"op", "upload_avatar",
				"err", err,
				"user_id", userID,
				"object_key", objectKey,
			)
		}
		return nil, err
	}

	updated, err := s.userDAO.UpdateProfile(ctx, userID, map[string]interface{}{
		"avatar_url": publicURL,
	})
	if err != nil {
		// Roll back newly uploaded object best-effort if DB update fails
		_ = s.storage.RemoveObject(ctx, objectKey)
		if global.Logger != nil {
			global.Logger.Errorw("更新用户头像路径失败",
				"module", "user",
				"op", "upload_avatar",
				"err", err,
				"user_id", userID,
			)
		}
		return nil, err
	}

	s.cleanupOldAvatarAsync(userID, prevAvatarURL, objectKey)

	if global.Logger != nil {
		global.Logger.Infow("用户上传头像成功",
			"module", "user",
			"op", "upload_avatar",
			"user_id", userID,
			"object_key", objectKey,
			"size_bytes", len(data),
		)
	}
	profile := http_model.ToUserProfile(updated)
	return &profile, nil
}

// GetAvatar validates userID and filename strictly against traversal attacks and fetches avatar bytes from storage.
func (s *UserService) GetAvatar(ctx context.Context, userID uint64, filename string) ([]byte, string, error) {
	if userID == 0 || !isSafeAvatarFilename(filename) {
		return nil, "", ErrInvalidAvatarParams
	}
	if s.storage == nil {
		return nil, "", ErrMediaStorageUnavailable
	}

	objectKey := fmt.Sprintf("avatars/%d/%s", userID, filename)
	data, contentType, err := s.storage.GetObject(ctx, objectKey)
	if err != nil {
		if errors.Is(err, ErrMediaObjectNotFound) {
			return nil, "", ErrAvatarNotFound
		}
		if global.Logger != nil {
			global.Logger.Errorw("读取用户头像对象失败",
				"module", "user",
				"op", "get_avatar",
				"err", err,
				"user_id", userID,
				"object_key", objectKey,
			)
		}
		return nil, "", err
	}

	safeCT := normalizeServedAvatarContentType(contentType, data, filename)
	return data, safeCT, nil
}

// ValidateAvatarURL enforces a strict whitelist for manual avatar_url updates:
// empty string, https://..., http://..., or /api/v1/users/avatar/<uid>/<safe_filename>.
func ValidateAvatarURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	if len(trimmed) > 255 || strings.ContainsAny(trimmed, "\r\n\t ") {
		return "", ErrInvalidAvatarURL
	}

	if strings.HasPrefix(trimmed, avatarPublicPrefix) {
		if _, _, ok := parseAvatarPublicPath(trimmed); !ok {
			return "", ErrInvalidAvatarURL
		}
		return trimmed, nil
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", ErrInvalidAvatarURL
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "https" && scheme != "http") || parsed.Host == "" {
		return "", ErrInvalidAvatarURL
	}
	return trimmed, nil
}

func (s *UserService) cleanupOldAvatarAsync(userID uint64, oldAvatarURL string, keepObjectKey string) {
	if s.storage == nil {
		return
	}
	ownerID, filename, ok := parseAvatarPublicPath(oldAvatarURL)
	if !ok || ownerID != userID {
		return
	}
	oldKey := fmt.Sprintf("avatars/%d/%s", ownerID, filename)
	if oldKey == keepObjectKey {
		return
	}

	go func(key string) {
		defer func() {
			if r := recover(); r != nil && global.Logger != nil {
				global.Logger.Errorw("异步清理旧头像协程异常",
					"module", "user",
					"op", "cleanup_old_avatar",
					"recover", r,
					"user_id", userID,
					"object_key", key,
				)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), avatarCleanupTimeout)
		defer cancel()
		if err := s.storage.RemoveObject(ctx, key); err != nil && !errors.Is(err, ErrMediaObjectNotFound) {
			if global.Logger != nil {
				global.Logger.Warnw("异步清理旧头像对象失败",
					"module", "user",
					"op", "cleanup_old_avatar",
					"err", err,
					"user_id", userID,
					"object_key", key,
				)
			}
		}
	}(oldKey)
}

func detectAvatarImageFormat(data []byte) (contentType string, ext string, ok bool) {
	if len(data) < 12 {
		return "", "", false
	}
	if bytes.HasPrefix(data, jpegMagicPrefix) && http.DetectContentType(data) == "image/jpeg" {
		return "image/jpeg", ".jpg", true
	}
	if bytes.HasPrefix(data, pngMagicPrefix) && http.DetectContentType(data) == "image/png" {
		return "image/png", ".png", true
	}
	if string(data[0:4]) == "RIFF" && string(data[8:12]) == "WEBP" {
		return "image/webp", ".webp", true
	}
	return "", "", false
}

func isSafeAvatarFilename(filename string) bool {
	if filename == "" || strings.Contains(filename, "..") || strings.ContainsAny(filename, `/\`) {
		return false
	}
	return avatarFilenameRegex.MatchString(filename)
}

func parseAvatarPublicPath(raw string) (uint64, string, bool) {
	if !strings.HasPrefix(raw, avatarPublicPrefix) || strings.Contains(raw, "..") || strings.Contains(raw, `\`) {
		return 0, "", false
	}
	rest := strings.TrimPrefix(raw, avatarPublicPrefix)
	parts := strings.Split(rest, "/")
	if len(parts) != 2 {
		return 0, "", false
	}
	uid, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil || uid == 0 {
		return 0, "", false
	}
	if !isSafeAvatarFilename(parts[1]) {
		return 0, "", false
	}
	return uid, parts[1], true
}

func normalizeServedAvatarContentType(declared string, data []byte, filename string) string {
	switch strings.ToLower(strings.TrimSpace(declared)) {
	case "image/jpeg", "image/png", "image/webp":
		return strings.ToLower(strings.TrimSpace(declared))
	}
	if ct, _, ok := detectAvatarImageFormat(data); ok {
		return ct
	}
	lower := strings.ToLower(filename)
	switch {
	case strings.HasSuffix(lower, ".png"):
		return "image/png"
	case strings.HasSuffix(lower, ".webp"):
		return "image/webp"
	default:
		return "image/jpeg"
	}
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

	if user.ID != requesterID && !user.AllowSearchByUsername {
		return nil, dao.ErrUserNotFound
	}

	summary := http_model.ToPublicUserSummary(user)
	return &summary, nil
}

// DeleteAccount verifies the user's current password via bcrypt, atomically purges all DB records
// associated with the account, best-effort removes encrypted media & site-owned avatar objects,
// and disconnects any active WebSocket session.
func (s *UserService) DeleteAccount(ctx context.Context, userID uint64, password string) error {
	user, err := s.userDAO.FindByID(ctx, userID)
	if err != nil {
		return err
	}
	if !utils.VerifyPassword(user.PasswordHash, password) {
		if global.Logger != nil {
			global.Logger.Warnw("注销账号密码核验失败",
				"module", "user",
				"op", "delete_account",
				"user_id", userID,
			)
		}
		return ErrAccountPasswordMismatch
	}

	mediaKeys, avatarURL, err := s.userDAO.DeleteAccountCascade(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("事务级联物理注销账号失败",
				"module", "user",
				"op", "delete_account",
				"err", err,
				"user_id", userID,
			)
		}
		return err
	}

	if s.storage != nil {
		for _, objectKey := range mediaKeys {
			if strings.TrimSpace(objectKey) == "" {
				continue
			}
			if rmErr := s.storage.RemoveObject(ctx, objectKey); rmErr != nil && !errors.Is(rmErr, ErrMediaObjectNotFound) {
				if global.Logger != nil {
					global.Logger.Warnw("注销账号后清理密文媒体对象失败",
						"module", "user",
						"op", "delete_account_cleanup_media",
						"err", rmErr,
						"user_id", userID,
						"object_key", objectKey,
					)
				}
			}
		}
		if ownerID, filename, ok := parseAvatarPublicPath(avatarURL); ok && ownerID == userID {
			avatarKey := fmt.Sprintf("avatars/%d/%s", ownerID, filename)
			_ = s.storage.RemoveObject(ctx, avatarKey)
		}
	}

	if s.onUserDeleted != nil {
		s.onUserDeleted(ctx, userID)
	}

	if global.Logger != nil {
		global.Logger.Infow("用户账号及全部关联数据已彻底物理销毁",
			"module", "user",
			"op", "delete_account",
			"user_id", userID,
			"purged_media_count", len(mediaKeys),
		)
	}
	return nil
}
