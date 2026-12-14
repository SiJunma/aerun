package migrations

// 1797900000_gate_images_per_page_repair.go bridges a schema drift the
// per-page split of the gate images (f4803da0) created:
//
// 1797500000_gate_pages.go was EDITED in place between Sprint 4 and the
// post-verification fixes: the first build created ONE shared FileField
// `gate_image` on the forum_settings singleton; the second creates FIVE
// per-page fields `gate_image_<page>` instead. PocketBase runs each
// migration file exactly once, keyed by filename — an install that had
// already applied the first build therefore never receives the five new
// columns, whatever binary it boots afterwards. The upload handler then
// writes a field the stored schema does not have (the write is silently
// dropped), and every gate image 404s.
//
// This repair migration carries the same number line AFTER every already
// applied migration, so it runs on drifted installs too. ensureField
// keeps it idempotent: on a fresh install (or one that restored a backup
// taken before 1797500000) the fields either already exist or are added
// here exactly once. Nothing is migrated FROM the old shared column:
// on drifted installs it is empty (the old handler never persisted a
// filename into it — the drift itself is what produced the empty-path
// previews), so there is no user file to rescue.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyGateImagesPerPageRepair, revertGateImagesPerPageRepair)
}

var gateImagePages = []string{"login", "register", "pending", "maintenance", "banned"}

func applyGateImagesPerPageRepair(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	for _, page := range gateImagePages {
		ensureField(col, &core.FileField{Name: "gate_image_" + page})
	}

	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings gate_image_<page> fields: %w", err)
	}
	return nil
}

func revertGateImagesPerPageRepair(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}

	// Only the fields this repair added go; 1797500000's own revert owns
	// the rest of the gate shape (and would run right after, in reverse
	// order, if a full rollback ever reached it).
	for _, page := range gateImagePages {
		col.Fields.RemoveByName("gate_image_" + page)
	}

	return app.Save(col)
}
