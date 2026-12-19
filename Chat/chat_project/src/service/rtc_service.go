package service

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"strings"
	"time"

	"Chat/src/config"
)

// ICEServer matches the standard WebRTC RTCIceServer JSON contract.
type ICEServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type ICEServersResponse struct {
	ICEServers []ICEServer `json:"ice_servers"`
	TTLSeconds int         `json:"ttl_seconds"`
}

type RTCService struct {
	cfg config.RTCConfig
	now func() time.Time
}

func NewRTCService(cfg config.RTCConfig) *RTCService {
	if cfg.TurnTTLSeconds <= 0 {
		cfg.TurnTTLSeconds = 3600
	}
	if len(cfg.StunURLs) == 0 {
		cfg.StunURLs = []string{
			"stun:stun.l.google.com:19302",
			"stun:stun1.l.google.com:19302",
		}
	}
	return &RTCService{
		cfg: cfg,
		now: time.Now,
	}
}

// GetICEServers builds standard STUN/TURN configuration for an authenticated user.
// When turn_shared_secret is configured (Coturn use-auth-secret), it generates ephemeral HMAC-SHA1 credentials.
func (s *RTCService) GetICEServers(userID uint64) ICEServersResponse {
	servers := make([]ICEServer, 0, 2)

	stunURLs := cleanURLList(s.cfg.StunURLs)
	if len(stunURLs) > 0 {
		servers = append(servers, ICEServer{
			URLs: stunURLs,
		})
	}

	turnURLs := cleanURLList(s.cfg.TurnURLs)
	if len(turnURLs) > 0 {
		turn := ICEServer{URLs: turnURLs}
		secret := strings.TrimSpace(s.cfg.TurnSharedSecret)
		if secret != "" {
			expiry := s.now().Unix() + int64(s.cfg.TurnTTLSeconds)
			username := fmt.Sprintf("%d:%d", expiry, userID)
			mac := hmac.New(sha1.New, []byte(secret))
			_, _ = mac.Write([]byte(username))
			turn.Username = username
			turn.Credential = base64.StdEncoding.EncodeToString(mac.Sum(nil))
		} else if s.cfg.TurnUsername != "" || s.cfg.TurnCredential != "" {
			turn.Username = s.cfg.TurnUsername
			turn.Credential = s.cfg.TurnCredential
		}
		servers = append(servers, turn)
	}

	return ICEServersResponse{
		ICEServers: servers,
		TTLSeconds: s.cfg.TurnTTLSeconds,
	}
}

func cleanURLList(in []string) []string {
	out := make([]string, 0, len(in))
	for _, u := range in {
		trimmed := strings.TrimSpace(u)
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
