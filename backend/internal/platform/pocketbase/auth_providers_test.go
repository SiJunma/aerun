package pocketbase

// Sprint 7 tests: provider reconcile (add / clear / disabled / empty-secret
// keep) and the Telegram hash verification (valid / tampered / stale).

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"strconv"
	"testing"
	"time"

	pbauth "github.com/pocketbase/pocketbase/tools/auth"
)

// signTelegramFields computes the widget hash exactly as Telegram would.
func signTelegramFields(fields map[string]string, botToken string) string {
	secret := sha256.Sum256([]byte(botToken))
	mac := hmac.New(sha256.New, secret[:])
	mac.Write([]byte(telegramDataCheckString(fields)))
	return hex.EncodeToString(mac.Sum(nil))
}

func TestTelegramHashValid(t *testing.T) {
	token := "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11"
	fields := map[string]string{
		"id":         "424242",
		"first_name": "Ada",
		"username":   "ada_lovelace",
		"auth_date":  strconv.FormatInt(time.Now().Unix(), 10),
	}
	fields["hash"] = signTelegramFields(fields, token)
	if !telegramHashValid(fields, token) {
		t.Fatal("a correctly signed payload must verify")
	}

	// Tampering with any signed field must break verification.
	tampered := map[string]string{}
	for k, v := range fields {
		tampered[k] = v
	}
	tampered["first_name"] = "Mallory"
	if telegramHashValid(tampered, token) {
		t.Fatal("a tampered payload must not verify")
	}

	// Wrong bot token must not verify.
	if telegramHashValid(fields, "wrong-token") {
		t.Fatal("a payload signed for another bot must not verify")
	}

	// Missing hash never verifies.
	noHash := map[string]string{"id": "1", "auth_date": "1"}
	if telegramHashValid(noHash, token) {
		t.Fatal("a payload without hash must not verify")
	}
}

func TestTelegramAuthFreshWindow(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	cases := []struct {
		name string
		at   int64
		want bool
	}{
		{"now", now.Unix(), true},
		{"1h ago", now.Add(-time.Hour).Unix(), true},
		{"23h59m ago", now.Add(-23*time.Hour - 59*time.Minute).Unix(), true},
		{"25h ago", now.Add(-25 * time.Hour).Unix(), false},
		{"2 days ago", now.Add(-48 * time.Hour).Unix(), false},
		{"1m in future (skew)", now.Add(time.Minute).Unix(), true},
		{"1h in future", now.Add(time.Hour).Unix(), false},
		{"zero", 0, false},
	}
	for _, c := range cases {
		if got := telegramAuthFresh(c.at, now); got != c.want {
			t.Errorf("%s: telegramAuthFresh=%v, want %v", c.name, got, c.want)
		}
	}
}

func TestProviderConfiguredPredicate(t *testing.T) {
	if (storedProvider{ClientID: "id", ClientSecret: "s"}).configured() != true {
		t.Error("id+secret must be configured")
	}
	if (storedProvider{ClientID: "id"}).configured() {
		t.Error("id without secret must not be configured")
	}
	if (storedProvider{ClientSecret: "s"}).configured() {
		t.Error("secret without id must not be configured")
	}
	if (storedProvider{ClientID: "  ", ClientSecret: "s"}).configured() {
		t.Error("blank id must not be configured")
	}
}

func TestCatalogIDsExistInPocketBaseRegistry(t *testing.T) {
	// Every oauth2/oidc catalog id must resolve in the PocketBase v0.40.4
	// registry (tools/auth) — the catalog must never invent support.
	for _, entry := range providerCatalog {
		if entry.Kind == providerKindTelegram {
			if entry.ID != "telegram" {
				t.Errorf("telegram kind entry must be the telegram id, got %q", entry.ID)
			}
			continue
		}
		if _, err := pbauth.NewProviderByName(entry.ID); err != nil {
			t.Errorf("catalog id %q (%s) is not in the PocketBase registry: %v", entry.ID, entry.Kind, err)
		}
	}
	// Instagram's registry id is instagram2 — the catalog must use it.
	if _, ok := catalogEntryByID("instagram2"); !ok {
		t.Error("catalog must contain instagram2 (the PocketBase registry id)")
	}
	if _, ok := catalogEntryByID("instagram"); ok {
		t.Error("catalog must not contain the deprecated plain instagram id")
	}
	if _, ok := catalogEntryByID("telegram"); !ok {
		t.Error("catalog must contain telegram")
	}
	if _, ok := catalogEntryByID("nonexistent-provider"); ok {
		t.Error("unknown ids must not resolve in the catalog")
	}
}

func TestValidateProviderURLs(t *testing.T) {
	ok := storedProvider{AuthURL: "https://example.com/auth", TokenURL: "https://example.com/token"}
	if err := validateProviderURLs(ok); err != nil {
		t.Errorf("valid URLs refused: %v", err)
	}
	bad := storedProvider{AuthURL: "not-a-url"}
	if err := validateProviderURLs(bad); err == nil {
		t.Error("a non-absolute authUrl must be refused")
	}
	badExtra := storedProvider{Extra: map[string]any{"jwksURL": "ftp://example.com/jwks"}}
	if err := validateProviderURLs(badExtra); err == nil {
		t.Error("a non-http jwksURL must be refused")
	}
}
