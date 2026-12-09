package pocketbase

import (
	"fmt"
	"reflect"
	"strings"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/config"
)

// configureOAuth2 reconciles the sign-in providers on the users collection
// with the database records (forum_settings.auth_providers, Sprint 7) and
// the deployment environment on startup.
//
// Precedence:
//  1. Any provider records stored in `forum_settings.auth_providers` (DB) —
//     the collection is rebuilt from the enabled+configured ones (possibly
//     none: deleting/disabling the last provider disables OAuth2 entirely).
//  2. Legacy google_client_id/google_client_secret pair in the singleton
//     (a database configured before Sprint 7, mirrored by the admin API).
//  3. Complete GoogleClientID + GoogleClientSecret in `cfg` (env fallback).
//  4. Nothing set -> leave `users.OAuth2` untouched (PocketBase Admin UI
//     ownership — the pre-existing invariant).
func configureOAuth2(app core.App, cfg config.Config) error {
	providers, rec, _ := loadStoredProviders(app)
	if len(providers) > 0 {
		return reconcileOAuth2Providers(app, providers, "database")
	}

	var dbID, dbSecret string
	if rec != nil {
		dbID = strings.TrimSpace(rec.GetString("google_client_id"))
		dbSecret = strings.TrimSpace(rec.GetString("google_client_secret"))
	}
	if dbID != "" && dbSecret != "" {
		return applyGoogleOAuth2(app, dbID, dbSecret, "database")
	}

	if cfg.GoogleClientID != "" && cfg.GoogleClientSecret != "" {
		return applyGoogleOAuth2(app, cfg.GoogleClientID, cfg.GoogleClientSecret, "environment")
	}

	return nil
}

// reconcileOAuth2Providers rebuilds users.OAuth2.Providers from the stored
// records: enabled AND configured entries only, in catalog order. A stored
// configuration that yields no providers disables OAuth2 on the collection
// (this is the "last provider removed" state — distinct from "no config at
// all", which configureOAuth2 never touches). Telegram never appears here:
// it is not a PocketBase OAuth2 provider.
func reconcileOAuth2Providers(app core.App, stored map[string]storedProvider, source string) error {
	wanted := make([]core.OAuth2ProviderConfig, 0, len(providerCatalog))
	for _, entry := range providerCatalog {
		if entry.Kind == providerKindTelegram {
			continue
		}
		p, ok := stored[entry.ID]
		if !ok || !p.Enabled || !p.configured() {
			continue
		}
		wanted = append(wanted, core.OAuth2ProviderConfig{
			Name:         entry.ID,
			ClientId:     strings.TrimSpace(p.ClientID),
			ClientSecret: strings.TrimSpace(p.ClientSecret),
			AuthURL:      strings.TrimSpace(p.AuthURL),
			TokenURL:     strings.TrimSpace(p.TokenURL),
			UserInfoURL:  strings.TrimSpace(p.UserInfoURL),
			DisplayName:  strings.TrimSpace(p.DisplayName),
			Extra:        p.Extra,
		})
	}
	return applyOAuth2Providers(app, wanted, source)
}

// applyOAuth2Providers writes the wanted provider list onto the users
// collection (empty list = OAuth2 disabled). No-op when the collection
// already matches, so a steady-state boot rewrites nothing.
func applyOAuth2Providers(app core.App, providers []core.OAuth2ProviderConfig, source string) error {
	users, err := app.FindCollectionByNameOrId("users")
	if err != nil {
		return fmt.Errorf("load users collection: %w", err)
	}

	enabled := len(providers) > 0
	if users.OAuth2.Enabled == enabled && oauth2ProvidersEqual(users.OAuth2.Providers, providers) {
		return nil // already in the configured state; no write, no churn
	}

	users.OAuth2.Enabled = enabled
	if enabled {
		users.OAuth2.Providers = providers
	} else {
		users.OAuth2.Providers = nil
	}
	if err := app.Save(users); err != nil {
		return fmt.Errorf("save users collection: %w", err)
	}
	// Only the resulting state is logged — never a client id or secret.
	app.Logger().Info("users oauth2 providers reconciled", "enabled", enabled, "count", len(providers), "source", source)
	return nil
}

// applyGoogleOAuth2 is the legacy single-provider path (env fallback and the
// pre-Sprint-7 secrets card), expressed through the general reconcile.
func applyGoogleOAuth2(app core.App, clientID, clientSecret, source string) error {
	return applyOAuth2Providers(app, []core.OAuth2ProviderConfig{{
		Name:         "google",
		ClientId:     clientID,
		ClientSecret: clientSecret,
	}}, source)
}

// clearGoogleOAuth2 disables OAuth2 on the users collection. Kept for the
// legacy secrets card's clear path; the general reconcile reaches the same
// state when the last stored provider is removed.
func clearGoogleOAuth2(app core.App) error {
	return applyOAuth2Providers(app, nil, "database")
}

// oauth2ProvidersEqual compares the provider fields the reconcile owns; an
// empty slice and a nil slice count as equal so the disabled steady state does
// not rewrite the collection on every boot.
func oauth2ProvidersEqual(a, b []core.OAuth2ProviderConfig) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		x, y := a[i], b[i]
		if x.Name != y.Name ||
			x.ClientId != y.ClientId ||
			x.ClientSecret != y.ClientSecret ||
			x.AuthURL != y.AuthURL ||
			x.TokenURL != y.TokenURL ||
			x.UserInfoURL != y.UserInfoURL ||
			x.DisplayName != y.DisplayName {
			return false
		}
		if (x.PKCE == nil) != (y.PKCE == nil) {
			return false
		}
		if x.PKCE != nil && *x.PKCE != *y.PKCE {
			return false
		}
		if !reflect.DeepEqual(x.Extra, y.Extra) {
			return false
		}
	}
	return true
}
