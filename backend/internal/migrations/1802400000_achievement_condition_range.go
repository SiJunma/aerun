package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return achievementConditionRange(app, true) }, func(app core.App) error { return achievementConditionRange(app, false) })
}

// Date-range conditions (owner, 2026-12-31): an event badge like
// «2027» is earned by registering inside a window or by visiting
// (claiming) inside a window. The window is two forum-local dates
// (YYYY-MM-DD, inclusive both ends) on the definition; other
// conditions leave them empty.
func achievementConditionRange(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("achievement_defs")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.TextField{Name: "condition_from", Max: 10})
		ensureField(col, &core.TextField{Name: "condition_to", Max: 10})
	} else {
		col.Fields.RemoveByName("condition_from")
		col.Fields.RemoveByName("condition_to")
	}
	return app.Save(col)
}
