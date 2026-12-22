package test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"

	"Chat/src/model/http_model"
)

func TestAddContactEnforcesAllowSearchByUsernameAndBlockGuards(t *testing.T) {
	r := setupModule2TestRouter(t)
	alice := registerTestUser(t, r, "alice_s4", "Alice")
	bob := registerTestUser(t, r, "bob_s4", "Bob")

	// 1. Bob disables allow_search_by_username
	allowFalse := false
	w, _ := doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"allow_search_by_username": allowFalse,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to disable allow_search_by_username: %d (%s)", w.Code, w.Body.String())
	}

	// Legacy POST /api/v1/contacts by username MUST return 404 (hiding existence)
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"username": bob.User.Username,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when adding hidden user by username, got %d (%s)", w.Code, w.Body.String())
	}

	// Re-enable search so we can verify block enforcement on both username and peer_id
	allowTrue := true
	w, _ = doJSONRequest(t, r, http.MethodPatch, "/api/v1/users/me", map[string]interface{}{
		"allow_search_by_username": allowTrue,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to re-enable allow_search_by_username: %d", w.Code)
	}

	// 2. Bob blocks Alice
	w, _ = doJSONRequest(t, r, http.MethodPatch, fmt.Sprintf("/api/v1/contacts/%d", alice.User.ID), map[string]int8{
		"status": http_model.ContactStatusBlocked,
	}, bob.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("failed to block alice: %d (%s)", w.Code, w.Body.String())
	}

	// Alice attempting POST /api/v1/contacts by username MUST be rejected with 403
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"username": bob.User.Username,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when blocked user adds by username, got %d (%s)", w.Code, w.Body.String())
	}

	// Alice attempting POST /api/v1/contacts by peer_id MUST also be rejected with 403
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/contacts", map[string]interface{}{
		"peer_id": bob.User.ID,
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 when blocked user adds by peer_id, got %d (%s)", w.Code, w.Body.String())
	}
}

func TestChangePasswordInvalidatesOldRefreshTokenAndAllowsNewLoginRefresh(t *testing.T) {
	r := setupModule1TestRouter(t, 50)
	alice := registerTestUser(t, r, "alice_tv", "AliceTV")
	oldRefresh := alice.Tokens.RefreshToken

	// 1. Pre-change refresh token works normally
	w, env := doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": oldRefresh,
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected initial refresh 200, got %d (%s)", w.Code, w.Body.String())
	}
	var prePair http_model.TokenPair
	if err := json.Unmarshal(env.Data, &prePair); err != nil {
		t.Fatalf("unmarshal initial refresh pair failed: %v", err)
	}

	// 2. Change password -> atomically increments token_version
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/change-password", map[string]string{
		"old_password": "StrongPassword!123",
		"new_password": "NewStrongPassword!456",
	}, alice.Tokens.AccessToken)
	if w.Code != http.StatusOK {
		t.Fatalf("expected change password 200, got %d (%s)", w.Code, w.Body.String())
	}

	// 3. BOTH the original and pre-change refreshed tokens MUST be rejected with 401
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": oldRefresh,
	}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for old refresh token after password change, got %d (%s)", w.Code, w.Body.String())
	}
	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": prePair.RefreshToken,
	}, "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for pre-change refreshed token after password change, got %d (%s)", w.Code, w.Body.String())
	}

	// 4. Re-login with new password issues fresh token_version -> refresh works cleanly
	w, env = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/login", map[string]string{
		"username": "alice_tv",
		"password": "NewStrongPassword!456",
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected login with new password 200, got %d (%s)", w.Code, w.Body.String())
	}
	var freshAuth http_model.AuthResponse
	if err := json.Unmarshal(env.Data, &freshAuth); err != nil {
		t.Fatalf("unmarshal fresh auth failed: %v", err)
	}

	w, _ = doJSONRequest(t, r, http.MethodPost, "/api/v1/auth/refresh", map[string]string{
		"refresh_token": freshAuth.Tokens.RefreshToken,
	}, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected refresh with new post-change token to succeed 200, got %d (%s)", w.Code, w.Body.String())
	}
}
