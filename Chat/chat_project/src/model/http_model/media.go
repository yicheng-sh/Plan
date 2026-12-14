package http_model

import "time"

// MediaObject maps to `media_objects` storing metadata of encrypted blobs in MinIO/S3.
type MediaObject struct {
	ID         uint64    `gorm:"primaryKey;autoIncrement" json:"id"`
	ObjectKey  string    `gorm:"type:varchar(128);uniqueIndex;not null" json:"object_key"`
	UploaderID uint64    `gorm:"not null;index" json:"uploader_id"`
	SizeBytes  uint64    `gorm:"not null" json:"size_bytes"`
	ExpiresAt  time.Time `gorm:"not null;index" json:"expires_at"`
	CreatedAt  time.Time `gorm:"not null" json:"created_at"`
}

func (MediaObject) TableName() string {
	return "media_objects"
}

type PresignUploadRequest struct {
	SizeBytes uint64 `json:"size_bytes" binding:"required,gt=0"`
}

type PresignUploadResponse struct {
	ObjectKey string    `json:"object_key"`
	UploadURL string    `json:"upload_url"`
	ExpiresAt time.Time `json:"expires_at"`
}

type PresignDownloadResponse struct {
	ObjectKey   string    `json:"object_key"`
	DownloadURL string    `json:"download_url"`
	SizeBytes   uint64    `json:"size_bytes"`
	ExpiresAt   time.Time `json:"expires_at"`
}
