package test

import (
	"path/filepath"
	"testing"

	"Chat/src/config"
)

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
