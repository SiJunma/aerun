package pocketbase

// Telegram Login Widget flow (PLAN_Gate_Pages_Whitelist_Leak, Sprint 7).
//
// Telegram has no PocketBase OAuth2 provider, so this is the sprint's one
// custom authentication path. The widget on the client posts the signed
// payload Telegram hands it; this handler verifies it exactly as the
// Telegram Login documentation prescribes:
//
//   - data_check_string: every received field except `hash`, as
//     "key=value" lines sorted by key, joined with "\n";
//   - secret key: SHA256(bot_token);
//   - expected hash: HMAC-SHA256(secret, data_check_string), hex —
//     compared in constant time;
//   - auth_date must be fresh: no older than 24 hours (and not from the
//     future beyond a small leeway).
//
// Identity is users.telegram_id (migration 1797700000). users.email is
// OPTIONAL in this schema (migration 1770000014 relaxed it, and the unique
// index excludes the empty string), so a widget payload without an email
// creates the account with an empty one — no placeholder address is ever
// invented. New accounts follow the OAuth sign-up shape
// (buildFreshOAuth2Record's pattern: random password, random nickname,
// initialAccountStatus); returning accounts are found by telegram_id
// among non-deleted rows and signed in. The response carries a fresh
// PocketBase auth token, which the client stores in pb.authStore and then
// runs through the same finalize as OAuth (pending nickname/message/
// settings). The bot token never leaves the server.

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/security"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	telegramAuthMaxAge = 24 * time.Hour
	telegramAuthLeeway = 5 * time.Minute
	telegramBodyBytes  = 8 * 1024
)

// telegramWidgetData is the widget payload: numeric id and auth_date are
// transported as JSON numbers by the widget callback, everything else as
// strings. Unknown extra fields are ignored for the record but INCLUDED
// in the data_check_string (Telegram signs them too) — see
// telegramDataCheckString.
type telegramWidgetData struct {
	ID        int64  `json:"id"`
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name"`
	Username  string `json:"username"`
	PhotoURL  string `json:"photo_url"`
	AuthDate  int64  `json:"auth_date"`
	Hash      string `json:"hash"`
}

// telegramDataCheckString builds the exact string Telegram signs: all
// fields except `hash`, "key=value", sorted by key, joined with "\n".
// A raw map is required — a struct would silently drop fields Telegram
// might sign (e.g. future widget additions).
func telegramDataCheckString(fields map[string]string) string {
	keys := make([]string, 0, len(fields))
	for k := range fields {
		if k == "hash" {
			continue
		}
		keys = append(keys, k)
	}
	sort.Strings(keys)
	lines := make([]string, 0, len(keys))
	for _, k := range keys {
		lines = append(lines, k+"="+fields[k])
	}
	return strings.Join(lines, "\n")
}

// telegramHashValid verifies the widget hash against the bot token.
func telegramHashValid(fields map[string]string, botToken string) bool {
	got := strings.TrimSpace(fields["hash"])
	if got == "" || strings.TrimSpace(botToken) == "" {
		return false
	}
	secret := sha256.Sum256([]byte(botToken))
	mac := hmac.New(sha256.New, secret[:])
	mac.Write([]byte(telegramDataCheckString(fields)))
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(expected), []byte(strings.ToLower(got)))
}

// telegramAuthFresh reports whether auth_date is within the accepted
// window: not older than 24h, not further than a small leeway into the
// future (clock skew on the widget side).
func telegramAuthFresh(authUnix int64, now time.Time) bool {
	if authUnix <= 0 {
		return false
	}
	t := time.Unix(authUnix, 0)
	return !t.Before(now.Add(-telegramAuthMaxAge)) && !t.After(now.Add(telegramAuthLeeway))
}

// telegramEnabled reports whether the Telegram card is enabled AND
// configured — the single predicate the gate list and the auth handler
// share.
func telegramEnabled(app core.App) bool {
	providers, rec, _ := loadStoredProviders(app)
	p, ok := providers[telegramProviderID]
	if !ok || !p.Enabled {
		return false
	}
	token, username := telegramCredentials(rec)
	return token != "" && username != ""
}

// findByTelegramID returns the live account bound to a Telegram id,
// or nil when none exists (a deleted account's binding never resurrects).
func findByTelegramID(app core.App, telegramID string) (*core.Record, error) {
	var existing []*core.Record
	if err := app.RecordQuery(usersCollectionName).
		AndWhere(dbx.HashExp{"telegram_id": telegramID}).
		AndWhere(notDeletedUsersExpr()).
		Limit(1).
		All(&existing); err != nil {
		return nil, err
	}
	if len(existing) == 0 {
		return nil, nil
	}
	return existing[0], nil
}

// buildFreshTelegramRecord creates a brand-new account for a first-time
// Telegram sign-in, mirroring buildFreshOAuth2Record field for field:
// random password (users.password is Required), random nickname (Required),
// role player, initial status by the approval switch. Email stays empty —
// the column is optional and the widget may not carry one at all.
func buildFreshTelegramRecord(app core.App, users *core.Collection, telegramID int64) (*core.Record, error) {
	fresh := core.NewRecord(users)
	fresh.SetEmail("")
	fresh.SetVerified(false)
	fresh.SetPassword(security.RandomString(30))
	fresh.Set("telegram_id", strconv.FormatInt(telegramID, 10))

	nickname, err := generateOAuth2Nickname(app)
	if err != nil {
		return nil, err
	}
	fresh.Set("nickname", nickname)
	fresh.Set("nickname_normalized", auth.NormalizeNickname(nickname))
	fresh.Set("role", string(auth.RolePlayer))
	fresh.Set("status", string(initialAccountStatus(app)))
	fresh.Set("avatar_url", "")
	fresh.Set(userLastSeenField, time.Now())
	return fresh, nil
}

// telegramFieldString renders one widget field the way Telegram signed it:
// strings verbatim, numbers in their plain decimal form.
func telegramFieldString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case float64:
		if x == float64(int64(x)) {
			return strconv.FormatInt(int64(x), 10)
		}
		return strconv.FormatFloat(x, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(x)
	case nil:
		return ""
	default:
		return ""
	}
}

// telegramAuthHandler answers POST /api/aerun/auth/telegram.
//
// The body is the raw widget payload. It is decoded ONCE as a generic map
// (the hash covers every field Telegram sent, known or not) and once as the
// typed struct for the fields the handler reads. Registration/maintenance
// refusals mirror POST /auth/register: the wall applies to sign-ups, an
// already-bound returning member signs in regardless.
func telegramAuthHandler(e *core.RequestEvent) error {
	if !telegramEnabled(e.App) {
		return validationError("Telegram sign-in is not enabled on this forum")
	}
	_, rec, _ := loadStoredProviders(e.App)
	botToken, _ := telegramCredentials(rec)

	raw, err := readBodyLimited(e, telegramBodyBytes)
	if err != nil {
		return err
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		return validationError("invalid Telegram payload")
	}
	stringFields := map[string]string{}
	for k, v := range fields {
		stringFields[k] = telegramFieldString(v)
	}
	if !telegramHashValid(stringFields, botToken) {
		return forbiddenError("Telegram sign-in could not be verified")
	}

	var data telegramWidgetData
	if err := json.Unmarshal(raw, &data); err != nil {
		return validationError("invalid Telegram payload")
	}
	if data.ID == 0 {
		return validationError("Telegram id is missing")
	}
	if !telegramAuthFresh(data.AuthDate, time.Now()) {
		return forbiddenError("the Telegram sign-in data has expired — please try again")
	}

	telegramID := strconv.FormatInt(data.ID, 10)
	existing, err := findByTelegramID(e.App, telegramID)
	if err != nil {
		return internalError("failed to look up the Telegram account", err)
	}

	settings := loadForumSettings(e.App)
	var record *core.Record
	isNew := false
	if existing != nil {
		record = existing
	} else {
		// Sign-up path: the same refusals email registration answers with.
		if settings.MaintenanceMode || !settings.RegistrationEnabled {
			return forbiddenError("registration is currently disabled")
		}
		users, err := e.App.FindCollectionByNameOrId(usersCollectionName)
		if err != nil {
			return internalError("users collection is unavailable", err)
		}
		fresh, err := buildFreshTelegramRecord(e.App, users, data.ID)
		if err != nil {
			return internalError("failed to create the account", err)
		}
		if err := e.App.Save(fresh); err != nil {
			return internalError("failed to create the account", err)
		}
		record = fresh
		isNew = true
		notifyStaffOfRegistration(e.App, fresh, "")
	}

	activateAccountIfApprovalDisabled(e.App, record)
	token, err := record.NewAuthToken()
	if err != nil {
		return internalError("failed to issue the sign-in token", err)
	}
	_ = recordAuditLog(e.App, "telegram_signin", record.Id, map[string]any{
		"target_id": record.Id, "new_account": isNew,
	})
	return e.JSON(http.StatusOK, map[string]any{
		"token":       token,
		"record":      record.PublicExport(),
		"new_account": isNew,
		"request_id":  requestIDFrom(e),
	})
}

// linkTelegramHandler answers POST /api/aerun/me/auth/telegram: bind the
// verified Telegram identity to the CALLER's account (the Security tab's
// "Link Telegram"). The public sign-in handler above must never do this —
// for a caller without a session it creates/signs-in an account — so linking
// is a separate, authenticated command:
//
//   - the caller must already be signed in (requireForumAccount);
//   - the widget payload is verified exactly like sign-in (bot hash +
//     freshness) — the same code path, not a copy;
//   - a Telegram id already bound to a DIFFERENT account is refused with
//     409 rather than silently moving the binding or signing the caller in
//     as the other member;
//   - re-linking the identity the account already holds is a convergent
//     success (the widget can be re-run harmlessly).
//
// The response is the credentials payload, so the tab reloads from the same
// shape every other credential mutation answers with. No token is issued:
// the caller's session is already theirs.
func linkTelegramHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	if err := requireNotBanned(AccessFrom(e), "link the Telegram sign-in"); err != nil {
		return err
	}
	if !telegramEnabled(e.App) {
		return validationError("Telegram sign-in is not enabled on this forum")
	}
	_, rec, _ := loadStoredProviders(e.App)
	botToken, _ := telegramCredentials(rec)

	raw, err := readBodyLimited(e, telegramBodyBytes)
	if err != nil {
		return err
	}
	var fields map[string]any
	if err := json.Unmarshal(raw, &fields); err != nil {
		return validationError("invalid Telegram payload")
	}
	stringFields := map[string]string{}
	for k, v := range fields {
		stringFields[k] = telegramFieldString(v)
	}
	if !telegramHashValid(stringFields, botToken) {
		return forbiddenError("Telegram sign-in could not be verified")
	}

	var data telegramWidgetData
	if err := json.Unmarshal(raw, &data); err != nil {
		return validationError("invalid Telegram payload")
	}
	if data.ID == 0 {
		return validationError("Telegram id is missing")
	}
	if !telegramAuthFresh(data.AuthDate, time.Now()) {
		return forbiddenError("the Telegram sign-in data has expired — please try again")
	}

	telegramID := strconv.FormatInt(data.ID, 10)
	if owner, err := findByTelegramID(e.App, telegramID); err != nil {
		return internalError("failed to look up the Telegram account", err)
	} else if owner != nil && owner.Id != record.Id {
		return conflictError("that Telegram account is already linked to a different forum account")
	}

	if strings.TrimSpace(record.GetString("telegram_id")) != telegramID {
		record.Set("telegram_id", telegramID)
		if err := e.App.Save(record); err != nil {
			return internalError("failed to link the Telegram sign-in", err)
		}
	}
	_ = recordAuditLog(e.App, "provider_link", record.Id, map[string]any{
		"target_id": record.Id,
		"provider":  telegramProviderID,
	})

	hasPassword, providers, err := accountAuthState(e.App, record)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, credentialsPayload(e, record, hasPassword, providers))
}
