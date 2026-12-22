package utils

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	TokenTypeAccess  = "access"
	TokenTypeRefresh = "refresh"
)

var (
	ErrInvalidToken     = errors.New("invalid token")
	ErrExpiredToken     = errors.New("token expired")
	ErrWrongTokenType   = errors.New("wrong token type")
)

type Claims struct {
	UserID       uint64 `json:"uid"`
	Username     string `json:"uname"`
	TokenType    string `json:"typ"`
	TokenVersion uint64 `json:"tv,omitempty"`
	jwt.RegisteredClaims
}

// EffectiveTokenVersion returns the token version normalized to >= 1 for backwards compatibility
// with pre-V1.5.2 tokens that omitted the `tv` claim.
func (c *Claims) EffectiveTokenVersion() uint64 {
	if c == nil || c.TokenVersion == 0 {
		return 1
	}
	return c.TokenVersion
}

type JWTManager struct {
	secret     []byte
	accessTTL  time.Duration
	refreshTTL time.Duration
}

func NewJWTManager(secret string, accessTTLMinutes, refreshTTLHours int) *JWTManager {
	return &JWTManager{
		secret:     []byte(secret),
		accessTTL:  time.Duration(accessTTLMinutes) * time.Minute,
		refreshTTL: time.Duration(refreshTTLHours) * time.Hour,
	}
}

func (m *JWTManager) GenerateTokenPair(userID uint64, username string, tokenVersion ...uint64) (accessToken string, refreshToken string, accessExpiresIn int64, err error) {
	tv := uint64(1)
	if len(tokenVersion) > 0 && tokenVersion[0] > 0 {
		tv = tokenVersion[0]
	}
	accessToken, err = m.generate(userID, username, TokenTypeAccess, tv, m.accessTTL)
	if err != nil {
		return "", "", 0, err
	}
	refreshToken, err = m.generate(userID, username, TokenTypeRefresh, tv, m.refreshTTL)
	if err != nil {
		return "", "", 0, err
	}
	return accessToken, refreshToken, int64(m.accessTTL.Seconds()), nil
}

func (m *JWTManager) generate(userID uint64, username, tokenType string, tokenVersion uint64, ttl time.Duration) (string, error) {
	now := time.Now()
	claims := Claims{
		UserID:       userID,
		Username:     username,
		TokenType:    tokenType,
		TokenVersion: tokenVersion,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    "chat-server",
			Subject:   fmt.Sprintf("%d", userID),
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(ttl)),
		},
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return token.SignedString(m.secret)
}

func (m *JWTManager) ParseToken(tokenString, expectedType string) (*Claims, error) {
	token, err := jwt.ParseWithClaims(tokenString, &Claims{}, func(token *jwt.Token) (interface{}, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, ErrInvalidToken
		}
		return m.secret, nil
	})
	if err != nil {
		if errors.Is(err, jwt.ErrTokenExpired) {
			return nil, ErrExpiredToken
		}
		return nil, ErrInvalidToken
	}

	claims, ok := token.Claims.(*Claims)
	if !ok || !token.Valid {
		return nil, ErrInvalidToken
	}
	if expectedType != "" && claims.TokenType != expectedType {
		return nil, ErrWrongTokenType
	}
	return claims, nil
}
