package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return awardLeveled(app, true) }, func(app core.App) error { return awardLeveled(app, false) })
}

// Leveled awards (owner, 2026-12-29): a definition flag beside secret and
// repeatable. The level counter already lives on the grant row and bumps
// on every repeat grant; this flag only says the counter is presented as
// levels. Existing definitions stay regular (false).
func awardLeveled(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("economy_award_defs")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.BoolField{Name: "leveled"})
	} else {
		col.Fields.RemoveByName("leveled")
	}
	return app.Save(col)
}
