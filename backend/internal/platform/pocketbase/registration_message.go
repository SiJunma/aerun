package pocketbase

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// Registration-message delivery for the OAuth path (Sprint 5).
//
// The two-step registration collects "message to the admin" on step 1,
// before the visitor picks HOW to authenticate. The email path carries
// it in the register call (notifyStaffOfRegistration, register.go). The
// OAuth path cannot: PocketBase creates the account inside its own flow,
// and until Sprint 5 the pending message was simply discarded client-side.
// This command is the missing delivery:
//
//	POST /api/aerun/auth/registration-message  { "message": "..." }
//
// Contract (plan Sprint 5 step 5):
//   - authenticated caller only (the freshly minted OAuth account);
//   - the account must be FRESH (created < 10 minutes ago) — a returning
//     member replaying an old session gets nothing;
//   - delivered AT MOST ONCE: a flag on the user record
//     (registration_message_sent) makes a repeat call a no-op 200, never
//     a second staff notice;
//   - NEVER blocks sign-in: every failure is logged and answered 200
//     best-effort style, except malformed input (400) — the client treats
//     any error as "message undelivered" and carries on.
//
// The flag is written BEFORE the notice fans out, so a crash mid-fan-out
// loses the notice rather than duplicating it on retry — the same
// at-most-once bias the plan asks for.

const (
	registrationMessageMaxRunes = 2000
	registrationMessageFreshFor = 10 * time.Minute
	registrationMessageFlag     = "registration_message_sent"
)

type registrationMessageForm struct {
	Message string `json:"message"`
}

// registrationMessageHandler serves POST /api/aerun/auth/registration-message.
func registrationMessageHandler(e *core.RequestEvent) error {
	record, err := requireForumAccount(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 16*1024)
	if err != nil {
		return err
	}
	var form registrationMessageForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	message := strings.TrimSpace(form.Message)
	if len([]rune(message)) > registrationMessageMaxRunes {
		return validationError("the message to the moderator is too long")
	}
	// An empty message is a successful no-op: the step-1 field is optional.
	if message == "" {
		return e.JSON(http.StatusOK, map[string]any{
			"delivered":  false,
			"request_id": requestIDFrom(e),
		})
	}

	// Freshness: only a just-created account may deliver. Created is the
	// PocketBase autodate; a zero value (fixture rows) reads as not fresh.
	created := record.GetDateTime("created").Time()
	if created.IsZero() || time.Since(created) > registrationMessageFreshFor {
		e.App.Logger().Info("registration message refused: account is not fresh",
			"userId", record.Id)
		return e.JSON(http.StatusOK, map[string]any{
			"delivered":  false,
			"reason":     "not_fresh",
			"request_id": requestIDFrom(e),
		})
	}

	// At-most-once: claim the flag first. The schema check tolerates a
	// database that predates the migration (field absent): delivery then
	// still happens, just without the dedupe guard — logged, not fatal.
	if record.Collection().Fields.GetByName(registrationMessageFlag) != nil {
		if record.GetBool(registrationMessageFlag) {
			return e.JSON(http.StatusOK, map[string]any{
				"delivered":  false,
				"reason":     "already_delivered",
				"request_id": requestIDFrom(e),
			})
		}
		record.Set(registrationMessageFlag, true)
		if err := e.App.Save(record); err != nil {
			e.App.Logger().Warn("registration message flag save failed; delivering without dedupe",
				"error", err, "userId", record.Id)
		}
	}

	// Best-effort fan-out through the exact email-path notice.
	notifyStaffOfRegistration(e.App, record, message)

	return e.JSON(http.StatusOK, map[string]any{
		"delivered":  true,
		"request_id": requestIDFrom(e),
	})
}
