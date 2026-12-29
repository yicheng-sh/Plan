package dao

import (
	"context"
	"errors"
	"time"

	"Chat/src/model/http_model"

	"gorm.io/gorm"
)

var (
	ErrContactNotFound             = errors.New("contact not found")
	ErrFriendRequestNotFound       = errors.New("friend request not found")
	ErrFriendRequestAlreadyPending = errors.New("friend request already pending")
	ErrFriendRequestNotPending     = errors.New("friend request is no longer pending")
	ErrFriendRequestForbidden      = errors.New("not allowed to respond to this friend request")
	ErrAlreadyMutualContacts       = errors.New("already mutual contacts")
	ErrContactBlocked              = errors.New("contact relationship is blocked")
)

type ContactDAO interface {
	ListByUserID(ctx context.Context, userID uint64) ([]http_model.ContactItem, error)
	FindByPair(ctx context.Context, userID, peerID uint64) (*http_model.Contact, error)
	AddIdempotent(ctx context.Context, userID, peerID uint64) (*http_model.Contact, bool, error)
	UpdateStatus(ctx context.Context, userID, peerID uint64, status int8) (*http_model.Contact, error)
	Delete(ctx context.Context, userID, peerID uint64) error
	IsBlocked(ctx context.Context, userID, peerID uint64) (bool, error)
	AreMutualNormalContacts(ctx context.Context, userA, userB uint64) (bool, error)
	CreateOrAutoAcceptFriendRequest(ctx context.Context, fromUserID, toUserID uint64, message string) (*http_model.FriendRequest, bool, error)
	ListIncomingFriendRequests(ctx context.Context, userID uint64) ([]http_model.FriendRequestItem, error)
	ListOutgoingFriendRequests(ctx context.Context, userID uint64) ([]http_model.FriendRequestItem, error)
	RespondFriendRequest(ctx context.Context, userID, requestID uint64, accept bool) (*http_model.FriendRequest, error)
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
// Rejects with ErrContactBlocked whenever either side has blocked the other.
func (d *GormContactDAO) AddIdempotent(ctx context.Context, userID, peerID uint64) (*http_model.Contact, bool, error) {
	var result http_model.Contact
	var created bool

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		blocked, err := eitherSideBlockedTx(tx, userID, peerID)
		if err != nil {
			return err
		}
		if blocked {
			return ErrContactBlocked
		}

		err = tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&result).Error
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
// If blocking a non-contact, creates a blocked contact row inside the transaction,
// and atomically rejects any pending friend requests in either direction between the pair.
func (d *GormContactDAO) UpdateStatus(ctx context.Context, userID, peerID uint64, status int8) (*http_model.Contact, error) {
	var contact http_model.Contact
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		rejectPendingBetweenPair := func() error {
			if status != http_model.ContactStatusBlocked || !tx.Migrator().HasTable(&http_model.FriendRequest{}) {
				return nil
			}
			now := time.Now()
			return tx.Model(&http_model.FriendRequest{}).
				Where(
					"((from_user_id = ? AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = ?)) AND status = ?",
					userID, peerID, peerID, userID, http_model.FriendRequestStatusPending,
				).
				Updates(map[string]interface{}{
					"status":     http_model.FriendRequestStatusRejected,
					"updated_at": now,
				}).Error
		}

		err := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&contact).Error
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				if status == http_model.ContactStatusBlocked {
					contact = http_model.Contact{
						UserID: userID,
						PeerID: peerID,
						Status: http_model.ContactStatusBlocked,
					}
					if err := tx.Create(&contact).Error; err != nil {
						return err
					}
					return rejectPendingBetweenPair()
				}
				return ErrContactNotFound
			}
			return err
		}
		if contact.Status != status {
			if err := tx.Model(&contact).Update("status", status).Error; err != nil {
				return err
			}
			contact.Status = status
		}
		return rejectPendingBetweenPair()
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

// AreMutualNormalContacts verifies both users have active normal contact records for each other (neither blocked).
func (d *GormContactDAO) AreMutualNormalContacts(ctx context.Context, userA, userB uint64) (bool, error) {
	if userA == 0 || userB == 0 || userA == userB {
		return false, nil
	}
	var count int64
	err := d.db.WithContext(ctx).
		Model(&http_model.Contact{}).
		Where(
			"((user_id = ? AND peer_id = ?) OR (user_id = ? AND peer_id = ?)) AND status = ?",
			userA, userB, userB, userA, http_model.ContactStatusNormal,
		).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count >= 2, nil
}

func upsertNormalContactTx(tx *gorm.DB, userID, peerID uint64) error {
	var existing http_model.Contact
	err := tx.Where("user_id = ? AND peer_id = ?", userID, peerID).First(&existing).Error
	if err == nil {
		if existing.Status != http_model.ContactStatusNormal {
			return tx.Model(&existing).Update("status", http_model.ContactStatusNormal).Error
		}
		return nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return err
	}
	row := http_model.Contact{
		UserID: userID,
		PeerID: peerID,
		Status: http_model.ContactStatusNormal,
	}
	if err := tx.Create(&row).Error; err != nil && !isUniqueConstraintErr(err) {
		return err
	}
	return nil
}

func eitherSideBlockedTx(tx *gorm.DB, userA, userB uint64) (bool, error) {
	var count int64
	err := tx.Model(&http_model.Contact{}).
		Where(
			"((user_id = ? AND peer_id = ?) OR (user_id = ? AND peer_id = ?)) AND status = ?",
			userA, userB, userB, userA, http_model.ContactStatusBlocked,
		).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// CreateOrAutoAcceptFriendRequest atomically creates a pending friend request, rejects duplicates,
// or auto-accepts mutually in one transaction if the target already sent a pending request to the requester.
func (d *GormContactDAO) CreateOrAutoAcceptFriendRequest(
	ctx context.Context,
	fromUserID, toUserID uint64,
	message string,
) (*http_model.FriendRequest, bool, error) {
	var result http_model.FriendRequest
	var autoAccepted bool

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		blocked, err := eitherSideBlockedTx(tx, fromUserID, toUserID)
		if err != nil {
			return err
		}
		if blocked {
			return ErrContactBlocked
		}

		// Check if already mutual normal contacts
		var mutualCount int64
		if err := tx.Model(&http_model.Contact{}).
			Where(
				"((user_id = ? AND peer_id = ?) OR (user_id = ? AND peer_id = ?)) AND status = ?",
				fromUserID, toUserID, toUserID, fromUserID, http_model.ContactStatusNormal,
			).
			Count(&mutualCount).Error; err != nil {
			return err
		}
		if mutualCount >= 2 {
			return ErrAlreadyMutualContacts
		}

		// If target already has a pending request to requester, auto-accept mutually in one transaction
		var reverse http_model.FriendRequest
		revErr := tx.Where("from_user_id = ? AND to_user_id = ? AND status = ?", toUserID, fromUserID, http_model.FriendRequestStatusPending).
			First(&reverse).Error
		if revErr == nil {
			now := time.Now()
			if err := tx.Model(&reverse).Updates(map[string]interface{}{
				"status":     http_model.FriendRequestStatusAccepted,
				"updated_at": now,
			}).Error; err != nil {
				return err
			}
			if err := upsertNormalContactTx(tx, fromUserID, toUserID); err != nil {
				return err
			}
			if err := upsertNormalContactTx(tx, toUserID, fromUserID); err != nil {
				return err
			}
			reverse.Status = http_model.FriendRequestStatusAccepted
			reverse.UpdatedAt = now
			result = reverse
			autoAccepted = true
			return nil
		}
		if !errors.Is(revErr, gorm.ErrRecordNotFound) {
			return revErr
		}

		// Check existing (from -> to) request row
		var existing http_model.FriendRequest
		exErr := tx.Where("from_user_id = ? AND to_user_id = ?", fromUserID, toUserID).First(&existing).Error
		if exErr == nil {
			if existing.Status == http_model.FriendRequestStatusPending {
				return ErrFriendRequestAlreadyPending
			}
			now := time.Now()
			if err := tx.Model(&existing).Updates(map[string]interface{}{
				"message":    message,
				"status":     http_model.FriendRequestStatusPending,
				"created_at": now,
				"updated_at": now,
			}).Error; err != nil {
				return err
			}
			existing.Message = message
			existing.Status = http_model.FriendRequestStatusPending
			existing.CreatedAt = now
			existing.UpdatedAt = now
			result = existing
			return nil
		}
		if !errors.Is(exErr, gorm.ErrRecordNotFound) {
			return exErr
		}

		result = http_model.FriendRequest{
			FromUserID: fromUserID,
			ToUserID:   toUserID,
			Message:    message,
			Status:     http_model.FriendRequestStatusPending,
		}
		if err := tx.Create(&result).Error; err != nil {
			if isUniqueConstraintErr(err) {
				return ErrFriendRequestAlreadyPending
			}
			return err
		}
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	return &result, autoAccepted, nil
}

func (d *GormContactDAO) ListIncomingFriendRequests(ctx context.Context, userID uint64) ([]http_model.FriendRequestItem, error) {
	items := make([]http_model.FriendRequestItem, 0)
	err := d.db.WithContext(ctx).
		Table("friend_requests").
		Select("friend_requests.id AS id, friend_requests.from_user_id AS from_user_id, friend_requests.to_user_id AS to_user_id, users.id AS peer_id, users.username AS username, users.nickname AS nickname, users.avatar_url AS avatar_url, users.bio AS bio, friend_requests.message AS message, friend_requests.status AS status, friend_requests.created_at AS created_at, friend_requests.updated_at AS updated_at").
		Joins("INNER JOIN users ON users.id = friend_requests.from_user_id").
		Where("friend_requests.to_user_id = ?", userID).
		Order("friend_requests.status ASC, friend_requests.updated_at DESC, friend_requests.id DESC").
		Scan(&items).Error
	if err != nil {
		return nil, err
	}
	return items, nil
}

func (d *GormContactDAO) ListOutgoingFriendRequests(ctx context.Context, userID uint64) ([]http_model.FriendRequestItem, error) {
	items := make([]http_model.FriendRequestItem, 0)
	err := d.db.WithContext(ctx).
		Table("friend_requests").
		Select("friend_requests.id AS id, friend_requests.from_user_id AS from_user_id, friend_requests.to_user_id AS to_user_id, users.id AS peer_id, users.username AS username, users.nickname AS nickname, users.avatar_url AS avatar_url, users.bio AS bio, friend_requests.message AS message, friend_requests.status AS status, friend_requests.created_at AS created_at, friend_requests.updated_at AS updated_at").
		Joins("INNER JOIN users ON users.id = friend_requests.to_user_id").
		Where("friend_requests.from_user_id = ?", userID).
		Order("friend_requests.status ASC, friend_requests.updated_at DESC, friend_requests.id DESC").
		Scan(&items).Error
	if err != nil {
		return nil, err
	}
	return items, nil
}

// RespondFriendRequest accepts or rejects a pending incoming friend request inside a single DB transaction.
// Accepting atomically creates mutual normal contacts for both users.
func (d *GormContactDAO) RespondFriendRequest(ctx context.Context, userID, requestID uint64, accept bool) (*http_model.FriendRequest, error) {
	var req http_model.FriendRequest
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.First(&req, requestID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrFriendRequestNotFound
			}
			return err
		}
		if req.ToUserID != userID {
			return ErrFriendRequestForbidden
		}
		if req.Status != http_model.FriendRequestStatusPending {
			return ErrFriendRequestNotPending
		}

		now := time.Now()
		if !accept {
			if err := tx.Model(&req).Updates(map[string]interface{}{
				"status":     http_model.FriendRequestStatusRejected,
				"updated_at": now,
			}).Error; err != nil {
				return err
			}
			req.Status = http_model.FriendRequestStatusRejected
			req.UpdatedAt = now
			return nil
		}

		blocked, err := eitherSideBlockedTx(tx, req.FromUserID, req.ToUserID)
		if err != nil {
			return err
		}
		if blocked {
			return ErrContactBlocked
		}

		if err := tx.Model(&req).Updates(map[string]interface{}{
			"status":     http_model.FriendRequestStatusAccepted,
			"updated_at": now,
		}).Error; err != nil {
			return err
		}
		if err := upsertNormalContactTx(tx, req.FromUserID, req.ToUserID); err != nil {
			return err
		}
		if err := upsertNormalContactTx(tx, req.ToUserID, req.FromUserID); err != nil {
			return err
		}

		// Clean up any reverse pending request between the same pair if present
		_ = tx.Model(&http_model.FriendRequest{}).
			Where("from_user_id = ? AND to_user_id = ? AND status = ?", req.ToUserID, req.FromUserID, http_model.FriendRequestStatusPending).
			Updates(map[string]interface{}{
				"status":     http_model.FriendRequestStatusAccepted,
				"updated_at": now,
			}).Error

		req.Status = http_model.FriendRequestStatusAccepted
		req.UpdatedAt = now
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &req, nil
}
