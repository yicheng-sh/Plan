package wsdao

import (
	"context"
	"errors"
	"strings"
	"time"

	"Chat/src/model/http_model"
	"Chat/src/model/webSocket_model"

	"gorm.io/gorm"
)

var (
	ErrOfflineMessageNotFound = errors.New("offline message not found")
)

type UserPrivacy struct {
	HideOnline      bool
	HideReadReceipt bool
}

// WSDAO encapsulates all database operations required by the WebSocket layer.
// Per AGENTS.md red line #3, the WebSocket layer must NEVER touch global.DB directly.
type WSDAO interface {
	IsBlockedByReceiver(ctx context.Context, receiverID, senderID uint64) (bool, error)
	GetUserPrivacy(ctx context.Context, userID uint64) (UserPrivacy, error)
	SaveOfflineMessage(ctx context.Context, msg *webSocket_model.OfflineMessage) (*webSocket_model.OfflineMessage, bool, error)
	ListOfflineMessages(ctx context.Context, receiverID uint64) ([]webSocket_model.OfflineMessage, error)
	AckAndDeleteOfflineMessage(ctx context.Context, receiverID uint64, serverMsgID, clientMsgID string) (*webSocket_model.OfflineMessage, error)
	DeletePendingOfflineBySenderClientID(ctx context.Context, senderID, receiverID uint64, clientMsgID string) (int64, error)
	DeleteExpiredOfflineMessages(ctx context.Context, cutoff time.Time) (int64, error)
}

type GormWSDAO struct {
	db *gorm.DB
}

func NewGormWSDAO(db *gorm.DB) *GormWSDAO {
	return &GormWSDAO{db: db}
}

func (d *GormWSDAO) IsBlockedByReceiver(ctx context.Context, receiverID, senderID uint64) (bool, error) {
	var count int64
	err := d.db.WithContext(ctx).
		Model(&http_model.Contact{}).
		Where("user_id = ? AND peer_id = ? AND status = ?", receiverID, senderID, http_model.ContactStatusBlocked).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

func (d *GormWSDAO) GetUserPrivacy(ctx context.Context, userID uint64) (UserPrivacy, error) {
	var user http_model.User
	err := d.db.WithContext(ctx).
		Select("hide_online", "hide_read_receipt").
		Where("id = ?", userID).
		First(&user).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return UserPrivacy{}, nil
		}
		return UserPrivacy{}, err
	}
	return UserPrivacy{
		HideOnline:      user.HideOnline,
		HideReadReceipt: user.HideReadReceipt,
	}, nil
}

// SaveOfflineMessage stores an encrypted envelope idempotently by (sender_id, receiver_id, client_msg_id, envelope_type).
// For control events (EnvelopeTypeControl), updates ciphertext in place if an updated control state arrives.
func (d *GormWSDAO) SaveOfflineMessage(ctx context.Context, msg *webSocket_model.OfflineMessage) (*webSocket_model.OfflineMessage, bool, error) {
	var saved webSocket_model.OfflineMessage
	var inserted bool

	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if msg.ClientMsgID != "" {
			err := tx.Where("sender_id = ? AND receiver_id = ? AND client_msg_id = ? AND envelope_type = ?",
				msg.SenderID, msg.ReceiverID, msg.ClientMsgID, msg.EnvelopeType).
				First(&saved).Error
			if err == nil {
				if msg.EnvelopeType == webSocket_model.EnvelopeTypeControl && saved.Ciphertext != msg.Ciphertext {
					if upErr := tx.Model(&saved).Update("ciphertext", msg.Ciphertext).Error; upErr != nil {
						return upErr
					}
					saved.Ciphertext = msg.Ciphertext
				}
				inserted = false
				return nil
			}
			if !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
		}

		saved = *msg
		if err := tx.Create(&saved).Error; err != nil {
			if isUniqueErr(err) && msg.ClientMsgID != "" {
				if fetchErr := tx.Where("sender_id = ? AND receiver_id = ? AND client_msg_id = ? AND envelope_type = ?",
					msg.SenderID, msg.ReceiverID, msg.ClientMsgID, msg.EnvelopeType).
					First(&saved).Error; fetchErr == nil {
					inserted = false
					return nil
				}
				if fetchErr := tx.Where("server_msg_id = ?", msg.ServerMsgID).First(&saved).Error; fetchErr == nil {
					inserted = false
					return nil
				}
			}
			return err
		}
		inserted = true
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	return &saved, inserted, nil
}

// ListOfflineMessages returns all queued envelopes for receiverID ordered strictly by created_at ASC, id ASC.
func (d *GormWSDAO) ListOfflineMessages(ctx context.Context, receiverID uint64) ([]webSocket_model.OfflineMessage, error) {
	rows := make([]webSocket_model.OfflineMessage, 0)
	err := d.db.WithContext(ctx).
		Where("receiver_id = ?", receiverID).
		Order("created_at ASC, id ASC").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

// AckAndDeleteOfflineMessage locates and physically deletes the acknowledged offline message inside a transaction.
func (d *GormWSDAO) AckAndDeleteOfflineMessage(ctx context.Context, receiverID uint64, serverMsgID, clientMsgID string) (*webSocket_model.OfflineMessage, error) {
	var row webSocket_model.OfflineMessage
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		q := tx.Where("receiver_id = ?", receiverID)
		if serverMsgID != "" {
			q = q.Where("server_msg_id = ?", serverMsgID)
		} else if clientMsgID != "" {
			q = q.Where("client_msg_id = ?", clientMsgID)
		} else {
			return ErrOfflineMessageNotFound
		}

		if err := q.First(&row).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrOfflineMessageNotFound
			}
			return err
		}
		return tx.Unscoped().Delete(&row).Error
	})
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// DeletePendingOfflineBySenderClientID removes an undelivered offline message when sender revokes it before delivery.
func (d *GormWSDAO) DeletePendingOfflineBySenderClientID(ctx context.Context, senderID, receiverID uint64, clientMsgID string) (int64, error) {
	var affected int64
	err := d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		res := tx.Unscoped().
			Where("sender_id = ? AND receiver_id = ? AND client_msg_id = ? AND envelope_type <> ?",
				senderID, receiverID, clientMsgID, webSocket_model.EnvelopeTypeControl).
			Delete(&webSocket_model.OfflineMessage{})
		if res.Error != nil {
			return res.Error
		}
		affected = res.RowsAffected
		return nil
	})
	return affected, err
}

// DeleteExpiredOfflineMessages purges offline envelopes older than cutoff (e.g. 30 days) for cron cleanup.
func (d *GormWSDAO) DeleteExpiredOfflineMessages(ctx context.Context, cutoff time.Time) (int64, error) {
	res := d.db.WithContext(ctx).
		Unscoped().
		Where("created_at < ?", cutoff).
		Delete(&webSocket_model.OfflineMessage{})
	return res.RowsAffected, res.Error
}

func isUniqueErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate entry") || strings.Contains(msg, "unique constraint")
}
