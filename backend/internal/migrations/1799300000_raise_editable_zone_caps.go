// 1799300000_raise_editable_zone_caps.go fixes the design-save failure
// "Failed to update design" / validation_max_text_constraint / max 5000 on
// the `css` field, and aligns every editable zone whose field cap, request
// body cap and idempotency response envelope disagreed.
//
// Root cause: designs.css/js and default_designs.css/js were created as
// TextFields with Max 0. PocketBase does NOT treat Max 0 as unlimited —
// TextField validation substitutes the 5000-character default
// (field_text.go: `max := f.Max; if max == 0 { max = 5000 }`), the same
// trap behind CLOSED_INCIDENT_post_validation_5000_limit.md. Any real
// custom CSS/JS over 5000 characters was rejected with a 500.
//
// The caps below are coherent end to end, otherwise the same error just
// returns at a bigger size:
//   - designs/default_designs css+js: 524288 chars (512 KiB), matching the
//     design_transfer.go import check (512<<10 bytes per slot);
//   - forum_settings.email_templates JSON: 65536 -> 262144 bytes (every
//     template lives in one JSON object; 64 KiB was the binding cap);
//   - forum_settings.maintenance_message JSON: MaxSize 0 -> 1048576,
//     explicitly the PocketBase JSON default (1 MiB), so the cap is visible
//     in the schema instead of a hidden trap;
//   - idempotency_keys.response_json: 1000000 -> 4000000 chars, because a
//     design update response echoes css+js+header_html+custom_footer_html
//     and the stored envelope must fit the largest legitimate response.
//
// Transport caps are raised to match in the same change (idempotency
// middleware and design handlers to 2 MiB; profile/post/topic/DM bodies to
// 256 KiB — see the handler constants).
//
// Idempotent: safe to re-run. Every touched collection is always saved so
// PocketBase reloads the schema into memory even when the stored values
// already match (a running server may hold a stale in-memory copy).
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.
package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// Editable-zone caps applied by this migration (and restored on revert).
const (
	designCodeMax         = 524288  // designs/default_designs css+js, chars
	emailTemplatesMaxNew  = 262144  // forum_settings.email_templates, bytes
	maintenanceMsgMaxSize = 1048576 // forum_settings.maintenance_message, bytes
	idempotencyRespMaxNew = 4000000 // idempotency_keys.response_json, chars

	designCodeMaxPrev      = 0       // was Max 0 = hidden 5000 default
	emailTemplatesMaxPrev  = 65536   // emailTemplatesMaxSize
	maintenanceMsgMaxPrev  = 0       // was MaxSize 0 = hidden 1 MiB default
	idempotencyRespMaxPrev = 1000000 // from 1778828403
)

func init() {
	m.Register(raiseEditableZoneCaps, revertRaiseEditableZoneCaps)
}

func raiseEditableZoneCaps(app core.App) error {
	return setEditableZoneCaps(app, designCodeMax, emailTemplatesMaxNew, maintenanceMsgMaxSize, idempotencyRespMaxNew)
}

func revertRaiseEditableZoneCaps(app core.App) error {
	return setEditableZoneCaps(app, designCodeMaxPrev, emailTemplatesMaxPrev, maintenanceMsgMaxPrev, idempotencyRespMaxPrev)
}

// setEditableZoneCaps sets the text/JSON caps on every collection this
// migration owns. A missing collection or field is skipped (a database that
// predates it has nothing to cap); a present field of the wrong type is an
// error, since silently leaving a hidden cap is the bug being fixed.
func setEditableZoneCaps(app core.App, designCode, emailTemplates, maintenanceMsg, idempotencyResp int) error {
	textCaps := []struct {
		collection string
		fields     []string
		max        int
	}{
		{"designs", []string{"css", "js"}, designCode},
		{"default_designs", []string{"css", "js"}, designCode},
		{"idempotency_keys", []string{"response_json"}, idempotencyResp},
	}
	for _, tc := range textCaps {
		if err := setTextFieldMax(app, tc.collection, tc.fields, tc.max); err != nil {
			return err
		}
	}
	jsonCaps := []struct {
		field string
		max   int
	}{
		{"email_templates", emailTemplates},
		{"maintenance_message", maintenanceMsg},
	}
	for _, jc := range jsonCaps {
		if err := setJSONFieldMaxSize(app, "forum_settings", jc.field, jc.max); err != nil {
			return err
		}
	}
	return nil
}

func setTextFieldMax(app core.App, collection string, fields []string, max int) error {
	col, err := mutateCollectionForSchema(app, collection)
	if err != nil {
		return nil // collection does not exist on this database yet
	}
	for _, name := range fields {
		field := col.Fields.GetByName(name)
		if field == nil {
			continue
		}
		textField, ok := field.(*core.TextField)
		if !ok {
			return fmt.Errorf("%s.%s: expected TextField, got %T", collection, name, field)
		}
		textField.Max = max
	}
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s text caps: %w", collection, err)
	}
	return nil
}

func setJSONFieldMaxSize(app core.App, collection, name string, maxSize int) error {
	col, err := mutateCollectionForSchema(app, collection)
	if err != nil {
		return nil // collection does not exist on this database yet
	}
	field := col.Fields.GetByName(name)
	if field == nil {
		return nil
	}
	jsonField, ok := field.(*core.JSONField)
	if !ok {
		return fmt.Errorf("%s.%s: expected JSONField, got %T", collection, name, field)
	}
	jsonField.MaxSize = int64(maxSize)
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s.%s max size: %w", collection, name, err)
	}
	return nil
}
