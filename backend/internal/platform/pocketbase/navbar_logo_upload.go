package pocketbase

// Navbar logo upload for forum_settings
// (PUT /api/aerun/admin/settings/navbar-logo), custom designs
// (PUT /api/aerun/designs/{id}/navbar-logo) and default designs
// (PUT /api/aerun/default-designs/{key}/navbar-logo).
//
// Follows the same storage split as the favicon and spinner:
//   - uploaded bytes are stored on the record's single-select `navbar_logo`
//     FileField (Protected=false so every visitor can load it from
//     /api/files/...);
//   - `navbar_logo_url` is rewritten to the host-agnostic `/api/files/...`
//     path.
//
// The forum-wide logo (1798300000) is the fallback; a design card's own logo
// applies only while its `overwrite_navbar_logo` toggle is on (1798400000),
// exactly like the favicon/spinner. The rendered size cap (135x40) is a CSS
// concern of the navbar; the server only bounds the byte size
// (readImageUpload's 2 MB) and the format.
//
// Deliberately NOT bound to enforceIdempotency (same reasoning as
// /admin/settings/favicon and /admin/settings/spinner): the idempotency
// middleware caps buffered bodies at 512 KB, whereas multipart uploads allow
// up to 2 MB, and overwriting a single-select FileField is a converging
// replace.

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
	navbarLogoFieldName    = "navbar_logo"
	navbarLogoURLFieldName = "navbar_logo_url"
	navbarLogoFilePrefix   = "navbar-logo"
)

// navbarLogoExtension sniffs the uploaded bytes the same way the spinner
// does, minus ICO: a navbar logo is never a browser-tab icon, so the format
// has no meaning here.
func navbarLogoExtension(data []byte) string {
	if ext := avatarExtension(data); ext != ".bin" {
		return ext
	}
	if isSVGPayload(data) {
		return ".svg"
	}
	return ".bin"
}

func storeNavbarLogo(e *core.RequestEvent, record *core.Record, touchUpdatedAt bool) (string, error) {
	data, err := readImageUpload(e, "navbar logo")
	if err != nil {
		return "", err
	}

	ext := navbarLogoExtension(data)
	if ext == ".bin" {
		return "", validationError("navbar logo must be a PNG, JPEG, WebP, GIF or SVG image")
	}

	file, err := filesystem.NewFileFromBytes(data, navbarLogoFilePrefix+ext)
	if err != nil {
		return "", internalError("failed to read the uploaded navbar logo", err)
	}

	record.Set(navbarLogoFieldName, file)
	if touchUpdatedAt {
		record.Set("updated_at", time.Now())
	}
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to store the navbar logo", err)
	}

	record.Set(navbarLogoURLFieldName, AvatarFilePath(record.Collection().Id, record.Id, record.GetString(navbarLogoFieldName)))
	if err := e.App.Save(record); err != nil {
		return "", internalError("failed to update the navbar logo reference", err)
	}

	return record.GetString(navbarLogoURLFieldName), nil
}

// uploadSettingsNavbarLogoHandler serves PUT /api/aerun/admin/settings/navbar-logo.
func uploadSettingsNavbarLogoHandler(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermAdminAccess) {
		return router.NewForbiddenError("only an administrator may change the navbar logo", nil)
	}

	record, err := e.App.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return internalError("forum settings row is missing", err)
	}

	url, err := storeNavbarLogo(e, record, false)
	if err != nil {
		return err
	}

	_ = recordAuditLog(e.App, "settings_updated", e.Auth.Id, map[string]any{
		"keys": []string{navbarLogoFieldName},
	})

	return e.JSON(http.StatusOK, map[string]any{
		"navbar_logo_url": url,
		"request_id":      requestIDFrom(e),
	})
}

// uploadDesignNavbarLogoHandler serves PUT /api/aerun/designs/{id}/navbar-logo.
func uploadDesignNavbarLogoHandler(e *core.RequestEvent) error {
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

	url, err := storeNavbarLogo(e, rec, true)
	if err != nil {
		return err
	}

	_ = recordAuditLog(e.App, "design_updated", e.Auth.Id, map[string]any{
		"target_id":           rec.Id,
		"name":                rec.GetString("name"),
		"navbar_logo_updated": true,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"navbar_logo_url": url,
		"design":          designRecordPayload(rec),
		"request_id":      requestIDFrom(e),
	})
}
