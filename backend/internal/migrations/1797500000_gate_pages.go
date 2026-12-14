package migrations

// 1797500000_gate_pages.go adds the gate-page customisation config to the
// forum_settings singleton (PLAN_Gate_Pages_Whitelist_Leak, Sprint 4):
//
//   - gate_pages (JSON): per-page config keyed by login/register/pending/
//     maintenance/banned — title, message, imageUrl, layout, imagePosition,
//     termsHtml/termsUrl, backgroundUrl, customCss, customJs, customHtml,
//     showProviders/showRegisterLink/showForgotPassword. All fields optional;
//     an absent page means the dictionary default rendering.
//   - gate_image_<page> (five FileFields, one per page): the uploaded
//     side/background image bytes. One field per page, because PocketBase
//     deletes the previous file when a single-select FileField is
//     replaced — a shared field made every second upload delete the
//     first page's image (404s). The URL the config carries is always
//     the SERVER-returned /api/files/... path of this file (plan
//     Sprint 4 step 3: a path enters the config only from the upload
//     response, never from typed input).
//
// Seed: {} for the JSON (empty config = current look), empty file field.
// The revert removes both fields; the data they held goes with them, which
// is the documented cost of rolling this migration back.
//
// The same migration also gives the maintenance fallback its columns
// (show_maintenance_message / maintenance_message, BilingualJSON where the
// old {en, ru} shape is kept for the panel's existing fields — the panel
// has carried these keys since before the server snapshot existed, and
// their absence made the whole white-wall note dead UI; Sprint 0 journal).

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyGatePages, revertGatePages)
}

// gatePagesMaxSize caps the whole JSON config. The per-field limits the
// plan sets (title 200, message 4000, termsHtml 16KB, css/js 64KB, html
// 32KB) sum well under this across five pages; the field MaxSize is the
// hard storage ceiling behind the handler's own validation.
const gatePagesMaxSize = 1 << 20

func applyGatePages(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	ensureField(col, &core.JSONField{Name: "gate_pages", MaxSize: gatePagesMaxSize})
	// One image column per gate page (see the file header): replacing a
	// single-select FileField deletes the previous file, so a shared
	// field would 404 every page but the last one uploaded.
	for _, page := range []string{"login", "register", "pending", "maintenance", "banned"} {
		ensureField(col, &core.FileField{Name: "gate_image_" + page})
	}
	ensureField(col, &core.BoolField{Name: "show_maintenance_message"})
	ensureField(col, &core.JSONField{Name: "maintenance_message"})

	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings gate_pages fields: %w", err)
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return nil
	}
	if record.Get("gate_pages") == nil {
		record.Set("gate_pages", map[string]any{})
		return app.Save(record)
	}
	return nil
}

func revertGatePages(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return err
	}

	col.Fields.RemoveByName("gate_pages")
	for _, page := range []string{"login", "register", "pending", "maintenance", "banned"} {
		col.Fields.RemoveByName("gate_image_" + page)
	}
	col.Fields.RemoveByName("show_maintenance_message")
	col.Fields.RemoveByName("maintenance_message")

	return app.Save(col)
}
