// 1798600000_fix_user_bio_max.go raises the users.bio column cap from 2048 to
// 4096 characters, matching the limit the profile command layer already
// enforces (profileFieldLengths in profile_commands.go) and the editor's
// maxLength.
//
// The column was created with Max: 2048 by 1766900000, when bio was a plain
// short text. Since the profile redesign the bio field is the full BBCode
// editor, so a rich "About me" legitimately exceeds 2048 chars — and the save
// then failed with validation_max_text_constraint ("Must be no more than 2048
// character(s)") even though the handler's own 4096 limit accepted it: the
// database constraint was the stricter of the two, exactly the shape of the
// posts.content incident fixed by 1778828401.
//
// Idempotent: safe to re-run. The collection is always saved so PocketBase
// reloads the schema into memory even when the stored value is already 4096
// (a running server may hold a stale in-memory copy).
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// userBioMax is the users.bio column cap: the same 4096 the profile command
// layer and the editor enforce.
const userBioMax = 4096

func init() {
	m.Register(fixUserBioMax, revertFixUserBioMax)
}

func fixUserBioMax(app core.App) error {
	return setUserBioMax(app, userBioMax)
}

func revertFixUserBioMax(app core.App) error {
	return setUserBioMax(app, 2048)
}

func setUserBioMax(app core.App, max int) error {
	users, err := mutateCollectionForSchema(app, usersCollectionName)
	if err != nil {
		return fmt.Errorf("find users collection: %w", err)
	}
	field := users.Fields.GetByName("bio")
	if field != nil {
		if textField, ok := field.(*core.TextField); ok {
			if textField.Max != max {
				textField.Max = max
				app.Logger().Info("users.bio Max fixed", "from", "previous", "to", max)
			}
			if err := app.Save(users); err != nil {
				return fmt.Errorf("reload users collection schema: %w", err)
			}
		}
	}
	return nil
}
