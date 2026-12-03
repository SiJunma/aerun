package pocketbase

// Spinner upload for forum_settings (PUT /api/aerun/admin/settings/spinner)
// and custom designs (PUT /api/aerun/designs/{id}/spinner).
//
// Follows the same storage split as the favicon:
//   - uploaded bytes are stored on the record's single-select `spinner` FileField
//     (Protected=false so every visitor can load it from /api/files/...);
//   - `spinner_url` is rewritten to the host-agnostic `/api/files/...` path.
//
// Deliberately NOT bound to enforceIdempotency (same reasoning as /me/avatar
// and /admin/settings/favicon): the idempotency middleware caps
// buffered bodies at 512 KB, whereas multipart uploads allow up to 2 MB, and
// overwriting a single-select FileField is a converging replace.

import (
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	spinnerFieldName    = "spinner"
	spinnerURLFieldName = "spinner_url"
	spinnerFilePrefix   = "spinner"
)

// spinnerExtension sniffs the uploaded bytes the same way the favicon does,
// minus ICO: a spinner is never a browser-tab icon, so the format has no
// meaning here.
func spinnerExtension(data []byte) string {
	if ext := avatarExtension(data); ext != ".bin" {
		return ext
	}
	if isSVGPayload(data) {
		return ".svg"
	}
	return ".bin"
}

func storeOwnedSpinner(e *core.RequestEvent, record *core.Record, touchUpdatedAt bool) (string, error) {
	data, err := readImageUpload(e, "spinner")
	if err != nil {
		return "", err
	}

	ext := spinnerExtension(data)
	if ext == ".bin" {
		return "", validationError("spinner must be a PNG, JPEG, WebP, GIF or SVG image")
	}

	file, err := filesystem.NewFileFromBytes(data, spinnerFilePrefix+ext)
	if err != nil {
		return "", internalError("failed to read the uploaded spinner", err)
	}

	record.Set(spinnerFieldName, file)
	if touchUpdatedAt {
		record.Set("updated_at", time.Now())
	}
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to store the spinner", err)
	}

	record.Set(spinnerURLFieldName, AvatarFilePath(record.Collection().Id, record.Id, record.GetString(spinnerFieldName)))
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to update the spinner reference", err)
	}

	return record.GetString(spinnerURLFieldName), nil
}

// uploadSettingsSpinnerHandler serves PUT /api/aerun/admin/settings/spinner.
func uploadSettingsSpinnerHandler(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermAdminAccess) {
		return router.NewForbiddenError("only an administrator may change the forum spinner", nil)
	}

	record, err := e.App.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return internalError("forum settings row is missing", err)
	}

	url, err := storeOwnedSpinner(e, record, false)
	if err != nil {
		return err
	}

	_ = recordAuditLog(e.App, "settings_updated", e.Auth.Id, map[string]any{
		"keys": []string{spinnerFieldName},
	})

	return e.JSON(http.StatusOK, map[string]any{
		"spinner_url": url,
		"request_id":  requestIDFrom(e),
	})
}

// uploadDesignSpinnerHandler serves PUT /api/aerun/designs/{id}/spinner.
func uploadDesignSpinnerHandler(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermManageDesigns) {
		return router.NewForbiddenError("missing manage_designs permission", nil)
	}

	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("design id is required")
	}

	rec, err := e.App.FindRecordById(designsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("design not found")
	}

	url, err := storeOwnedSpinner(e, rec, true)
	if err != nil {
		return err
	}

	_ = recordAuditLog(e.App, "design_updated", e.Auth.Id, map[string]any{
		"target_id":       rec.Id,
		"name":            rec.GetString("name"),
		"spinner_updated": true,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"spinner_url": url,
		"design":      designRecordPayload(rec),
		"request_id":  requestIDFrom(e),
	})
}
