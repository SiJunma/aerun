package migrations

// 1798000000_gate_background_fields.go separates the two gate image slots
// that 1797500000_gate_pages.go collapsed into one field per page:
//
// side image (config imageUrl) and page background (config backgroundUrl)
// both uploaded into gate_image_<page>. PocketBase deletes the previous
// file when a single-select FileField is replaced, so uploading the side
// image deleted the background file (and vice versa) while the other
// slot's path stayed in the JSON config pointing at a 404.
//
// This migration adds gate_background_<page> next to the existing
// gate_image_<page> fields. ensureField keeps it idempotent on fresh
// installs. No bytes are copied out of gate_image_<page>: by construction
// only the most recent upload of a page still exists in that field, and
// the config is the source of truth for which slot it feeds — an admin
// re-uploads the other slot once, which is exactly the action that used
// to break things.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyGateBackgroundFields, revertGateBackgroundFields)
}

var gateBackgroundPages = []string{"login", "register", "pending", "maintenance", "banned"}

func applyGateBackgroundFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	for _, page := range gateBackgroundPages {
		ensureField(col, &core.FileField{Name: "gate_background_" + page})
	}

	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings gate_background_<page> fields: %w", err)
	}
	return nil
}

func revertGateBackgroundFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}

	for _, page := range gateBackgroundPages {
		col.Fields.RemoveByName("gate_background_" + page)
	}

	return app.Save(col)
}
