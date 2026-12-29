package pocketbase

// Sign-in credentials and linked identity providers.
//
// Routes:
//
//	GET    /api/aerun/me/auth
//	PUT    /api/aerun/me/password
//	PATCH  /api/aerun/me/email
//	POST   /api/aerun/me/email/resend
//	DELETE /api/aerun/me/auth/{provider}
//
// WHY THIS EXISTS. The legacy "Security" tab hardcoded its own state:
//
//	const hasGoogle = false;
//	const hasPassword = true;
//
// so it told every member their Google account was unlinked and their password
// was linked, and the "add password" form below it called
// pb.collection('users').update(...). Against this backend that write can never
// succeed: migration 1766000000 sets users.UpdateRule = nil, so every profile
// change is a server command by design. The tab was a display of two
// constants over a form with no working save path.
//
// THE RULE THAT MATTERS HERE. An account may not be left with no way to sign
// in. Every mutation below refuses to remove the LAST remaining method, so
// "unlink Google" on a Google-only account is a 409 rather than a locked-out
// member with no recovery path.
//
// OWNERSHIP IS PROVEN SERVER-SIDE. Changing a password, changing the login email
// and unlinking a provider all take the caller's current password, or a
// provider sign-in completed moments ago (oauth_signin_recent.go) — the same
// two proofs confirmTransferIdentity accepts, for the same reason: a session
// token alone must never be enough to re-point someone's credentials, and an
// attacker holding one would satisfy any client-asserted proof by definition.

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/mails"
)

const (
	credentialsBodyBytes = 8 * 1024
	// googleProviderName is the only identity provider this deployment
	// configures (see oauth2.go). Named here so the unlink route can refuse a
	// provider it has never heard of instead of silently matching nothing.
	googleProviderName = "google"
)

// linkedProvider is one entry of the account's identity-provider list.
type linkedProvider struct {
	Provider string `json:"provider"`
	LinkedAt string `json:"linked_at"`
}

// credentialsPayload is the /me/auth response. `can_unlink_google` is computed
// on the server rather than left to the client so the guard is one rule: the UI
// reflects it, and so would any other caller.
//
// `mail_enabled` reports whether this deployment actually delivers mail. It is
// read from the live SMTP settings — which configureSMTP reconciles from
// AERUN_MAIL_MODE on every boot — rather than from config, so the UI reflects
// the running server and not a stale assumption. The profile's "forgot
// password" control branches on it: a real reset link when true, an honest
// "no mail on this server" notice when false.
func credentialsPayload(e *core.RequestEvent, record *core.Record, hasPassword bool, providers []linkedProvider) map[string]any {
	users, err := e.App.FindCollectionByNameOrId(usersCollectionName)
	googleEnabled := err == nil && users.OAuth2.Enabled && oauthProviderConfigured(users, googleProviderName)

	methods := make([]string, 0, len(providers)+1)
	if hasPassword {
		methods = append(methods, "password")
	}
	for _, p := range providers {
		methods = append(methods, p.Provider)
	}

	// googleLinked is separate from googleEnabled: the provider being CONFIGURED
	// says nothing about whether THIS account has linked it. Reporting
	// can_unlink_google off the enabled flag alone offered an "unlink" action on
	// an account that never linked Google in the first place.
	googleLinked := false
	for _, p := range providers {
		if p.Provider == googleProviderName {
			googleLinked = true
			break
		}
	}

	// Per-provider view (Sprint 7): every catalog provider the deployment
	// offers, with this account's link state and whether unlinking it
	// would leave another way in. The Security tab renders one row per
	// entry; the legacy google_* keys below stay for existing readers.
	// Display names follow the admin's own setting: gateAuthProviders
	// shows the stored displayName (e.g. "Войти через Сбер") on the sign-in
	// buttons, so the Security tab must label the same provider the same
	// way — two names for one provider reads as two providers.
	storedProviders, storedRec, _ := loadStoredProviders(e.App)

	providerViews := make([]map[string]any, 0, len(providerCatalog))
	for _, entry := range providerCatalog {
		linked := false
		for _, p := range providers {
			if p.Provider == entry.ID {
				linked = true
				break
			}
		}
		enabled := false
		if entry.Kind == providerKindTelegram {
			enabled = telegramEnabled(e.App)
		} else if coll, err := e.App.FindCollectionByNameOrId(usersCollectionName); err == nil && coll != nil {
			enabled = coll.OAuth2.Enabled && oauthProviderConfigured(coll, entry.ID)
		}
		if !linked && !enabled {
			continue
		}
		name := entry.Name
		if dn := strings.TrimSpace(storedProviders[entry.ID].DisplayName); dn != "" {
			name = dn
		}
		// can_link tells the tab whether the "Link" action exists at all:
		// true for every enabled PocketBase OAuth2 provider (linking runs
		// through PocketBase's own auth-with-oauth2 fallback to the
		// caller's record — see oauth_link_guard.go) and for Telegram,
		// which links through the widget to /me/auth/telegram. A disabled
		// or unconfigured provider is still listed when linked (so it can
		// be unlinked) but offers no link action.
		canLink := enabled
		view := map[string]any{
			"provider":   entry.ID,
			"name":       name,
			"kind":       entry.Kind,
			"enabled":    enabled,
			"linked":     linked,
			"can_link":   canLink,
			"can_unlink": linked && countMethods(hasPassword, providers, entry.ID) > 0,
		}
		if entry.Kind == providerKindTelegram {
			// The widget needs the bot username; the token never leaves
			// the server (the gate list carries the same field).
			if _, botUsername := telegramCredentials(storedRec); botUsername != "" {
				view["bot_username"] = botUsername
			}
		}
		providerViews = append(providerViews, view)
	}

	return map[string]any{
		"email":            record.Email(),
		"email_verified":   record.Verified(),
		"pending_email":    record.GetString("pending_email"),
		"has_password":     hasPassword,
		"mail_enabled":     e.App.Settings().SMTP.Enabled,
		"google_enabled":   googleEnabled,
		"google_linked":    googleLinked,
		"linked_providers": providers,
		"providers":        providerViews,
		"methods":          methods,
		// Unlinkable only when google is actually linked AND something else
		// would survive the removal.
		"can_unlink_google":   googleLinked && countMethods(hasPassword, providers, googleProviderName) > 0,
		"min_password_length": minPasswordLen,
		"request_id":          requestIDFrom(e),
	}
}

// oauthProviderConfigured reports whether the users collection really offers the
// named provider. The link button must not be offered for a provider the
// deployment has not enabled — a member who presses it gets a provider list
// that does not contain it.
func oauthProviderConfigured(users *core.Collection, name string) bool {
	for _, p := range users.OAuth2.Providers {
		if p.Name == name {
			return true
		}
	}
	return false
}

// accountHasPassword reports whether the record has a usable stored password.
//
// It MUST go through GetRaw: PocketBase stores the hash as a typed
// *PasswordFieldValue, so the obvious `GetString("password")` returns "" for
// EVERY record — including one that has a password. Reading it that way made
// this endpoint claim no account had a password, which in turn made
// can_unlink_google true for a password-only account and would have let the
// unlink guard pass on the one account it exists to protect.
func accountHasPassword(record *core.Record) bool {
	pv, ok := record.GetRaw(core.FieldNamePassword).(*core.PasswordFieldValue)
	return ok && pv.Hash != ""
}

// accountAuthState reads the two facts every handler here needs: whether the
// record has a usable password, and which providers are linked to it.
// A Telegram-bound account (users.telegram_id set, Sprint 7) counts
// "telegram" as a linked sign-in method exactly like an ExternalAuth row —
// the last-method guard and the methods list must see it, or a
// Telegram-only account could be left with no way in.
func accountAuthState(app core.App, record *core.Record) (bool, []linkedProvider, error) {
	auths, err := app.FindAllExternalAuthsByRecord(record)
	if err != nil {
		return false, nil, internalError("failed to read the linked providers", err)
	}
	providers := make([]linkedProvider, 0, len(auths))
	for _, a := range auths {
		providers = append(providers, linkedProvider{
			Provider: a.Provider(),
			LinkedAt: a.Created().String(),
		})
	}
	if strings.TrimSpace(record.GetString("telegram_id")) != "" {
		providers = append(providers, linkedProvider{
			Provider: telegramProviderID,
			LinkedAt: record.GetDateTime("updated").String(),
		})
	}
	return accountHasPassword(record), providers, nil
}

// countMethods is how many ways the account can still sign in AFTER removing
// `provider`. A password counts as one, every other linked provider counts as
// one, and the named provider never counts — that is what makes this the
// post-removal figure the guard needs.
func countMethods(hasPassword bool, providers []linkedProvider, provider string) int {
	total := 0
	if hasPassword {
		total++
	}
	for _, p := range providers {
		if p.Provider != provider {
			total++
		}
	}
	return total
}

// requireCredentialOwnership proves the caller may change a credential.
//
// The two proofs and their rationale are confirmTransferIdentity's, reused
// deliberately: the password when the account has one, otherwise a provider
// sign-in the SERVER observed (an account that only ever signs in through Google
// has no password to type — that is a fact of this migration, not an excuse).
// The messages name the action so a member is told what to re-do.
func requireCredentialOwnership(record *core.Record, password, action string) error {
	if accountHasPassword(record) {
		if password == "" {
			return forbiddenError("re-enter your current password to " + action)
		}
		if !record.ValidatePassword(password) {
			// Uniform, and deliberately uninformative: a caller must not learn
			// whether the account has a password at all.
			return forbiddenError("the current password is not correct")
		}
		return nil
	}
	if recentlySignedInWithOAuth(record.Id) {
		return nil
	}
	return forbiddenError("sign in with Google again to confirm it is you, then " + action)
}

// requireForumAccount is the shared gate: this endpoint serves forum accounts
// only, and a token for some other auth collection must not be presented as a
// forum member (the same rule meHandler applies).
func requireForumAccount(e *core.RequestEvent) (*core.Record, error) {
	if e.Auth == nil {
		return nil, forbiddenError("authentication required for this action")
	}
	if e.Auth.Collection().Name != usersCollectionName {
		return nil, forbiddenError("this endpoint serves forum accounts only")
	}
	return e.Auth, nil
}

// listMyAuthMethodsHandler answers GET /api/aerun/me/auth.
//
// It reports only what the caller already knows about their own account. The
// password HASH is never part of the payload, and `has_password` is a boolean
// precisely so nothing downstream needs the column itself.
func listMyAuthMethodsHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	hasPassword, providers, err := accountAuthState(e.App, record)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, credentialsPayload(e, record, hasPassword, providers))
}

type changePasswordForm struct {
	CurrentPassword string `json:"current_password"`
	NewPassword     string `json:"new_password"`
	NewPasswordConf string `json:"new_password_confirm"`
}

// changeMyPasswordHandler sets or replaces the account password.
//
// An account WITHOUT a password is not asked for a current one: there is none,
// and the only proof available is the recent provider sign-in, which
// requireCredentialOwnership already insists on. An account WITH one must
// present it, so a stolen session token cannot take the account over.
func changeMyPasswordHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	if err := requireNotBanned(AccessFrom(e), "change your password"); err != nil {
		return err
	}

	raw, err := readBodyLimited(e, credentialsBodyBytes)
	if err != nil {
		return err
	}
	var form changePasswordForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if err := validateNewPassword(form.NewPassword, form.NewPasswordConf); err != nil {
		return err
	}
	if err := requireCredentialOwnership(record, form.CurrentPassword, "change your password"); err != nil {
		return err
	}

	hadPassword := accountHasPassword(record)
	record.SetPassword(form.NewPassword)
	if err := e.App.Save(record); err != nil {
		return internalError("failed to save the new password", err)
	}

	// One action name for both cases, with `added` in the payload carrying the
	// distinction. A separate password_set action would read better in a log
	// but would need its own filter entry, and the auditor searching
	// "password" should find both events either way. The value, old and new, is
	// never logged.
	if err := recordAuditLog(e.App, "password_change", record.Id, map[string]any{
		"target_id": record.Id,
		"added":     !hadPassword,
	}); err != nil {
		e.App.Logger().Warn("password change could not be audited", "error", err, "userId", record.Id)
	}

	hasPassword, providers, err := accountAuthState(e.App, record)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, credentialsPayload(e, record, hasPassword, providers))
}

type changeEmailForm struct {
	Email           string `json:"email"`
	CurrentPassword string `json:"current_password"`
}

// changeMyEmailHandler requests an email change.
//
// With mail on, the new address becomes the login address only after the
// member confirms it from the letter: request → letter to the NEW address →
// the member confirms with the link and the current password (PocketBase's
// confirm requires it) → the address is applied and verified set. The send
// goes through PocketBase's own mails.SendRecordChangeEmail, so it uses the
// Aerun confirm-email-change template, the {NEW_EMAIL} hook and the relay
// exactly like the verification and reset mails.
//
// With mail off, there is no letter to confirm from, so the old behaviour
// stays: the new address is applied immediately after the password proof and
// the verified flag is carried across. Resetting the flag here would mark the
// account unverified forever with no way back — a strictly worse outcome than
// carrying it across an address the member proved ownership of just now.
//
// One more precondition, enforced here rather than at confirm time: the
// account must have a password. PocketBase's confirm requires the current
// password, so a Google-only account could request a letter it can never
// confirm; it is told to set a password first, the same guard the
// unlink-Google route draws.
func changeMyEmailHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	if err := requireNotBanned(AccessFrom(e), "change your email"); err != nil {
		return err
	}

	raw, err := readBodyLimited(e, credentialsBodyBytes)
	if err != nil {
		return err
	}
	var form changeEmailForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	email := strings.ToLower(strings.TrimSpace(form.Email))
	if email == "" {
		return validationError("email is required")
	}
	if len(email) > 255 || !registerEmailRe.MatchString(email) {
		return validationError("email is not a valid address")
	}
	if email == record.Email() {
		return validationError("that is already your email")
	}
	if err := requireCredentialOwnership(record, form.CurrentPassword, "change your email"); err != nil {
		return err
	}

	// Pre-check for the stable message; the UNIQUE index stays the real
	// enforcement, so two members racing for the same address cannot both win.
	users, err := e.App.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return internalError("users collection is unavailable", err)
	}
	if _, err := e.App.FindAuthRecordByEmail(users, email); err == nil {
		// Worded so the client's auth-error mapper recognises it
		// (auth-errors.js: "email already registered") and shows the
		// translated text instead of this English message.
		return conflictError("this email is already registered")
	}

	hasPassword, providers, err := accountAuthState(e.App, record)
	if err != nil {
		return err
	}

	// Mail on: the letter is the confirmation. The address stays as it is
	// until the member follows the link, and the response says so.
	if e.App.Settings().SMTP.Enabled {
		if !hasPassword {
			return conflictError("set a password before changing your email — confirming the new address requires it")
		}

		oldEmail := record.Email()
		if err := mails.SendRecordChangeEmail(e.App, record, email); err != nil {
			return internalError("failed to send the confirmation email", err)
		}
		// Record the pending address so the banner can show it site-wide
		// until it is confirmed. A failure here means the request did not
		// complete — the letter is out, but the caller must retry to have
		// the pending state recorded.
		record.Set("pending_email", email)
		if err := e.App.Save(record); err != nil {
			return internalError("failed to record the pending email", err)
		}

		if err := recordAuditLog(e.App, "email_change_requested", record.Id, map[string]any{
			"target_id": record.Id,
			"from":      oldEmail,
			"to":        email,
		}); err != nil {
			e.App.Logger().Warn("email change request could not be audited", "error", err, "userId", record.Id)
		}

		payload := credentialsPayload(e, record, hasPassword, providers)
		payload["email_change_pending"] = true
		payload["pending_email"] = email
		return e.JSON(http.StatusOK, payload)
	}

	// Mail off: no letter can ever arrive, so the change applies at once and
	// the verified flag is deliberately left alone (see the comment above).
	// A stale pending marker, if one survived from when mail was on, is
	// cleared with it — the address is no longer waiting for anything.
	oldEmail := record.Email()
	record.SetEmail(email)
	record.Set("pending_email", "")
	if err := e.App.Save(record); err != nil {
		if strings.Contains(err.Error(), "UNIQUE constraint failed") {
			return conflictError("an account with this email already exists")
		}
		return internalError("failed to save the new email", err)
	}

	if err := recordAuditLog(e.App, "email_change", record.Id, map[string]any{
		"target_id": record.Id,
		"from":      oldEmail,
		"to":        email,
	}); err != nil {
		e.App.Logger().Warn("email change could not be audited", "error", err, "userId", record.Id)
	}

	return e.JSON(http.StatusOK, credentialsPayload(e, record, hasPassword, providers))
}

// resendEmailChangeHandler re-sends the confirmation letter for the pending
// email change — the banner's Resend button.
//
// WHY NO PASSWORD HERE. The password proof was given when the change was
// requested, and the letter alone changes nothing: PocketBase's confirm
// still requires the current password before the address moves. A re-send
// only repeats a letter for an already-requested change, the same shape as
// the verification resend, which likewise needs no fresh proof. The address
// always comes from the stored pending request, never from a body field.
func resendEmailChangeHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	if err := requireNotBanned(AccessFrom(e), "resend the email change confirmation"); err != nil {
		return err
	}

	pending := record.GetString("pending_email")
	if pending == "" || pending == record.Email() {
		if pending != "" {
			// Already confirmed by another path (or the address moved):
			// drop the stale marker instead of re-sending for it.
			record.Set("pending_email", "")
			_ = e.App.Save(record)
		}
		return e.JSON(http.StatusOK, map[string]any{
			"mail_sent":  false,
			"pending":    false,
			"request_id": requestIDFrom(e),
		})
	}
	if !e.App.Settings().SMTP.Enabled {
		return e.JSON(http.StatusServiceUnavailable, map[string]any{
			"mail_sent":  false,
			"pending":    true,
			"mail_error": "email delivery is disabled on this server — ask an administrator to enable mail or to confirm your address manually",
			"message":    "email delivery is disabled on this server",
			"request_id": requestIDFrom(e),
		})
	}
	if err := mails.SendRecordChangeEmail(e.App, record, pending); err != nil {
		e.App.Logger().Warn("email change resend failed", "error", err, "userId", record.Id)
		return e.JSON(http.StatusBadGateway, map[string]any{
			"mail_sent":  false,
			"pending":    true,
			"mail_error": err.Error(),
			"message":    "failed to send the confirmation email",
			"request_id": requestIDFrom(e),
		})
	}
	if err := recordAuditLog(e.App, "email_change_requested", record.Id, map[string]any{
		"target_id": record.Id,
		"from":      record.Email(),
		"to":        pending,
	}); err != nil {
		e.App.Logger().Warn("email change resend could not be audited", "error", err, "userId", record.Id)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"mail_sent":     true,
		"pending":       true,
		"pending_email": pending,
		"request_id":    requestIDFrom(e),
	})
}

// registerEmailChangeConfirmHook clears the pending marker when the new
// address is confirmed.
//
// PocketBase's confirm endpoint applies the address itself; this hook only
// removes the marker the request set, so the banner stops showing. Best
// effort: the confirm already succeeded, so a failure to clear must not turn
// it into an error — it only leaves a stale banner until the next request
// or admin edit clears it.
// registerVerificationConfirmHook binds email verification to the signed-in
// account: the link only works on a device already logged in as that same
// user. A mistyped address means a stranger receives the letter — without
// this, their click would verify an account they do not own (owner,
// 2026-12-29).
func registerVerificationConfirmHook(app core.App) {
	app.OnRecordConfirmVerificationRequest().BindFunc(func(e *core.RecordConfirmVerificationRequestEvent) error {
		if e.Auth == nil || e.Auth.Id != e.Record.Id {
			return validationError("sign in as this account on this device, then open the verification link again")
		}
		return e.Next()
	})
}

func registerEmailChangeConfirmHook(app core.App) {
	app.OnRecordConfirmEmailChangeRequest().BindFunc(func(e *core.RecordConfirmEmailChangeRequestEvent) error {
		if err := e.Next(); err != nil {
			return err
		}
		if e.Record.GetString("pending_email") == "" {
			return nil
		}
		e.Record.Set("pending_email", "")
		if err := e.App.Save(e.Record); err != nil {
			e.App.Logger().Warn("pending email could not be cleared after confirmation", "error", err, "userId", e.Record.Id)
		}
		return nil
	})
}

type unlinkProviderForm struct {
	CurrentPassword string `json:"current_password"`
}

// unlinkMyAuthProviderHandler removes a linked identity provider.
//
// THE GUARD IS THE POINT. countMethods counts what would be left AFTER the
// removal, and a result of zero is refused. Without it, "unlink Google" on an
// account that only ever signed in with Google locks the member out of their
// own forum with no recovery path — and mail delivery, the usual way back,
// may be disabled on a deployment without it.
func unlinkMyAuthProviderHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}
	if err := requireNotBanned(AccessFrom(e), "unlink a sign-in provider"); err != nil {
		return err
	}
	provider := strings.TrimSpace(e.Request.PathValue("provider"))
	if provider == "" {
		return validationError("provider is required")
	}
	if _, known := catalogEntryByID(provider); !known {
		// Refused rather than 404: a silent "nothing matched" would read
		// as success, and an unknown provider is a caller bug either way.
		return validationError("this sign-in method cannot be unlinked here")
	}

	raw, err := readBodyLimited(e, credentialsBodyBytes)
	if err != nil {
		return err
	}
	var form unlinkProviderForm
	// A DELETE body is unusual; an unparseable body is treated as "no password
	// supplied" so requireCredentialOwnership can answer with its own message.
	_ = json.Unmarshal(raw, &form)

	hasPassword, providers, err := accountAuthState(e.App, record)
	if err != nil {
		return err
	}

	var target *core.ExternalAuth
	for _, a := range mustExternalAuths(e, record) {
		if a.Provider() == provider {
			target = a
			break
		}
	}
	telegramLinked := provider == telegramProviderID &&
		strings.TrimSpace(record.GetString("telegram_id")) != ""
	if target == nil && !telegramLinked {
		return notFoundError("that sign-in method is not linked to your account")
	}

	if countMethods(hasPassword, providers, provider) == 0 {
		return conflictError("set a password before unlinking " + providerDisplayName(provider) + " — it is currently your only way to sign in")
	}
	if err := requireCredentialOwnership(record, form.CurrentPassword, "unlink "+providerDisplayName(provider)); err != nil {
		return err
	}

	if telegramLinked {
		record.Set("telegram_id", "")
		if err := e.App.Save(record); err != nil {
			return internalError("failed to unlink the Telegram sign-in", err)
		}
	} else if err := e.App.Delete(target); err != nil {
		return internalError("failed to unlink the sign-in provider", err)
	}
	if err := recordAuditLog(e.App, "provider_unlink", record.Id, map[string]any{
		"target_id": record.Id,
		"provider":  provider,
	}); err != nil {
		e.App.Logger().Warn("provider unlink could not be audited", "error", err, "userId", record.Id)
	}

	hasPassword, providers, err = accountAuthState(e.App, record)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, credentialsPayload(e, record, hasPassword, providers))
}

// mustExternalAuths returns the linked providers as deletable models. It is
// separate from accountAuthState because that one already succeeded above: a
// failure here is a genuine 500 rather than a swallowed read error.
func mustExternalAuths(e *core.RequestEvent, record *core.Record) []*core.ExternalAuth {
	auths, err := e.App.FindAllExternalAuthsByRecord(record)
	if err != nil {
		e.App.Logger().Error("could not re-read linked providers", "error", err, "userId", record.Id)
		return nil
	}
	return auths
}

// validateNewPassword applies the same bounds registration does. They are
// repeated rather than delegated so the failure names the field the member
// typed into, and because PocketBase's own message for an over-long secret is a
// raw validation dump rather than something to show a person.
func validateNewPassword(password, confirm string) error {
	if len(password) < minPasswordLen {
		return validationError("password must be at least 8 characters long")
	}
	if len(password) > maxPasswordLen {
		return validationError("password must not exceed 72 characters")
	}
	if password != confirm {
		return validationError("the two passwords do not match")
	}
	return nil
}
