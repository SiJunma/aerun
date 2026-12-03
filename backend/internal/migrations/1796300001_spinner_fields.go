package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1796300001_spinner_fields.go adds the `spinner` FileField and the
// `spinner_url` reference to `forum_settings`, `designs` and
// `default_designs` so administrators can upload a custom loading spinner
// image directly into PocketBase storage (just like the favicon), while
// keeping `spinner_url` as the host-agnostic `/api/files/...` or external
// reference. The two design collections also get an `overwrite_spinner`
// toggle, mirroring `overwrite_favicon`: a custom spinner falls back to
// surface 1 unless the toggle is on.
//
// ICO is deliberately absent from the mime list: a spinner is never a
// browser-tab icon, so the format has no meaning here.
const spinnerFileMaxSize int64 = 5 << 20

var spinnerMimeTypes = []string{
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/svg+xml",
}

func init() {
	m.Register(applySpinnerFields, revertSpinnerFields)
}

func applySpinnerFields(app core.App) error {
	for _, colName := range []string{forumSettingsCollectionName, "designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil {
			return fmt.Errorf("%s: %w", colName, err)
		}

		ensureField(col, &core.FileField{
			Name:      "spinner",
			MaxSelect: 1,
			MaxSize:   spinnerFileMaxSize,
			MimeTypes: spinnerMimeTypes,
		})
		ensureField(col, &core.TextField{Name: "spinner_url", Max: 2048})
		if colName != forumSettingsCollectionName {
			ensureField(col, &core.BoolField{Name: "overwrite_spinner"})
		}
		if err := app.Save(col); err != nil {
			return fmt.Errorf("%s spinner fields: %w", colName, err)
		}
	}
	return nil
}

func revertSpinnerFields(app core.App) error {
	for _, colName := range []string{forumSettingsCollectionName, "designs", defaultDesignsCollectionName} {
		col, err := app.FindCollectionByNameOrId(colName)
		if err != nil || col == nil {
			continue
		}
		changed := false
		for _, name := range []string{"spinner", "spinner_url", "overwrite_spinner"} {
			if col.Fields.GetByName(name) == nil {
				continue
			}
			col.Fields.RemoveByName(name)
			changed = true
		}
		if changed {
			if err := app.Save(col); err != nil {
				return err
			}
		}
	}
	return nil
}
