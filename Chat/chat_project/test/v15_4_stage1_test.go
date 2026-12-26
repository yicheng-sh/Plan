package test

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/crypto_model"
	"Chat/src/service"

	"github.com/glebarez/sqlite"
	"go.uber.org/zap"
	"gorm.io/gorm"
)

func setupStage1KeyDB(t *testing.T) *gorm.DB {
	t.Helper()
	global.Logger = zap.NewNop().Sugar()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("failed to open sqlite: %v", err)
	}
	if sqlDB, err := db.DB(); err == nil {
		sqlDB.SetMaxOpenConns(1)
	}
	if err := db.AutoMigrate(&crypto_model.DeviceKey{}, &crypto_model.OneTimePreKey{}); err != nil {
		t.Fatalf("failed to migrate key tables: %v", err)
	}
	return db
}

func TestV154Stage1UpsertBundlePurgesStaleOTPKsAndPreservesIncrementalReplenish(t *testing.T) {
	db := setupStage1KeyDB(t)
	keyDAO := dao.NewGormKeyDAO(db)
	ctx := context.Background()
	now := time.Now()
	const userID uint64 = 101

	// Seed initial device bundle + old OTPKs (key_id=1..3)
	oldDevice := &crypto_model.DeviceKey{
		UserID:          userID,
		RegistrationID:  1001,
		IdentityPubKey:  makeFakeBase64Key("old-identity"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("old-spk"),
		SignedPreKeySig: makeFakeBase64Key("old-sig"),
	}
	oldPreKeys := []crypto_model.OneTimePreKey{
		{UserID: userID, KeyID: 1, PublicKey: makeFakeBase64Key("old-otpk-1"), CreatedAt: now},
		{UserID: userID, KeyID: 2, PublicKey: makeFakeBase64Key("old-otpk-2"), CreatedAt: now},
		{UserID: userID, KeyID: 3, PublicKey: makeFakeBase64Key("old-otpk-3"), CreatedAt: now},
	}
	if rem, err := keyDAO.UpsertBundle(ctx, oldDevice, oldPreKeys); err != nil || rem != 3 {
		t.Fatalf("initial UpsertBundle failed: rem=%d err=%v", rem, err)
	}

	// Case 1: Full bundle upload (deviceKey != nil) with overlapping key_ids 1..3 MUST purge old OTPKs
	newDevice := &crypto_model.DeviceKey{
		UserID:          userID,
		RegistrationID:  2002,
		IdentityPubKey:  makeFakeBase64Key("new-identity"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("new-spk"),
		SignedPreKeySig: makeFakeBase64Key("new-sig"),
	}
	newPreKeys := []crypto_model.OneTimePreKey{
		{UserID: userID, KeyID: 1, PublicKey: makeFakeBase64Key("new-otpk-1"), CreatedAt: now},
		{UserID: userID, KeyID: 2, PublicKey: makeFakeBase64Key("new-otpk-2"), CreatedAt: now},
		{UserID: userID, KeyID: 3, PublicKey: makeFakeBase64Key("new-otpk-3"), CreatedAt: now},
	}
	rem, err := keyDAO.UpsertBundle(ctx, newDevice, newPreKeys)
	if err != nil {
		t.Fatalf("full UpsertBundle failed: %v", err)
	}
	if rem != 3 {
		t.Fatalf("expected remaining=3 after full upsert, got %d", rem)
	}

	var stored []crypto_model.OneTimePreKey
	if err := db.Where("user_id = ?", userID).Order("key_id ASC").Find(&stored).Error; err != nil {
		t.Fatalf("query stored OTPKs failed: %v", err)
	}
	if len(stored) != 3 {
		t.Fatalf("expected 3 stored OTPKs, got %d", len(stored))
	}
	for i, pk := range stored {
		want := makeFakeBase64Key(fmt.Sprintf("new-otpk-%d", i+1))
		if pk.PublicKey != want {
			t.Fatalf("key_id=%d expected new public key %q, got stale %q", pk.KeyID, want, pk.PublicKey)
		}
	}

	// Case 2: Incremental replenish (deviceKey == nil) with key_id=3..5 keeps existing 1..3 untouched and appends 4..5
	replenishKeys := []crypto_model.OneTimePreKey{
		{UserID: userID, KeyID: 3, PublicKey: makeFakeBase64Key("duplicate-otpk-3-should-ignore"), CreatedAt: now},
		{UserID: userID, KeyID: 4, PublicKey: makeFakeBase64Key("new-otpk-4"), CreatedAt: now},
		{UserID: userID, KeyID: 5, PublicKey: makeFakeBase64Key("new-otpk-5"), CreatedAt: now},
	}
	rem, err = keyDAO.UpsertBundle(ctx, nil, replenishKeys)
	if err != nil {
		t.Fatalf("incremental UpsertBundle failed: %v", err)
	}
	if rem != 5 {
		t.Fatalf("expected remaining=5 after incremental replenish, got %d", rem)
	}

	stored = nil
	if err := db.Where("user_id = ?", userID).Order("key_id ASC").Find(&stored).Error; err != nil {
		t.Fatalf("query stored OTPKs after replenish failed: %v", err)
	}
	if len(stored) != 5 {
		t.Fatalf("expected 5 stored OTPKs after replenish, got %d", len(stored))
	}
	if stored[2].PublicKey != makeFakeBase64Key("new-otpk-3") {
		t.Fatalf("existing key_id=3 must not be overwritten during incremental replenish, got %q", stored[2].PublicKey)
	}
	if stored[3].PublicKey != makeFakeBase64Key("new-otpk-4") || stored[4].PublicKey != makeFakeBase64Key("new-otpk-5") {
		t.Fatalf("expected new key_id=4..5 to be inserted, got %q / %q", stored[3].PublicKey, stored[4].PublicKey)
	}
}

func TestV154Stage1ServiceGetPeerBundleReadOnlyDoesNotConsumeOTPK(t *testing.T) {
	db := setupStage1KeyDB(t)
	keyDAO := dao.NewGormKeyDAO(db)
	keySvc := service.NewKeyService(keyDAO)
	ctx := context.Background()

	const targetID uint64 = 201
	const requesterID uint64 = 202

	_, err := keySvc.UploadBundle(ctx, targetID, crypto_model.UploadKeyBundleRequest{
		RegistrationID:  3344,
		IdentityPubKey:  makeFakeBase64Key("target-id-pub"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("target-spk-pub"),
		SignedPreKeySig: makeFakeBase64Key("target-spk-sig"),
		OneTimePreKeys: []crypto_model.OneTimePreKeyDTO{
			{KeyID: 1, PublicKey: makeFakeBase64Key("target-otpk-1")},
			{KeyID: 2, PublicKey: makeFakeBase64Key("target-otpk-2")},
		},
	})
	if err != nil {
		t.Fatalf("UploadBundle failed: %v", err)
	}

	beforeCount, err := keyDAO.CountPreKeys(ctx, targetID)
	if err != nil || beforeCount != 2 {
		t.Fatalf("expected beforeCount=2, got %d err=%v", beforeCount, err)
	}

	bundle, err := keySvc.GetPeerBundleReadOnly(ctx, requesterID, targetID)
	if err != nil {
		t.Fatalf("GetPeerBundleReadOnly failed: %v", err)
	}
	if bundle.UserID != targetID || bundle.RegistrationID != 3344 || bundle.IdentityPubKey != makeFakeBase64Key("target-id-pub") {
		t.Fatalf("unexpected readonly bundle: %+v", bundle)
	}
	if bundle.OneTimePreKey != nil {
		t.Fatalf("expected OneTimePreKey == nil for readonly fetch, got %+v", bundle.OneTimePreKey)
	}

	afterCount, err := keyDAO.CountPreKeys(ctx, targetID)
	if err != nil || afterCount != 2 {
		t.Fatalf("expected afterCount=2 unchanged, got %d err=%v", afterCount, err)
	}
}

func TestV154Stage1HTTPGetPeerBundleReadOnlyQueryParam(t *testing.T) {
	r := setupModule4TestRouter(t)
	alice := registerTestUser(t, r, "v154_alice", "Alice")
	bob := registerTestUser(t, r, "v154_bob", "Bob")

	uploadReq := crypto_model.UploadKeyBundleRequest{
		RegistrationID:  5566,
		IdentityPubKey:  makeFakeBase64Key("bob-id-pub"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("bob-spk-pub"),
		SignedPreKeySig: makeFakeBase64Key("bob-spk-sig"),
		OneTimePreKeys: []crypto_model.OneTimePreKeyDTO{
			{KeyID: 1, PublicKey: makeFakeBase64Key("bob-otpk-1")},
			{KeyID: 2, PublicKey: makeFakeBase64Key("bob-otpk-2")},
		},
	}
	w, _ := doJSONRequest(t, r, http.MethodPut, "/api/v1/keys/bundle", uploadReq, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("upload bundle failed: status=%d body=%s", w.Code, w.Body.String())
	}

	// Readonly query (?readonly=1) returns 200 with OneTimePreKey == nil and preserves OTPK count
	w, env := doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d?readonly=1", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("readonly GET failed: status=%d body=%s", w.Code, w.Body.String())
	}
	var roBundle crypto_model.PreKeyBundleResponse
	if err := json.Unmarshal(env.Data, &roBundle); err != nil {
		t.Fatalf("unmarshal readonly bundle failed: %v", err)
	}
	if roBundle.IdentityPubKey != makeFakeBase64Key("bob-id-pub") || roBundle.OneTimePreKey != nil {
		t.Fatalf("unexpected readonly bundle response: %+v", roBundle)
	}

	// Also verify ?readonly=true
	w, env = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d?readonly=true", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("readonly=true GET failed: status=%d body=%s", w.Code, w.Body.String())
	}
	roBundle = crypto_model.PreKeyBundleResponse{}
	if err := json.Unmarshal(env.Data, &roBundle); err != nil {
		t.Fatalf("unmarshal readonly=true bundle failed: %v", err)
	}
	if roBundle.OneTimePreKey != nil {
		t.Fatalf("expected nil OneTimePreKey for readonly=true, got %+v", roBundle.OneTimePreKey)
	}

	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, bob.Tokens.AccessToken)
	var countResp crypto_model.PreKeyCountResponse
	if err := json.Unmarshal(env.Data, &countResp); err != nil {
		t.Fatalf("unmarshal count failed: %v", err)
	}
	if countResp.RemainingCount != 2 {
		t.Fatalf("expected 2 remaining OTPKs after readonly queries, got %d", countResp.RemainingCount)
	}

	// Normal GET without readonly param consumes exactly 1 OTPK
	w, env = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", bob.User.ID), nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("normal GET failed: status=%d body=%s", w.Code, w.Body.String())
	}
	var consumedBundle crypto_model.PreKeyBundleResponse
	if err := json.Unmarshal(env.Data, &consumedBundle); err != nil {
		t.Fatalf("unmarshal consumed bundle failed: %v", err)
	}
	if consumedBundle.OneTimePreKey == nil {
		t.Fatalf("expected normal GET to consume 1 OTPK")
	}

	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, bob.Tokens.AccessToken)
	if err := json.Unmarshal(env.Data, &countResp); err != nil {
		t.Fatalf("unmarshal count after consume failed: %v", err)
	}
	if countResp.RemainingCount != 1 {
		t.Fatalf("expected 1 remaining OTPK after normal GET, got %d", countResp.RemainingCount)
	}
}
