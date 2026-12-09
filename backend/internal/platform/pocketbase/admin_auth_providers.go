package pocketbase

// Admin API for the sign-in provider catalog (Sprint 7):
//
//	GET   /api/aerun/admin/auth-providers — catalog + masked state
//	PATCH /api/aerun/admin/auth-providers — one card per request, live-apply
//
// Both routes sit behind PermManageForum (bound in run.go). Secrets never
// leave the server raw: the state view carries masks and has-flags only,
// and the audit row records key names, never values — the same rules the
// secrets card already follows.

import (
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// providerStateView is one catalog entry's stored state as the admin UI
// sees it: secrets masked, never raw.
type providerStateView struct {
	ID                 string `json:"id"`
	Enabled            bool   `json:"enabled"`
	Configured         bool   `json:"configured"`
	ClientID           string `json:"clientId,omitempty"`
	HasClientSecret    bool   `json:"hasSecret"`
	ClientSecretMasked string `json:"secretMasked,omitempty"`
	DisplayName        string `json:"displayName,omitempty"`
	AuthURL            string `json:"authUrl,omitempty"`
	TokenURL           string `json:"tokenUrl,omitempty"`
	UserInfoURL        string `json:"userInfoUrl,omitempty"`
	BotUsername        string `json:"botUsername,omitempty"`
	HasBotToken        bool   `json:"hasBotToken,omitempty"`
	BotTokenMasked     string `json:"botTokenMasked,omitempty"`
}

// publicURLFrom returns the configured public origin stashed by the route
// group middleware (run.go), falling back to Meta.AppURL.
func publicURLFrom(e *core.RequestEvent) string {
	if v, _ := e.Get(publicURLContextKey).(string); strings.TrimSpace(v) != "" {
		return v
	}
	return e.App.Settings().Meta.AppURL
}

// telegramCredentials reads the bot token/username columns tolerantly (a
// pre-migration schema reads empty, like every other settings read).
func telegramCredentials(rec *core.Record) (token, username string) {
	if rec == nil {
		return "", ""
	}
	return strings.TrimSpace(rec.GetString("telegram_bot_token")),
		strings.TrimSpace(rec.GetString("telegram_bot_username"))
}

// listAuthProvidersHandler answers GET /api/aerun/admin/auth-providers.
func listAuthProvidersHandler(e *core.RequestEvent) error {
	providers, rec, _ := loadStoredProviders(e.App)
	botToken, botUsername := telegramCredentials(rec)

	states := make([]providerStateView, 0, len(providerCatalog))
	for _, entry := range providerCatalog {
		p := providers[entry.ID]
		view := providerStateView{
			ID:                 entry.ID,
			Enabled:            p.Enabled,
			ClientID:           strings.TrimSpace(p.ClientID),
			HasClientSecret:    strings.TrimSpace(p.ClientSecret) != "",
			ClientSecretMasked: maskSecret(p.ClientSecret),
			DisplayName:        strings.TrimSpace(p.DisplayName),
			AuthURL:            strings.TrimSpace(p.AuthURL),
			TokenURL:           strings.TrimSpace(p.TokenURL),
			UserInfoURL:        strings.TrimSpace(p.UserInfoURL),
		}
		if entry.Kind == providerKindTelegram {
			view.BotUsername = botUsername
			view.HasBotToken = botToken != ""
			view.BotTokenMasked = maskSecret(botToken)
			view.Configured = botToken != "" && botUsername != ""
		} else {
			view.Configured = p.configured()
		}
		states = append(states, view)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"catalog":     providerCatalog,
		"providers":   states,
		"redirectUrl": oauth2RedirectURL(publicURLFrom(e)),
		"request_id":  requestIDFrom(e),
	})
}

type updateProviderForm struct {
	Provider     string  `json:"provider"`
	Enabled      *bool   `json:"enabled"`
	ClientID     *string `json:"clientId"`
	ClientSecret *string `json:"clientSecret"`
	DisplayName  *string `json:"displayName"`
	AuthURL      *string `json:"authUrl"`
	TokenURL     *string `json:"tokenUrl"`
	UserInfoURL  *string `json:"userInfoUrl"`
	JWKSURL      *string `json:"jwksUrl"`
	Issuers      *string `json:"issuers"`
	BotToken     *string `json:"botToken"`
	BotUsername  *string `json:"botUsername"`
	Clear        bool    `json:"clear"`
	Delete       bool    `json:"delete"`
}

// updateAuthProviderHandler answers PATCH /api/aerun/admin/auth-providers —
// one card per request. An empty secret/token means "keep the stored one";
// clear wipes the card's secrets and disables it; delete removes the record
// (for Telegram: clears the bot columns and removes the enabled flag). The
// reconcile runs live right after the write, outside the command
// transaction — collection schema writes do not belong in it, the same
// split admin_secrets.go already makes for Google.
func updateAuthProviderHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	var form updateProviderForm
	if err := e.BindBody(&form); err != nil {
		return validationError("invalid auth provider payload")
	}
	id := strings.TrimSpace(form.Provider)
	entry, ok := catalogEntryByID(id)
	if !ok {
		return validationError("unknown auth provider")
	}
	callerID := e.Auth.Id

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		providers, rec, err := loadStoredProviders(txApp)
		if err != nil || rec == nil {
			return 0, nil, internalError("forum settings row is missing", err)
		}
		changed := []string{"auth_providers:" + id}

		if form.Delete {
			delete(providers, id)
			if entry.Kind == providerKindTelegram {
				rec.Set("telegram_bot_token", "")
				rec.Set("telegram_bot_username", "")
				changed = append(changed, "telegram_bot_token", "telegram_bot_username")
			}
			if err := saveStoredProviders(txApp, rec, providers); err != nil {
				return 0, nil, internalError("failed to save auth providers", err)
			}
			_ = recordAuditLog(txApp, "auth_provider_updated", callerID, map[string]any{
				"provider": id, "keys": changed, "action": "delete",
			})
			return http.StatusOK, map[string]any{"ok": true, "provider": id}, nil
		}

		p := providers[id]
		if form.Clear {
			p = storedProvider{Enabled: false}
			changed = append(changed, "clientId", "clientSecret")
		} else {
			if form.Enabled != nil {
				p.Enabled = *form.Enabled
			}
			if form.ClientID != nil {
				p.ClientID = strings.TrimSpace(*form.ClientID)
			}
			if form.ClientSecret != nil && strings.TrimSpace(*form.ClientSecret) != "" {
				p.ClientSecret = strings.TrimSpace(*form.ClientSecret)
				changed = append(changed, "clientSecret")
			}
			if form.DisplayName != nil {
				p.DisplayName = strings.TrimSpace(*form.DisplayName)
			}
			if form.AuthURL != nil {
				p.AuthURL = strings.TrimSpace(*form.AuthURL)
			}
			if form.TokenURL != nil {
				p.TokenURL = strings.TrimSpace(*form.TokenURL)
			}
			if form.UserInfoURL != nil {
				p.UserInfoURL = strings.TrimSpace(*form.UserInfoURL)
			}
			if form.JWKSURL != nil || form.Issuers != nil {
				if p.Extra == nil {
					p.Extra = map[string]any{}
				}
				if form.JWKSURL != nil {
					if v := strings.TrimSpace(*form.JWKSURL); v != "" {
						p.Extra["jwksURL"] = v
					} else {
						delete(p.Extra, "jwksURL")
					}
				}
				if form.Issuers != nil {
					parts := []string{}
					for _, part := range strings.Split(*form.Issuers, ",") {
						if v := strings.TrimSpace(part); v != "" {
							parts = append(parts, v)
						}
					}
					if len(parts) > 0 {
						p.Extra["issuers"] = parts
					} else {
						delete(p.Extra, "issuers")
					}
				}
			}
		}

		if err := validateProviderURLs(p); err != nil {
			return 0, nil, validationError(err.Error())
		}
		if p.Enabled && entry.Kind != providerKindTelegram && !p.configured() {
			return 0, nil, validationError("enable a provider only after its client id and secret are set")
		}
		providers[id] = p

		if entry.Kind == providerKindTelegram {
			if form.Clear {
				rec.Set("telegram_bot_token", "")
				rec.Set("telegram_bot_username", "")
				changed = append(changed, "telegram_bot_token", "telegram_bot_username")
			} else {
				if form.BotToken != nil && strings.TrimSpace(*form.BotToken) != "" {
					rec.Set("telegram_bot_token", strings.TrimSpace(*form.BotToken))
					changed = append(changed, "telegram_bot_token")
				}
				if form.BotUsername != nil {
					rec.Set("telegram_bot_username", strings.TrimSpace(*form.BotUsername))
					changed = append(changed, "telegram_bot_username")
				}
			}
			if p.Enabled {
				tok := strings.TrimSpace(rec.GetString("telegram_bot_token"))
				uname := strings.TrimSpace(rec.GetString("telegram_bot_username"))
				if tok == "" || uname == "" {
					return 0, nil, validationError("enable Telegram only after its bot token and username are set")
				}
			}
		}

		if err := saveStoredProviders(txApp, rec, providers); err != nil {
			return 0, nil, internalError("failed to save auth providers", err)
		}
		_ = recordAuditLog(txApp, "auth_provider_updated", callerID, map[string]any{
			"provider": id, "keys": changed,
		})
		return http.StatusOK, map[string]any{"ok": true, "provider": id}, nil
	})
	if err != nil {
		return writeCommandResult(e, outcome, err)
	}

	// Live-apply: rebuild users.OAuth2.Providers from the singleton.
	providers, _, _ := loadStoredProviders(e.App)
	if err := reconcileOAuth2Providers(e.App, providers, "database"); err != nil {
		return internalError("auth provider saved but failed to apply to the users collection", err)
	}
	return writeCommandResult(e, outcome, nil)
}
