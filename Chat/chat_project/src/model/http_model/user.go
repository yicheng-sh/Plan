package http_model

import "time"

// User maps to the `users` table in MySQL.
type User struct {
	ID              uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	Username        string    `gorm:"type:varchar(32);uniqueIndex;not null" json:"username"`
	PasswordHash    string    `gorm:"type:varchar(255);not null" json:"-"`
	Nickname        string    `gorm:"type:varchar(64);not null" json:"nickname"`
	AvatarURL       string    `gorm:"type:varchar(255);not null;default:''" json:"avatar_url"`
	Bio             string    `gorm:"type:varchar(160);not null;default:''" json:"bio"`
	HideOnline            bool      `gorm:"not null;default:false" json:"hide_online"`
	HideReadReceipt       bool      `gorm:"not null;default:false" json:"hide_read_receipt"`
	AllowSearchByUsername bool      `gorm:"not null;default:true" json:"allow_search_by_username"`
	TokenVersion          uint64    `gorm:"not null;default:1" json:"-"`
	CreatedAt             time.Time `gorm:"not null" json:"created_at"`
	UpdatedAt       time.Time `gorm:"not null" json:"updated_at"`
}

func (User) TableName() string {
	return "users"
}

type RegisterRequest struct {
	Username string `json:"username" binding:"required,chat_username"`
	Password string `json:"password" binding:"required,min=8,max=128"`
	Nickname string `json:"nickname" binding:"omitempty,max=64"`
}

type LoginRequest struct {
	Username string `json:"username" binding:"required,chat_username"`
	Password string `json:"password" binding:"required,min=1,max=128"`
}

type RefreshTokenRequest struct {
	RefreshToken string `json:"refresh_token" binding:"required"`
}

type ChangePasswordRequest struct {
	OldPassword string `json:"old_password" binding:"required,min=1,max=128"`
	NewPassword string `json:"new_password" binding:"required,min=8,max=128"`
}

type DeleteAccountRequest struct {
	Password string `json:"password" binding:"required,min=1,max=128"`
}

type UpdateProfileRequest struct {
	Nickname        *string `json:"nickname" binding:"omitempty,min=1,max=64"`
	AvatarURL       *string `json:"avatar_url" binding:"omitempty,max=255"`
	Bio             *string `json:"bio" binding:"omitempty,max=120"`
	HideOnline            *bool   `json:"hide_online"`
	HideReadReceipt       *bool   `json:"hide_read_receipt"`
	AllowSearchByUsername *bool   `json:"allow_search_by_username"`
}

type UserProfile struct {
	ID                    uint64    `json:"id"`
	Username              string    `json:"username"`
	Nickname              string    `json:"nickname"`
	AvatarURL             string    `json:"avatar_url"`
	Bio                   string    `json:"bio"`
	HideOnline            bool      `json:"hide_online"`
	HideReadReceipt       bool      `json:"hide_read_receipt"`
	AllowSearchByUsername bool      `json:"allow_search_by_username"`
	CreatedAt             time.Time `json:"created_at"`
	UpdatedAt             time.Time `json:"updated_at"`
}

func ToUserProfile(u *User) UserProfile {
	return UserProfile{
		ID:                    u.ID,
		Username:              u.Username,
		Nickname:              u.Nickname,
		AvatarURL:             u.AvatarURL,
		Bio:                   u.Bio,
		HideOnline:            u.HideOnline,
		HideReadReceipt:       u.HideReadReceipt,
		AllowSearchByUsername: u.AllowSearchByUsername,
		CreatedAt:             u.CreatedAt,
		UpdatedAt:             u.UpdatedAt,
	}
}

type TokenPair struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int64  `json:"expires_in"`
}

type AuthResponse struct {
	User   UserProfile `json:"user"`
	Tokens TokenPair   `json:"tokens"`
}
