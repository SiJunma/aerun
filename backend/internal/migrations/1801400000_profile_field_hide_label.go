package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(func(app core.App) error { return profileFieldHideLabel(app, true) }, func(app core.App) error { return profileFieldHideLabel(app, false) })
}

// hide_label_in_posts: sub-setting of show_in_posts — the post card shows
// only the value, without the field label. Default false keeps every
// existing field rendering as before.
func profileFieldHideLabel(app core.App, add bool) error {
	col, err := app.FindCollectionByNameOrId("profile_field_definitions")
	if err != nil {
		return err
	}
	if add {
		ensureField(col, &core.BoolField{Name: "hide_label_in_posts"})
	} else {
		col.Fields.RemoveByName("hide_label_in_posts")
	}
	return app.Save(col)
}
