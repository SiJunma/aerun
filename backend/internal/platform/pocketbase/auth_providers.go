package pocketbase

// Multi-provider sign-in catalog and storage (PLAN_Gate_Pages_Whitelist_Leak,
// Sprint 7). The forum admin enters EVERY provider here — PocketBase Admin UI
// is never the input surface. Credentials live in the forum_settings singleton:
//
//   - auth_providers (JSON, migration 1797700000): one record per catalog id
//     {enabled, clientId, clientSecret, displayName, authUrl, tokenUrl,
//     userInfoUrl, extra{jwksURL, issuers[]}}.
//   - telegram_bot_token / telegram_bot_username (Text columns): Telegram is
//     not a PocketBase OAuth2 provider, so the custom flow reads its bot
//     credentials from dedicated columns. Its `enabled` flag rides in the
//     JSON as a record with empty OAuth fields.
//   - google_client_id / google_client_secret (legacy, KEPT): mirrored from
//     the google record on every save so the pre-Sprint-7 snapshot and the
//     env fallback keep reading the same truth.
//
// The users collection's OAuth2.Providers remains DERIVED runtime state:
// reconcileOAuth2Providers rebuilds it from enabled+configured records (see
// oauth2.go). Catalog membership follows the PocketBase v0.40.4 registry
// (tools/auth, NewProviderByName) — ids that do not exist there are refused,
// never invented. Instagram's registry id is "instagram2" (NameInstagram).

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"
)

// providerFieldDef is one input field of a catalog card. The admin UI renders
// cards from these definitions instead of hardcoding field names per provider.
type providerFieldDef struct {
	Key      string `json:"key"`
	Label    string `json:"label"`
	Hint     string `json:"hint,omitempty"`
	Type     string `json:"type"` // "text" | "password"
	Required bool   `json:"required"`
}

// providerCatalogEntry is one row of the server-side catalog. Kind selects
// the runtime: "oauth2" (named PocketBase provider), "oidc" (generic OIDC)
// or "telegram" (custom flow, no PocketBase provider).
type providerCatalogEntry struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Kind      string             `json:"kind"`
	DocsURL   string             `json:"docsUrl"`
	Fields    []providerFieldDef `json:"fields"`
	ExtraNote string             `json:"extraNote,omitempty"`
}

// storedProvider is one record of forum_settings.auth_providers.
type storedProvider struct {
	Enabled      bool           `json:"enabled"`
	ClientID     string         `json:"clientId,omitempty"`
	ClientSecret string         `json:"clientSecret,omitempty"`
	DisplayName  string         `json:"displayName,omitempty"`
	AuthURL      string         `json:"authUrl,omitempty"`
	TokenURL     string         `json:"tokenUrl,omitempty"`
	UserInfoURL  string         `json:"userInfoUrl,omitempty"`
	Extra        map[string]any `json:"extra,omitempty"`
}

// configured reports whether the record carries everything the runtime
// needs. Shared by reconcile, the gate list and the admin badges so the
// three can never disagree about what "configured" means.
func (p storedProvider) configured() bool {
	return strings.TrimSpace(p.ClientID) != "" && strings.TrimSpace(p.ClientSecret) != ""
}

const (
	providerKindOAuth2   = "oauth2"
	providerKindOIDC     = "oidc"
	providerKindTelegram = "telegram"

	telegramProviderID = "telegram"
)

var oauthPairFields = []providerFieldDef{
	{Key: "clientId", Label: "Client ID", Type: "text", Required: true},
	{Key: "clientSecret", Label: "Client Secret", Type: "password", Required: true,
		Hint: "Пусто при сохранении = оставить сохранённый секрет."},
}

var oidcFields = []providerFieldDef{
	{Key: "clientId", Label: "Client ID", Type: "text", Required: true},
	{Key: "clientSecret", Label: "Client Secret", Type: "password", Required: true,
		Hint: "Пусто при сохранении = оставить сохранённый секрет."},
	{Key: "authUrl", Label: "Authorization URL", Type: "text", Required: true},
	{Key: "tokenUrl", Label: "Token URL", Type: "text", Required: true},
	{Key: "userInfoUrl", Label: "UserInfo URL", Type: "text", Required: true,
		Hint: "Если пусто, профиль читается из claims id_token."},
	{Key: "displayName", Label: "Display Name", Type: "text",
		Hint: "Необязательно: имя кнопки на страницах входа."},
	{Key: "jwksUrl", Label: "JWKS URL (extra.jwksURL)", Type: "text",
		Hint: "Необязательно: URL ключей для проверки подписи id_token."},
	{Key: "issuers", Label: "Issuers (extra.issuers)", Type: "text",
		Hint: "Необязательно: допустимые iss через запятую."},
}

var telegramFields = []providerFieldDef{
	{Key: "botToken", Label: "Bot Token", Type: "password", Required: true,
		Hint: "Токен бота от @BotFather. Никогда не возвращается клиенту — только маска."},
	{Key: "botUsername", Label: "Bot Username", Type: "text", Required: true,
		Hint: "Username бота без @ (нужен виджету входа)."},
}

// providerCatalog is the Sprint 7 catalog: the plan's priority list (google,
// apple, microsoft, discord, telegram, vk, yandex, github) plus the
// additional PocketBase registry entries the plan names (facebook,
// instagram2, twitch, twitter, spotify, gitlab, kakao) plus generic OIDC.
// Order is display order everywhere (admin picker, gate buttons, reconcile).
var providerCatalog = []providerCatalogEntry{
	{ID: "google", Name: "Google", Kind: providerKindOAuth2,
		DocsURL: "https://developers.google.com/identity/protocols/oauth2", Fields: oauthPairFields},
	{ID: "apple", Name: "Apple", Kind: providerKindOAuth2,
		DocsURL: "https://developer.apple.com/documentation/signinwithapple", Fields: oauthPairFields,
		ExtraNote: "Client Secret — это готовый JWT (ES256, ключ .p8, kid=Key ID, iss=Team ID, " +
			"aud=https://appleid.apple.com, sub=Services ID = Client ID, exp ≤ 6 мес.). " +
			"PocketBase сам секрет не генерирует — только проверяет id_token."},
	{ID: "microsoft", Name: "Microsoft", Kind: providerKindOAuth2,
		DocsURL: "https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app", Fields: oauthPairFields},
	{ID: "discord", Name: "Discord", Kind: providerKindOAuth2,
		DocsURL: "https://discord.com/developers/docs/topics/oauth2", Fields: oauthPairFields},
	{ID: "telegram", Name: "Telegram", Kind: providerKindTelegram,
		DocsURL: "https://core.telegram.org/widgets/login", Fields: telegramFields,
		ExtraNote: "Виджет работает только на зарегистрированном домене (@BotFather, /setdomain); на localhost виджета нет."},
	{ID: "vk", Name: "VK", Kind: providerKindOAuth2,
		DocsURL: "https://dev.vk.com/api/access-token/oauth", Fields: oauthPairFields},
	{ID: "yandex", Name: "Yandex", Kind: providerKindOAuth2,
		DocsURL: "https://yandex.cloud/en/docs/iam/concepts/authorization/oauth-ya-id", Fields: oauthPairFields},
	{ID: "github", Name: "GitHub", Kind: providerKindOAuth2,
		DocsURL: "https://docs.github.com/en/apps/oauth-apps", Fields: oauthPairFields},
	{ID: "facebook", Name: "Facebook", Kind: providerKindOAuth2,
		DocsURL: "https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow", Fields: oauthPairFields},
	{ID: "instagram2", Name: "Instagram", Kind: providerKindOAuth2,
		DocsURL:   "https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login",
		Fields:    oauthPairFields,
		ExtraNote: "В реестре PocketBase провайдер называется instagram2 (старая версия помечена deprecated)."},
	{ID: "twitch", Name: "Twitch", Kind: providerKindOAuth2,
		DocsURL: "https://dev.twitch.tv/docs/authentication", Fields: oauthPairFields},
	{ID: "twitter", Name: "Twitter (X)", Kind: providerKindOAuth2,
		DocsURL: "https://developer.x.com/en/docs/authentication/oauth-2-0", Fields: oauthPairFields},
	{ID: "spotify", Name: "Spotify", Kind: providerKindOAuth2,
		DocsURL: "https://developer.spotify.com/documentation/web-api/tutorials/code-flow", Fields: oauthPairFields},
	{ID: "gitlab", Name: "GitLab", Kind: providerKindOAuth2,
		DocsURL: "https://docs.gitlab.com/ee/api/oauth2.html", Fields: oauthPairFields},
	{ID: "kakao", Name: "Kakao", Kind: providerKindOAuth2,
		DocsURL: "https://developers.kakao.com/docs/latest/en/kakao-login/common", Fields: oauthPairFields},
	{ID: "oidc", Name: "Другой провайдер (OIDC)", Kind: providerKindOIDC,
		DocsURL: "https://openid.net/specs/openid-connect-core-1_0.html", Fields: oidcFields,
		ExtraNote: "Generic OIDC: у провайдера PocketBase нет дефолтных URL — auth/token/userInfo обязательны. " +
			"Extra: jwksURL (подпись id_token), issuers (проверка iss; несколько — через запятую)."},
}

// catalogEntryByID resolves a catalog id; unknown ids return false so the
// admin API can refuse them instead of storing a provider PocketBase does
// not know.
func catalogEntryByID(id string) (providerCatalogEntry, bool) {
	for _, entry := range providerCatalog {
		if entry.ID == id {
			return entry, true
		}
	}
	return providerCatalogEntry{}, false
}

// readStoredProviders decodes forum_settings.auth_providers defensively:
// a missing column or malformed JSON reads as "no records", the same
// tolerant stance loadForumSettings takes toward every other column.
func readStoredProviders(rec *core.Record) map[string]storedProvider {
	out := map[string]storedProvider{}
	if rec == nil || rec.Collection().Fields.GetByName("auth_providers") == nil {
		return out
	}
	var raw []byte
	switch v := rec.Get("auth_providers").(type) {
	case nil:
		return out
	case types.JSONRaw:
		raw = v
	case []byte:
		raw = v
	case string:
		raw = []byte(v)
	case map[string]any:
		for key, val := range v {
			if m, ok := val.(map[string]any); ok {
				if p, err := providerFromMap(m); err == nil {
					out[key] = p
				}
			}
		}
		return out
	default:
		return out
	}
	if len(raw) == 0 {
		return out
	}
	decoded := map[string]storedProvider{}
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return out
	}
	for key, val := range decoded {
		out[key] = val
	}
	return out
}

func providerFromMap(m map[string]any) (storedProvider, error) {
	b, err := json.Marshal(m)
	if err != nil {
		return storedProvider{}, err
	}
	var p storedProvider
	if err := json.Unmarshal(b, &p); err != nil {
		return storedProvider{}, err
	}
	return p, nil
}

// loadStoredProviders reads the singleton's provider records.
func loadStoredProviders(app core.App) (map[string]storedProvider, *core.Record, error) {
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		return map[string]storedProvider{}, rec, err
	}
	return readStoredProviders(rec), rec, nil
}

// saveStoredProviders writes the records back and mirrors the google record
// into the legacy columns, so every pre-existing reader keeps seeing the
// same truth.
func saveStoredProviders(app core.App, rec *core.Record, providers map[string]storedProvider) error {
	rec.Set("auth_providers", providers)
	if g, ok := providers["google"]; ok {
		rec.Set("google_client_id", strings.TrimSpace(g.ClientID))
		rec.Set("google_client_secret", strings.TrimSpace(g.ClientSecret))
	} else {
		rec.Set("google_client_id", "")
		rec.Set("google_client_secret", "")
	}
	return app.Save(rec)
}

// validateProviderURLs enforces the same shape PocketBase's own
// OAuth2ProviderConfig.Validate requires: any URL that is present must be
// an absolute http(s) URL. Rejected here, before any write, so a bad card
// can never partially land in the singleton.
func validateProviderURLs(p storedProvider) error {
	for field, raw := range map[string]string{
		"authUrl":     strings.TrimSpace(p.AuthURL),
		"tokenUrl":    strings.TrimSpace(p.TokenURL),
		"userInfoUrl": strings.TrimSpace(p.UserInfoURL),
	} {
		if raw == "" {
			continue
		}
		u, err := url.Parse(raw)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return fmt.Errorf("%s must be an absolute http(s) URL", field)
		}
	}
	if extra, ok := p.Extra["jwksURL"]; ok && extra != nil {
		s, _ := extra.(string)
		if strings.TrimSpace(s) != "" {
			u, err := url.Parse(strings.TrimSpace(s))
			if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
				return fmt.Errorf("jwksURL must be an absolute http(s) URL")
			}
		}
	}
	return nil
}

// providerDisplayName returns the catalog display name for messages
// (credential guard errors name the provider the member is detaching).
func providerDisplayName(id string) string {
	if entry, ok := catalogEntryByID(id); ok {
		return entry.Name
	}
	return id
}

// oauth2RedirectURL is the exact URL an admin registers in the provider
// console: the JS SDK substitutes /api/oauth2-redirect on the public origin.
func oauth2RedirectURL(publicURL string) string {
	return strings.TrimRight(strings.TrimSpace(publicURL), "/") + "/api/oauth2-redirect"
}
