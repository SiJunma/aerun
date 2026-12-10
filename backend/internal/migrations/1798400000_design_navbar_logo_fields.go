package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1798400000_design_navbar_logo_fields.go extends the global navbar logo
// (1798300000, forum_settings only) to the two design-card collections:
// `designs` and `default_designs` gain the `navbar_logo` FileField, the
// `navbar_logo_url` reference and the `overwrite_navbar_logo` toggle — the
// exact triple the spinner carries (1796300001) — so a design card can
// override the forum-wide logo shown in the top bar. The forum_settings
// columns from 1798300000 are untouched; the settings row has no surface to
// fall back to and so carries no toggle.
//
// The fields reuse the 1798300000 names (`navbar_logo` / `navbar_logo_url`)
// and constants: one concept, one spelling, whichever row holds the bytes.
func init() {
	m.Register(applyDesignNavbarLogoFields, revertDesignNavbarLogoFields)
}

func applyDesignNavbarLogoFields(app core.App) error {
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			return fmt.Errorf("%s: %w", colName, err)
		}

		ensureField(col, &core.FileField{
			Name:      "navbar_logo",
			MaxSelect: 1,
			MaxSize:   navbarLogoFileMaxSize,
			MimeTypes: navbarLogoMimeTypes,
		})
		ensureField(col, &core.TextField{Name: "navbar_logo_url", Max: 2048})
		ensureField(col, &core.BoolField{Name: "overwrite_navbar_logo"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("%s navbar logo fields: %w", colName, err)
		}
	}
	return nil
}

func revertDesignNavbarLogoFields(app core.App) error {
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil || col == nil {
			continue
		}
		changed := false
		for _, name := range []string{"navbar_logo", "navbar_logo_url", "overwrite_navbar_logo"} {
			if col.Fields.GetByName(name) == nil {
				continue
			}
			col.Fields.RemoveByName(name)
			changed = true
		}
		if changed {
			if err := app.Save(col); err != nil {
				return fmt.Errorf("%s navbar logo fields revert: %w", colName, err)
			}
		}
	}
	return nil
}
