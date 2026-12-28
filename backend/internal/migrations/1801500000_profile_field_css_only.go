package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return profileFieldCSSOnly(app, true) }, func(app core.App) error { return profileFieldCSSOnly(app, false) })
}

// Existing images retain their inline row until the admin opts out.
func profileFieldCSSOnly(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("profile_field_definitions")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.BoolField{Name: "css_only_in_posts"})
	} else {
		col.Fields.RemoveByName("css_only_in_posts")
	}
	return app.Save(col)
}
