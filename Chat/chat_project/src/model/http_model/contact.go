package http_model

import "time"

const (
	ContactStatusNormal  int8 = 1
	ContactStatusBlocked int8 = 2
)

// Contact maps to the `contacts` table in MySQL.
type Contact struct {
	ID        uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	UserID    uint64    `gorm:"not null;uniqueIndex:uk_contacts_user_peer;index" json:"user_id"`
	PeerID    uint64    `gorm:"not null;uniqueIndex:uk_contacts_user_peer;index" json:"peer_id"`
	Status    int8      `gorm:"type:tinyint;not null;default:1" json:"status"`
	CreatedAt time.Time `gorm:"not null" json:"created_at"`
}

func (Contact) TableName() string {
	return "contacts"
}

// PublicUserSummary exposes minimal public profile info returned by exact username search.
type PublicUserSummary struct {
	ID        uint64 `json:"id"`
	Username  string `json:"username"`
	Nickname  string `json:"nickname"`
	AvatarURL string `json:"avatar_url"`
	Bio       string `json:"bio"`
}

func ToPublicUserSummary(u *User) PublicUserSummary {
	return PublicUserSummary{
		ID:        u.ID,
		Username:  u.Username,
		Nickname:  u.Nickname,
		AvatarURL: u.AvatarURL,
		Bio:       u.Bio,
	}
}

// ContactItem represents a contact joined with the peer's public profile.
type ContactItem struct {
	PeerID    uint64    `json:"peer_id"`
	Username  string    `json:"username"`
	Nickname  string    `json:"nickname"`
	AvatarURL string    `json:"avatar_url"`
	Bio       string    `json:"bio"`
	Status    int8      `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}

// AddContactRequest supports adding a peer by peer_id or exact username.
type AddContactRequest struct {
	PeerID   uint64 `json:"peer_id"`
	Username string `json:"username"`
}

// UpdateContactStatusRequest switches contact status between normal (1) and blocked (2).
type UpdateContactStatusRequest struct {
	Status int8 `json:"status" binding:"required,oneof=1 2"`
}
