package migrations

// 1797800000_auth_providers_migrate.go carries the pre-Sprint-7 provider
// configuration into forum_settings.auth_providers (post-verification
// brief: "при перемещении провайдеров в админку надо мигрировать уже
// существующий в покетбейс провайдер, а то я ж теперь не залогинюсь").
//
// Two old sources existed before the providers admin tab:
//
//   - users.OAuth2.Providers — a provider configured directly in the
//     PocketBase Admin UI lives ONLY here. The first PATCH from the new
//     tab live-reconciles the collection from auth_providers alone and
//     would erase it (sign-in dead). Copied in with Enabled=true: the
//     collection config IS the enabled state.
//   - forum_settings.google_client_id/google_client_secret — the
//     pre-Sprint-7 secrets card. Copied when the pair is complete and
//     users.OAuth2 carries no google entry already (the collection is
//     the fresher source when both exist; it is what sign-in actually
//     used at runtime).
//
// Rules: an id already present in auth_providers is NEVER overwritten —
// records the new tab saved are the admin's current intent. Providers
// PocketBase knows but the Sprint 7 catalog does not are skipped (the
// admin API would refuse them; inventing catalog ids is worse than
// leaving them to be re-added). Telegram has no legacy source.
//
// Revert is a no-op: the copied records are indistinguishable from
// tab-saved ones, and deleting them blind would break logins again.

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
	"github.com/pocketbase/pocketbase/tools/types"
)

func init() {
	m.Register(applyAuthProvidersMigrate, revertAuthProvidersMigrate)
}

const authProvidersMigrateCatalogMax = 1 << 20

func applyAuthProvidersMigrate(app core.App) error {
	settingsCol, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}
	if settingsCol.Fields.GetByName("auth_providers") == nil {
		return nil // pre-1797700000 schema: nothing to carry into
	}
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		return nil
	}

	existing := map[string]map[string]any{}
	switch v := rec.Get("auth_providers").(type) {
	case types.JSONRaw:
		_ = json.Unmarshal(v, &existing)
	case json.RawMessage:
		_ = json.Unmarshal(v, &existing)
	case []byte:
		if len(v) > 0 {
			_ = json.Unmarshal(v, &existing)
		}
	case string:
		if v != "" {
			_ = json.Unmarshal([]byte(v), &existing)
		}
	case map[string]any:
		for key, val := range v {
			if mval, ok := val.(map[string]any); ok {
				existing[key] = mval
			}
		}
	}
	if existing == nil {
		existing = map[string]map[string]any{}
	}

	changed := false
	carry := func(id string, record map[string]any) {
		if _, present := existing[id]; present {
			return
		}
		existing[id] = record
		changed = true
	}

	// Source 1: the users collection (PocketBase Admin UI configuration).
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err == nil && users != nil && users.OAuth2.Enabled {
		for _, p := range users.OAuth2.Providers {
			if !authProvidersMigrateCatalogHas(p.Name) {
				continue
			}
			record := map[string]any{
				"enabled":      true,
				"clientId":     strings.TrimSpace(p.ClientId),
				"clientSecret": strings.TrimSpace(p.ClientSecret),
				"displayName":  strings.TrimSpace(p.DisplayName),
				"authUrl":      strings.TrimSpace(p.AuthURL),
				"tokenUrl":     strings.TrimSpace(p.TokenURL),
				"userInfoUrl":  strings.TrimSpace(p.UserInfoURL),
			}
			if len(p.Extra) > 0 {
				record["extra"] = p.Extra
			}
			carry(p.Name, record)
		}
	}

	// Source 2: the legacy Google columns, only when the collection
	// carries no google entry (source 1 just won that race above).
	if _, present := existing["google"]; !present {
		if id := strings.TrimSpace(rec.GetString("google_client_id")); id != "" {
			if secret := strings.TrimSpace(rec.GetString("google_client_secret")); secret != "" {
				carry("google", map[string]any{
					"enabled":      true,
					"clientId":     id,
					"clientSecret": secret,
				})
			}
		}
	}

	if !changed {
		return nil
	}
	rec.Set("auth_providers", existing)
	return app.Save(rec)
}

func revertAuthProvidersMigrate(app core.App) error {
	return nil // copied records look exactly like tab-saved ones; see header
}

// authProvidersMigrateCatalogHas mirrors the Sprint 7 catalog ids from
// internal/platform/pocketbase/auth_providers.go — migrations cannot
// import the platform package (the platform registers routes on the
// migrated collections), so the closed id list is restated here and
// pinned by TestAuthProvidersMigrateCatalogPin.
func authProvidersMigrateCatalogHas(id string) bool {
	switch id {
	case "google", "apple", "microsoft", "discord", "vk", "yandex", "github",
		"facebook", "instagram2", "twitch", "twitter", "spotify", "gitlab",
		"kakao", "oidc":
		return true
	}
	return false
}
