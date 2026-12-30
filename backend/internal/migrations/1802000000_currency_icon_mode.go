package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return currencyIconMode(app, true) }, func(app core.App) error { return currencyIconMode(app, false) })
}

// Currency icon simplified (owner, 2026-12-30): radio text OR image,
// icon before or after the number; emoji and colour-token fields are
// gone from the UI. The text itself stays in `symbol` and the image in
// `icon_url` (uploaded asset URL), so existing rows keep rendering;
// these two columns only record the choice. Empty reads as derived:
// image when icon_url is set, text otherwise; position defaults before.
func currencyIconMode(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("economy_settings")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.TextField{Name: "icon_mode", Max: 16})
		ensureField(col, &core.TextField{Name: "icon_position", Max: 16})
	} else {
		col.Fields.RemoveByName("icon_mode")
		col.Fields.RemoveByName("icon_position")
	}
	return app.Save(col)
}
