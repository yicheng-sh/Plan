package test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path/filepath"
	"testing"

	"Chat/src/config"
	"Chat/src/model/crypto_model"
)

func TestV152SelfBundleHealthCheckDoesNotConsumeOTPK(t *testing.T) {
	r := setupModule4TestRouter(t)

	alice := registerTestUser(t, r, "selfcheck_alice", "Alice")
	bob := registerTestUser(t, r, "selfcheck_bob", "Bob")

	uploadReq := crypto_model.UploadKeyBundleRequest{
		RegistrationID:  7788,
		IdentityPubKey:  makeFakeBase64Key("alice-identity-pub"),
		SignedPreKeyID:  1,
		SignedPreKeyPub: makeFakeBase64Key("alice-spk-pub"),
		SignedPreKeySig: makeFakeBase64Key("alice-spk-sig"),
		OneTimePreKeys: []crypto_model.OneTimePreKeyDTO{
			{KeyID: 1, PublicKey: makeFakeBase64Key("otpk-1")},
			{KeyID: 2, PublicKey: makeFakeBase64Key("otpk-2")},
			{KeyID: 3, PublicKey: makeFakeBase64Key("otpk-3")},
		},
	}
	w, _ := doJSONRequest(t, r, http.MethodPut, "/api/v1/keys/bundle", uploadReq, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("upload bundle failed: status=%d body=%s", w.Code, w.Body.String())
	}

	// Alice queries her own bundle repeatedly (self-healing check on reload): MUST NOT consume any OTPK.
	for i := 0; i < 3; i++ {
		w, env := doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", alice.User.ID), nil, alice.Tokens.AccessToken)
		if w.Code != http.StatusOK {
			t.Fatalf("self bundle fetch %d failed: status=%d body=%s", i, w.Code, w.Body.String())
		}
		var bundle crypto_model.PreKeyBundleResponse
		if err := json.Unmarshal(env.Data, &bundle); err != nil {
			t.Fatalf("unmarshal self bundle failed: %v", err)
		}
		if bundle.RegistrationID != 7788 || bundle.IdentityPubKey != makeFakeBase64Key("alice-identity-pub") {
			t.Fatalf("unexpected self bundle payload: %+v", bundle)
		}
		if bundle.OneTimePreKey != nil {
			t.Fatalf("self bundle check must not consume OTPK, got %+v", bundle.OneTimePreKey)
		}
	}

	// Verify all 3 OTPKs remain intact.
	w, env := doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("prekey-count failed: status=%d", w.Code)
	}
	var countResp crypto_model.PreKeyCountResponse
	if err := json.Unmarshal(env.Data, &countResp); err != nil {
		t.Fatalf("unmarshal count failed: %v", err)
	}
	if countResp.RemainingCount != 3 {
		t.Fatalf("expected 3 remaining OTPKs after self checks, got %d", countResp.RemainingCount)
	}

	// Bob fetching Alice's bundle MUST still atomically consume 1 OTPK.
	w, env = doJSONRequest(t, r, http.MethodGet, fmt.Sprintf("/api/v1/keys/bundle/%d", alice.User.ID), nil, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("peer bundle fetch failed: status=%d body=%s", w.Code, w.Body.String())
	}
	var peerBundle crypto_model.PreKeyBundleResponse
	if err := json.Unmarshal(env.Data, &peerBundle); err != nil {
		t.Fatalf("unmarshal peer bundle failed: %v", err)
	}
	if peerBundle.OneTimePreKey == nil {
		t.Fatalf("expected peer bundle fetch to consume 1 OTPK")
	}

	w, env = doJSONRequest(t, r, http.MethodGet, "/api/v1/keys/prekey-count", nil, alice.Tokens.AccessToken)
	if err := json.Unmarshal(env.Data, &countResp); err != nil {
		t.Fatalf("unmarshal count after peer fetch failed: %v", err)
	}
	if countResp.RemainingCount != 2 {
		t.Fatalf("expected 2 remaining OTPKs after Bob fetch, got %d", countResp.RemainingCount)
	}
}

func TestV152Stage5ConfigEnvOverridesMinIOAndRTC(t *testing.T) {
	exampleCfgPath := filepath.Join("..", "src", "config", "config.example.yaml")

	t.Run("binds CHAT_MINIO_PUBLIC_ENDPOINT and all 6 CHAT_RTC env vars", func(t *testing.T) {
		t.Setenv("CHAT_MINIO_PUBLIC_ENDPOINT", "https://s3.example.com")
		t.Setenv("CHAT_RTC_STUN_URLS", "stun:stun.example.com:3478, stun:stun2.example.com:3478")
		t.Setenv("CHAT_RTC_TURN_URLS", "turn:turn.example.com:3478?transport=udp, turns:turn.example.com:5349?transport=tcp")
		t.Setenv("CHAT_RTC_TURN_USERNAME", "static-user")
		t.Setenv("CHAT_RTC_TURN_CREDENTIAL", "static-pass")
		t.Setenv("CHAT_RTC_TURN_SHARED_SECRET", "coturn-hmac-secret")
		t.Setenv("CHAT_RTC_TURN_TTL_SECONDS", "1800")

		cfg, err := config.Load(exampleCfgPath)
		if err != nil {
			t.Fatalf("config.Load failed: %v", err)
		}

		if cfg.MinIO.PublicEndpoint != "https://s3.example.com" {
			t.Fatalf("expected MinIO.PublicEndpoint=https://s3.example.com, got %q", cfg.MinIO.PublicEndpoint)
		}
		if len(cfg.RTC.StunURLs) != 2 || cfg.RTC.StunURLs[0] != "stun:stun.example.com:3478" || cfg.RTC.StunURLs[1] != "stun:stun2.example.com:3478" {
			t.Fatalf("unexpected RTC.StunURLs: %#v", cfg.RTC.StunURLs)
		}
		if len(cfg.RTC.TurnURLs) != 2 || cfg.RTC.TurnURLs[0] != "turn:turn.example.com:3478?transport=udp" || cfg.RTC.TurnURLs[1] != "turns:turn.example.com:5349?transport=tcp" {
			t.Fatalf("unexpected RTC.TurnURLs: %#v", cfg.RTC.TurnURLs)
		}
		if cfg.RTC.TurnUsername != "static-user" {
			t.Fatalf("expected RTC.TurnUsername=static-user, got %q", cfg.RTC.TurnUsername)
		}
		if cfg.RTC.TurnCredential != "static-pass" {
			t.Fatalf("expected RTC.TurnCredential=static-pass, got %q", cfg.RTC.TurnCredential)
		}
		if cfg.RTC.TurnSharedSecret != "coturn-hmac-secret" {
			t.Fatalf("expected RTC.TurnSharedSecret=coturn-hmac-secret, got %q", cfg.RTC.TurnSharedSecret)
		}
		if cfg.RTC.TurnTTLSeconds != 1800 {
			t.Fatalf("expected RTC.TurnTTLSeconds=1800, got %d", cfg.RTC.TurnTTLSeconds)
		}
	})

	t.Run("preserves safe defaults when env vars are unset", func(t *testing.T) {
		t.Setenv("CHAT_MINIO_PUBLIC_ENDPOINT", "")
		t.Setenv("CHAT_RTC_STUN_URLS", "")
		t.Setenv("CHAT_RTC_TURN_URLS", "")
		t.Setenv("CHAT_RTC_TURN_USERNAME", "")
		t.Setenv("CHAT_RTC_TURN_CREDENTIAL", "")
		t.Setenv("CHAT_RTC_TURN_SHARED_SECRET", "")
		t.Setenv("CHAT_RTC_TURN_TTL_SECONDS", "")

		cfg, err := config.Load(exampleCfgPath)
		if err != nil {
			t.Fatalf("config.Load failed: %v", err)
		}

		if cfg.MinIO.PublicEndpoint != "" {
			t.Fatalf("expected empty MinIO.PublicEndpoint default, got %q", cfg.MinIO.PublicEndpoint)
		}
		if len(cfg.RTC.StunURLs) != 2 {
			t.Fatalf("expected 2 default STUN URLs, got %#v", cfg.RTC.StunURLs)
		}
		if cfg.RTC.TurnTTLSeconds != 3600 {
			t.Fatalf("expected default TurnTTLSeconds=3600, got %d", cfg.RTC.TurnTTLSeconds)
		}
	})
}
