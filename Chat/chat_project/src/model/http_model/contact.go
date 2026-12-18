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

const (
	FriendRequestStatusPending  int8 = 0
	FriendRequestStatusAccepted int8 = 1
	FriendRequestStatusRejected int8 = 2
)

// FriendRequest maps to the `friend_requests` table in MySQL.
type FriendRequest struct {
	ID         uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	FromUserID uint64    `gorm:"not null;index;uniqueIndex:uk_friend_req_pair" json:"from_user_id"`
	ToUserID   uint64    `gorm:"not null;index;uniqueIndex:uk_friend_req_pair" json:"to_user_id"`
	Message    string    `gorm:"type:varchar(120);not null;default:''" json:"message"`
	Status     int8      `gorm:"type:tinyint;not null;default:0;index" json:"status"`
	CreatedAt  time.Time `gorm:"not null" json:"created_at"`
	UpdatedAt  time.Time `gorm:"not null" json:"updated_at"`
}

func (FriendRequest) TableName() string {
	return "friend_requests"
}

type CreateFriendRequestPayload struct {
	ToUserID uint64 `json:"to_user_id"`
	Username string `json:"username"`
	Message  string `json:"message" binding:"omitempty,max=120"`
}

type RespondFriendRequestPayload struct {
	Action string `json:"action" binding:"required,oneof=accept reject"`
}

type FriendRequestItem struct {
	ID         uint64    `json:"id"`
	FromUserID uint64    `json:"from_user_id"`
	ToUserID   uint64    `json:"to_user_id"`
	PeerID     uint64    `json:"peer_id"`
	Username   string    `json:"username"`
	Nickname   string    `json:"nickname"`
	AvatarURL  string    `json:"avatar_url"`
	Bio        string    `json:"bio"`
	Message    string    `json:"message"`
	Status     int8      `json:"status"`
	CreatedAt  time.Time `json:"created_at"`
	UpdatedAt  time.Time `json:"updated_at"`
}

type FriendRequestListResponse struct {
	Incoming []FriendRequestItem `json:"incoming"`
	Outgoing []FriendRequestItem `json:"outgoing"`
}

type CreateFriendRequestResponse struct {
	Request      FriendRequestItem `json:"request"`
	AutoAccepted bool              `json:"auto_accepted"`
	Contact      *ContactItem      `json:"contact,omitempty"`
}

type RespondFriendRequestResponse struct {
	Request FriendRequestItem `json:"request"`
	Contact *ContactItem      `json:"contact,omitempty"`
}
