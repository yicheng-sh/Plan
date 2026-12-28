package dao

import (
	"context"
	"errors"
	"strings"

	"Chat/src/model/crypto_model"
	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"

	"gorm.io/gorm"
)

var (
	ErrUserNotFound      = errors.New("user not found")
	ErrUserAlreadyExists = errors.New("username already exists")
)

type UserDAO interface {
	Create(ctx context.Context, user *http_model.User) error
	FindByUsername(ctx context.Context, username string) (*http_model.User, error)
	FindByID(ctx context.Context, id uint64) (*http_model.User, error)
	UpdateProfile(ctx context.Context, id uint64, updates map[string]interface{}) (*http_model.User, error)
	UpdatePasswordHash(ctx context.Context, id uint64, passwordHash string) error
	DeleteAccountCascade(ctx context.Context, userID uint64) (mediaObjectKeys []string, avatarURL string, err error)
}

type GormUserDAO struct {
	db *gorm.DB
}

func NewGormUserDAO(db *gorm.DB) *GormUserDAO {
	return &GormUserDAO{db: db}
}

func (d *GormUserDAO) Create(ctx context.Context, user *http_model.User) error {
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var count int64
		if err := tx.Model(&http_model.User{}).Where("username = ?", user.Username).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return ErrUserAlreadyExists
		}
		if err := tx.Create(user).Error; err != nil {
			if isUniqueConstraintErr(err) {
				return ErrUserAlreadyExists
			}
			return err
		}
		return nil
	})
}

func (d *GormUserDAO) FindByUsername(ctx context.Context, username string) (*http_model.User, error) {
	var user http_model.User
	err := d.db.WithContext(ctx).Where("username = ?", username).First(&user).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrUserNotFound
		}
		return nil, err
	}
	return &user, nil
}

func (d *GormUserDAO) FindByID(ctx context.Context, id uint64) (*http_model.User, error) {
	var user http_model.User
	err := d.db.WithContext(ctx).First(&user, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrUserNotFound
		}
		return nil, err
	}
	return &user, nil
}

func (d *GormUserDAO) UpdateProfile(ctx context.Context, id uint64, updates map[string]interface{}) (*http_model.User, error) {
	var updated http_model.User
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&updated, id).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrUserNotFound
			}
			return err
		}
		if len(updates) > 0 {
			if err := tx.Model(&updated).Updates(updates).Error; err != nil {
				return err
			}
		}
		return tx.First(&updated, id).Error
	})
	if err != nil {
		return nil, err
	}
	return &updated, nil
}

func (d *GormUserDAO) UpdatePasswordHash(ctx context.Context, id uint64, passwordHash string) error {
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&http_model.User{}).Where("id = ?", id).Updates(map[string]interface{}{
			"password_hash": passwordHash,
			"token_version": gorm.Expr("token_version + 1"),
		})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrUserNotFound
		}
		return nil
	})
}

func (d *GormUserDAO) DeleteAccountCascade(ctx context.Context, userID uint64) ([]string, string, error) {
	var mediaKeys []string
	var avatarURL string

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var user http_model.User
		if err := tx.First(&user, userID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrUserNotFound
			}
			return err
		}
		avatarURL = user.AvatarURL

		if tx.Migrator().HasTable(&http_model.MediaObject{}) {
			if err := tx.Model(&http_model.MediaObject{}).
				Where("uploader_id = ?", userID).
				Pluck("object_key", &mediaKeys).Error; err != nil {
				return err
			}
			if err := tx.Unscoped().
				Where("uploader_id = ?", userID).
				Delete(&http_model.MediaObject{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&webSocket_model.OfflineMessage{}) {
			if err := tx.Unscoped().
				Where("sender_id = ? OR receiver_id = ?", userID, userID).
				Delete(&webSocket_model.OfflineMessage{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&crypto_model.OneTimePreKey{}) {
			if err := tx.Unscoped().
				Where("user_id = ?", userID).
				Delete(&crypto_model.OneTimePreKey{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&crypto_model.DeviceKey{}) {
			if err := tx.Unscoped().
				Where("user_id = ?", userID).
				Delete(&crypto_model.DeviceKey{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&http_model.FriendRequest{}) {
			if err := tx.Unscoped().
				Where("from_user_id = ? OR to_user_id = ?", userID, userID).
				Delete(&http_model.FriendRequest{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&http_model.Contact{}) {
			if err := tx.Unscoped().
				Where("user_id = ? OR peer_id = ?", userID, userID).
				Delete(&http_model.Contact{}).Error; err != nil {
				return err
			}
		}

		if tx.Migrator().HasTable(&http_model.PushSubscription{}) {
			if err := tx.Unscoped().
				Where("user_id = ?", userID).
				Delete(&http_model.PushSubscription{}).Error; err != nil {
				return err
			}
		}

		res := tx.Unscoped().Delete(&http_model.User{}, userID)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrUserNotFound
		}
		return nil
	})
	if err != nil {
		return nil, "", err
	}
	return mediaKeys, avatarURL, nil
}

func isUniqueConstraintErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate entry") || strings.Contains(msg, "unique constraint")
}
