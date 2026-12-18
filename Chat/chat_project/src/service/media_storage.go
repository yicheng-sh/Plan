package service

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"Chat/src/config"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

const maxDirectReadObjectBytes = 4 * 1024 * 1024

var (
	ErrMediaStorageUnavailable = errors.New("对象存储服务暂不可用")
	ErrMediaObjectNotFound     = errors.New("对象不存在")
)

// ObjectStorage abstracts S3/MinIO presigned URL generation, direct object read/write, and removal.
type ObjectStorage interface {
	PresignPutObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error)
	PresignGetObject(ctx context.Context, objectKey string, expiry time.Duration) (string, error)
	PutObject(ctx context.Context, objectKey string, data []byte, contentType string) error
	GetObject(ctx context.Context, objectKey string) ([]byte, string, error)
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

func (s *MinIOObjectStorage) PutObject(ctx context.Context, objectKey string, data []byte, contentType string) error {
	if s.client == nil {
		return ErrMediaStorageUnavailable
	}
	reader := bytes.NewReader(data)
	_, err := s.client.PutObject(ctx, s.bucket, objectKey, reader, int64(len(data)), minio.PutObjectOptions{
		ContentType: contentType,
	})
	return err
}

func (s *MinIOObjectStorage) GetObject(ctx context.Context, objectKey string) ([]byte, string, error) {
	if s.client == nil {
		return nil, "", ErrMediaStorageUnavailable
	}
	obj, err := s.client.GetObject(ctx, s.bucket, objectKey, minio.GetObjectOptions{})
	if err != nil {
		return nil, "", mapMinIOObjectError(err)
	}
	defer func() {
		_ = obj.Close()
	}()

	info, err := obj.Stat()
	if err != nil {
		return nil, "", mapMinIOObjectError(err)
	}

	data, err := io.ReadAll(io.LimitReader(obj, maxDirectReadObjectBytes))
	if err != nil {
		return nil, "", mapMinIOObjectError(err)
	}
	return data, info.ContentType, nil
}

func (s *MinIOObjectStorage) RemoveObject(ctx context.Context, objectKey string) error {
	if s.client == nil {
		return ErrMediaStorageUnavailable
	}
	return s.client.RemoveObject(ctx, s.bucket, objectKey, minio.RemoveObjectOptions{})
}

func mapMinIOObjectError(err error) error {
	if err == nil {
		return nil
	}
	resp := minio.ToErrorResponse(err)
	if resp.Code == "NoSuchKey" || resp.Code == "NoSuchBucket" || resp.StatusCode == http.StatusNotFound {
		return ErrMediaObjectNotFound
	}
	return err
}

type memoryStoredObject struct {
	data        []byte
	contentType string
}

// MemoryObjectStorage provides an in-memory ObjectStorage implementation for local E2E testing.
type MemoryObjectStorage struct {
	mu      sync.RWMutex
	objects map[string]memoryStoredObject
}

func NewMemoryObjectStorage() *MemoryObjectStorage {
	return &MemoryObjectStorage{
		objects: make(map[string]memoryStoredObject),
	}
}

func (m *MemoryObjectStorage) PresignPutObject(_ context.Context, objectKey string, _ time.Duration) (string, error) {
	return "http://127.0.0.1/memory/" + objectKey + "?op=put", nil
}

func (m *MemoryObjectStorage) PresignGetObject(_ context.Context, objectKey string, _ time.Duration) (string, error) {
	return "http://127.0.0.1/memory/" + objectKey + "?op=get", nil
}

func (m *MemoryObjectStorage) PutObject(_ context.Context, objectKey string, data []byte, contentType string) error {
	copied := make([]byte, len(data))
	copy(copied, data)
	m.mu.Lock()
	m.objects[objectKey] = memoryStoredObject{
		data:        copied,
		contentType: contentType,
	}
	m.mu.Unlock()
	return nil
}

func (m *MemoryObjectStorage) GetObject(_ context.Context, objectKey string) ([]byte, string, error) {
	m.mu.RLock()
	item, ok := m.objects[objectKey]
	m.mu.RUnlock()
	if !ok {
		return nil, "", ErrMediaObjectNotFound
	}
	copied := make([]byte, len(item.data))
	copy(copied, item.data)
	return copied, item.contentType, nil
}

func (m *MemoryObjectStorage) RemoveObject(_ context.Context, objectKey string) error {
	m.mu.Lock()
	delete(m.objects, objectKey)
	m.mu.Unlock()
	return nil
}
