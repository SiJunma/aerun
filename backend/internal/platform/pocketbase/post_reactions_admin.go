package pocketbase

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"path"
	"sort"
	"strings"
	"unicode"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

func normalizeReactionSlug(raw string) (string, error) {
	slug := strings.ToLower(strings.TrimSpace(raw))
	if !smileGroupSlugRegex.MatchString(slug) {
		return "", validationError("slug must match ^[a-z0-9][a-z0-9_-]{0,62}$")
	}
	return slug, nil
}

func normalizeReactionKey(raw string) (string, error) {
	key := strings.ToLower(strings.TrimSpace(raw))
	if !smileGroupSlugRegex.MatchString(key) {
		return "", validationError("reaction key must match ^[a-z0-9][a-z0-9_-]{0,62}$")
	}
	return key, nil
}

func randomHexSuffix(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return "0000"
	}
	return hex.EncodeToString(b)
}

func generateUnicodeReactionKey(emoji string) string {
	var parts []string
	for _, r := range emoji {
		if r == '\uFE0F' || r == '\u200D' {
			continue
		}
		parts = append(parts, fmt.Sprintf("%x", r))
	}
	if len(parts) == 0 {
		return "u_" + randomHexSuffix(4)
	}
	key := "u_" + strings.Join(parts, "_")
	if len(key) > 60 {
		key = key[:60]
	}
	return key
}

func generateCustomReactionKey(prefix, raw string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(raw)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if r == '_' || r == '-' || unicode.IsSpace(r) {
			b.WriteByte('_')
		}
	}
	cleaned := strings.Trim(b.String(), "_-")
	if cleaned == "" {
		cleaned = randomHexSuffix(4)
	}
	if len(cleaned) > 48 {
		cleaned = cleaned[:48]
	}
	return prefix + "_" + cleaned + "_" + randomHexSuffix(2)
}

func sanitizeLocalizedNameMap(raw map[string]string) (map[string]string, error) {
	out := map[string]string{}
	if en := strings.TrimSpace(raw["en"]); en != "" {
		out["en"] = en
	}
	if ru := strings.TrimSpace(raw["ru"]); ru != "" {
		out["ru"] = ru
	}
	if out["en"] == "" && out["ru"] == "" {
		return nil, validationError("name must contain at least 'en' or 'ru'")
	}
	if out["en"] == "" {
		out["en"] = out["ru"]
	}
	if out["ru"] == "" {
		out["ru"] = out["en"]
	}
	return out, nil
}

func adminListReactionsHandler(e *core.RequestEvent) error {
	groupsCol, err := e.App.FindCachedCollectionByNameOrId(reactionGroupsCollectionName)
	if err != nil {
		return internalError("reaction_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(reactionItemsCollectionName)
	if err != nil {
		return internalError("reaction_items collection unavailable", err)
	}

	groupRecs, err := e.App.FindRecordsByFilter(groupsCol, "", "sort_order,created,id", 0, 0)
	if err != nil {
		return internalError("failed to query reaction groups", err)
	}
	sortReactionGroups(groupRecs)

	itemRecs, err := e.App.FindRecordsByFilter(itemsCol, "", "sort_order,created,id", 0, 0)
	if err != nil {
		return internalError("failed to query reaction items", err)
	}
	sortReactionItems(itemRecs)

	type usageRow struct {
		ReactionKey string `db:"reaction_key"`
		Cnt         int    `db:"cnt"`
	}
	var usageRows []usageRow
	usageByKey := map[string]int{}
	if err := e.App.DB().NewQuery(
		"SELECT reaction_key, COUNT(*) AS cnt FROM " + postReactionsCollectionName + " GROUP BY reaction_key",
	).All(&usageRows); err == nil {
		for _, r := range usageRows {
			usageByKey[r.ReactionKey] = r.Cnt
		}
	}

	itemsByGroup := make(map[string][]map[string]any, len(groupRecs))
	items := make([]map[string]any, 0, len(itemRecs))
	for _, it := range itemRecs {
		p := reactionItemPayload(it)
		p["usage_count"] = usageByKey[it.GetString("key")]
		items = append(items, p)
		gid := it.GetString("group_id")
		itemsByGroup[gid] = append(itemsByGroup[gid], p)
	}

	groups := make([]map[string]any, 0, len(groupRecs))
	for _, g := range groupRecs {
		p := reactionGroupPayload(g)
		gItems := itemsByGroup[g.Id]
		if gItems == nil {
			gItems = []map[string]any{}
		}
		p["items"] = gItems
		groups = append(groups, p)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"groups":     groups,
		"items":      items,
		"request_id": requestIDFrom(e),
	})
}

func adminCreateReactionGroupHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		Slug    string            `json:"slug"`
		Name    map[string]string `json:"name"`
		Icon    string            `json:"icon"`
		Enabled *bool             `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed reaction group payload")
	}

	slug, err := normalizeReactionSlug(form.Slug)
	if err != nil {
		return err
	}
	nameMap, err := sanitizeLocalizedNameMap(form.Name)
	if err != nil {
		return err
	}
	icon := strings.TrimSpace(form.Icon)
	if len([]rune(icon)) > 16 {
		return validationError("icon must not exceed 16 characters")
	}
	enabled := true
	if form.Enabled != nil {
		enabled = *form.Enabled
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		if existing, err := txApp.FindFirstRecordByData(reactionGroupsCollectionName, "slug", slug); err == nil && existing != nil {
			return 0, nil, conflictErrorWithReason("slug_exists", "a reaction group with this slug already exists")
		}

		allGroups, err := txApp.FindAllRecords(reactionGroupsCollectionName)
		if err != nil {
			return 0, nil, internalError("failed to inspect reaction groups", err)
		}
		nextOrder := 0
		for _, g := range allGroups {
			if o := g.GetInt("sort_order"); o >= nextOrder {
				nextOrder = o + 1
			}
		}

		col, err := txApp.FindCollectionByNameOrId(reactionGroupsCollectionName)
		if err != nil {
			return 0, nil, internalError("reaction_groups collection unavailable", err)
		}
		rec := core.NewRecord(col)
		rec.Set("slug", slug)
		rec.Set("name", nameMap)
		rec.Set("icon", icon)
		rec.Set("sort_order", nextOrder)
		rec.Set("enabled", enabled)
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to create reaction group", err)
		}

		if err := recordAuditLog(txApp, "reaction_group_created", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"slug":      slug,
			"name":      nameMap,
		}); err != nil {
			return 0, nil, err
		}

		p := reactionGroupPayload(rec)
		p["items"] = []map[string]any{}
		return http.StatusOK, map[string]any{
			"group":      p,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminUpdateReactionGroupHandler(e *core.RequestEvent) error {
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
		Slug      *string            `json:"slug"`
		Name      *map[string]string `json:"name"`
		Icon      *string            `json:"icon"`
		SortOrder *int               `json:"sort_order"`
		Enabled   *bool              `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed reaction group payload")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(reactionGroupsCollectionName, groupID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("reaction group not found")
		}

		if form.Slug != nil {
			slug, err := normalizeReactionSlug(*form.Slug)
			if err != nil {
				return 0, nil, err
			}
			if existing, err := txApp.FindFirstRecordByData(reactionGroupsCollectionName, "slug", slug); err == nil && existing != nil && existing.Id != rec.Id {
				return 0, nil, conflictErrorWithReason("slug_exists", "a reaction group with this slug already exists")
			}
			rec.Set("slug", slug)
		}
		if form.Name != nil {
			nameMap, err := sanitizeLocalizedNameMap(*form.Name)
			if err != nil {
				return 0, nil, err
			}
			rec.Set("name", nameMap)
		}
		if form.Icon != nil {
			icon := strings.TrimSpace(*form.Icon)
			if len([]rune(icon)) > 16 {
				return 0, nil, validationError("icon must not exceed 16 characters")
			}
			rec.Set("icon", icon)
		}
		if form.SortOrder != nil {
			rec.Set("sort_order", *form.SortOrder)
		}
		if form.Enabled != nil {
			rec.Set("enabled", *form.Enabled)
		}

		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update reaction group", err)
		}

		if err := recordAuditLog(txApp, "reaction_group_updated", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"slug":      rec.GetString("slug"),
			"enabled":   rec.GetBool("enabled"),
		}); err != nil {
			return 0, nil, err
		}

		return http.StatusOK, map[string]any{
			"group":      reactionGroupPayload(rec),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminReorderReactionGroupsHandler(e *core.RequestEvent) error {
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
		for idx, id := range form.GroupIDs {
			rec, err := txApp.FindRecordById(reactionGroupsCollectionName, strings.TrimSpace(id))
			if err != nil || rec == nil {
				return 0, nil, notFoundError("reaction group not found")
			}
			rec.Set("sort_order", idx)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to reorder reaction groups", err)
			}
		}
		if err := recordAuditLog(txApp, "reaction_groups_reordered", e.Auth.Id, map[string]any{
			"group_ids": form.GroupIDs,
		}); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"reordered":  true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func cleanupReactionsForKey(txApp core.App, key string) error {
	if key == "" {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionsCollectionName + " WHERE reaction_key = {:key}",
	).Bind(dbx.Params{"key": key}).Execute(); err != nil {
		return internalError("failed to delete post reactions for removed item", err)
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + postReactionNotificationsCollectionName + " WHERE reaction_key = {:key}",
	).Bind(dbx.Params{"key": key}).Execute(); err != nil {
		return internalError("failed to delete reaction notifications for removed item", err)
	}
	return nil
}

func adminDeleteReactionGroupHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	groupID := strings.TrimSpace(e.Request.PathValue("id"))
	if groupID == "" {
		return validationError("group id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(reactionGroupsCollectionName, groupID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("reaction group not found")
		}

		items, err := txApp.FindAllRecords(reactionItemsCollectionName, dbx.HashExp{"group_id": groupID})
		if err != nil {
			return 0, nil, internalError("failed to list group reaction items", err)
		}
		for _, item := range items {
			if err := cleanupReactionsForKey(txApp, item.GetString("key")); err != nil {
				return 0, nil, err
			}
			if err := txApp.Delete(item); err != nil {
				return 0, nil, internalError("failed to delete reaction item", err)
			}
		}

		slug := rec.GetString("slug")
		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete reaction group", err)
		}

		if err := recordAuditLog(txApp, "reaction_group_deleted", e.Auth.Id, map[string]any{
			"target_id":     groupID,
			"slug":          slug,
			"deleted_items": len(items),
		}); err != nil {
			return 0, nil, err
		}

		return http.StatusOK, map[string]any{
			"deleted":    true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func parseJSONLabelField(raw string) map[string]string {
	out := map[string]string{}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return out
	}
	var m map[string]string
	if err := json.Unmarshal([]byte(trimmed), &m); err == nil {
		return m
	}
	return out
}

// adminCreateReactionItemHandler serves POST /api/aerun/admin/reaction-items.
// Accepts both multipart/form-data (image upload, 5 MB limit) and application/json
// (unicode or smile_ref). Deliberately omits enforceIdempotency so multipart
// uploads do not hit the 512 KB JSON body buffer.
func adminCreateReactionItemHandler(e *core.RequestEvent) error {
	ct := strings.ToLower(e.Request.Header.Get("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		return createImageReactionItem(e)
	}
	return createJSONReactionItem(e)
}

func nextReactionItemSortOrder(app core.App, groupID string) (int, error) {
	items, err := app.FindAllRecords(reactionItemsCollectionName, dbx.HashExp{"group_id": groupID})
	if err != nil {
		return 0, internalError("failed to inspect group reaction items", err)
	}
	nextOrder := 0
	for _, it := range items {
		if o := it.GetInt("sort_order"); o >= nextOrder {
			nextOrder = o + 1
		}
	}
	return nextOrder, nil
}

func createImageReactionItem(e *core.RequestEvent) error {
	data, err := readImageUploadMaxField(e, "reaction", "image", reactionItemUploadMaxBytes)
	if err != nil {
		return err
	}
	ext := avatarExtension(data)
	if ext == ".bin" {
		return validationError("reaction image must be a PNG, JPEG, WebP or GIF file")
	}

	groupID := strings.TrimSpace(e.Request.FormValue("group_id"))
	if groupID == "" {
		return validationError("group_id is required")
	}
	groupRec, err := e.App.FindRecordById(reactionGroupsCollectionName, groupID)
	if err != nil || groupRec == nil {
		return notFoundError("reaction group not found")
	}

	labelMap := parseJSONLabelField(e.Request.FormValue("label"))
	if en := strings.TrimSpace(e.Request.FormValue("label_en")); en != "" {
		labelMap["en"] = en
	}
	if ru := strings.TrimSpace(e.Request.FormValue("label_ru")); ru != "" {
		labelMap["ru"] = ru
	}
	if len(labelMap) == 0 {
		labelMap = map[string]string{"en": "Custom", "ru": "Кастомная"}
	} else {
		if labelMap["en"] == "" {
			labelMap["en"] = labelMap["ru"]
		}
		if labelMap["ru"] == "" {
			labelMap["ru"] = labelMap["en"]
		}
	}

	rawKey := strings.TrimSpace(e.Request.FormValue("key"))
	var key string
	if rawKey != "" {
		key, err = normalizeReactionKey(rawKey)
		if err != nil {
			return err
		}
	} else {
		key = generateCustomReactionKey("c", labelMap["en"])
	}
	if existing, err := e.App.FindFirstRecordByData(reactionItemsCollectionName, "key", key); err == nil && existing != nil {
		return conflictErrorWithReason("key_exists", "a reaction with this key already exists")
	}

	keywords := strings.TrimSpace(e.Request.FormValue("keywords"))
	enabled := true
	if rawEnabled := strings.TrimSpace(e.Request.FormValue("enabled")); rawEnabled != "" {
		enabled = rawEnabled == "true" || rawEnabled == "1"
	}

	nextOrder, err := nextReactionItemSortOrder(e.App, groupID)
	if err != nil {
		return err
	}

	itemsCol, err := e.App.FindCachedCollectionByNameOrId(reactionItemsCollectionName)
	if err != nil {
		return internalError("reaction_items collection unavailable", err)
	}

	p, err := saveImageReactionItem(e.App, itemsCol, e.Auth.Id, groupID, key, data, ext, labelMap, keywords, nextOrder, enabled)
	if err != nil {
		return err
	}
	return e.JSON(http.StatusOK, map[string]any{
		"item":       p,
		"request_id": requestIDFrom(e),
	})
}

func saveImageReactionItem(
	app core.App,
	itemsCol *core.Collection,
	actorID, groupID, key string,
	data []byte,
	ext string,
	labelMap map[string]string,
	keywords string,
	sortOrder int,
	enabled bool,
) (map[string]any, error) {
	file, err := filesystem.NewFileFromBytes(data, "reaction"+ext)
	if err != nil {
		return nil, internalError("failed to read uploaded reaction image", err)
	}

	rec := core.NewRecord(itemsCol)
	rec.Set("group_id", groupID)
	rec.Set("key", key)
	rec.Set("kind", "image")
	rec.Set("image", file)
	rec.Set("label", labelMap)
	rec.Set("keywords", keywords)
	rec.Set("sort_order", sortOrder)
	rec.Set("enabled", enabled)
	if err := app.Save(rec); err != nil {
		return nil, internalError("failed to save reaction image", err)
	}

	rec.Set("image_url", AvatarFilePath(itemsCol.Id, rec.Id, rec.GetString("image")))
	if err := app.Save(rec); err != nil {
		return nil, internalError("failed to update reaction image reference", err)
	}

	_ = recordAuditLog(app, "reaction_item_created", actorID, map[string]any{
		"target_id": rec.Id,
		"group_id":  groupID,
		"key":       key,
		"kind":      "image",
	})

	p := reactionItemPayload(rec)
	p["usage_count"] = 0
	return p, nil
}

func createJSONReactionItem(e *core.RequestEvent) error {
	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupID     string            `json:"group_id"`
		Key         string            `json:"key"`
		Kind        string            `json:"kind"`
		Emoji       string            `json:"emoji"`
		SmileItemID string            `json:"smile_item_id"`
		ImageURL    string            `json:"image_url"`
		Label       map[string]string `json:"label"`
		Keywords    string            `json:"keywords"`
		Enabled     *bool             `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed reaction item payload")
	}

	groupID := strings.TrimSpace(form.GroupID)
	if groupID == "" {
		return validationError("group_id is required")
	}
	kind := strings.TrimSpace(form.Kind)
	if kind != "unicode" && kind != "smile_ref" {
		return validationError("kind must be 'unicode' or 'smile_ref' for JSON creation")
	}

	emoji := strings.TrimSpace(form.Emoji)
	smileItemID := strings.TrimSpace(form.SmileItemID)
	imageURL := strings.TrimSpace(form.ImageURL)
	if kind == "unicode" && emoji == "" {
		return validationError("emoji is required for unicode reactions")
	}
	if kind == "smile_ref" && smileItemID == "" {
		return validationError("smile_item_id is required for smile_ref reactions")
	}

	enabled := true
	if form.Enabled != nil {
		enabled = *form.Enabled
	}

	var createdPayload map[string]any
	if err := e.App.RunInTransaction(func(txApp core.App) error {
		grp, err := txApp.FindRecordById(reactionGroupsCollectionName, groupID)
		if err != nil || grp == nil {
			return notFoundError("reaction group not found")
		}

		var smileCode string
		if kind == "smile_ref" {
			smileRec, err := txApp.FindRecordById(smileItemsCollectionName, smileItemID)
			if err != nil || smileRec == nil {
				return notFoundError("referenced smile item not found")
			}
			smileCode = strings.Trim(smileRec.GetString("code"), "[]")
			if imageURL == "" {
				imageURL = smileRec.GetString("image_url")
			}
		}

		labelMap := map[string]string{}
		if en := strings.TrimSpace(form.Label["en"]); en != "" {
			labelMap["en"] = en
		}
		if ru := strings.TrimSpace(form.Label["ru"]); ru != "" {
			labelMap["ru"] = ru
		}
		if len(labelMap) == 0 {
			fallback := emoji
			if fallback == "" {
				fallback = smileCode
			}
			if fallback == "" {
				fallback = "Reaction"
			}
			labelMap = map[string]string{"en": fallback, "ru": fallback}
		} else {
			if labelMap["en"] == "" {
				labelMap["en"] = labelMap["ru"]
			}
			if labelMap["ru"] == "" {
				labelMap["ru"] = labelMap["en"]
			}
		}

		key := strings.TrimSpace(form.Key)
		if key != "" {
			key, err = normalizeReactionKey(key)
			if err != nil {
				return err
			}
		} else if kind == "unicode" {
			key = generateUnicodeReactionKey(emoji)
		} else {
			key = generateCustomReactionKey("s", smileCode)
		}

		if existing, err := txApp.FindFirstRecordByData(reactionItemsCollectionName, "key", key); err == nil && existing != nil {
			return conflictErrorWithReason("key_exists", "a reaction with this key already exists")
		}

		nextOrder, err := nextReactionItemSortOrder(txApp, groupID)
		if err != nil {
			return err
		}

		itemsCol, err := txApp.FindCollectionByNameOrId(reactionItemsCollectionName)
		if err != nil {
			return internalError("reaction_items collection unavailable", err)
		}

		rec := core.NewRecord(itemsCol)
		rec.Set("group_id", groupID)
		rec.Set("key", key)
		rec.Set("kind", kind)
		rec.Set("emoji", emoji)
		rec.Set("image_url", imageURL)
		rec.Set("smile_item_id", smileItemID)
		rec.Set("label", labelMap)
		rec.Set("keywords", strings.TrimSpace(form.Keywords))
		rec.Set("sort_order", nextOrder)
		rec.Set("enabled", enabled)
		if err := txApp.Save(rec); err != nil {
			return internalError("failed to create reaction item", err)
		}

		if err := recordAuditLog(txApp, "reaction_item_created", e.Auth.Id, map[string]any{
			"target_id":     rec.Id,
			"group_id":      groupID,
			"key":           key,
			"kind":          kind,
			"smile_item_id": smileItemID,
		}); err != nil {
			return err
		}

		createdPayload = reactionItemPayload(rec)
		createdPayload["usage_count"] = 0
		return nil
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"item":       createdPayload,
		"request_id": requestIDFrom(e),
	})
}

func adminUpdateReactionItemHandler(e *core.RequestEvent) error {
	itemID := strings.TrimSpace(e.Request.PathValue("id"))
	if itemID == "" {
		return validationError("reaction item id is required")
	}

	ct := strings.ToLower(e.Request.Header.Get("Content-Type"))
	if strings.HasPrefix(ct, "multipart/form-data") {
		return updateReactionItemImage(e, itemID)
	}

	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form struct {
		GroupID   *string            `json:"group_id"`
		Emoji     *string            `json:"emoji"`
		Label     *map[string]string `json:"label"`
		Keywords  *string            `json:"keywords"`
		SortOrder *int               `json:"sort_order"`
		Enabled   *bool              `json:"enabled"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed reaction item payload")
	}

	var updatedPayload map[string]any
	if err := e.App.RunInTransaction(func(txApp core.App) error {
		rec, err := txApp.FindRecordById(reactionItemsCollectionName, itemID)
		if err != nil || rec == nil {
			return notFoundError("reaction item not found")
		}

		if form.GroupID != nil {
			gid := strings.TrimSpace(*form.GroupID)
			if gid == "" {
				return validationError("group_id cannot be empty")
			}
			if grp, err := txApp.FindRecordById(reactionGroupsCollectionName, gid); err != nil || grp == nil {
				return notFoundError("reaction group not found")
			}
			rec.Set("group_id", gid)
		}
		if form.Emoji != nil && rec.GetString("kind") == "unicode" {
			emoji := strings.TrimSpace(*form.Emoji)
			if emoji == "" {
				return validationError("emoji cannot be empty for unicode reaction")
			}
			rec.Set("emoji", emoji)
		}
		if form.Label != nil {
			labelMap, err := sanitizeLocalizedNameMap(*form.Label)
			if err != nil {
				return err
			}
			rec.Set("label", labelMap)
		}
		if form.Keywords != nil {
			rec.Set("keywords", strings.TrimSpace(*form.Keywords))
		}
		if form.SortOrder != nil {
			rec.Set("sort_order", *form.SortOrder)
		}
		if form.Enabled != nil {
			rec.Set("enabled", *form.Enabled)
		}

		if err := txApp.Save(rec); err != nil {
			return internalError("failed to update reaction item", err)
		}

		if err := recordAuditLog(txApp, "reaction_item_updated", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"key":       rec.GetString("key"),
			"enabled":   rec.GetBool("enabled"),
		}); err != nil {
			return err
		}

		updatedPayload = reactionItemPayload(rec)
		return nil
	}); err != nil {
		return err
	}

	return e.JSON(http.StatusOK, map[string]any{
		"item":       updatedPayload,
		"request_id": requestIDFrom(e),
	})
}

func updateReactionItemImage(e *core.RequestEvent, itemID string) error {
	data, err := readImageUploadMaxField(e, "reaction", "image", reactionItemUploadMaxBytes)
	if err != nil {
		return err
	}
	ext := avatarExtension(data)
	if ext == ".bin" {
		return validationError("reaction image must be a PNG, JPEG, WebP or GIF file")
	}

	rec, err := e.App.FindRecordById(reactionItemsCollectionName, itemID)
	if err != nil || rec == nil {
		return notFoundError("reaction item not found")
	}

	file, err := filesystem.NewFileFromBytes(data, "reaction"+ext)
	if err != nil {
		return internalError("failed to read uploaded reaction image", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(reactionItemsCollectionName)
	if err != nil {
		return internalError("reaction_items collection unavailable", err)
	}

	rec.Set("kind", "image")
	rec.Set("image", file)
	if label := parseJSONLabelField(e.Request.FormValue("label")); len(label) > 0 {
		if sanitized, err := sanitizeLocalizedNameMap(label); err == nil {
			rec.Set("label", sanitized)
		}
	}
	if kw := strings.TrimSpace(e.Request.FormValue("keywords")); kw != "" {
		rec.Set("keywords", kw)
	}
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to store reaction image", err)
	}
	rec.Set("image_url", AvatarFilePath(itemsCol.Id, rec.Id, rec.GetString("image")))
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to update reaction image reference", err)
	}

	_ = recordAuditLog(e.App, "reaction_item_updated", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"key":       rec.GetString("key"),
		"image":     true,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"item":       reactionItemPayload(rec),
		"request_id": requestIDFrom(e),
	})
}

func adminReorderReactionItemsHandler(e *core.RequestEvent) error {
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
		for idx, id := range form.ItemIDs {
			rec, err := txApp.FindRecordById(reactionItemsCollectionName, strings.TrimSpace(id))
			if err != nil || rec == nil || rec.GetString("group_id") != form.GroupID {
				return 0, nil, notFoundError("reaction item not found in group")
			}
			rec.Set("sort_order", idx)
			if err := txApp.Save(rec); err != nil {
				return 0, nil, internalError("failed to reorder reaction items", err)
			}
		}
		if err := recordAuditLog(txApp, "reaction_items_reordered", e.Auth.Id, map[string]any{
			"group_id": form.GroupID,
			"item_ids": form.ItemIDs,
		}); err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"reordered":  true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

func adminDeleteReactionItemHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	itemID := strings.TrimSpace(e.Request.PathValue("id"))
	if itemID == "" {
		return validationError("reaction item id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(reactionItemsCollectionName, itemID)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("reaction item not found")
		}
		key := rec.GetString("key")
		if err := cleanupReactionsForKey(txApp, key); err != nil {
			return 0, nil, err
		}
		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete reaction item", err)
		}

		if err := recordAuditLog(txApp, "reaction_item_deleted", e.Auth.Id, map[string]any{
			"target_id": itemID,
			"key":       key,
		}); err != nil {
			return 0, nil, err
		}

		return http.StatusOK, map[string]any{
			"deleted":    true,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

type reactionPackGroupConfig struct {
	Slug string            `json:"slug"`
	Name map[string]string `json:"name"`
	Icon string            `json:"icon"`
}

type reactionPackItemConfig struct {
	File      string            `json:"file"`
	Key       string            `json:"key"`
	Group     string            `json:"group"`
	Label     map[string]string `json:"label"`
	Keywords  string            `json:"keywords"`
	SortOrder *int              `json:"sort_order"`
	Enabled   *bool             `json:"enabled"`
}

type reactionPackConfig struct {
	Pack    string                    `json:"pack"`
	Version int                       `json:"version"`
	Groups  []reactionPackGroupConfig `json:"groups"`
	Items   []reactionPackItemConfig  `json:"items"`
}

type reactionPackSkippedItem struct {
	File   string `json:"file"`
	Key    string `json:"key"`
	Reason string `json:"reason"`
}

func cleanZipPath(raw string) (string, bool) {
	normalized := strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/")
	normalized = strings.TrimLeft(normalized, "/")
	if normalized == "" {
		return "", false
	}
	cleaned := path.Clean(normalized)
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", false
	}
	return cleaned, true
}

func isIgnoredZipPath(cleaned string) bool {
	if cleaned == "__MACOSX" || strings.HasPrefix(cleaned, "__MACOSX/") {
		return true
	}
	return path.Base(cleaned) == ".DS_Store"
}

func readZipEntryLimited(zf *zip.File, maxBytes int64) ([]byte, bool, error) {
	rc, err := zf.Open()
	if err != nil {
		return nil, false, err
	}
	defer rc.Close()

	data, err := io.ReadAll(io.LimitReader(rc, maxBytes+1))
	if err != nil {
		return nil, false, err
	}
	if int64(len(data)) > maxBytes {
		return nil, true, nil
	}
	return data, false, nil
}

func defaultReactionLabelFromFile(cleanFile string) string {
	base := path.Base(cleanFile)
	stem := strings.TrimSuffix(base, path.Ext(base))
	stem = strings.ReplaceAll(stem, "_", " ")
	stem = strings.ReplaceAll(stem, "-", " ")
	stem = strings.Join(strings.Fields(stem), " ")
	if stem == "" {
		return "Custom"
	}
	runes := []rune(stem)
	runes[0] = unicode.ToUpper(runes[0])
	return string(runes)
}

func resolveReactionPackItemLabel(raw map[string]string, cleanFile string) map[string]string {
	en := strings.TrimSpace(raw["en"])
	ru := strings.TrimSpace(raw["ru"])
	if en == "" && ru == "" {
		stem := defaultReactionLabelFromFile(cleanFile)
		return map[string]string{"en": stem, "ru": stem}
	}
	if en == "" {
		en = ru
	}
	if ru == "" {
		ru = en
	}
	return map[string]string{"en": en, "ru": ru}
}

func parseReactionPackFromZip(zipBytes []byte) (reactionPackConfig, map[string]*zip.File, error) {
	var cfg reactionPackConfig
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
		if cleaned == "reactions.json" {
			configFile = zf
			continue
		}
		zipFiles[cleaned] = zf
	}
	if configFile == nil {
		return cfg, nil, validationError("reactions.json is missing at the ZIP root")
	}

	cfgBytes, tooLarge, err := readZipEntryLimited(configFile, reactionPackConfigMaxBytes)
	if tooLarge {
		return cfg, nil, validationError("reactions.json exceeds the 1 MB maximum allowed size")
	}
	if err != nil {
		return cfg, nil, validationError("reactions.json could not be read")
	}
	if err := json.Unmarshal(cfgBytes, &cfg); err != nil {
		return cfg, nil, validationError("reactions.json is not valid JSON")
	}
	if cfg.Version != 1 {
		return cfg, nil, validationError("reactions.json version must be 1")
	}
	if len(cfg.Items) == 0 {
		return cfg, nil, validationError("reactions.json must contain at least one item")
	}
	if len(cfg.Items) > reactionPackMaxItems {
		return cfg, nil, validationError(fmt.Sprintf("reaction pack cannot contain more than %d items", reactionPackMaxItems))
	}
	return cfg, zipFiles, nil
}

// adminImportReactionPackHandler serves POST /api/aerun/admin/reaction-items/import.
// Accepts multipart/form-data with a `pack` ZIP archive containing reactions.json
// at the ZIP root and image files referenced by the config.
func adminImportReactionPackHandler(e *core.RequestEvent) error {
	zipBytes, err := readImageUploadMaxField(e, "reaction pack", "pack", reactionPackUploadMaxBytes)
	if err != nil {
		return err
	}

	cfg, zipFiles, err := parseReactionPackFromZip(zipBytes)
	if err != nil {
		return err
	}

	existingGroups, err := e.App.FindAllRecords(reactionGroupsCollectionName)
	if err != nil {
		return internalError("failed to inspect reaction groups", err)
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
		slug string
		name map[string]string
		icon string
	}
	seenConfigSlugs := make(map[string]bool, len(cfg.Groups))
	groupsToCreate := make([]validatedGroup, 0, len(cfg.Groups))
	for _, g := range cfg.Groups {
		slug, err := normalizeReactionSlug(g.Slug)
		if err != nil {
			return err
		}
		if groupBySlug[slug] != nil || seenConfigSlugs[slug] {
			continue
		}
		seenConfigSlugs[slug] = true
		nameMap, err := sanitizeLocalizedNameMap(g.Name)
		if err != nil {
			return err
		}
		icon := strings.TrimSpace(g.Icon)
		if len([]rune(icon)) > 16 {
			return validationError("icon must not exceed 16 characters")
		}
		groupsToCreate = append(groupsToCreate, validatedGroup{
			slug: slug,
			name: nameMap,
			icon: icon,
		})
	}

	groupsCol, err := e.App.FindCachedCollectionByNameOrId(reactionGroupsCollectionName)
	if err != nil {
		return internalError("reaction_groups collection unavailable", err)
	}
	itemsCol, err := e.App.FindCachedCollectionByNameOrId(reactionItemsCollectionName)
	if err != nil {
		return internalError("reaction_items collection unavailable", err)
	}

	existingItems, err := e.App.FindAllRecords(reactionItemsCollectionName)
	if err != nil {
		return internalError("failed to inspect reaction items", err)
	}
	usedKeys := make(map[string]bool, len(existingItems)+len(cfg.Items))
	for _, it := range existingItems {
		if k := it.GetString("key"); k != "" {
			usedKeys[k] = true
		}
	}

	groupsCreated := make([]string, 0, len(groupsToCreate))
	for _, g := range groupsToCreate {
		rec := core.NewRecord(groupsCol)
		rec.Set("slug", g.slug)
		rec.Set("name", g.name)
		rec.Set("icon", g.icon)
		rec.Set("sort_order", nextGroupOrder)
		rec.Set("enabled", true)
		if err := e.App.Save(rec); err != nil {
			return internalError("failed to create reaction group", err)
		}
		nextGroupOrder++
		groupBySlug[g.slug] = rec
		groupsCreated = append(groupsCreated, g.slug)
		_ = recordAuditLog(e.App, "reaction_group_created", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"slug":      g.slug,
			"name":      g.name,
		})
	}

	imported := make([]map[string]any, 0, len(cfg.Items))
	skipped := make([]reactionPackSkippedItem, 0)
	referencedPaths := make(map[string]bool, len(cfg.Items))
	nextOrderByGroupID := make(map[string]int, len(groupBySlug))

	for _, it := range cfg.Items {
		cleanFile, ok := cleanZipPath(it.File)
		if ok {
			referencedPaths[cleanFile] = true
		}
		rawKey := strings.TrimSpace(it.Key)
		var zf *zip.File
		if ok {
			zf = zipFiles[cleanFile]
		}
		if zf == nil {
			skipped = append(skipped, reactionPackSkippedItem{
				File:   it.File,
				Key:    rawKey,
				Reason: "file not found in ZIP",
			})
			continue
		}

		groupSlug := strings.ToLower(strings.TrimSpace(it.Group))
		groupRec := groupBySlug[groupSlug]
		if groupRec == nil {
			skipped = append(skipped, reactionPackSkippedItem{
				File:   it.File,
				Key:    rawKey,
				Reason: "unknown group",
			})
			continue
		}

		labelMap := resolveReactionPackItemLabel(it.Label, cleanFile)

		var key string
		if rawKey != "" {
			key, err = normalizeReactionKey(rawKey)
			if err != nil {
				skipped = append(skipped, reactionPackSkippedItem{
					File:   it.File,
					Key:    rawKey,
					Reason: err.Error(),
				})
				continue
			}
			if usedKeys[key] {
				skipped = append(skipped, reactionPackSkippedItem{
					File:   it.File,
					Key:    key,
					Reason: "key_exists",
				})
				continue
			}
		} else {
			for attempt := 0; attempt < 4; attempt++ {
				candidate := generateCustomReactionKey("c", labelMap["en"])
				if !usedKeys[candidate] {
					key = candidate
					break
				}
			}
			if key == "" {
				skipped = append(skipped, reactionPackSkippedItem{
					File:   it.File,
					Key:    "",
					Reason: "key_exists",
				})
				continue
			}
		}

		data, tooLarge, err := readZipEntryLimited(zf, reactionItemUploadMaxBytes)
		if tooLarge {
			skipped = append(skipped, reactionPackSkippedItem{
				File:   it.File,
				Key:    key,
				Reason: "reaction exceeds the maximum allowed size",
			})
			continue
		}
		if err != nil || len(data) == 0 {
			skipped = append(skipped, reactionPackSkippedItem{
				File:   it.File,
				Key:    key,
				Reason: "the uploaded reaction could not be read",
			})
			continue
		}
		ext := avatarExtension(data)
		if ext == ".bin" {
			skipped = append(skipped, reactionPackSkippedItem{
				File:   it.File,
				Key:    key,
				Reason: "reaction image must be a PNG, JPEG, WebP or GIF file",
			})
			continue
		}

		nextOrder, initialized := nextOrderByGroupID[groupRec.Id]
		if !initialized {
			nextOrder, err = nextReactionItemSortOrder(e.App, groupRec.Id)
			if err != nil {
				return err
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

		p, err := saveImageReactionItem(
			e.App,
			itemsCol,
			e.Auth.Id,
			groupRec.Id,
			key,
			data,
			ext,
			labelMap,
			strings.TrimSpace(it.Keywords),
			sortOrder,
			enabled,
		)
		if err != nil {
			return err
		}
		usedKeys[key] = true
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
