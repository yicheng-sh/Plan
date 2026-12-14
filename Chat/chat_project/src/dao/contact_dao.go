package dao

import (
	"context"
	"errors"

	"Chat/src/model/http_model"

	"gorm.io/gorm"
)

var (
	ErrContactNotFound = errors.New("contact not found")
)

type ContactDAO interface {
	ListByUserID(ctx context.Context, userID uint64) ([]http_model.ContactItem, error)
	FindByPair(ctx context.Context, userID, peerID uint64) (*http_model.Contact, error)
	AddIdempotent(ctx context.Context, userID, peerID uint64) (*http_model.Contact, bool, error)
	UpdateStatus(ctx context.Context, userID, peerID uint64, status int8) (*http_model.Contact, error)
	Delete(ctx context.Context, userID, peerID uint64) error
	IsBlocked(ctx context.Context, userID, peerID uint64) (bool, error)
}

type GormContactDAO struct {
	db *gorm.DB
}

func NewGormContactDAO(db *gorm.DB) *GormContactDAO {
	return &GormContactDAO{db: db}
}

func (d *GormContactDAO) ListByUserID(ctx context.Context, userID uint64) ([]http_model.ContactItem, error) {
	items := make([]http_model.ContactItem, 0)
	err := d.db.WithContext(ctx).
		Table("contacts").
		Select("contacts.peer_id AS peer_id, users.username AS username, users.nickname AS nickname, users.avatar_url AS avatar_url, users.bio AS bio, contacts.status AS status, contacts.created_at AS created_at").
		Joins("INNER JOIN users ON users.id = contacts.peer_id").
		Where("contacts.user_id = ?", userID).
		Order("contacts.created_at DESC, contacts.id DESC").
		Scan(&items).Error
	if err != nil {
		return nil, err
	}
	return items, nil
}

func (d *GormContactDAO) FindByPair(ctx context.Context, userID, peerID uint64) (*http_model.Contact, error) {
	var contact http_model.Contact
	err := d.db.WithContext(ctx).
		Where("user_id = ? AND peer_id = ?", userID, peerID).
		First(&contact).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrContactNotFound
		}
		return nil, err
	}
	return &contact, nil
}

// AddIdempotent inserts a normal contact if missing; returns existing record if already present.
func (d *GormContactDAO) AddIdempotent(ctx context.Context, userID, peerID uint64) (*http_model.Contact, bool, error) {
	var result http_model.Contact
	var created bool

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		err := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&result).Error
		if err == nil {
			created = false
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}

		result = http_model.Contact{
			UserID: userID,
			PeerID: peerID,
			Status: http_model.ContactStatusNormal,
		}
		if err := tx.Create(&result).Error; err != nil {
			if isUniqueConstraintErr(err) {
				if fetchErr := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&result).Error; fetchErr == nil {
					created = false
					return nil
				}
			}
			return err
		}
		created = true
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	return &result, created, nil
}

// UpdateStatus updates status between normal (1) and blocked (2).
// If blocking a non-contact, creates a blocked contact row inside the transaction.
func (d *GormContactDAO) UpdateStatus(ctx context.Context, userID, peerID uint64, status int8) (*http_model.Contact, error) {
	var contact http_model.Contact
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		err := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&contact).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if status == http_model.ContactStatusBlocked {
					contact = http_model.Contact{
						UserID: userID,
						PeerID: peerID,
						Status: http_model.ContactStatusBlocked,
					}
					return tx.Create(&contact).Error
				}
				return ErrContactNotFound
			}
			return err
		}
		if contact.Status == status {
			return nil
		}
		if err := tx.Model(&contact).Update("status", status).Error; err != nil {
			return err
		}
		contact.Status = status
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &contact, nil
}

func (d *GormContactDAO) Delete(ctx context.Context, userID, peerID uint64) error {
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).Delete(&http_model.Contact{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrContactNotFound
		}
		return nil
	})
}

func (d *GormContactDAO) IsBlocked(ctx context.Context, userID, peerID uint64) (bool, error) {
	var count int64
	err := d.db.WithContext(ctx).
		Model(&http_model.Contact{}).
		Where("user_id = ? AND peer_id = ? AND status = ?", userID, peerID, http_model.ContactStatusBlocked).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}
