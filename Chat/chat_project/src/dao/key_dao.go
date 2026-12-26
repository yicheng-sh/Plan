package dao

import (
	"context"
	"errors"
	"time"

	"Chat/src/model/crypto_model"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrKeyBundleNotFound = errors.New("key bundle not found")
)

type KeyDAO interface {
	UpsertBundle(ctx context.Context, deviceKey *crypto_model.DeviceKey, preKeys []crypto_model.OneTimePreKey) (int64, error)
	ConsumeBundle(ctx context.Context, userID uint64) (*crypto_model.PreKeyBundleResponse, error)
	GetDeviceBundleReadOnly(ctx context.Context, userID uint64) (*crypto_model.PreKeyBundleResponse, error)
	CountPreKeys(ctx context.Context, userID uint64) (int64, error)
}

type GormKeyDAO struct {
	db *gorm.DB
}

func NewGormKeyDAO(db *gorm.DB) *GormKeyDAO {
	return &GormKeyDAO{db: db}
}

// UpsertBundle saves/updates device_keys and batch inserts one_time_prekeys inside one transaction.
func (d *GormKeyDAO) UpsertBundle(ctx context.Context, deviceKey *crypto_model.DeviceKey, preKeys []crypto_model.OneTimePreKey) (int64, error) {
	var remaining int64
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var targetUserID uint64
		if deviceKey != nil {
			targetUserID = deviceKey.UserID
			deviceKey.UpdatedAt = time.Now()
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "user_id"}},
				UpdateAll: true,
			}).Create(deviceKey).Error; err != nil {
				return err
			}
			// Full bundle upload replaces the device identity/SPK; physically purge any stale
			// one_time_prekeys in the same transaction so new key_ids (1..50) are never silently
			// discarded by DoNothing on (user_id, key_id) conflict.
			if err := tx.Unscoped().
				Where("user_id = ?", targetUserID).
				Delete(&crypto_model.OneTimePreKey{}).Error; err != nil {
				return err
			}
		}

		if len(preKeys) > 0 {
			if targetUserID == 0 {
				targetUserID = preKeys[0].UserID
			}
			if err := tx.Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "user_id"}, {Name: "key_id"}},
				DoNothing: true,
			}).CreateInBatches(&preKeys, 50).Error; err != nil {
				return err
			}
		}

		if targetUserID > 0 {
			if err := tx.Model(&crypto_model.OneTimePreKey{}).
				Where("user_id = ?", targetUserID).
				Count(&remaining).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return remaining, nil
}

// ConsumeBundle fetches target user's device_keys and atomically claims + physically deletes
// one one_time_prekey inside a transaction using SELECT ... FOR UPDATE (on MySQL/PostgreSQL).
func (d *GormKeyDAO) ConsumeBundle(ctx context.Context, userID uint64) (*crypto_model.PreKeyBundleResponse, error) {
	var resp *crypto_model.PreKeyBundleResponse

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var dk crypto_model.DeviceKey
		if err := tx.Where("user_id = ?", userID).First(&dk).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrKeyBundleNotFound
			}
			return err
		}

		var otpk crypto_model.OneTimePreKey
		query := tx.Where("user_id = ?", userID).Order("id ASC")
		// Apply row-level lock SELECT ... FOR UPDATE on MySQL/PostgreSQL; SQLite uses DB-level write lock.
		if tx.Dialector.Name() != "sqlite" {
			query = query.Clauses(clause.Locking{Strength: "UPDATE"})
		}

		var otpkDTO *crypto_model.OneTimePreKeyDTO
		err := query.First(&otpk).Error
		if err == nil {
			if delErr := tx.Unscoped().Delete(&otpk).Error; delErr != nil {
				return delErr
			}
			otpkDTO = &crypto_model.OneTimePreKeyDTO{
				KeyID:     otpk.KeyID,
				PublicKey: otpk.PublicKey,
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		resp = &crypto_model.PreKeyBundleResponse{
			UserID:          dk.UserID,
			RegistrationID:  dk.RegistrationID,
			IdentityPubKey:  dk.IdentityPubKey,
			SignedPreKeyID:  dk.SignedPreKeyID,
			SignedPreKeyPub: dk.SignedPreKeyPub,
			SignedPreKeySig: dk.SignedPreKeySig,
			OneTimePreKey:   otpkDTO,
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return resp, nil
}

// GetDeviceBundleReadOnly fetches a user's device_keys without consuming any one_time_prekey.
// Used when a client performs self-healing health checks on its own key bundle.
func (d *GormKeyDAO) GetDeviceBundleReadOnly(ctx context.Context, userID uint64) (*crypto_model.PreKeyBundleResponse, error) {
	var dk crypto_model.DeviceKey
	if err := d.db.WithContext(ctx).Where("user_id = ?", userID).First(&dk).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrKeyBundleNotFound
		}
		return nil, err
	}
	return &crypto_model.PreKeyBundleResponse{
		UserID:          dk.UserID,
		RegistrationID:  dk.RegistrationID,
		IdentityPubKey:  dk.IdentityPubKey,
		SignedPreKeyID:  dk.SignedPreKeyID,
		SignedPreKeyPub: dk.SignedPreKeyPub,
		SignedPreKeySig: dk.SignedPreKeySig,
		OneTimePreKey:   nil,
	}, nil
}

func (d *GormKeyDAO) CountPreKeys(ctx context.Context, userID uint64) (int64, error) {
	var count int64
	err := d.db.WithContext(ctx).
		Model(&crypto_model.OneTimePreKey{}).
		Where("user_id = ?", userID).
		Count(&count).Error
	return count, err
}
