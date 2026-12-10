package migrations

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// seedProviderSources puts the pre-Sprint-7 configuration on the test app:
// a Discord provider configured in the PocketBase Admin UI (users.OAuth2),
// a Google pair in the legacy columns, and (optionally) a twitter record
// the new tab already saved.
func seedProviderSources(t *testing.T, withTwitterRecord bool) *tests.TestApp {
	t.Helper()
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatalf("failed to boot test app: %v", err)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatalf("users collection missing: %v", err)
	}
	users.OAuth2.Enabled = true
	// PocketBase validates provider names against its registry on save, so
	// an unknown id cannot seed here — the migration's catalog skip is a
	// belt-and-braces guard pinned by TestAuthProvidersMigrateCatalogPin.
	users.OAuth2.Providers = []core.OAuth2ProviderConfig{
		{Name: "discord", ClientId: "pb-discord-id", ClientSecret: "pb-discord-secret"},
	}
	if err := app.Save(users); err != nil {
		t.Fatalf("failed to seed users.OAuth2: %v", err)
	}

	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		t.Fatalf("forum_settings singleton missing: %v", err)
	}
	rec.Set("google_client_id", "legacy-google-id")
	rec.Set("google_client_secret", "legacy-google-secret")
	providers := map[string]any{}
	if withTwitterRecord {
		providers["twitter"] = map[string]any{
			"enabled":      true,
			"clientId":     "tab-twitter-id",
			"clientSecret": "tab-twitter-secret",
		}
	}
	seeded, err := json.Marshal(providers)
	if err != nil {
		t.Fatalf("marshal seed providers: %v", err)
	}
	rec.Set("auth_providers", types.JSONRaw(seeded))
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to seed forum_settings: %v", err)
	}
	return app
}

func readAuthProviders(t *testing.T, app *tests.TestApp) map[string]map[string]any {
	t.Helper()
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		t.Fatalf("forum_settings singleton missing: %v", err)
	}
	out := map[string]map[string]any{}
	switch v := rec.Get("auth_providers").(type) {
	case types.JSONRaw:
		if err := json.Unmarshal(v, &out); err != nil {
			t.Fatalf("auth_providers does not decode: %v", err)
		}
	case map[string]any:
		for key, val := range v {
			if mval, ok := val.(map[string]any); ok {
				out[key] = mval
			}
		}
	default:
		t.Fatalf("auth_providers has unexpected shape %T", v)
	}
	return out
}

func TestAuthProvidersMigrateCarriesPocketBaseAndLegacyProviders(t *testing.T) {
	app := seedProviderSources(t, false)
	defer app.Cleanup()

	if err := applyAuthProvidersMigrate(app); err != nil {
		t.Fatalf("apply failed: %v", err)
	}
	got := readAuthProviders(t, app)

	discord, ok := got["discord"]
	if !ok {
		t.Fatal("the PocketBase-configured discord provider must be carried into auth_providers")
	}
	if discord["clientId"] != "pb-discord-id" || discord["clientSecret"] != "pb-discord-secret" {
		t.Fatalf("discord credentials not carried faithfully: %v", discord)
	}
	if discord["enabled"] != true {
		t.Fatal("a provider live in users.OAuth2 must migrate as enabled")
	}

	google, ok := got["google"]
	if !ok {
		t.Fatal("the legacy Google columns must migrate into a google record")
	}
	if google["clientId"] != "legacy-google-id" || google["clientSecret"] != "legacy-google-secret" {
		t.Fatalf("legacy google credentials not carried faithfully: %v", google)
	}

}

func TestAuthProvidersMigrateNeverOverwritesTabRecordsAndIsIdempotent(t *testing.T) {
	app := seedProviderSources(t, true)
	defer app.Cleanup()

	// A tab-saved twitter record whose credentials differ from nothing in
	// the old sources — it must survive untouched, and a second apply
	// must change nothing.
	if err := applyAuthProvidersMigrate(app); err != nil {
		t.Fatalf("first apply failed: %v", err)
	}
	first := readAuthProviders(t, app)
	if first["twitter"]["clientId"] != "tab-twitter-id" {
		t.Fatalf("tab-saved record was overwritten: %v", first["twitter"])
	}

	if err := applyAuthProvidersMigrate(app); err != nil {
		t.Fatalf("second apply failed: %v", err)
	}
	second := readAuthProviders(t, app)
	if len(second) != len(first) {
		t.Fatalf("second apply changed the record count: %d -> %d", len(first), len(second))
	}
	for id, rec := range first {
		if second[id]["clientId"] != rec["clientId"] || second[id]["clientSecret"] != rec["clientSecret"] {
			t.Fatalf("second apply changed %q: %v -> %v", id, rec, second[id])
		}
	}
}

// TestAuthProvidersMigrateCatalogPin keeps the migration's restated
// catalog in lockstep with the platform catalog it mirrors.
func TestAuthProvidersMigrateCatalogPin(t *testing.T) {
	raw, err := os.ReadFile("../platform/pocketbase/auth_providers.go")
	if err != nil {
		t.Fatalf("read platform catalog: %v", err)
	}
	src := string(raw)
	for _, id := range []string{"google", "apple", "microsoft", "discord", "vk", "yandex",
		"github", "facebook", "instagram2", "twitch", "twitter", "spotify", "gitlab", "kakao", "oidc"} {
		if !authProvidersMigrateCatalogHas(id) {
			t.Errorf("migration catalog is missing %q", id)
		}
		if !strings.Contains(src, `"`+id+`"`) {
			t.Errorf("platform catalog no longer carries %q — update the migration mirror", id)
		}
	}
	if authProvidersMigrateCatalogHas("telegram") {
		t.Error("telegram has no legacy source and must not be in the migration catalog")
	}
}
