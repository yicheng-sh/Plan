package dao

import (
	"context"
	"errors"
	"strings"

	"Chat/src/model/http_model"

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

func isUniqueConstraintErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate entry") || strings.Contains(msg, "unique constraint")
}
