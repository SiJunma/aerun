package migrations

// 1798100000_gate_default_images.go adds the shared gate defaults' file
// fields: gate_image_default (side image) and gate_background_default
// (page background) on the forum_settings singleton.
//
// The `default` pseudo-page of the gate_pages JSON is the ONE source every
// gate page inherits from (top card of the admin tab; per-page values are
// overrides only). Its images need bytes storage exactly like a page's own
// — and independent single-select fields, because PocketBase deletes the
// previous file on replace: a page override upload must never delete the
// shared default (and the default's background must never delete its side
// image). ensureField keeps the migration idempotent.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyGateDefaultImages, revertGateDefaultImages)
}

func applyGateDefaultImages(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	ensureField(col, &core.FileField{Name: "gate_image_default"})
	ensureField(col, &core.FileField{Name: "gate_background_default"})

	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings gate default image fields: %w", err)
	}
	return nil
}

func revertGateDefaultImages(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}

	col.Fields.RemoveByName("gate_image_default")
	col.Fields.RemoveByName("gate_background_default")

	return app.Save(col)
}
