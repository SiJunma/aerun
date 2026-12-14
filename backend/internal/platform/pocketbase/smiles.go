package pocketbase

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	smileGroupsCollectionName = "smile_groups"
	smileItemsCollectionName  = "smile_items"
	userSmilesCollectionName  = "user_smiles"

	smileItemUploadMaxBytes    int64 = 5 << 20
	smilePackUploadMaxBytes    int64 = 100 << 20
	smilePackConfigMaxBytes    int64 = 1 << 20
	smilePackMaxItems                = 500
	userSmilesMaxTotal               = 10000
	userSmilesMaxPerGroup            = 10000
	smileImageURLMaxLen              = 2048
	userSmileGroupNameMaxRunes       = 40
	defaultUserSmileGroupName        = "Свои"
)

var (
	smileGroupSlugRegex  = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)
	smileImageExtensions = map[string]bool{
		".png":  true,
		".jpg":  true,
		".jpeg": true,
		".gif":  true,
		".webp": true,
	}
	reservedBBCodeTagNames = map[string]bool{
		"b": true, "i": true, "u": true, "s": true, "strike": true, "del": true,
		"quote": true, "list": true, "url": true, "img": true, "color": true,
		"size": true, "columns": true, "col": true, "dice": true, "roll": true,
		"spoiler": true, "video": true, "youtube": true, "media": true,
		"hide": true, "hide_secured": true, "hr": true, "smile": true,
		"code": true, "sup": true, "sub": true, "abbr": true, "html": true,
		"align": true, "left": true, "center": true, "right": true, "justify": true,
		"table": true, "tr": true, "td": true,
	}
)

func requireManageForum(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermManageForum) {
		return router.NewForbiddenError("missing manage_forum permission", nil)
	}
	return nil
}

func validationErrorWithReason(reason, message string) error {
	apiErr := newContractError(http.StatusBadRequest, errKindValidation, message, nil)
	apiErr.Data["reason"] = reason
	return apiErr
}

func conflictErrorWithReason(reason, message string) error {
	apiErr := newContractError(http.StatusConflict, errKindConflict, message, nil)
	apiErr.Data["reason"] = reason
	return apiErr
}

func normalizeSmileCode(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if strings.HasPrefix(trimmed, "[") && strings.HasSuffix(trimmed, "]") && len(trimmed) >= 2 {
		trimmed = strings.TrimSpace(trimmed[1 : len(trimmed)-1])
	}
	if trimmed == "" {
		return "", validationError("smile code cannot be empty")
	}
	if len([]rune(trimmed)) > 48 {
		return "", validationError("smile code must not exceed 48 characters")
	}
	for _, r := range trimmed {
		if unicode.IsSpace(r) || unicode.IsControl(r) {
			return "", validationError("smile code must not contain whitespace or control characters")
		}
		switch r {
		case '[', ']', '=', '/', '*', '<', '>', '"', '\'', '\\':
			return "", validationError("smile code contains disallowed characters")
		}
	}
	if reservedBBCodeTagNames[strings.ToLower(trimmed)] {
		return "", validationError("smile code cannot match a reserved BBCode tag name")
	}
	return "[" + trimmed + "]", nil
}

func deriveCodeFromFilename(filename string) string {
	base := strings.TrimSpace(filename)
	ext := filepath.Ext(base)
	if ext != "" {
		base = strings.TrimSuffix(base, ext)
	}
	var b strings.Builder
	for _, r := range base {
		if unicode.IsLetter(r) || unicode.IsDigit(r) || r == '_' || r == '-' {
			b.WriteRune(r)
		} else if unicode.IsSpace(r) {
			b.WriteByte('_')
		}
	}
	cleaned := strings.Trim(b.String(), "_-")
	if cleaned == "" || reservedBBCodeTagNames[strings.ToLower(cleaned)] {
		cleaned = "smile_" + randomShortHex(3)
	}
	if runes := []rune(cleaned); len(runes) > 48 {
		cleaned = string(runes[:48])
	}
	return "[" + cleaned + "]"
}

func randomShortHex(numBytes int) string {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return "0000"
	}
	return hex.EncodeToString(buf)
}

func normalizeSmileGroupSlug(rawSlug, fallbackName string) (string, error) {
	candidate := strings.ToLower(strings.TrimSpace(rawSlug))
	if candidate == "" {
		var b strings.Builder
		prevDash := false
		for _, r := range strings.ToLower(strings.TrimSpace(fallbackName)) {
			if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
				b.WriteRune(r)
				prevDash = false
			} else if r == '-' || r == '_' || unicode.IsSpace(r) {
				if b.Len() > 0 && !prevDash {
					b.WriteByte('-')
					prevDash = true
				}
			}
		}
		candidate = strings.Trim(b.String(), "-_")
		if candidate == "" {
			candidate = "group-" + randomShortHex(3)
		}
	}
	if !smileGroupSlugRegex.MatchString(candidate) {
		return "", validationError("group slug must use lowercase Latin letters, digits, hyphens or underscores")
	}
	return candidate, nil
}

func validateUserSmileImageURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", validationErrorWithReason("invalid_url", "image_url is required")
	}
	if len(trimmed) > smileImageURLMaxLen {
		return "", validationErrorWithReason("invalid_url", "image_url must not exceed 2048 characters")
	}
	for _, r := range trimmed {
		if unicode.IsControl(r) {
			return "", validationErrorWithReason("invalid_url", "image_url contains invalid control characters")
		}
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", validationErrorWithReason("invalid_url", "image_url must be a valid http(s) URL")
	}
	scheme := strings.ToLower(parsed.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", validationErrorWithReason("invalid_url", "image_url must use http or https scheme")
	}
	if parsed.Host == "" {
		return "", validationErrorWithReason("invalid_url", "image_url must include a valid host")
	}
	ext := strings.ToLower(path.Ext(parsed.Path))
	if !smileImageExtensions[ext] {
		return "", validationErrorWithReason("invalid_url", "image_url must point to a png, jpg, jpeg, gif or webp image")
	}
	return trimmed, nil
}

func normalizeUserSmileGroupName(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultUserSmileGroupName, nil
	}
	for _, r := range trimmed {
		if unicode.IsControl(r) {
			return "", validationError("group_name contains invalid characters")
		}
	}
	if len([]rune(trimmed)) > userSmileGroupNameMaxRunes {
		return "", validationError("group_name must not exceed 40 characters")
	}
	return trimmed, nil
}

func smileGroupPayload(r *core.Record) map[string]any {
	return map[string]any{
		"id":         r.Id,
		"name":       r.GetString("name"),
		"slug":       r.GetString("slug"),
		"sort_order": r.GetInt("sort_order"),
		"enabled":    r.GetBool("enabled"),
		"created_at": r.GetDateTime("created_at").String(),
		"updated_at": r.GetDateTime("updated_at").String(),
	}
}

func smileItemPayload(r *core.Record) map[string]any {
	return map[string]any{
		"id":         r.Id,
		"group_id":   r.GetString("group"),
		"code":       r.GetString("code"),
		"image_url":  r.GetString("image_url"),
		"sort_order": r.GetInt("sort_order"),
		"enabled":    r.GetBool("enabled"),
		"created_at": r.GetDateTime("created_at").String(),
		"updated_at": r.GetDateTime("updated_at").String(),
	}
}

func userSmilePayload(r *core.Record) map[string]any {
	return map[string]any{
		"id":         r.Id,
		"owner":      r.GetString("owner"),
		"group_name": r.GetString("group_name"),
		"image_url":  r.GetString("image_url"),
		"code":       r.GetString("code"),
		"sort_order": r.GetInt("sort_order"),
		"created_at": r.GetDateTime("created_at").String(),
		"updated_at": r.GetDateTime("updated_at").String(),
	}
}

func sortSmileRecords(records []*core.Record) {
	sort.SliceStable(records, func(i, j int) bool {
		oi := records[i].GetInt("sort_order")
		oj := records[j].GetInt("sort_order")
		if oi != oj {
			return oi < oj
		}
		ci := records[i].GetDateTime("created_at").String()
		cj := records[j].GetDateTime("created_at").String()
		if ci != cj {
			return ci < cj
		}
		return records[i].Id < records[j].Id
	})
}

func listSmilesHandler(e *core.RequestEvent) error {
	groupsCol, err := e.App.FindCachedCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		return internalError("smile_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		return internalError("smile_items collection unavailable", err)
	}

	groupRecs, err := e.App.FindRecordsByFilter(groupsCol, "enabled = true", "sort_order,created_at,id", 0, 0)
	if err != nil {
		return internalError("failed to query smile groups", err)
	}
	sortSmileRecords(groupRecs)

	itemRecs, err := e.App.FindRecordsByFilter(itemsCol, "enabled = true", "sort_order,created_at,id", 0, 0)
	if err != nil {
		return internalError("failed to query smile items", err)
	}
	sortSmileRecords(itemRecs)

	itemsByGroup := make(map[string][]map[string]any, len(groupRecs))
	for _, it := range itemRecs {
		gid := it.GetString("group")
		itemsByGroup[gid] = append(itemsByGroup[gid], map[string]any{
			"id":         it.Id,
			"group_id":   gid,
			"code":       it.GetString("code"),
			"image_url":  it.GetString("image_url"),
			"sort_order": it.GetInt("sort_order"),
		})
	}

	groups := make([]map[string]any, 0, len(groupRecs))
	for _, g := range groupRecs {
		gItems := itemsByGroup[g.Id]
		if gItems == nil {
			gItems = []map[string]any{}
		}
		groups = append(groups, map[string]any{
			"id":         g.Id,
			"name":       g.GetString("name"),
			"slug":       g.GetString("slug"),
			"sort_order": g.GetInt("sort_order"),
			"items":      gItems,
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"groups":     groups,
		"request_id": requestIDFrom(e),
	})
}

func adminListSmilesHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}

	groupsCol, err := e.App.FindCachedCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		return internalError("smile_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		return internalError("smile_items collection unavailable", err)
	}

	groupRecs, err := e.App.FindRecordsByFilter(groupsCol, "", "sort_order,created_at,id", 0, 0)
	if err != nil {
		return internalError("failed to query smile groups", err)
	}
	sortSmileRecords(groupRecs)

	itemRecs, err := e.App.FindRecordsByFilter(itemsCol, "", "sort_order,created_at,id", 0, 0)
	if err != nil {
		return internalError("failed to query smile items", err)
	}
	sortSmileRecords(itemRecs)

	itemsByGroup := make(map[string][]map[string]any, len(groupRecs))
	for _, it := range itemRecs {
		gid := it.GetString("group")
		itemsByGroup[gid] = append(itemsByGroup[gid], smileItemPayload(it))
	}

	groups := make([]map[string]any, 0, len(groupRecs))
	for _, g := range groupRecs {
		p := smileGroupPayload(g)
		gItems := itemsByGroup[g.Id]
		if gItems == nil {
			gItems = []map[string]any{}
		}
		p["items"] = gItems
		groups = append(groups, p)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"groups":     groups,
		"request_id": requestIDFrom(e),
	})
}

func adminCreateSmileGroupHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		Name    string `json:"name"`
		Slug    string `json:"slug"`
		Enabled *bool  `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed smile group payload")
	}

	name := strings.TrimSpace(form.Name)
	if name == "" || len([]rune(name)) > 64 {
		return validationError("group name is required and must not exceed 64 characters")
	}
	slug, err := normalizeSmileGroupSlug(form.Slug, name)
	if err != nil {
		return err
	}
	enabled := true
	if form.Enabled != nil {
		enabled = *form.Enabled
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if existing, err := txApp.FindFirstRecordByData(smileGroupsCollectionName, "slug", slug); err == nil && existing != nil {
			return 0, nil, conflictErrorWithReason("slug_exists", "a smile group with this slug already exists")
		}

		allGroups, err := txApp.FindAllRecords(smileGroupsCollectionName)
		if err != nil {
			return 0, nil, internalError("failed to inspect smile groups", err)
		}
		nextOrder := 0
		for _, g := range allGroups {
			if o := g.GetInt("sort_order"); o >= nextOrder {
				nextOrder = o + 1
			}
		}

		col, err := txApp.FindCollectionByNameOrId(smileGroupsCollectionName)
		if err != nil {
			return 0, nil, internalError("smile_groups collection unavailable", err)
		}
		now := time.Now()
		rec := core.NewRecord(col)
		rec.Set("name", name)
		rec.Set("slug", slug)
		rec.Set("sort_order", nextOrder)
		rec.Set("enabled", enabled)
		rec.Set("created_at", now)
		rec.Set("updated_at", now)
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to create smile group", err)
		}

		_ = recordAuditLog(txApp, "smile_group_created", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"name":      name,
			"slug":      slug,
		})

		p := smileGroupPayload(rec)
		p["items"] = []map[string]any{}
		return http.StatusOK, map[string]any{
			"group":      p,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminUpdateSmileGroupHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	groupID := strings.TrimSpace(e.Request.PathValue("id"))
	if groupID == "" {
		return validationError("group id is required")
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		Name      *string `json:"name"`
		Slug      *string `json:"slug"`
		Enabled   *bool   `json:"enabled"`
		SortOrder *int    `json:"sort_order"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed smile group payload")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(smileGroupsCollectionName, groupID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("smile group not found")
		}

		if form.Name != nil {
			name := strings.TrimSpace(*form.Name)
			if name == "" || len([]rune(name)) > 64 {
				return 0, nil, validationError("group name is required and must not exceed 64 characters")
			}
			rec.Set("name", name)
		}
		if form.Slug != nil {
			slug, err := normalizeSmileGroupSlug(*form.Slug, rec.GetString("name"))
			if err != nil {
				return 0, nil, err
			}
			if existing, err := txApp.FindFirstRecordByData(smileGroupsCollectionName, "slug", slug); err == nil && existing != nil && existing.Id != rec.Id {
				return 0, nil, conflictErrorWithReason("slug_exists", "a smile group with this slug already exists")
			}
			rec.Set("slug", slug)
		}
		if form.Enabled != nil {
			if !*form.Enabled && rec.GetBool("enabled") {
				enabledCount, err := txApp.CountRecords(smileGroupsCollectionName, dbx.HashExp{"enabled": true})
				if err != nil {
					return 0, nil, internalError("failed to check enabled smile groups", err)
				}
				if enabledCount <= 1 {
					return 0, nil, validationErrorWithReason("min_enabled_groups", "at least one smile group must remain enabled")
				}
			}
			rec.Set("enabled", *form.Enabled)
		}
		if form.SortOrder != nil {
			rec.Set("sort_order", *form.SortOrder)
		}

		rec.Set("updated_at", time.Now())
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update smile group", err)
		}

		_ = recordAuditLog(txApp, "smile_group_updated", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"name":      rec.GetString("name"),
			"enabled":   rec.GetBool("enabled"),
		})

		return http.StatusOK, map[string]any{
			"group":      smileGroupPayload(rec),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminReorderSmileGroupsHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupIDs []string `json:"group_ids"`
	}
	if err := json.Unmarshal(raw, &form); err != nil || len(form.GroupIDs) == 0 {
		return validationError("group_ids array is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		now := time.Now()
		for idx, id := range form.GroupIDs {
			rec, err := txApp.FindRecordById(smileGroupsCollectionName, strings.TrimSpace(id))
			if err != nil || rec == nil {
				return 0, nil, notFoundError("smile group not found")
			}
			rec.Set("sort_order", idx)
			rec.Set("updated_at", now)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to reorder smile groups", err)
			}
		}
		return http.StatusOK, map[string]any{
			"reordered":  true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminDeleteSmileGroupHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	groupID := strings.TrimSpace(e.Request.PathValue("id"))
	if groupID == "" {
		return validationError("group id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(smileGroupsCollectionName, groupID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("smile group not found")
		}

		if rec.GetBool("enabled") {
			enabledCount, err := txApp.CountRecords(smileGroupsCollectionName, dbx.HashExp{"enabled": true})
			if err != nil {
				return 0, nil, internalError("failed to check enabled smile groups", err)
			}
			if enabledCount <= 1 {
				return 0, nil, validationErrorWithReason("min_enabled_groups", "cannot delete the last enabled smile group")
			}
		}

		items, err := txApp.FindAllRecords(smileItemsCollectionName, dbx.HashExp{"group": groupID})
		if err != nil {
			return 0, nil, internalError("failed to list group smiles", err)
		}
		for _, item := range items {
			if err := txApp.Delete(item); err != nil {
				return 0, nil, internalError("failed to delete smile item", err)
			}
		}

		name := rec.GetString("name")
		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete smile group", err)
		}

		_ = recordAuditLog(txApp, "smile_group_deleted", e.Auth.Id, map[string]any{
			"target_id":     groupID,
			"name":          name,
			"deleted_items": len(items),
		})

		return http.StatusOK, map[string]any{
			"deleted":    true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// adminUploadSmileItemHandler serves POST /api/aerun/admin/smiles/items.
// Deliberately NOT bound to enforceIdempotency (multipart file upload up to 5 MB).
func adminUploadSmileItemHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}

	data, err := readImageUploadMax(e, "smile", smileItemUploadMaxBytes)
	if err != nil {
		return err
	}

	ext := avatarExtension(data)
	if ext == ".bin" {
		return validationError("smile image must be a PNG, JPEG, WebP or GIF file")
	}

	groupID := strings.TrimSpace(e.Request.FormValue("group_id"))
	if groupID == "" {
		return validationError("group_id is required")
	}
	groupRec, err := e.App.FindRecordById(smileGroupsCollectionName, groupID)
	if err != nil || groupRec == nil {
		return notFoundError("smile group not found")
	}

	rawCode := strings.TrimSpace(e.Request.FormValue("code"))
	var code string
	if rawCode == "" {
		_, header, _ := e.Request.FormFile(avatarFormField)
		origName := ""
		if header != nil {
			origName = header.Filename
		}
		code = deriveCodeFromFilename(origName)
	} else {
		code, err = normalizeSmileCode(rawCode)
		if err != nil {
			return err
		}
	}

	enabled := true
	if rawEnabled := strings.TrimSpace(e.Request.FormValue("enabled")); rawEnabled != "" {
		enabled = rawEnabled == "true" || rawEnabled == "1"
	}

	if existing, err := e.App.FindFirstRecordByData(smileItemsCollectionName, "code", code); err == nil && existing != nil {
		return conflictErrorWithReason("code_exists_default", "a smile with this code already exists")
	}

	groupItems, err := e.App.FindAllRecords(smileItemsCollectionName, dbx.HashExp{"group": groupID})
	if err != nil {
		return internalError("failed to inspect group smiles", err)
	}
	nextOrder := 0
	for _, it := range groupItems {
		if o := it.GetInt("sort_order"); o >= nextOrder {
			nextOrder = o + 1
		}
	}

	file, err := filesystem.NewFileFromBytes(data, "smile"+ext)
	if err != nil {
		return internalError("failed to read uploaded smile", err)
	}

	itemsCol, err := e.App.FindCachedCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		return internalError("smile_items collection unavailable", err)
	}

	now := time.Now()
	rec := core.NewRecord(itemsCol)
	rec.Set("group", groupID)
	rec.Set("code", code)
	rec.Set("image", file)
	rec.Set("sort_order", nextOrder)
	rec.Set("enabled", enabled)
	rec.Set("created_at", now)
	rec.Set("updated_at", now)
	if err := e.App.Save(rec); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return conflictErrorWithReason("code_exists_default", "a smile with this code already exists")
		}
		return internalError("failed to store smile", err)
	}

	rec.Set("image_url", AvatarFilePath(itemsCol.Id, rec.Id, rec.GetString("image")))
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to update smile image reference", err)
	}

	_ = recordAuditLog(e.App, "smile_item_created", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"group_id":  groupID,
		"code":      code,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"item":       smileItemPayload(rec),
		"request_id": requestIDFrom(e),
	})
}

// ── Bulk pack import (ZIP + smiles.json) ─────────────────────────────────────
// Mirrors the reactions pack import (post_reactions_admin.go): a ZIP archive
// with smiles.json at the root and the image files it references. Groups
// declared in the config are created when their slug does not exist yet;
// an already existing group is reused without overwriting its name.

type smilePackGroupConfig struct {
	Slug    string `json:"slug"`
	Name    string `json:"name"`
	Enabled *bool  `json:"enabled"`
}

type smilePackItemConfig struct {
	File      string `json:"file"`
	Code      string `json:"code"`
	Group     string `json:"group"`
	SortOrder *int   `json:"sort_order"`
	Enabled   *bool  `json:"enabled"`
}

type smilePackConfig struct {
	Pack    string                 `json:"pack"`
	Version int                    `json:"version"`
	Groups  []smilePackGroupConfig `json:"groups"`
	Items   []smilePackItemConfig  `json:"items"`
}

type smilePackSkippedItem struct {
	File   string `json:"file"`
	Code   string `json:"code"`
	Reason string `json:"reason"`
}

func parseSmilePackFromZip(zipBytes []byte) (smilePackConfig, map[string]*zip.File, error) {
	var cfg smilePackConfig
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return cfg, nil, validationError("uploaded file is not a valid ZIP archive")
	}

	zipFiles := make(map[string]*zip.File, len(zr.File))
	var configFile *zip.File
	for _, zf := range zr.File {
		if zf.FileInfo().IsDir() || strings.HasSuffix(zf.Name, "/") || strings.HasSuffix(zf.Name, "\\") {
			continue
		}
		cleaned, ok := cleanZipPath(zf.Name)
		if !ok || isIgnoredZipPath(cleaned) {
			continue
		}
		if cleaned == "smiles.json" {
			configFile = zf
			continue
		}
		zipFiles[cleaned] = zf
	}
	if configFile == nil {
		return cfg, nil, validationError("smiles.json is missing at the ZIP root")
	}

	cfgBytes, tooLarge, err := readZipEntryLimited(configFile, smilePackConfigMaxBytes)
	if tooLarge {
		return cfg, nil, validationError("smiles.json exceeds the 1 MB maximum allowed size")
	}
	if err != nil {
		return cfg, nil, validationError("smiles.json could not be read")
	}
	if err := json.Unmarshal(cfgBytes, &cfg); err != nil {
		return cfg, nil, validationError("smiles.json is not valid JSON")
	}
	if cfg.Version != 1 {
		return cfg, nil, validationError("smiles.json version must be 1")
	}
	if len(cfg.Items) == 0 {
		return cfg, nil, validationError("smiles.json must contain at least one item")
	}
	if len(cfg.Items) > smilePackMaxItems {
		return cfg, nil, validationError(fmt.Sprintf("smile pack cannot contain more than %d items", smilePackMaxItems))
	}
	return cfg, zipFiles, nil
}

func saveSmilePackItem(app core.App, itemsCol *core.Collection, actorID, groupID, code string, data []byte, ext string, sortOrder int, enabled bool) (map[string]any, error) {
	file, err := filesystem.NewFileFromBytes(data, "smile"+ext)
	if err != nil {
		return nil, internalError("failed to read uploaded smile", err)
	}

	now := time.Now()
	rec := core.NewRecord(itemsCol)
	rec.Set("group", groupID)
	rec.Set("code", code)
	rec.Set("image", file)
	rec.Set("sort_order", sortOrder)
	rec.Set("enabled", enabled)
	rec.Set("created_at", now)
	rec.Set("updated_at", now)
	if err := app.Save(rec); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			return nil, conflictErrorWithReason("code_exists_default", "a smile with this code already exists")
		}
		return nil, internalError("failed to store smile", err)
	}

	rec.Set("image_url", AvatarFilePath(itemsCol.Id, rec.Id, rec.GetString("image")))
	if err := app.Save(rec); err != nil {
		return nil, internalError("failed to update smile image reference", err)
	}

	_ = recordAuditLog(app, "smile_item_created", actorID, map[string]any{
		"target_id": rec.Id,
		"group_id":  groupID,
		"code":      code,
	})

	return smileItemPayload(rec), nil
}

// adminImportSmilePackHandler serves POST /api/aerun/admin/smiles/import.
// Accepts multipart/form-data with a `pack` ZIP archive containing smiles.json
// at the ZIP root and image files referenced by the config.
func adminImportSmilePackHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}

	zipBytes, err := readImageUploadMaxField(e, "smile pack", "pack", smilePackUploadMaxBytes)
	if err != nil {
		return err
	}

	cfg, zipFiles, err := parseSmilePackFromZip(zipBytes)
	if err != nil {
		return err
	}

	existingGroups, err := e.App.FindAllRecords(smileGroupsCollectionName)
	if err != nil {
		return internalError("failed to inspect smile groups", err)
	}
	groupBySlug := make(map[string]*core.Record, len(existingGroups))
	nextGroupOrder := 0
	for _, g := range existingGroups {
		groupBySlug[g.GetString("slug")] = g
		if o := g.GetInt("sort_order"); o >= nextGroupOrder {
			nextGroupOrder = o + 1
		}
	}

	type validatedGroup struct {
		slug    string
		name    string
		enabled bool
	}
	seenConfigSlugs := make(map[string]bool, len(cfg.Groups))
	groupsToCreate := make([]validatedGroup, 0, len(cfg.Groups))
	for _, g := range cfg.Groups {
		name := strings.TrimSpace(g.Name)
		if name == "" || len([]rune(name)) > 64 {
			return validationError("smile pack group name is required and must not exceed 64 characters")
		}
		slug, err := normalizeSmileGroupSlug(g.Slug, name)
		if err != nil {
			return err
		}
		if groupBySlug[slug] != nil || seenConfigSlugs[slug] {
			continue
		}
		seenConfigSlugs[slug] = true
		enabled := true
		if g.Enabled != nil {
			enabled = *g.Enabled
		}
		groupsToCreate = append(groupsToCreate, validatedGroup{slug: slug, name: name, enabled: enabled})
	}

	groupsCol, err := e.App.FindCachedCollectionByNameOrId(smileGroupsCollectionName)
	if err != nil {
		return internalError("smile_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(smileItemsCollectionName)
	if err != nil {
		return internalError("smile_items collection unavailable", err)
	}

	existingItems, err := e.App.FindAllRecords(smileItemsCollectionName)
	if err != nil {
		return internalError("failed to inspect smile items", err)
	}
	usedCodes := make(map[string]bool, len(existingItems)+len(cfg.Items))
	for _, it := range existingItems {
		if c := it.GetString("code"); c != "" {
			usedCodes[c] = true
		}
	}

	groupsCreated := make([]string, 0, len(groupsToCreate))
	for _, g := range groupsToCreate {
		now := time.Now()
		rec := core.NewRecord(groupsCol)
		rec.Set("name", g.name)
		rec.Set("slug", g.slug)
		rec.Set("sort_order", nextGroupOrder)
		rec.Set("enabled", g.enabled)
		rec.Set("created_at", now)
		rec.Set("updated_at", now)
		if err := e.App.Save(rec); err != nil {
			return internalError("failed to create smile group", err)
		}
		nextGroupOrder++
		groupBySlug[g.slug] = rec
		groupsCreated = append(groupsCreated, g.slug)
		_ = recordAuditLog(e.App, "smile_group_created", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"name":      g.name,
			"slug":      g.slug,
		})
	}

	imported := make([]map[string]any, 0, len(cfg.Items))
	skipped := make([]smilePackSkippedItem, 0)
	referencedPaths := make(map[string]bool, len(cfg.Items))
	nextOrderByGroupID := make(map[string]int, len(groupBySlug))

	for _, it := range cfg.Items {
		cleanFile, ok := cleanZipPath(it.File)
		if ok {
			referencedPaths[cleanFile] = true
		}
		rawCode := strings.TrimSpace(it.Code)
		var zf *zip.File
		if ok {
			zf = zipFiles[cleanFile]
		}
		if zf == nil {
			skipped = append(skipped, smilePackSkippedItem{
				File:   it.File,
				Code:   rawCode,
				Reason: "file not found in ZIP",
			})
			continue
		}

		groupSlug := strings.ToLower(strings.TrimSpace(it.Group))
		groupRec := groupBySlug[groupSlug]
		if groupRec == nil {
			skipped = append(skipped, smilePackSkippedItem{
				File:   it.File,
				Code:   rawCode,
				Reason: "unknown group",
			})
			continue
		}

		var code string
		if rawCode != "" {
			code, err = normalizeSmileCode(rawCode)
			if err != nil {
				skipped = append(skipped, smilePackSkippedItem{
					File:   it.File,
					Code:   rawCode,
					Reason: err.Error(),
				})
				continue
			}
			if usedCodes[code] {
				skipped = append(skipped, smilePackSkippedItem{
					File:   it.File,
					Code:   code,
					Reason: "code_exists",
				})
				continue
			}
		} else {
			code = deriveCodeFromFilename(path.Base(cleanFile))
			if usedCodes[code] {
				skipped = append(skipped, smilePackSkippedItem{
					File:   it.File,
					Code:   code,
					Reason: "code_exists",
				})
				continue
			}
		}

		data, tooLarge, err := readZipEntryLimited(zf, smileItemUploadMaxBytes)
		if tooLarge {
			skipped = append(skipped, smilePackSkippedItem{
				File:   it.File,
				Code:   code,
				Reason: "smile exceeds the maximum allowed size",
			})
			continue
		}
		if err != nil || len(data) == 0 {
			skipped = append(skipped, smilePackSkippedItem{
				File:   it.File,
				Code:   code,
				Reason: "the uploaded smile could not be read",
			})
			continue
		}
		ext := avatarExtension(data)
		if ext == ".bin" {
			skipped = append(skipped, smilePackSkippedItem{
				File:   it.File,
				Code:   code,
				Reason: "smile image must be a PNG, JPEG, WebP or GIF file",
			})
			continue
		}

		nextOrder, initialized := nextOrderByGroupID[groupRec.Id]
		if !initialized {
			groupItems, err := e.App.FindAllRecords(smileItemsCollectionName, dbx.HashExp{"group": groupRec.Id})
			if err != nil {
				return internalError("failed to inspect group smiles", err)
			}
			nextOrder = 0
			for _, git := range groupItems {
				if o := git.GetInt("sort_order"); o >= nextOrder {
					nextOrder = o + 1
				}
			}
		}
		sortOrder := nextOrder
		if it.SortOrder != nil {
			sortOrder = *it.SortOrder
			if sortOrder >= nextOrder {
				nextOrder = sortOrder + 1
			}
		} else {
			nextOrder++
		}
		nextOrderByGroupID[groupRec.Id] = nextOrder

		enabled := true
		if it.Enabled != nil {
			enabled = *it.Enabled
		}

		p, err := saveSmilePackItem(
			e.App,
			itemsCol,
			e.Auth.Id,
			groupRec.Id,
			code,
			data,
			ext,
			sortOrder,
			enabled,
		)
		if err != nil {
			return err
		}
		usedCodes[code] = true
		imported = append(imported, p)
	}

	unreferenced := make([]string, 0)
	for p := range zipFiles {
		if !referencedPaths[p] {
			unreferenced = append(unreferenced, p)
		}
	}
	sort.Strings(unreferenced)

	return e.JSON(http.StatusOK, map[string]any{
		"pack":           strings.TrimSpace(cfg.Pack),
		"imported":       imported,
		"skipped":        skipped,
		"groups_created": groupsCreated,
		"unreferenced":   unreferenced,
		"request_id":     requestIDFrom(e),
	})
}

func adminUpdateSmileItemHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	itemID := strings.TrimSpace(e.Request.PathValue("id"))
	if itemID == "" {
		return validationError("smile item id is required")
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		Code      *string `json:"code"`
		Enabled   *bool   `json:"enabled"`
		SortOrder *int    `json:"sort_order"`
		GroupID   *string `json:"group_id"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed smile item payload")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(smileItemsCollectionName, itemID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("smile item not found")
		}

		if form.Code != nil {
			code, err := normalizeSmileCode(*form.Code)
			if err != nil {
				return 0, nil, err
			}
			if existing, err := txApp.FindFirstRecordByData(smileItemsCollectionName, "code", code); err == nil && existing != nil && existing.Id != rec.Id {
				return 0, nil, conflictErrorWithReason("code_exists_default", "a smile with this code already exists")
			}
			rec.Set("code", code)
		}
		if form.GroupID != nil {
			gid := strings.TrimSpace(*form.GroupID)
			if gid == "" {
				return 0, nil, validationError("group_id cannot be empty")
			}
			if grp, err := txApp.FindRecordById(smileGroupsCollectionName, gid); err != nil || grp == nil {
				return 0, nil, notFoundError("smile group not found")
			}
			rec.Set("group", gid)
		}
		if form.Enabled != nil {
			rec.Set("enabled", *form.Enabled)
		}
		if form.SortOrder != nil {
			rec.Set("sort_order", *form.SortOrder)
		}
		rec.Set("updated_at", time.Now())
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update smile item", err)
		}

		_ = recordAuditLog(txApp, "smile_item_updated", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"code":      rec.GetString("code"),
			"enabled":   rec.GetBool("enabled"),
		})

		return http.StatusOK, map[string]any{
			"item":       smileItemPayload(rec),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminReorderSmileItemsHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupID string   `json:"group_id"`
		ItemIDs []string `json:"item_ids"`
	}
	if err := json.Unmarshal(raw, &form); err != nil || strings.TrimSpace(form.GroupID) == "" || len(form.ItemIDs) == 0 {
		return validationError("group_id and item_ids are required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		now := time.Now()
		for idx, id := range form.ItemIDs {
			rec, err := txApp.FindRecordById(smileItemsCollectionName, strings.TrimSpace(id))
			if err != nil || rec == nil || rec.GetString("group") != form.GroupID {
				return 0, nil, notFoundError("smile item not found in group")
			}
			rec.Set("sort_order", idx)
			rec.Set("updated_at", now)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to reorder smile items", err)
			}
		}
		return http.StatusOK, map[string]any{
			"reordered":  true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminDeleteSmileItemHandler(e *core.RequestEvent) error {
	if err := requireManageForum(e); err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	itemID := strings.TrimSpace(e.Request.PathValue("id"))
	if itemID == "" {
		return validationError("smile item id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(smileItemsCollectionName, itemID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("smile item not found")
		}
		code := rec.GetString("code")
		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete smile item", err)
		}

		_ = recordAuditLog(txApp, "smile_item_deleted", e.Auth.Id, map[string]any{
			"target_id": itemID,
			"code":      code,
		})

		return http.StatusOK, map[string]any{
			"deleted":    true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ── User custom smiles (/api/aerun/me/smiles*) ──────────────────────────────

func requireSmileOwnerAuth(e *core.RequestEvent, action string) (*core.Record, error) {
	if e.Auth == nil || e.Auth.Collection().Name != usersCollectionName {
		return nil, router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	acc := AccessFrom(e)
	if err := requireNotBanned(acc, action); err != nil {
		return nil, err
	}
	return e.Auth, nil
}

func generateUniqueUserSmileCode(app core.App, ownerID string) (string, error) {
	for i := 0; i < 16; i++ {
		code := "[u" + randomShortHex(2) + "]"
		if defRec, err := app.FindFirstRecordByData(smileItemsCollectionName, "code", code); err == nil && defRec != nil {
			continue
		}
		ownRecs, err := app.FindAllRecords(userSmilesCollectionName, dbx.HashExp{"owner": ownerID, "code": code})
		if err == nil && len(ownRecs) == 0 {
			return code, nil
		}
	}
	return "[u" + randomShortHex(4) + "]", nil
}

func listMySmilesHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "view custom smiles")
	if err != nil {
		return err
	}

	col, err := e.App.FindCachedCollectionByNameOrId(userSmilesCollectionName)
	if err != nil {
		return internalError("user_smiles collection unavailable", err)
	}
	records, err := e.App.FindRecordsByFilter(
		col,
		"owner = {:owner}",
		"sort_order,created_at,id",
		0,
		0,
		dbx.Params{"owner": userRec.Id},
	)
	if err != nil {
		return internalError("failed to query user smiles", err)
	}
	sortSmileRecords(records)

	items := make([]map[string]any, 0, len(records))
	for _, r := range records {
		items = append(items, userSmilePayload(r))
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":         items,
		"max_total":     userSmilesMaxTotal,
		"max_per_group": userSmilesMaxPerGroup,
		"request_id":    requestIDFrom(e),
	})
}

func createMySmileHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "add custom smiles")
	if err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupName string `json:"group_name"`
		ImageURL  string `json:"image_url"`
		Code      string `json:"code"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed custom smile payload")
	}

	groupName, err := normalizeUserSmileGroupName(form.GroupName)
	if err != nil {
		return err
	}
	imageURL, err := validateUserSmileImageURL(form.ImageURL)
	if err != nil {
		return err
	}

	var explicitCode string
	if strings.TrimSpace(form.Code) != "" {
		explicitCode, err = normalizeSmileCode(form.Code)
		if err != nil {
			return err
		}
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		existingOwn, err := txApp.FindAllRecords(userSmilesCollectionName, dbx.HashExp{"owner": userRec.Id})
		if err != nil {
			return 0, nil, internalError("failed to query user smiles", err)
		}
		if len(existingOwn) >= userSmilesMaxTotal {
			return 0, nil, conflictErrorWithReason("user_smiles_limit_total", "custom smile limit reached (50 maximum)")
		}

		groupCount := 0
		nextOrder := 0
		for _, r := range existingOwn {
			if r.GetString("group_name") == groupName {
				groupCount++
			}
			if o := r.GetInt("sort_order"); o >= nextOrder {
				nextOrder = o + 1
			}
		}
		if groupCount >= userSmilesMaxPerGroup {
			return 0, nil, conflictErrorWithReason("user_smiles_limit_group", "custom smile group limit reached (20 maximum)")
		}

		code := explicitCode
		if code == "" {
			code, err = generateUniqueUserSmileCode(txApp, userRec.Id)
			if err != nil {
				return 0, nil, internalError("failed to generate smile code", err)
			}
		} else {
			if defRec, err := txApp.FindFirstRecordByData(smileItemsCollectionName, "code", code); err == nil && defRec != nil {
				return 0, nil, conflictErrorWithReason("code_exists_default", "this code is already used by a default smile")
			}
			for _, r := range existingOwn {
				if r.GetString("code") == code {
					return 0, nil, conflictErrorWithReason("code_exists_user", "you already have a custom smile with this code")
				}
			}
		}

		col, err := txApp.FindCollectionByNameOrId(userSmilesCollectionName)
		if err != nil {
			return 0, nil, internalError("user_smiles collection unavailable", err)
		}
		now := time.Now()
		rec := core.NewRecord(col)
		rec.Set("owner", userRec.Id)
		rec.Set("group_name", groupName)
		rec.Set("image_url", imageURL)
		rec.Set("code", code)
		rec.Set("sort_order", nextOrder)
		rec.Set("created_at", now)
		rec.Set("updated_at", now)
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to save custom smile", err)
		}

		return http.StatusOK, map[string]any{
			"item":       userSmilePayload(rec),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func updateMySmileHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "update custom smiles")
	if err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	smileID := strings.TrimSpace(e.Request.PathValue("id"))
	if smileID == "" {
		return validationError("smile id is required")
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupName *string `json:"group_name"`
		ImageURL  *string `json:"image_url"`
		Code      *string `json:"code"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed custom smile payload")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(userSmilesCollectionName, smileID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("custom smile not found")
		}
		if rec.GetString("owner") != userRec.Id {
			return 0, nil, forbiddenError("you can only modify your own custom smiles")
		}

		if form.GroupName != nil {
			groupName, err := normalizeUserSmileGroupName(*form.GroupName)
			if err != nil {
				return 0, nil, err
			}
			if groupName != rec.GetString("group_name") {
				inTarget, err := txApp.CountRecords(userSmilesCollectionName, dbx.HashExp{
					"owner":      userRec.Id,
					"group_name": groupName,
				})
				if err != nil {
					return 0, nil, internalError("failed to check group count", err)
				}
				if inTarget >= userSmilesMaxPerGroup {
					return 0, nil, conflictErrorWithReason("user_smiles_limit_group", "custom smile group limit reached (20 maximum)")
				}
				rec.Set("group_name", groupName)
			}
		}

		if form.ImageURL != nil {
			imageURL, err := validateUserSmileImageURL(*form.ImageURL)
			if err != nil {
				return 0, nil, err
			}
			rec.Set("image_url", imageURL)
		}

		if form.Code != nil {
			code, err := normalizeSmileCode(*form.Code)
			if err != nil {
				return 0, nil, err
			}
			if code != rec.GetString("code") {
				if defRec, err := txApp.FindFirstRecordByData(smileItemsCollectionName, "code", code); err == nil && defRec != nil {
					return 0, nil, conflictErrorWithReason("code_exists_default", "this code is already used by a default smile")
				}
				existingOwn, err := txApp.FindAllRecords(userSmilesCollectionName, dbx.HashExp{"owner": userRec.Id, "code": code})
				if err != nil {
					return 0, nil, internalError("failed to check code uniqueness", err)
				}
				for _, r := range existingOwn {
					if r.Id != rec.Id {
						return 0, nil, conflictErrorWithReason("code_exists_user", "you already have a custom smile with this code")
					}
				}
				rec.Set("code", code)
			}
		}

		rec.Set("updated_at", time.Now())
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update custom smile", err)
		}

		return http.StatusOK, map[string]any{
			"item":       userSmilePayload(rec),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func deleteMySmileHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "delete custom smiles")
	if err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	smileID := strings.TrimSpace(e.Request.PathValue("id"))
	if smileID == "" {
		return validationError("smile id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(userSmilesCollectionName, smileID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("custom smile not found")
		}
		if rec.GetString("owner") != userRec.Id {
			return 0, nil, forbiddenError("you can only delete your own custom smiles")
		}
		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete custom smile", err)
		}
		return http.StatusOK, map[string]any{
			"deleted":    true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func renameMySmileGroupHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "rename custom smile group")
	if err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		OldName string `json:"old_name"`
		NewName string `json:"new_name"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed group rename payload")
	}

	oldName := strings.TrimSpace(form.OldName)
	if oldName == "" {
		return validationError("old_name is required")
	}
	newName, err := normalizeUserSmileGroupName(form.NewName)
	if err != nil {
		return err
	}
	if oldName == newName {
		return e.JSON(http.StatusOK, map[string]any{
			"renamed":    0,
			"group_name": newName,
			"request_id": requestIDFrom(e),
		})
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		sourceRecords, err := txApp.FindAllRecords(userSmilesCollectionName, dbx.HashExp{
			"owner":      userRec.Id,
			"group_name": oldName,
		})
		if err != nil {
			return 0, nil, internalError("failed to query group smiles", err)
		}
		targetCount, err := txApp.CountRecords(userSmilesCollectionName, dbx.HashExp{
			"owner":      userRec.Id,
			"group_name": newName,
		})
		if err != nil {
			return 0, nil, internalError("failed to check target group", err)
		}
		if int(targetCount)+len(sourceRecords) > userSmilesMaxPerGroup {
			return 0, nil, conflictErrorWithReason("user_smiles_limit_group", "target group would exceed 20 smiles")
		}
		now := time.Now()
		for _, rec := range sourceRecords {
			rec.Set("group_name", newName)
			rec.Set("updated_at", now)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to rename smile group", err)
			}
		}
		return http.StatusOK, map[string]any{
			"renamed":    len(sourceRecords),
			"group_name": newName,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func deleteMySmileGroupHandler(e *core.RequestEvent) error {
	userRec, err := requireSmileOwnerAuth(e, "delete custom smile group")
	if err != nil {
		return err
	}
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	groupName := strings.TrimSpace(e.Request.URL.Query().Get("group_name"))
	if groupName == "" {
		return validationError("group_name query parameter is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		records, err := txApp.FindAllRecords(userSmilesCollectionName, dbx.HashExp{
			"owner":      userRec.Id,
			"group_name": groupName,
		})
		if err != nil {
			return 0, nil, internalError("failed to list group smiles", err)
		}
		for _, rec := range records {
			if err := txApp.Delete(rec); err != nil {
				return 0, nil, internalError("failed to delete custom smile", err)
			}
		}
		return http.StatusOK, map[string]any{
			"deleted":    len(records),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func purgeUserSmiles(txApp core.App, userID string) error {
	col, err := txApp.FindCollectionByNameOrId(userSmilesCollectionName)
	if err != nil || col == nil {
		return nil
	}
	records, err := txApp.FindAllRecords(userSmilesCollectionName, dbx.HashExp{"owner": userID})
	if err != nil {
		return internalError("failed to list user smiles for deletion", err)
	}
	for _, rec := range records {
		if err := txApp.Delete(rec); err != nil {
			return internalError("failed to delete user smile for user deletion", err)
		}
	}
	return nil
}
