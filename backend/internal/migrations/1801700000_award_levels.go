package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return awardLevels(app, true) }, func(app core.App) error { return awardLevels(app, false) })
}

// Per-level presentation for leveled awards (owner, 2026-12-29): each
// rung may carry its own title, description, icon and image, stored as
// a JSON list on the definition — the same shape achievements use for
// their levels, minus thresholds and payloads (the grant counter is
// the progress). Existing definitions read as no levels.
func awardLevels(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("economy_award_defs")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.JSONField{Name: "levels", MaxSize: 65536})
	} else {
		col.Fields.RemoveByName("levels")
	}
	return app.Save(col)
}
