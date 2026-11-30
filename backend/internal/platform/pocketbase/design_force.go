package pocketbase

// Design force (brief «Форс дизайна», §4): force the forum default design
// onto every registered member, once, at enable time.
//
// The forced design is the current forum default (forum_settings.
// default_design_id) — there is no separate forced_design_id column. The
// marker is two columns on the same row (migration 1796077205):
// design_force_enabled and design_force_version, bumped on every enable so
// guests can order a choice against the force without comparing clocks.
//
//   - Enable validates that the stored default is non-empty and resolves to
//     an active design (a built-in key must exist; a custom id must exist
//     and be active). A hidden built-in still counts: the default stays
//     usable as a fallback even when removed from the list, so it stays
//     forceable. On success the version bumps, the flag turns on, and every
//     member whose stored theme is set and differs from the default gets
//     theme=default; every other settings key is left untouched.
//   - Enable while already enabled is a no-op: the current state is
//     returned, the version is NOT bumped and nobody is rewritten again.
//     A second force needs off-then-on.
//   - Disable only clears the flag; the version is preserved and there is
//     no reverse rewrite.
//
// The route carries NO enforceIdempotency: the frontend calls it with a
// plain sendApi POST and no Idempotency-Key, and the operation is
// convergent by construction (see above), so a retried request cannot
// apply the change twice. Admin-only, same permission as the generic
// settings write (PermAdminAccess).

import (
	"net/http"
	"strings"

	"github.com/pocketbase/pocketbase/core"
)

// designForceDefaultValid reports whether the stored default resolves to a
// design the force may impose: a built-in key that exists, or a custom
// design that exists and is active. Deliberately NOT resolveDesignTarget:
// that helper also requires a built-in to be shown in the list, and a
// hidden built-in default must still be forceable.
func designForceDefaultValid(app core.App, defaultID string) bool {
	if defaultID == "" {
		return false
	}
	if isBuiltinTheme(defaultID) {
		rec, err := findDefaultDesignByKeyOrID(app, defaultID)
		return err == nil && rec != nil
	}
	rec, err := app.FindRecordById(designsCollectionName, defaultID)
	if err != nil || rec == nil {
		return false
	}
	return rec.GetBool("is_active")
}

// updateDesignForceHandler serves POST /api/aerun/settings/design-force,
// body {enabled: bool}. Response: {designForceEnabled, designForceVersion,
// rewrittenCount, totalUsers}.
func updateDesignForceHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	body := struct {
		Enabled *bool `json:"enabled"`
	}{}
	if err := e.BindBody(&body); err != nil {
		return validationError("invalid design force payload")
	}
	if body.Enabled == nil {
		return validationError("enabled is required")
	}
	enable := *body.Enabled

	var result map[string]any
	if err := e.App.RunInTransaction(func(txApp core.App) error {
		record, err := txApp.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err != nil || record == nil {
			return internalError("forum settings row is missing", err)
		}
		users, err := txApp.FindAllRecords(usersCollectionName, nil)
		if err != nil {
			return internalError("failed to list users", err)
		}
		totalUsers := len(users)
		curEnabled := record.GetBool("design_force_enabled")
		curVersion := record.GetInt("design_force_version")

		if !enable {
			if curEnabled {
				record.Set("design_force_enabled", false)
				if err := txApp.Save(record); err != nil {
					return internalError("failed to save forum settings", err)
				}
				_ = recordAuditLog(txApp, "design_force_disabled", e.Auth.Id, map[string]any{
					"version": curVersion,
				})
			}
			result = map[string]any{
				"designForceEnabled": false,
				"designForceVersion": curVersion,
				"rewrittenCount":     0,
				"totalUsers":         totalUsers,
			}
			return nil
		}

		// Enable while already enabled: no-op, no version bump, no rewrite.
		if curEnabled {
			result = map[string]any{
				"designForceEnabled": true,
				"designForceVersion": curVersion,
				"rewrittenCount":     0,
				"totalUsers":         totalUsers,
			}
			return nil
		}

		def := strings.TrimSpace(record.GetString("default_design_id"))
		if !designForceDefaultValid(txApp, def) {
			return validationError("default design is not set or does not resolve to an active design")
		}

		newVersion := curVersion + 1
		record.Set("design_force_enabled", true)
		record.Set("design_force_version", newVersion)
		if err := txApp.Save(record); err != nil {
			return internalError("failed to save forum settings", err)
		}

		rewritten := 0
		for _, user := range users {
			settings, err := decodeSettings(user)
			if err != nil {
				// A corrupt settings payload must not block the force
				// for everyone else; the stored value stays untouched
				// and can be repaired separately.
				continue
			}
			theme, _ := settings["theme"].(string)
			if strings.TrimSpace(theme) == "" || strings.TrimSpace(theme) == def {
				continue
			}
			settings["theme"] = def
			user.Set("settings", settings)
			if err := txApp.Save(user); err != nil {
				return internalError("failed to rewrite user theme", err)
			}
			rewritten++
		}

		_ = recordAuditLog(txApp, "design_force_enabled", e.Auth.Id, map[string]any{
			"version":    newVersion,
			"rewritten":  rewritten,
			"totalUsers": totalUsers,
		})
		result = map[string]any{
			"designForceEnabled": true,
			"designForceVersion": newVersion,
			"rewrittenCount":     rewritten,
			"totalUsers":         totalUsers,
		}
		return nil
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, result)
}
