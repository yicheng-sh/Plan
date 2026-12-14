package dao

import (
	"context"
	"errors"
	"time"

	"Chat/src/model/http_model"

	"gorm.io/gorm"
)

var (
	ErrMediaNotFound = errors.New("media object not found")
)

type MediaDAO interface {
	Create(ctx context.Context, obj *http_model.MediaObject) error
	FindByObjectKey(ctx context.Context, objectKey string) (*http_model.MediaObject, error)
	ListExpired(ctx context.Context, now time.Time, limit int) ([]http_model.MediaObject, error)
	DeleteByIDs(ctx context.Context, ids []uint64) (int64, error)
}

type GormMediaDAO struct {
	db *gorm.DB
}

func NewGormMediaDAO(db *gorm.DB) *GormMediaDAO {
	return &GormMediaDAO{db: db}
}

func (d *GormMediaDAO) Create(ctx context.Context, obj *http_model.MediaObject) error {
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return tx.Create(obj).Error
	})
}

func (d *GormMediaDAO) FindByObjectKey(ctx context.Context, objectKey string) (*http_model.MediaObject, error) {
	var obj http_model.MediaObject
	err := d.db.WithContext(ctx).Where("object_key = ?", objectKey).First(&obj).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrMediaNotFound
		}
		return nil, err
	}
	return &obj, nil
}

func (d *GormMediaDAO) ListExpired(ctx context.Context, now time.Time, limit int) ([]http_model.MediaObject, error) {
	if limit <= 0 {
		limit = 200
	}
	rows := make([]http_model.MediaObject, 0)
	err := d.db.WithContext(ctx).
		Where("expires_at <= ?", now).
		Order("expires_at ASC").
		Limit(limit).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

func (d *GormMediaDAO) DeleteByIDs(ctx context.Context, ids []uint64) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	var affected int64
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Unscoped().Where("id IN ?", ids).Delete(&http_model.MediaObject{})
		if res.Error != nil {
			return res.Error
		}
		affected = res.RowsAffected
		return nil
	})
	return affected, err
}
