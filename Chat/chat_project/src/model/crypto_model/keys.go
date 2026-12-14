package crypto_model

import "time"

// DeviceKey maps to `device_keys` (V1.0 single-device model; public keys only).
type DeviceKey struct {
	UserID          uint64    `gorm:"primaryKey;autoIncrement:false" json:"user_id"`
	RegistrationID  uint32    `gorm:"type:int unsigned;not null" json:"registration_id"`
	IdentityPubKey  string    `gorm:"type:text;not null" json:"identity_pub_key"`
	SignedPreKeyID  uint32    `gorm:"column:signed_prekey_id;type:int unsigned;not null" json:"signed_prekey_id"`
	SignedPreKeyPub string    `gorm:"column:signed_prekey_pub;type:text;not null" json:"signed_prekey_pub"`
	SignedPreKeySig string    `gorm:"column:signed_prekey_sig;type:text;not null" json:"signed_prekey_sig"`
	UpdatedAt       time.Time `gorm:"not null" json:"updated_at"`
}

func (DeviceKey) TableName() string {
	return "device_keys"
}

// OneTimePreKey maps to `one_time_prekeys` (consumed and physically deleted atomically on fetch).
type OneTimePreKey struct {
	ID        uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    uint64    `gorm:"not null;index;uniqueIndex:uk_otpk_user_key" json:"user_id"`
	KeyID     uint32    `gorm:"column:key_id;type:int unsigned;not null;uniqueIndex:uk_otpk_user_key" json:"key_id"`
	PublicKey string    `gorm:"type:text;not null" json:"public_key"`
	CreatedAt time.Time `gorm:"not null" json:"created_at"`
}

func (OneTimePreKey) TableName() string {
	return "one_time_prekeys"
}

type OneTimePreKeyDTO struct {
	KeyID     uint32 `json:"key_id" binding:"required"`
	PublicKey string `json:"public_key" binding:"required"`
}

type UploadKeyBundleRequest struct {
	RegistrationID  uint32             `json:"registration_id"`
	IdentityPubKey  string             `json:"identity_pub_key"`
	SignedPreKeyID  uint32             `json:"signed_prekey_id"`
	SignedPreKeyPub string             `json:"signed_prekey_pub"`
	SignedPreKeySig string             `json:"signed_prekey_sig"`
	OneTimePreKeys  []OneTimePreKeyDTO `json:"one_time_prekeys"`
}

type PreKeyBundleResponse struct {
	UserID          uint64            `json:"user_id"`
	RegistrationID  uint32            `json:"registration_id"`
	IdentityPubKey  string            `json:"identity_pub_key"`
	SignedPreKeyID  uint32            `json:"signed_prekey_id"`
	SignedPreKeyPub string            `json:"signed_prekey_pub"`
	SignedPreKeySig string            `json:"signed_prekey_sig"`
	OneTimePreKey   *OneTimePreKeyDTO `json:"one_time_prekey,omitempty"`
}

type PreKeyCountResponse struct {
	RemainingCount int64 `json:"remaining_count"`
}
