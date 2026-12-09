package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797600000_registration_message_sent.go adds the one-shot delivery flag
// for the OAuth registration message (PLAN_Gate_Pages_Whitelist_Leak,
// Sprint 5). The oauth registration flow collects "message to the admin"
// before PocketBase creates the account; after sign-in the client posts
// the message to /api/aerun/auth/registration-message, which checks this
// flag so a retry (reload, double-submit) can never fan out a duplicate
// staff notice. Default false; OAuth accounts created before this column
// read false too and are additionally fenced by the 10-minute freshness
// window in the handler.
func init() {
	m.Register(applyRegistrationMessageSent, revertRegistrationMessageSent)
}

func applyRegistrationMessageSent(app core.App) error {
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return fmt.Errorf("users: %w", err)
	}
	ensureField(users, &core.BoolField{Name: "registration_message_sent"})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users registration_message_sent: %w", err)
	}
	return nil
}

func revertRegistrationMessageSent(app core.App) error {
	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil || users == nil {
		return nil
	}
	if users.Fields.GetByName("registration_message_sent") == nil {
		return nil
	}
	users.Fields.RemoveByName("registration_message_sent")
	return app.Save(users)
}
