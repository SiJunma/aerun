package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return achievementShortText(app, true) }, func(app core.App) error { return achievementShortText(app, false) })
}

// Short text for the compact achievement card (owner, 2026-12-31:
// «карточки как у наград»): the card shows this one-liner instead of a
// truncated description; the full HTML description lives in the
// details modal. Bilingual JSON like title and description;
// per-level short text rides inside the levels JSON. Existing
// definitions read as no short text (card shows no line).
func achievementShortText(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("achievement_defs")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.JSONField{Name: "short_text", MaxSize: 4096})
	} else {
		col.Fields.RemoveByName("short_text")
	}
	return app.Save(col)
}
