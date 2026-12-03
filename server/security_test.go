package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestStateChangesRequireSameOrigin(t *testing.T) {
	t.Setenv("ATHLETE_APP_URL", "https://svtp.duckdns.org")
	for _, origin := range []string{"", "https://coach.svtp.duckdns.org"} {
		r := httptest.NewRequest(http.MethodPost, "https://svtp.duckdns.org/api/logout", strings.NewReader("{}"))
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		(&App{}).ServeHTTP(w, r)
		if w.Code != http.StatusForbidden {
			t.Fatalf("status %d for origin %q", w.Code, origin)
		}
		if w.Header().Get("X-Frame-Options") != "DENY" || w.Header().Get("Strict-Transport-Security") == "" {
			t.Fatal("expected browser security headers")
		}
	}
}

func TestPublicHostSelectsRole(t *testing.T) {
	for host, coach := range map[string]bool{
		"svtp.duckdns.org": false, "athlete.svtp.duckdns.org": false, "admin.svtp.duckdns.org": false,
		"coach.svtp.duckdns.org": true, "trener.svtp.duckdns.org": true,
	} {
		r := httptest.NewRequest(http.MethodGet, "https://"+host+"/", nil)
		if !coach {
			r.Header.Set("X-Svoy-App", "coach")
		}
		if coachRequest(r) != coach {
			t.Fatalf("wrong role for %s", host)
		}
	}
}

func TestViewBudgetCapsPerNetworkAndGlobally(t *testing.T) {
	var budget viewBudget
	now := time.Unix(120, 0)
	for i := 1; i <= 30; i++ {
		if !budget.allow(fmt.Sprintf("2001:db8:20:30::%x", i), now) {
			t.Fatal("valid request was throttled prematurely")
		}
	}
	if budget.allow("2001:db8:20:30::ffff", now) {
		t.Fatal("IPv6 addresses on the same network had independent limits")
	}
	for i := 0; i < 270; i++ {
		if !budget.allow(fmt.Sprintf("192.0.%d.%d", i/256, i%256), now) {
			t.Fatal("global limit reached too soon")
		}
	}
	if budget.allow("192.0.2.1", now) || !budget.allow("192.0.2.1", now.Add(time.Minute)) {
		t.Fatal("global limit or reset did not work")
	}
}

func TestAdminSessionWorksOnlyOnAdminHost(t *testing.T) {
	t.Setenv("ADMIN_APP_URL", "")
	t.Setenv("NODE_ENV", "production")
	a := &App{
		db:     M{},
		admins: map[string]bool{"admin-identity": true},
		sessions: map[string]M{"fixture": {
			"lineId": "admin-identity", "role": "athlete",
			"expires": float64(time.Now().Add(time.Minute).UnixMilli()),
		}},
	}
	for host, status := range map[string]int{
		"svtp.duckdns.org": http.StatusForbidden, "athlete.svtp.duckdns.org": http.StatusForbidden,
		"admin.svtp.duckdns.org": http.StatusOK,
	} {
		r := httptest.NewRequest(http.MethodGet, "https://"+host+"/api/moderation", nil)
		r.AddCookie(&http.Cookie{Name: "aspart", Value: "fixture"})
		w := httptest.NewRecorder()
		a.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s returned %d, want %d", host, w.Code, status)
		}
	}
}
