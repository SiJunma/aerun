package migrations

import (
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1802100000 adds admin-owned SEO/social meta settings to forum_settings:
// meta description (RU/EN) and the Open Graph image URL. Injected into
// the SPA shell server-side by getIndexHTMLHandler so crawlers and link
// previews see them without executing JS. Empty = built-in defaults.
func init() {
	m.Register(func(app core.App) error {
		settingsCollection, err := app.FindCollectionByNameOrId("forum_settings")
		if err != nil {
			return err
		}
		settingsCollection.Fields = append(settingsCollection.Fields,
			&core.TextField{Name: "meta_description_ru", Max: 512},
			&core.TextField{Name: "meta_description_en", Max: 512},
			&core.TextField{Name: "meta_og_image_url", Max: 1024},
		)
		return app.Save(settingsCollection)
	}, func(app core.App) error {
		settingsCollection, err := app.FindCollectionByNameOrId("forum_settings")
		if err != nil {
			return err
		}
		for _, name := range []string{"meta_description_ru", "meta_description_en", "meta_og_image_url"} {
			settingsCollection.Fields.RemoveByName(name)
		}
		return app.Save(settingsCollection)
	})
}
