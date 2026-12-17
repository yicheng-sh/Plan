package service

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"

	"github.com/google/uuid"
)

var (
	ErrMediaFileTooLarge = errors.New("加密文件大小超过上限")
	ErrMediaInvalidSize  = errors.New("文件大小必须大于 0")
	ErrMediaInvalidKey   = errors.New("无效的媒体对象标识")
	ErrMediaExpired      = errors.New("该加密媒体文件已超过留存期并被清理")
	ErrMediaForbidden    = errors.New("无权访问该加密媒体文件")

	safeObjectKeyPattern = regexp.MustCompile(`^[a-zA-Z0-9._-]{8,128}$`)
)

type MediaService struct {
	mediaDAO         dao.MediaDAO
	contactDAO       dao.ContactDAO
	storage          ObjectStorage
	maxFileSizeBytes uint64
	retentionDays    int
	presignTTL       time.Duration
}

func NewMediaService(mediaDAO dao.MediaDAO, contactDAO dao.ContactDAO, storage ObjectStorage, cfg config.MediaConfig) *MediaService {
	maxMB := cfg.MaxFileSizeMB
	if maxMB <= 0 {
		maxMB = 50
	}
	retention := cfg.RetentionDays
	if retention <= 0 {
		retention = 7
	}
	ttlMins := cfg.PresignTTLMinutes
	if ttlMins <= 0 {
		ttlMins = 15
	}
	return &MediaService{
		mediaDAO:         mediaDAO,
		contactDAO:       contactDAO,
		storage:          storage,
		maxFileSizeBytes: uint64(maxMB) * 1024 * 1024,
		retentionDays:    retention,
		presignTTL:       time.Duration(ttlMins) * time.Minute,
	}
}

func (s *MediaService) PresignUpload(ctx context.Context, uploaderID uint64, sizeBytes uint64) (*http_model.PresignUploadResponse, error) {
	if sizeBytes == 0 {
		return nil, ErrMediaInvalidSize
	}
	if sizeBytes > s.maxFileSizeBytes {
		return nil, fmt.Errorf("%w（最大支持 %d MB）", ErrMediaFileTooLarge, s.maxFileSizeBytes/(1024*1024))
	}
	if s.storage == nil {
		return nil, ErrMediaStorageUnavailable
	}

	objectKey := uuid.NewString() + ".enc"
	now := time.Now()
	expiresAt := now.Add(time.Duration(s.retentionDays) * 24 * time.Hour)

	uploadURL, err := s.storage.PresignPutObject(ctx, objectKey, s.presignTTL)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("生成加密媒体上传预签名 URL 失败",
				"module", "media",
				"op", "presign_upload",
				"err", err,
				"user_id", uploaderID,
			)
		}
		return nil, err
	}

	obj := &http_model.MediaObject{
		ObjectKey:  objectKey,
		UploaderID: uploaderID,
		SizeBytes:  sizeBytes,
		ExpiresAt:  expiresAt,
		CreatedAt:  now,
	}
	if err := s.mediaDAO.Create(ctx, obj); err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("记录加密媒体对象元数据失败",
				"module", "media",
				"op", "presign_upload",
				"err", err,
				"user_id", uploaderID,
				"object_key", objectKey,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("签发加密媒体上传预签名 URL 成功",
			"module", "media",
			"op", "presign_upload",
			"user_id", uploaderID,
			"object_key", objectKey,
			"size_bytes", sizeBytes,
		)
	}

	return &http_model.PresignUploadResponse{
		ObjectKey: objectKey,
		UploadURL: uploadURL,
		ExpiresAt: expiresAt,
	}, nil
}

func (s *MediaService) PresignDownload(ctx context.Context, requesterID uint64, objectKey string) (*http_model.PresignDownloadResponse, error) {
	cleanKey := strings.TrimSpace(objectKey)
	if !safeObjectKeyPattern.MatchString(cleanKey) || strings.Contains(cleanKey, "..") {
		return nil, ErrMediaInvalidKey
	}
	if s.storage == nil {
		return nil, ErrMediaStorageUnavailable
	}

	obj, err := s.mediaDAO.FindByObjectKey(ctx, cleanKey)
	if err != nil {
		return nil, err
	}
	if time.Now().After(obj.ExpiresAt) {
		return nil, ErrMediaExpired
	}

	// IDOR guard: requester must be the uploader, or share an active (non-blocked) contact
	// relationship in either direction (since contacts are stored unidirectionally, a peer who
	// received a chat and replied with media may not have manually added the initiator back).
	if requesterID != obj.UploaderID {
		if s.contactDAO == nil {
			return nil, ErrMediaForbidden
		}
		blockedByUploader, err := s.contactDAO.IsBlocked(ctx, obj.UploaderID, requesterID)
		if err != nil {
			return nil, err
		}
		blockedByRequester, err := s.contactDAO.IsBlocked(ctx, requesterID, obj.UploaderID)
		if err != nil {
			return nil, err
		}
		if blockedByUploader || blockedByRequester {
			if global.Logger != nil {
				global.Logger.Warnw("拉黑关系用户尝试下载加密媒体文件，已拦截",
					"module", "media",
					"op", "presign_download",
					"user_id", requesterID,
					"uploader_id", obj.UploaderID,
					"object_key", cleanKey,
				)
			}
			return nil, ErrMediaForbidden
		}

		hasNormalRelation := false
		if c, cErr := s.contactDAO.FindByPair(ctx, obj.UploaderID, requesterID); cErr == nil && c.Status == http_model.ContactStatusNormal {
			hasNormalRelation = true
		} else if cErr != nil && !errors.Is(cErr, dao.ErrContactNotFound) {
			return nil, cErr
		}
		if !hasNormalRelation {
			if c, cErr := s.contactDAO.FindByPair(ctx, requesterID, obj.UploaderID); cErr == nil && c.Status == http_model.ContactStatusNormal {
				hasNormalRelation = true
			} else if cErr != nil && !errors.Is(cErr, dao.ErrContactNotFound) {
				return nil, cErr
			}
		}
		if !hasNormalRelation {
			if global.Logger != nil {
				global.Logger.Warnw("非联系人尝试下载加密媒体文件，已拦截",
					"module", "media",
					"op", "presign_download",
					"user_id", requesterID,
					"uploader_id", obj.UploaderID,
					"object_key", cleanKey,
				)
			}
			return nil, ErrMediaForbidden
		}
	}

	downloadURL, err := s.storage.PresignGetObject(ctx, cleanKey, s.presignTTL)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("生成加密媒体下载预签名 URL 失败",
				"module", "media",
				"op", "presign_download",
				"err", err,
				"user_id", requesterID,
				"object_key", cleanKey,
			)
		}
		return nil, err
	}

	return &http_model.PresignDownloadResponse{
		ObjectKey:   obj.ObjectKey,
		DownloadURL: downloadURL,
		SizeBytes:   obj.SizeBytes,
		ExpiresAt:   obj.ExpiresAt,
	}, nil
}

// CleanupExpiredMedia physically deletes expired ciphertext blobs from MinIO and removes DB records.
func (s *MediaService) CleanupExpiredMedia(ctx context.Context) (int64, error) {
	if s.storage == nil {
		return 0, nil
	}

	expired, err := s.mediaDAO.ListExpired(ctx, time.Now(), 200)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("查询过期加密媒体对象失败",
				"module", "media",
				"op", "cleanup_expired",
				"err", err,
			)
		}
		return 0, err
	}
	if len(expired) == 0 {
		return 0, nil
	}

	deletedIDs := make([]uint64, 0, len(expired))
	for _, obj := range expired {
		if rmErr := s.storage.RemoveObject(ctx, obj.ObjectKey); rmErr != nil {
			if global.Logger != nil {
				global.Logger.Warnw("物理删除过期 MinIO 密文对象失败，留待下次重试",
					"module", "media",
					"op", "cleanup_expired",
					"err", rmErr,
					"object_key", obj.ObjectKey,
				)
			}
			continue
		}
		deletedIDs = append(deletedIDs, obj.ID)
	}

	affected, err := s.mediaDAO.DeleteByIDs(ctx, deletedIDs)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("清理过期媒体数据库记录失败",
				"module", "media",
				"op", "cleanup_expired",
				"err", err,
			)
		}
		return 0, err
	}

	if global.Logger != nil {
		global.Logger.Infow("定时清理过期加密媒体对象完成",
			"module", "media",
			"op", "cleanup_expired",
			"deleted_count", affected,
		)
	}
	return affected, nil
}
