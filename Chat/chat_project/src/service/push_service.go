package service

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"Chat/src/config"
	"Chat/src/dao"
	"Chat/src/global"
	"Chat/src/model/http_model"

	"github.com/golang-jwt/jwt/v5"
)

const (
	defaultVAPIDSubject = "mailto:security@cipherchat.local"
	pushRequestTimeout  = 8 * time.Second
)

var (
	ErrPushDisabled        = errors.New("当前服务器未启用 Web Push 离线唤醒")
	ErrInvalidPushEndpoint = errors.New("无效或不安全的 Web Push 订阅端点（生产环境仅允许公网 HTTPS 推送网关）")
)

// PushService delivers strictly 0-byte (zero-payload) RFC 8030 + RFC 8292 ES256 VAPID wakeups.
// Neither sender identity, message ID, nor ciphertext size is ever transmitted to third-party push gateways.
type PushService struct {
	pushDAO    dao.PushDAO
	enabled    bool
	subject    string
	privKey    *ecdsa.PrivateKey
	pubKeyB64  string
	httpClient *http.Client
}

func NewPushService(pushDAO dao.PushDAO, cfg config.PushConfig) (*PushService, error) {
	subject := strings.TrimSpace(cfg.Subject)
	if subject == "" {
		subject = defaultVAPIDSubject
	}
	if !strings.HasPrefix(subject, "mailto:") && !strings.HasPrefix(subject, "https://") {
		subject = defaultVAPIDSubject
	}

	if cfg.Disabled {
		return &PushService{
			pushDAO: pushDAO,
			enabled: false,
			subject: subject,
		}, nil
	}

	var priv *ecdsa.PrivateKey
	var err error
	if strings.TrimSpace(cfg.VAPIDPrivateKey) != "" {
		priv, err = parseVAPIDPrivateKey(cfg.VAPIDPrivateKey)
		if err != nil {
			return nil, fmt.Errorf("invalid VAPID private key: %w", err)
		}
	} else {
		priv, err = ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		if err != nil {
			return nil, fmt.Errorf("generate VAPID P-256 key failed: %w", err)
		}
	}

	pubB64 := encodeUncompressedP256PublicKey(&priv.PublicKey)

	return &PushService{
		pushDAO:   pushDAO,
		enabled:   true,
		subject:   subject,
		privKey:   priv,
		pubKeyB64: pubB64,
		httpClient: &http.Client{
			Timeout: pushRequestTimeout,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				// Never follow redirects from untrusted push endpoints (SSRF defense).
				return http.ErrUseLastResponse
			},
		},
	}, nil
}

// SetHTTPTransport overrides the outbound RoundTripper (used for deterministic in-memory unit testing).
func (s *PushService) SetHTTPTransport(rt http.RoundTripper) {
	if s != nil && s.httpClient != nil && rt != nil {
		s.httpClient.Transport = rt
	}
}

func (s *PushService) GetVAPIDPublicKey() http_model.VAPIDPublicKeyResponse {
	if s == nil || !s.enabled {
		return http_model.VAPIDPublicKeyResponse{
			PublicKey: "",
			Enabled:   false,
		}
	}
	return http_model.VAPIDPublicKeyResponse{
		PublicKey: s.pubKeyB64,
		Enabled:   true,
	}
}

func (s *PushService) Subscribe(ctx context.Context, userID uint64, req http_model.SubscribePushRequest, userAgent string) error {
	if s == nil || !s.enabled || s.pushDAO == nil {
		return ErrPushDisabled
	}
	endpoint, err := s.validatePushEndpoint(req.Endpoint)
	if err != nil {
		return err
	}
	ua := strings.TrimSpace(userAgent)
	if len(ua) > 250 {
		ua = ua[:250]
	}

	sub := &http_model.PushSubscription{
		UserID:    userID,
		Endpoint:  endpoint,
		P256dh:    strings.TrimSpace(req.Keys.P256dh),
		Auth:      strings.TrimSpace(req.Keys.Auth),
		UserAgent: ua,
	}
	if err := s.pushDAO.UpsertSubscription(ctx, sub); err != nil {
		if global.Logger != nil {
			global.Logger.Errorw("保存 Web Push 离线唤醒订阅失败",
				"module", "push",
				"op", "subscribe",
				"err", err,
				"user_id", userID,
			)
		}
		return err
	}

	if global.Logger != nil {
		global.Logger.Infow("已登记零知识 Web Push 离线唤醒订阅",
			"module", "push",
			"op", "subscribe",
			"user_id", userID,
		)
	}
	return nil
}

func (s *PushService) Unsubscribe(ctx context.Context, userID uint64, endpoint string) error {
	if s == nil || s.pushDAO == nil {
		return nil
	}
	clean := strings.TrimSpace(endpoint)
	if clean == "" {
		return ErrInvalidPushEndpoint
	}
	return s.pushDAO.DeleteByEndpoint(ctx, userID, clean)
}

// NotifyWakeupAsync dispatches 0-byte VAPID push wakeups in a background goroutine with panic recovery.
func (s *PushService) NotifyWakeupAsync(targetUserID uint64) {
	if s == nil || !s.enabled || s.pushDAO == nil || targetUserID == 0 {
		return
	}
	go func() {
		defer func() {
			if r := recover(); r != nil && global.Logger != nil {
				global.Logger.Errorw("异步离线唤醒推送协程异常",
					"module", "push",
					"op", "notify_async",
					"recover", r,
					"user_id", targetUserID,
				)
			}
		}()
		ctx, cancel := context.WithTimeout(context.Background(), pushRequestTimeout)
		defer cancel()
		_ = s.NotifyWakeupSync(ctx, targetUserID)
	}()
}

// NotifyWakeupSync sends a 0-byte RFC 8030 + RFC 8292 ES256 VAPID POST to every active subscription of targetUserID.
func (s *PushService) NotifyWakeupSync(ctx context.Context, targetUserID uint64) error {
	if s == nil || !s.enabled || s.pushDAO == nil || targetUserID == 0 {
		return nil
	}
	subs, err := s.pushDAO.ListByUserID(ctx, targetUserID)
	if err != nil {
		return err
	}
	for _, sub := range subs {
		if err := s.sendZeroPayloadPush(ctx, sub.Endpoint); err != nil && global.Logger != nil {
			global.Logger.Warnw("发送零知识离线唤醒包失败",
				"module", "push",
				"op", "send_wakeup",
				"err", err,
				"user_id", targetUserID,
			)
		}
	}
	return nil
}

func (s *PushService) sendZeroPayloadPush(ctx context.Context, rawEndpoint string) error {
	endpoint, err := s.validatePushEndpoint(rawEndpoint)
	if err != nil {
		return err
	}
	parsed, err := url.Parse(endpoint)
	if err != nil {
		return ErrInvalidPushEndpoint
	}
	origin := fmt.Sprintf("%s://%s", parsed.Scheme, parsed.Host)

	vapidToken, err := s.buildVAPIDJWT(origin, time.Now().Add(12*time.Hour))
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, nil)
	if err != nil {
		return err
	}
	req.ContentLength = 0
	req.Header.Set("Content-Length", "0")
	req.Header.Set("TTL", "86400")
	req.Header.Set("Urgency", "high")
	req.Header.Set("Authorization", fmt.Sprintf("vapid t=%s, k=%s", vapidToken, s.pubKeyB64))
	req.Header.Set("Crypto-Key", fmt.Sprintf("p256ecdsa=%s", s.pubKeyB64))

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
	}()

	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		_ = s.pushDAO.DeleteStaleEndpoint(ctx, endpoint)
		return nil
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("push gateway status %d", resp.StatusCode)
	}
	return nil
}

func (s *PushService) buildVAPIDJWT(audienceOrigin string, expiresAt time.Time) (string, error) {
	claims := jwt.MapClaims{
		"aud": audienceOrigin,
		"exp": expiresAt.Unix(),
		"sub": s.subject,
	}
	token := jwt.NewWithClaims(jwt.SigningMethodES256, claims)
	return token.SignedString(s.privKey)
}

func (s *PushService) validatePushEndpoint(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 512 {
		return "", ErrInvalidPushEndpoint
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Host == "" {
		return "", ErrInvalidPushEndpoint
	}
	if strings.ToLower(parsed.Scheme) != "https" {
		return "", ErrInvalidPushEndpoint
	}

	host := strings.ToLower(parsed.Hostname())
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return "", ErrInvalidPushEndpoint
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			return "", ErrInvalidPushEndpoint
		}
	}
	return trimmed, nil
}

func encodeUncompressedP256PublicKey(pub *ecdsa.PublicKey) string {
	// SEC1 uncompressed EC point: 0x04 || X (32 bytes) || Y (32 bytes) = 65 bytes
	buf := make([]byte, 65)
	buf[0] = 0x04
	pub.X.FillBytes(buf[1:33])
	pub.Y.FillBytes(buf[33:65])
	return base64.RawURLEncoding.EncodeToString(buf)
}

func parseVAPIDPrivateKey(rawB64 string) (*ecdsa.PrivateKey, error) {
	clean := strings.TrimRight(strings.TrimSpace(rawB64), "=")
	dBytes, err := base64.RawURLEncoding.DecodeString(clean)
	if err != nil {
		dBytes, err = base64.StdEncoding.DecodeString(strings.TrimSpace(rawB64))
		if err != nil {
			return nil, err
		}
	}
	if len(dBytes) != 32 {
		return nil, errors.New("P-256 VAPID private scalar must be 32 bytes")
	}
	curve := elliptic.P256()
	d := new(big.Int).SetBytes(dBytes)
	if d.Sign() <= 0 || d.Cmp(curve.Params().N) >= 0 {
		return nil, errors.New("P-256 scalar out of range")
	}
	x, y := curve.ScalarBaseMult(dBytes)
	return &ecdsa.PrivateKey{
		PublicKey: ecdsa.PublicKey{
			Curve: curve,
			X:     x,
			Y:     y,
		},
		D: d,
	}, nil
}
