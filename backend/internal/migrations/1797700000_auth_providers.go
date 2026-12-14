package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797700000_auth_providers.go adds the multi-provider sign-in storage
// (PLAN_Gate_Pages_Whitelist_Leak, Sprint 7):
//
//   - forum_settings.auth_providers (JSON): provider records keyed by
//     catalog id — {enabled, clientId, clientSecret, displayName, authUrl,
//     tokenUrl, userInfoUrl, extra{jwksURL, issuers[]}}. This is the ONLY
//     place provider credentials are entered; the users collection's
//     OAuth2.Providers stays derived runtime state the server reconciles
//     from here (the pattern Google already used). Legacy
//     google_client_id/google_client_secret columns are KEPT and mirrored
//     from the google record so older reads keep working.
//   - forum_settings.telegram_bot_token / telegram_bot_username (Text):
//     Telegram has no PocketBase provider, so its bot credentials live as
//     plain columns like the other secrets. The token is never returned by
//     any API — only masked/has flags.
//   - users.telegram_id (Text): the Telegram numeric user id, the identity
//     key for the custom Telegram login flow. Empty for everyone else.
//
// Seed: auth_providers {} (no records — the env/legacy Google reconcile
// still owns the collection until an admin saves a provider card).
// Revert removes the fields and the data they held.
func init() {
	m.Register(applyAuthProviders, revertAuthProviders)
}

// authProvidersMaxSize caps the whole JSON. One record per catalog entry
// (~20) with small fields stays far below this; the ceiling is a storage
// guard behind the handler's own per-field validation.
const authProvidersMaxSize = 1 << 20

func applyAuthProviders(app core.App) error {
	settings, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}
	ensureField(settings, &core.JSONField{Name: "auth_providers", MaxSize: authProvidersMaxSize})
	ensureField(settings, &core.TextField{Name: "telegram_bot_token", Max: 512})
	ensureField(settings, &core.TextField{Name: "telegram_bot_username", Max: 128})
	if err := app.Save(settings); err != nil {
		return fmt.Errorf("forum_settings auth_providers fields: %w", err)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}
	ensureField(users, &core.TextField{Name: "telegram_id", Max: 64})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users telegram_id: %w", err)
	}
	return nil
}

func revertAuthProviders(app core.App) error {
	settings, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}
	settings.Fields.RemoveByName("auth_providers")
	settings.Fields.RemoveByName("telegram_bot_token")
	settings.Fields.RemoveByName("telegram_bot_username")
	if err := app.Save(settings); err != nil {
		return err
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil || users == nil {
		return nil
	}
	if users.Fields.GetByName("telegram_id") == nil {
		return nil
	}
	users.Fields.RemoveByName("telegram_id")
	return app.Save(users)
}
