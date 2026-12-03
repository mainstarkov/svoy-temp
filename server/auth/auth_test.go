package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func perform(t *testing.T, handler http.Handler, method, path, body string, headers map[string]string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for key, value := range headers {
		r.Header.Set(key, value)
	}
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	for _, value := range cookies {
		r.AddCookie(value)
	}
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, r)
	return out
}
func expected(t *testing.T, response *httptest.ResponseRecorder, status int) map[string]any {
	t.Helper()
	if response.Code != status {
		t.Fatalf("status %d, want %d: %s", response.Code, status, response.Body)
	}
	result := make(map[string]any)
	if response.Body.Len() > 0 {
		if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
			t.Fatalf("decode response: %v", err)
		}
	}
	return result
}
func testService(t *testing.T) (*service, http.Handler) {
	t.Helper()
	dir := t.TempDir()
	s, err := newService(filepath.Join(dir, "accounts.json"))
	if err != nil {
		t.Fatal(err)
	}
	return s, s.routes(dir)
}

func TestRegistrationAndLinkedEmail(t *testing.T) {
	s, handler := testService(t)
	var sentCode string
	s.deliver = func(recipient, code, surface string) error { sentCode = code; return nil }
	result := expected(t, perform(t, handler, "POST", "/api/auth/captcha/create",
		`{"intent":"register","email":"Athlete@example.com","profile":{"firstName":"Иван","lastName":"Иванов","username":"athlete_test"}}`, nil), 201)
	id := result["challengeId"].(string)
	imageResult := perform(t, handler, "GET", result["imageUrl"].(string), "", nil)
	if imageResult.Code != 200 {
		t.Fatal(imageResult.Code)
	}
	image, err := png.Decode(bytes.NewReader(imageResult.Body.Bytes()))
	if err != nil || image.Bounds().Dx() == 0 {
		t.Fatalf("invalid CAPTCHA PNG: %v", err)
	}

	s.captchas[id].digest = s.hash("email-captcha:" + id + ":123456")
	verifyBody := fmt.Sprintf(`{"challengeId":%q,"email":"athlete@example.com","code":"123456"}`, id)
	mail := expected(t, perform(t, handler, "POST", "/api/auth/captcha/verify", verifyBody, nil), 201)
	expected(t, perform(t, handler, "POST", "/api/auth/captcha/verify", verifyBody, nil), 410)
	mailID := mail["mailChallenge"].(map[string]any)["challengeId"].(string)
	verifyEmail := fmt.Sprintf(`{"challengeId":%q,"code":%q}`, mailID, sentCode)
	registration := perform(t, handler, "POST", "/api/auth/email/verify", verifyEmail, nil)
	registered := expected(t, registration, 201)["account"].(map[string]any)
	sessionCookie := registration.Result().Cookies()[0]
	if !sessionCookie.HttpOnly || sessionCookie.Name != "line_session" {
		t.Fatal("session cookie missing")
	}
	expected(t, perform(t, handler, "POST", "/api/auth/email/verify", verifyEmail, nil), 410)
	account := expected(t, perform(t, handler, "GET", "/api/auth/session", "", nil, sessionCookie), 200)["account"].(map[string]any)
	if account["id"] != registered["id"] || account["email"] != "athlete@example.com" {
		t.Fatalf("unexpected account: %v", account)
	}

	emailLink := expected(t, perform(t, handler, "POST", "/api/account/email/start", `{"email":"second@example.com"}`, nil, sessionCookie), 201)
	linkID := emailLink["mailChallenge"].(map[string]any)["challengeId"].(string)
	verifyLink := fmt.Sprintf(`{"challengeId":%q,"code":%q}`, linkID, sentCode)
	expected(t, perform(t, handler, "POST", "/api/auth/email/verify", verifyLink, nil), 401)
	expected(t, perform(t, handler, "POST", "/api/auth/email/verify", verifyLink, nil, sessionCookie), 200)
	expected(t, perform(t, handler, "POST", "/api/auth/logout", "", nil, sessionCookie), 204)
	if value := expected(t, perform(t, handler, "GET", "/api/auth/session", "", nil, sessionCookie), 200)["account"]; value != nil {
		t.Fatal("session survived logout")
	}
	restarted, err := newService(s.store)
	if err != nil || restarted.byEmail("second@example.com") == nil {
		t.Fatalf("account was not persisted: %v", err)
	}
}

func TestGoogleOAuthThroughCoachSurface(t *testing.T) {
	t.Setenv("GOOGLE_CLIENT_ID", "fixture-client")
	t.Setenv("GOOGLE_CLIENT_SECRET", "fixture-secret")
	t.Setenv("COACH_APP_URL", "https://coach.example.test")
	t.Setenv("ATHLETE_APP_URL", "https://athlete.example.test")
	s, handler := testService(t)
	s.exchange = func(r *http.Request, flow oauthFlow, code, state, deviceID string) (identity, error) {
		if code != "fixture-code" || callbackURL(flow) != "https://coach.example.test/api/auth/oauth/google/callback" || flow.verifier == "" {
			return identity{}, fmt.Errorf("unexpected OAuth exchange")
		}
		return identity{Key: "google:fixture", Provider: "google", Email: "fixture@gmail.com", Verified: true, Name: "Иван Иванов"}, nil
	}
	headers := map[string]string{"X-Aspart-House": "coach"}
	start := perform(t, handler, "POST", "/api/auth/oauth/google/start", `{"link":false}`, headers)
	data := expected(t, start, 200)
	target, err := url.Parse(data["url"].(string))
	if err != nil {
		t.Fatal(err)
	}
	params := target.Query()
	if params.Get("redirect_uri") != "https://coach.example.test/api/auth/oauth/google/callback" || params.Get("code_challenge_method") != "S256" {
		t.Fatalf("unexpected OAuth URL: %v", target)
	}
	callbackPath := "/api/auth/oauth/google/callback?state=" + params.Get("state") + "&code=fixture-code"
	result := perform(t, handler, "GET", callbackPath, "", headers, start.Result().Cookies()...)
	if result.Code != 303 || result.Header().Get("Location") != "https://coach.example.test/account?auth=welcome" {
		t.Fatalf("unexpected callback: %d %v", result.Code, result.Header())
	}
	var sessionCookie *http.Cookie
	for _, value := range result.Result().Cookies() {
		if value.Name == "line_session" {
			sessionCookie = value
		}
	}
	if sessionCookie == nil {
		t.Fatal("session not established")
	}
	verified := expected(t, perform(t, handler, "GET", "/api/auth/session", "", headers, sessionCookie), 200)
	linked := verified["account"].(map[string]any)["identities"].([]any)[0].(map[string]any)
	if linked["provider"] != "google" || linked["identityKey"] != nil {
		t.Fatal("unexpected public identity")
	}
	repeat := perform(t, handler, "GET", callbackPath, "", headers, start.Result().Cookies()...)
	if repeat.Header().Get("Location") != "/?auth=oauth_failed" {
		t.Fatal("callback state was not one-time")
	}
}

func TestOAuthSignInFindsExistingAccountFromLegacyStore(t *testing.T) {
	t.Setenv("GOOGLE_CLIENT_ID", "fixture-client")
	t.Setenv("GOOGLE_CLIENT_SECRET", "fixture-secret")
	t.Setenv("COACH_APP_URL", "https://coach.example.test")
	dir := t.TempDir()
	store := filepath.Join(dir, "accounts.json")
	legacy := account{profile: profile{FirstName: "Иван", LastName: "Иванов", Username: "legacy_user"},
		ID: "legacy-account-1", Email: "", EmailVerified: false, Emails: []string{},
		Identities: []identity{{Key: "google:legacy-subject", Provider: "google", Name: "Иван Иванов", Username: "legacy_user", Verified: true}},
		CreatedAt:  "2026-11-30T12:00:00.000Z"}
	data, err := json.Marshal([]account{legacy})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(store, data, 0600); err != nil {
		t.Fatal(err)
	}
	s, err := newService(store)
	if err != nil {
		t.Fatal(err)
	}
	s.exchange = func(_ *http.Request, _ oauthFlow, code, _, _ string) (identity, error) {
		if code != "fixture-code" {
			return identity{}, fmt.Errorf("unexpected OAuth code")
		}
		return legacy.Identities[0], nil
	}
	s.oauthFlows["legacy-state"] = oauthFlow{provider: "google", surface: "coach", binding: "legacy-binding", expires: time.Now().Add(time.Minute)}
	response := perform(t, s.routes(dir), "GET", "/api/auth/oauth/google/callback?state=legacy-state&code=fixture-code",
		"", map[string]string{"X-Aspart-House": "coach"}, &http.Cookie{Name: "line_oauth", Value: "legacy-binding"})
	if response.Code != http.StatusSeeOther || response.Header().Get("Location") != "https://coach.example.test/account?auth=signed_in" {
		t.Fatalf("existing OAuth account was not reused: %d %s", response.Code, response.Header().Get("Location"))
	}
	var sessionCookie *http.Cookie
	for _, item := range response.Result().Cookies() {
		if item.Name == "line_session" {
			sessionCookie = item
		}
	}
	if sessionCookie == nil {
		t.Fatal("existing account sign-in did not establish a session")
	}
	active := expected(t, perform(t, s.routes(dir), "GET", "/api/auth/session", "", nil, sessionCookie), 200)["account"].(map[string]any)
	if active["id"] != legacy.ID || len(s.accounts) != 1 {
		t.Fatalf("legacy account changed or duplicated: id=%v accounts=%d", active["id"], len(s.accounts))
	}
	var stored []account
	storedBytes, readErr := os.ReadFile(store)
	if readErr != nil {
		t.Fatal(readErr)
	}
	if err = json.Unmarshal(storedBytes, &stored); err != nil || len(stored) != 1 || stored[0].ID != legacy.ID {
		t.Fatalf("legacy account data was not preserved: err=%v entries=%d", err, len(stored))
	}
}

func TestCaptchaRejectsOversizeJSON(t *testing.T) {
	_, handler := testService(t)
	expected(t, perform(t, handler, "POST", "/api/auth/captcha/create", `{"email":"`+strings.Repeat("a", 17000)+`"}`, nil), 413)
}
