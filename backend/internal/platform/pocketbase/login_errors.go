package pocketbase

import (
	"github.com/pocketbase/pocketbase/core"
)

// Honest sign-in failure reasons (owner ruling 2026-12-21).
//
// PocketBase's password auth answers every failure with the same
// "Failed to authenticate." — deliberately, to avoid account enumeration —
// and the frontend mapped that to "Wrong password." even when the email
// itself belonged to no account (the reported case: after an email change,
// signing in with the OLD address blamed the password, which was correct).
//
// The forum already reveals registered emails elsewhere (registration
// answers "This email is already registered."), so the generic message
// bought no real protection here and only misled people. This hook splits
// the two failures before PocketBase's own check runs: no record for the
// identity -> "No account with this email address.", record present but
// password mismatch -> "Wrong password." The frontend maps both messages
// to localized strings in src/utils/auth-errors.js; keep them in sync.
//
// Bound from run.go alongside the other identity hooks. Only the forum's
// users collection is affected; any other auth collection keeps
// PocketBase's generic answer.
func registerLoginErrorHook(app core.App) {
	app.OnRecordAuthWithPasswordRequest(usersCollectionName).BindFunc(func(e *core.RecordAuthWithPasswordRequestEvent) error {
		if e.Record == nil {
			return e.BadRequestError("No account with this email address.", nil)
		}
		if !e.Record.ValidatePassword(e.Password) {
			return e.BadRequestError("Wrong password.", nil)
		}
		return e.Next()
	})
}
