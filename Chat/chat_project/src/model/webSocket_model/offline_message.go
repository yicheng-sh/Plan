package webSocket_model

import "time"

const (
	EnvelopeTypePreKeySignal int8 = 1
	EnvelopeTypeSignal       int8 = 2
	EnvelopeTypeControl      int8 = 3
)

// OfflineMessage maps to the `offline_messages` table (zero-knowledge ciphertext envelope queue).
type OfflineMessage struct {
	ID           uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	ServerMsgID  string    `gorm:"type:varchar(36);uniqueIndex;not null" json:"server_msg_id"`
	ClientMsgID  string    `gorm:"type:varchar(36);not null;index:idx_offline_sender_client" json:"client_msg_id"`
	SenderID     uint64    `gorm:"not null;index:idx_offline_sender_client" json:"sender_id"`
	ReceiverID   uint64    `gorm:"not null;index:idx_offline_receiver_created" json:"receiver_id"`
	EnvelopeType int8      `gorm:"type:tinyint;not null" json:"envelope_type"`
	Ciphertext   string    `gorm:"type:mediumtext;not null" json:"ciphertext"`
	CreatedAt    time.Time `gorm:"not null;index:idx_offline_receiver_created;index:idx_offline_created_at" json:"created_at"`
}

func (OfflineMessage) TableName() string {
	return "offline_messages"
}
