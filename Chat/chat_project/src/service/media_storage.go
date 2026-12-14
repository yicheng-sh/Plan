package service

import (
	"context"
	"errors"
	"net/url"
	"strings"
	"time"

	"Chat/src/config"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

var (
	ErrMediaStorageUnavailable = errors.New("对象存储服务暂不可用")
)

// ObjectStorage abstracts S3/MinIO presigned URL generation and object removal.
type ObjectStorage interface {
	PresignPutObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error)
	PresignGetObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error)
	RemoveObject(ctx context.Context, objectKey string) error
}

type MinIOObjectStorage struct {
	client        *minio.Client
	presignClient *minio.Client
	bucket        string
}

func NewMinIOObjectStorage(client *minio.Client, cfg config.MinIOConfig) *MinIOObjectStorage {
	presignClient := client
	publicEP := strings.TrimSpace(cfg.PublicEndpoint)
	if publicEP != "" && publicEP != cfg.Endpoint {
		secure := cfg.UseSSL
		host := publicEP
		if strings.HasPrefix(publicEP, "https://") {
			secure = true
			host = strings.TrimPrefix(publicEP, "https://")
		} else if strings.HasPrefix(publicEP, "http://") {
			secure = false
			host = strings.TrimPrefix(publicEP, "http://")
		}
		host = strings.TrimRight(host, "/")
		if pc, err := minio.New(host, &minio.Options{
			Creds:  credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, ""),
			Secure: secure,
			Region: "us-east-1",
		}); err == nil {
			presignClient = pc
		}
	}

	return &MinIOObjectStorage{
		client:        client,
		presignClient: presignClient,
		bucket:        cfg.Bucket,
	}
}

func (s *MinIOObjectStorage) PresignPutObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error) {
	if s.presignClient == nil {
		return "", ErrMediaStorageUnavailable
	}
	u, err := s.presignClient.PresignedPutObject(ctx, s.bucket, objectKey, expiry)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

func (s *MinIOObjectStorage) PresignGetObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error) {
	if s.presignClient == nil {
		return "", ErrMediaStorageUnavailable
	}
	reqParams := make(url.Values)
	u, err := s.presignClient.PresignedGetObject(ctx, s.bucket, objectKey, expiry, reqParams)
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

func (s *MinIOObjectStorage) RemoveObject(ctx context.Context, objectKey string) error {
	if s.client == nil {
		return ErrMediaStorageUnavailable
	}
	return s.client.RemoveObject(ctx, s.bucket, objectKey, minio.RemoveObjectOptions{})
}
