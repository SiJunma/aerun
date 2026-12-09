package pocketbase

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Gate-page customisation (PLAN_Gate_Pages_Whitelist_Leak, Sprint 4).
//
// One JSON column `gate_pages` on the forum_settings singleton, keyed by
// page (login, register, pending, maintenance, banned). Every field is
// optional; an absent page means the dictionary defaults. The validation
// below is the security boundary — the admin panel's own checks are UX
// only:
//
//   - unknown pages and unknown fields are refused (the config shape is a
//     contract, not a free-form blob);
//   - title ≤ 200 chars, message ≤ 4000 chars (one language, as typed);
//   - imageUrl/backgroundUrl must be same-host /api/files/... paths (the
//     upload endpoint is the only writer that mints those; typed external
//     URLs never enter the config — Sprint 4 step 3);
//   - layout/imagePosition are closed enums;
//   - termsHtml ≤ 16 KiB (register page), termsUrl must be an absolute
//     http(s) URL;
//   - customCss/customJs ≤ 64 KiB, customHtml ≤ 32 KiB — raw, admin-only
//     (the same trust model as the design JS and the footer HTML, which
//     execute for guests);
//   - the three bool toggles must be booleans.
//
// The maintenance fallback fields (show_maintenance_message /
// maintenance_message) get their columns in this same sprint: the admin
// panel has carried those keys since before the server snapshot existed,
// and the column absence made the whole "white wall" note dead UI
// (Sprint 0 journal).

const (
	gatePageTitleMaxRunes   = 200
	gatePageMessageMaxRunes = 4000
	gatePageTermsHTMLMaxLen = 16 * 1024
	gatePageCSSMaxLen       = 64 * 1024
	gatePageJSMaxLen        = 64 * 1024
	gatePageHTMLMaxLen      = 32 * 1024
	gatePageURLMaxLen       = 512
)

var gatePageKeys = map[string]bool{
	"login":       true,
	"register":    true,
	"pending":     true,
	"maintenance": true,
	"banned":      true,
}

var gatePageStringFields = []string{
	"title", "message", "imageUrl", "layout", "imagePosition",
	"termsHtml", "termsUrl", "backgroundUrl", "customCss", "customJs", "customHtml",
}

var gatePageBoolFields = []string{"showProviders", "showRegisterLink", "showForgotPassword"}

// validateGatePages checks a decoded gate_pages payload and returns the
// normalised map to store. Anything the client sends that is not named
// here is refused rather than silently dropped: a dropped field the admin
// typed looks identical to a saved one, and the panel then lies.
func validateGatePages(raw json.RawMessage) (map[string]any, error) {
	out := map[string]any{}
	if len(raw) == 0 {
		return out, nil
	}
	var pages map[string]json.RawMessage
	if err := json.Unmarshal(raw, &pages); err != nil {
		return nil, validationError("gatePages must be a JSON object keyed by page")
	}
	for pageKey, pageRaw := range pages {
		if !gatePageKeys[pageKey] {
			return nil, validationError("gatePages: unknown page " + pageKey)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(pageRaw, &fields); err != nil {
			return nil, validationError("gatePages." + pageKey + " must be a JSON object")
		}
		page := map[string]any{}
		for fieldKey, fieldRaw := range fields {
			isString := false
			for _, name := range gatePageStringFields {
				if name == fieldKey {
					isString = true
					break
				}
			}
			isBool := false
			for _, name := range gatePageBoolFields {
				if name == fieldKey {
					isBool = true
					break
				}
			}
			if !isString && !isBool {
				return nil, validationError("gatePages." + pageKey + ": unknown field " + fieldKey)
			}
			if isBool {
				var flag bool
				if err := json.Unmarshal(fieldRaw, &flag); err != nil {
					return nil, validationError("gatePages." + pageKey + "." + fieldKey + " must be a boolean")
				}
				page[fieldKey] = flag
				continue
			}
			var text string
			if err := json.Unmarshal(fieldRaw, &text); err != nil {
				return nil, validationError("gatePages." + pageKey + "." + fieldKey + " must be a string")
			}
			if err := validateGatePageField(pageKey, fieldKey, text); err != nil {
				return nil, err
			}
			page[fieldKey] = text
		}
		out[pageKey] = page
	}
	return out, nil
}

func validateGatePageField(pageKey, fieldKey, text string) error {
	prefix := "gatePages." + pageKey + "." + fieldKey
	switch fieldKey {
	case "title":
		if len([]rune(text)) > gatePageTitleMaxRunes {
			return validationError(prefix + " must be at most 200 characters")
		}
	case "message":
		if len([]rune(text)) > gatePageMessageMaxRunes {
			return validationError(prefix + " must be at most 4000 characters")
		}
	case "imageUrl", "backgroundUrl":
		if text != "" && !isGateFilePath(text) {
			return validationError(prefix + " must be a same-host /api/files/... path (upload the image in the panel; external URLs are not accepted)")
		}
		if len(text) > gatePageURLMaxLen {
			return validationError(prefix + " is too long")
		}
	case "layout":
		if text != "" && text != "split" && text != "centered" {
			return validationError(prefix + " must be \"split\" or \"centered\"")
		}
	case "imagePosition":
		if text != "" && text != "left" && text != "right" {
			return validationError(prefix + " must be \"left\" or \"right\"")
		}
	case "termsHtml":
		if pageKey != "register" {
			return validationError(prefix + " is only valid on the register page")
		}
		if len(text) > gatePageTermsHTMLMaxLen {
			return validationError(prefix + " must be at most 16 KiB")
		}
	case "termsUrl":
		if pageKey != "register" {
			return validationError(prefix + " is only valid on the register page")
		}
		if text != "" {
			parsed, err := url.Parse(text)
			if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
				return validationError(prefix + " must be an absolute http(s) URL")
			}
		}
		if len(text) > gatePageURLMaxLen {
			return validationError(prefix + " is too long")
		}
	case "customCss":
		if len(text) > gatePageCSSMaxLen {
			return validationError(prefix + " must be at most 64 KiB")
		}
	case "customJs":
		if len(text) > gatePageJSMaxLen {
			return validationError(prefix + " must be at most 64 KiB")
		}
	case "customHtml":
		if len(text) > gatePageHTMLMaxLen {
			return validationError(prefix + " must be at most 32 KiB")
		}
	}
	return nil
}

// isGateFilePath reports whether value is a same-host file path of the
// shape the upload endpoint mints: /api/files/{collection}/{record}/{file}.
func isGateFilePath(value string) bool {
	if !strings.HasPrefix(value, "/api/files/") {
		return false
	}
	parts := strings.Split(strings.TrimPrefix(value, "/api/files/"), "/")
	if len(parts) != 3 {
		return false
	}
	for _, part := range parts {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}

// ── Gate image upload ────────────────────────────────────────────────────

// uploadGateImageHandler serves PUT /api/aerun/admin/settings/gate-image:
// one side/background image for ONE gate page, stored on the singleton's
// per-page FileField (gate_image_<page>) and answered with its
// /api/files/... path — the ONLY way a path enters gatePages config
// (Sprint 4 step 3). The page rides the multipart body as `page`; it is
// validated against the closed page list before the field name is built,
// so it can never widen into an arbitrary column name. One field per
// page because replacing a single-select FileField deletes the previous
// file — a shared field made every page but the last upload 404
// (verification brief, post Sprint 7). Multipart, like the favicon: no
// enforceIdempotency (the 512 KiB envelope cannot hold an image;
// overwriting a single-select file is a converging replace).
func uploadGateImageHandler(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermAdminAccess) {
		return router.NewForbiddenError("only an administrator may upload gate images", nil)
	}

	page := strings.TrimSpace(e.Request.FormValue("page"))
	if !gatePageKeys[page] {
		return validationError("gate image page must be one of login, register, pending, maintenance, banned")
	}
	fieldName := "gate_image_" + page

	record, err := e.App.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return internalError("forum settings row is missing", err)
	}

	data, err := readAvatarUpload(e)
	if err != nil {
		return err
	}
	name := avatarFileName(data)
	if name == avatarFilePrefix+".bin" {
		return validationError("gate image must be a PNG, JPEG, WebP or GIF image")
	}

	file, err := filesystem.NewFileFromBytes(data, name)
	if err != nil {
		return internalError("failed to read the uploaded gate image", err)
	}
	record.Set(fieldName, file)
	record.Set("updated_at", time.Now())
	if err := e.App.Save(record); err != nil {
		return internalError("failed to store the gate image", err)
	}

	path := AvatarFilePath(record.Collection().Id, record.Id, record.GetString(fieldName))

	_ = recordAuditLog(e.App, "settings_updated", e.Auth.Id, map[string]any{
		"keys": []string{"gateImage"},
	})

	return e.JSON(http.StatusOK, map[string]any{
		"path":       path,
		"request_id": requestIDFrom(e),
	})
}
