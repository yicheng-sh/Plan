package http_model

import "time"

// PushSubscription stores Web Push endpoint metadata for 0-byte zero-knowledge wakeups.
type PushSubscription struct {
	ID        uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    uint64    `gorm:"not null;index" json:"user_id"`
	Endpoint  string    `gorm:"type:varchar(512);uniqueIndex;not null" json:"endpoint"`
	P256dh    string    `gorm:"type:varchar(255);not null;default:''" json:"p256dh"`
	Auth      string    `gorm:"type:varchar(255);not null;default:''" json:"auth"`
	UserAgent string    `gorm:"type:varchar(255);not null;default:''" json:"user_agent"`
	CreatedAt time.Time `gorm:"not null" json:"created_at"`
	UpdatedAt time.Time `gorm:"not null" json:"updated_at"`
}

func (PushSubscription) TableName() string {
	return "push_subscriptions"
}

type PushSubscriptionKeysDTO struct {
	P256dh string `json:"p256dh" binding:"omitempty,max=255"`
	Auth   string `json:"auth" binding:"omitempty,max=255"`
}

type SubscribePushRequest struct {
	Endpoint string                  `json:"endpoint" binding:"required,max=512"`
	Keys     PushSubscriptionKeysDTO `json:"keys"`
}

type UnsubscribePushRequest struct {
	Endpoint string `json:"endpoint" binding:"required,max=512"`
}

type VAPIDPublicKeyResponse struct {
	PublicKey string `json:"public_key"`
	Enabled   bool   `json:"enabled"`
}
