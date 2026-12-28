package dao

import (
	"context"
	"time"

	"Chat/src/model/http_model"

	"gorm.io/gorm"
)

const maxPushSubscriptionsPerUser = 10

type PushDAO interface {
	UpsertSubscription(ctx context.Context, sub *http_model.PushSubscription) error
	DeleteByEndpoint(ctx context.Context, userID uint64, endpoint string) error
	DeleteStaleEndpoint(ctx context.Context, endpoint string) error
	ListByUserID(ctx context.Context, userID uint64) ([]http_model.PushSubscription, error)
}

type GormPushDAO struct {
	db *gorm.DB
}

func NewGormPushDAO(db *gorm.DB) *GormPushDAO {
	return &GormPushDAO{db: db}
}

func (d *GormPushDAO) UpsertSubscription(ctx context.Context, sub *http_model.PushSubscription) error {
	now := time.Now()
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var existing http_model.PushSubscription
		err := tx.Where("endpoint = ?", sub.Endpoint).First(&existing).Error
		if err == nil {
			return tx.Model(&existing).Updates(map[string]interface{}{
				"user_id":    sub.UserID,
				"p256dh":     sub.P256dh,
				"auth":       sub.Auth,
				"user_agent": sub.UserAgent,
				"updated_at": now,
			}).Error
		}
		if err != gorm.ErrRecordNotFound {
			return err
		}

		sub.CreatedAt = now
		sub.UpdatedAt = now
		if err := tx.Create(sub).Error; err != nil {
			return err
		}

		// Bound per-user device subscriptions to prevent unbounded stale endpoint accumulation.
		var ids []uint64
		if err := tx.Model(&http_model.PushSubscription{}).
			Where("user_id = ?", sub.UserID).
			Order("updated_at DESC, id DESC").
			Pluck("id", &ids).Error; err != nil {
			return err
		}
		if len(ids) > maxPushSubscriptionsPerUser {
			evictIDs := ids[maxPushSubscriptionsPerUser:]
			if err := tx.Unscoped().
				Where("id IN ?", evictIDs).
				Delete(&http_model.PushSubscription{}).Error; err != nil {
				return err
			}
		}
		return nil
	})
}

func (d *GormPushDAO) DeleteByEndpoint(ctx context.Context, userID uint64, endpoint string) error {
	return d.db.WithContext(ctx).
		Unscoped().
		Where("user_id = ? AND endpoint = ?", userID, endpoint).
		Delete(&http_model.PushSubscription{}).Error
}

func (d *GormPushDAO) DeleteStaleEndpoint(ctx context.Context, endpoint string) error {
	return d.db.WithContext(ctx).
		Unscoped().
		Where("endpoint = ?", endpoint).
		Delete(&http_model.PushSubscription{}).Error
}

func (d *GormPushDAO) ListByUserID(ctx context.Context, userID uint64) ([]http_model.PushSubscription, error) {
	var rows []http_model.PushSubscription
	err := d.db.WithContext(ctx).
		Where("user_id = ?", userID).
		Order("updated_at DESC").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}
