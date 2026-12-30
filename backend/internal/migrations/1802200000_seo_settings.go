package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1802200000 adds discoverability settings to forum_settings:
// seo_allow_indexing (bool, default false = the forum stays noindex,
// exactly the pre-existing hardcoded behaviour; the admin toggle in
// Settings -> Accessibility & SEO flips it) and llms_txt (the
// admin-owned /llms.txt content; empty = generated stub).
func init() {
	m.Register(func(app core.App) error {
		settingsCollection, err := app.FindCollectionByNameOrId("forum_settings")
		if err != nil {
			return err
		}
		settingsCollection.Fields = append(settingsCollection.Fields,
			&core.BoolField{Name: "seo_allow_indexing"},
			&core.TextField{Name: "llms_txt", Max: 65536},
		)
		return app.Save(settingsCollection)
	}, func(app core.App) error {
		settingsCollection, err := app.FindCollectionByNameOrId("forum_settings")
		if err != nil {
			return err
		}
		for _, name := range []string{"seo_allow_indexing", "llms_txt"} {
			settingsCollection.Fields.RemoveByName(name)
		}
		return app.Save(settingsCollection)
	})
}
