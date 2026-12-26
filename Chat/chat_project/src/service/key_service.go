package service

import (
	"context"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/crypto_model"
)

const maxPreKeysPerUpload = 200

var (
	ErrInvalidKeyBundle  = errors.New("公钥包参数不完整或 Base64 格式无效")
	ErrTooManyPreKeys    = errors.New("单次上传的一次性预密钥数量超过上限")
	ErrKeyBundleNotFound = errors.New("对方尚未上传加密公钥包")
)

type KeyService struct {
	keyDAO dao.KeyDAO
}

func NewKeyService(keyDAO dao.KeyDAO) *KeyService {
	return &KeyService{keyDAO: keyDAO}
}

func (s *KeyService) UploadBundle(ctx context.Context, userID uint64, req crypto_model.UploadKeyBundleRequest) (int64, error) {
	if len(req.OneTimePreKeys) > maxPreKeysPerUpload {
		return 0, ErrTooManyPreKeys
	}

	hasDeviceKey := strings.TrimSpace(req.IdentityPubKey) != "" ||
		strings.TrimSpace(req.SignedPreKeyPub) != "" ||
		strings.TrimSpace(req.SignedPreKeySig) != ""

	var deviceKey *crypto_model.DeviceKey
	if hasDeviceKey {
		if req.RegistrationID == 0 || req.SignedPreKeyID == 0 ||
			!isValidBase64(req.IdentityPubKey) ||
			!isValidBase64(req.SignedPreKeyPub) ||
			!isValidBase64(req.SignedPreKeySig) {
			return 0, ErrInvalidKeyBundle
		}
		deviceKey = &crypto_model.DeviceKey{
			UserID:          userID,
			RegistrationID:  req.RegistrationID,
			IdentityPubKey:  strings.TrimSpace(req.IdentityPubKey),
			SignedPreKeyID:  req.SignedPreKeyID,
			SignedPreKeyPub: strings.TrimSpace(req.SignedPreKeyPub),
			SignedPreKeySig: strings.TrimSpace(req.SignedPreKeySig),
		}
	}

	if deviceKey == nil && len(req.OneTimePreKeys) == 0 {
		return 0, ErrInvalidKeyBundle
	}

	now := time.Now()
	preKeys := make([]crypto_model.OneTimePreKey, 0, len(req.OneTimePreKeys))
	for _, k := range req.OneTimePreKeys {
		if k.KeyID == 0 || !isValidBase64(k.PublicKey) {
			return 0, ErrInvalidKeyBundle
		}
		preKeys = append(preKeys, crypto_model.OneTimePreKey{
			UserID:    userID,
			KeyID:     k.KeyID,
			PublicKey: strings.TrimSpace(k.PublicKey),
			CreatedAt: now,
		})
	}

	remaining, err := s.keyDAO.UpsertBundle(ctx, deviceKey, preKeys)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("保存用户公钥包失败",
				"module", "key",
				"op", "upload_bundle",
				"err", err,
				"user_id", userID,
			)
		}
		return 0, err
	}

	if global.Logger != nil {
		global.Logger.Infow("用户公钥包上传成功",
			"module", "key",
			"op", "upload_bundle",
			"user_id", userID,
			"uploaded_prekeys", len(preKeys),
			"remaining_prekeys", remaining,
		)
	}
	return remaining, nil
}

func (s *KeyService) ConsumePeerBundle(ctx context.Context, requesterID, targetUserID uint64) (*crypto_model.PreKeyBundleResponse, error) {
	if targetUserID == 0 {
		return nil, ErrInvalidKeyBundle
	}

	var (
		bundle *crypto_model.PreKeyBundleResponse
		err    error
	)
	if requesterID == targetUserID {
		bundle, err = s.keyDAO.GetDeviceBundleReadOnly(ctx, targetUserID)
	} else {
		bundle, err = s.keyDAO.ConsumeBundle(ctx, targetUserID)
	}
	if err != nil {
		if errors.Is(err, dao.ErrKeyBundleNotFound) {
			return nil, ErrKeyBundleNotFound
		}
		if global.Logger != nil {
			global.Logger.Errorw("拉取对方公钥包失败",
				"module", "key",
				"op", "consume_bundle",
				"err", err,
				"user_id", requesterID,
				"peer_id", targetUserID,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("拉取对方公钥包完成",
			"module", "key",
			"op", "consume_bundle",
			"user_id", requesterID,
			"peer_id", targetUserID,
			"consumed_otpk", bundle.OneTimePreKey != nil,
		)
	}
	return bundle, nil
}

// GetPeerBundleReadOnly fetches target user's device_keys without consuming any one_time_prekey.
func (s *KeyService) GetPeerBundleReadOnly(ctx context.Context, requesterID, targetUserID uint64) (*crypto_model.PreKeyBundleResponse, error) {
	if targetUserID == 0 {
		return nil, ErrInvalidKeyBundle
	}

	bundle, err := s.keyDAO.GetDeviceBundleReadOnly(ctx, targetUserID)
	if err != nil {
		if errors.Is(err, dao.ErrKeyBundleNotFound) {
			return nil, ErrKeyBundleNotFound
		}
		if global.Logger != nil {
			global.Logger.Errorw("只读拉取对方公钥包失败",
				"module", "key",
				"op", "get_bundle_readonly",
				"err", err,
				"user_id", requesterID,
				"peer_id", targetUserID,
			)
		}
		return nil, err
	}

	if global.Logger != nil {
		global.Logger.Infow("只读拉取对方公钥包完成",
			"module", "key",
			"op", "get_bundle_readonly",
			"user_id", requesterID,
			"peer_id", targetUserID,
			"consumed_otpk", false,
		)
	}
	return bundle, nil
}

func (s *KeyService) GetPreKeyCount(ctx context.Context, userID uint64) (int64, error) {
	count, err := s.keyDAO.CountPreKeys(ctx, userID)
	if err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("查询一次性预密钥余量失败",
				"module", "key",
				"op", "prekey_count",
				"err", err,
				"user_id", userID,
			)
		}
		return 0, err
	}
	return count, nil
}

func isValidBase64(raw string) bool {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return false
	}
	decoded, err := base64.StdEncoding.DecodeString(trimmed)
	return err == nil && len(decoded) > 0
}
