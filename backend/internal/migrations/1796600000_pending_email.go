package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796600000_pending_email.go adds the `pending_email` TextField to `users`:
// the address an email change is waiting to be confirmed at. The request
// handler sets it when the confirmation letter goes out, the confirm hook
// clears it when the link is followed, and /me/auth reports it so the
// EmailVerificationBanner can show the pending address site-wide until it is
// confirmed — the old address stays the login address meanwhile.
func init() {
	m.Register(applyPendingEmail, revertPendingEmail)
}

func applyPendingEmail(app core.App) error {
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}
	ensureField(users, &core.TextField{Name: "pending_email", Max: 255})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users pending_email: %w", err)
	}
	return nil
}

func revertPendingEmail(app core.App) error {
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil || users == nil {
		return nil
	}
	if users.Fields.GetByName("pending_email") == nil {
		return nil
	}
	users.Fields.RemoveByName("pending_email")
	return app.Save(users)
}
