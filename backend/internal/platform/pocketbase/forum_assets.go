package pocketbase

// Forum assets (Appearance → Forum Assets): admin-uploaded images for use
// across the forum — post banners, header/footer art, design images.
//
//   - GET    /api/aerun/forum-assets        list (manage_designs)
//   - POST   /api/aerun/forum-assets        multipart upload (manage_designs)
//   - GET    /api/aerun/forum-assets/stats  counts + disk space (manage_designs)
//   - POST   /api/aerun/forum-assets/{id}/replace  multipart, same link
//   - DELETE /api/aerun/forum-assets/{id}   (manage_designs, idempotent)
//
// Uploads are images only (PNG/JPEG/WebP/GIF, 10 MB — the same cap and
// formats as card backgrounds): the format is sniffed from the bytes, not
// the client, and SVG is refused on purpose — an SVG can carry a script,
// and assets are rendered raw in posts and custom HTML.
//
// The stats answer is two numbers the tab shows side by side: how much the
// uploaded assets take (the sum of the stored size_bytes) and how much disk
// the server has left (the filesystem holding the data dir — the only number
// that moves with the machine, not with the forum; see diskStats, which is
// statfs on Unix and GetDiskFreeSpaceEx on Windows).

import (
	"net/http"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/filesystem"
)

const forumAssetsCollectionName = "forum_assets"

func forumAssetPayload(r *core.Record) map[string]any {
	return map[string]any{
		"id":         r.Id,
		"name":       r.GetString("name"),
		"url":        r.GetString("url"),
		"size_bytes": r.GetInt("size_bytes"),
		"created_at": r.GetDateTime("created_at").String(),
		"updated_at": r.GetDateTime("updated_at").String(),
	}
}

func listForumAssetsHandler(e *core.RequestEvent) error {
	if err := requireManageDesigns(e); err != nil {
		return err
	}
	col, err := e.App.FindCachedCollectionByNameOrId(forumAssetsCollectionName)
	if err != nil {
		return internalError("forum_assets collection unavailable", err)
	}

	records, err := e.App.FindRecordsByFilter(col, "", "-created_at", 0, 0)
	if err != nil {
		return internalError("failed to query forum assets", err)
	}

	assets := make([]map[string]any, 0, len(records))
	for _, r := range records {
		assets = append(assets, forumAssetPayload(r))
	}

	return e.JSON(http.StatusOK, map[string]any{
		"assets":     assets,
		"request_id": requestIDFrom(e),
	})
}

// uploadForumAssetHandler serves POST /api/aerun/forum-assets. The client
// sends a multipart body with a `file` part and an optional `name` field
// (the original file name, used as the display name). No enforceIdempotency:
// like the design uploads, a multipart body cannot satisfy the middleware's
// 512 KB cap, and a retried upload simply creates a second row the admin
// can delete.
func uploadForumAssetHandler(e *core.RequestEvent) error {
	if err := requireManageDesigns(e); err != nil {
		return err
	}

	data, err := readImageUploadMax(e, "asset", backgroundUploadMaxBytes)
	if err != nil {
		return err
	}

	name := "asset" + avatarExtension(data)
	if name == "asset.bin" {
		return validationError("asset must be a PNG, JPEG, WebP or GIF image")
	}

	displayName := strings.TrimSpace(e.Request.FormValue("name"))
	if displayName == "" {
		displayName = name
	}
	if runes := []rune(displayName); len(runes) > 128 {
		displayName = string(runes[:128])
	}

	file, err := filesystem.NewFileFromBytes(data, name)
	if err != nil {
		return internalError("failed to read the uploaded asset", err)
	}

	col, err := e.App.FindCachedCollectionByNameOrId(forumAssetsCollectionName)
	if err != nil {
		return internalError("forum_assets collection unavailable", err)
	}

	now := time.Now()
	rec := core.NewRecord(col)
	rec.Set("name", displayName)
	rec.Set("file", file)
	rec.Set("size_bytes", int64(len(data)))
	rec.Set("created_at", now)
	rec.Set("updated_at", now)
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to store the asset", err)
	}

	rec.Set("url", AvatarFilePath(col.Id, rec.Id, rec.GetString("file")))
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to update the asset reference", err)
	}

	_ = recordAuditLog(e.App, "forum_asset_uploaded", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"name":      displayName,
		"size":      len(data),
	})

	return e.JSON(http.StatusOK, map[string]any{
		"asset":      forumAssetPayload(rec),
		"request_id": requestIDFrom(e),
	})
}

// replaceForumAssetHandler serves POST /api/aerun/forum-assets/{id}/replace:
// swaps the stored bytes while keeping the record id AND the stored file
// name, so the public /api/files/... link never changes and every place
// already using it (posts, custom HTML, design cards) picks up the new
// image (owner, 2026-12-30).
//
// PocketBase normally randomises the stored name on every upload, but the
// name it writes is simply filesystem.File.Name — overriding it with the
// current stored name before Save overwrites the same storage path. The
// old-file cleanup then diffs marked-for-delete against the record's new
// value, sees the same name, and keeps the file. The format may change
// (a heavy JPEG replaced by WebP under the same .jpg name): the served
// Content-Type is sniffed from the bytes, not the extension.
//
// Cache note: PocketBase serves files with a 30-day Cache-Control, so
// visitors may keep seeing the old image until their cache revalidates;
// the admin preview cache-busts with the updated_at stamp. Cached thumbs
// under thumbs_<name>/ are dropped here so they regenerate from the new
// bytes.
func replaceForumAssetHandler(e *core.RequestEvent) error {
	if err := requireManageDesigns(e); err != nil {
		return err
	}
	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("asset id is required")
	}
	rec, err := e.App.FindRecordById(forumAssetsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("asset not found")
	}
	storedName := rec.GetString("file")
	if storedName == "" {
		return internalError("asset has no stored file", nil)
	}

	data, err := readImageUploadMax(e, "asset", backgroundUploadMaxBytes)
	if err != nil {
		return err
	}
	if avatarExtension(data) == ".bin" {
		return validationError("asset must be a PNG, JPEG, WebP or GIF image")
	}

	file, err := filesystem.NewFileFromBytes(data, storedName)
	if err != nil {
		return internalError("failed to read the uploaded asset", err)
	}
	// Keep the exact stored name: NewFileFromBytes randomises it, and the
	// whole point of replace is that the link stays the same.
	file.Name = storedName

	oldSize := rec.GetInt("size_bytes")
	rec.Set("file", file)
	rec.Set("size_bytes", int64(len(data)))
	rec.Set("updated_at", time.Now())
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to replace the asset", err)
	}

	// Drop cached thumbs so they regenerate from the new bytes.
	if fsys, ferr := e.App.NewFilesystem(); ferr == nil {
		_ = fsys.DeletePrefix(rec.BaseFilesPath() + "/thumbs_" + storedName + "/")
		fsys.Close()
	}

	_ = recordAuditLog(e.App, "forum_asset_replaced", e.Auth.Id, map[string]any{
		"target_id": rec.Id,
		"name":      rec.GetString("name"),
		"size":      len(data),
		"old_size":  oldSize,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"asset":      forumAssetPayload(rec),
		"request_id": requestIDFrom(e),
	})
}

func deleteForumAssetHandler(e *core.RequestEvent) error {
	if err := requireManageDesigns(e); err != nil {
		return err
	}
	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("asset id is required")
	}
	rec, err := e.App.FindRecordById(forumAssetsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("asset not found")
	}

	name := rec.GetString("name")
	// Deleting the record deletes the stored file with it.
	if err := e.App.Delete(rec); err != nil {
		return internalError("failed to delete the asset", err)
	}

	_ = recordAuditLog(e.App, "forum_asset_deleted", e.Auth.Id, map[string]any{
		"target_id": id,
		"name":      name,
	})

	return e.JSON(http.StatusOK, map[string]any{
		"deleted":    true,
		"request_id": requestIDFrom(e),
	})
}

// forumAssetsStatsHandler serves GET /api/aerun/forum-assets/stats: how many
// assets there are, how much they take together, and how much disk the
// server has left in total. The disk numbers come from the filesystem
// holding the data dir, so they track the machine itself — the answer to
// "how much space is there" cannot be a forum setting, it has to be read
// off the machine.
func forumAssetsStatsHandler(e *core.RequestEvent) error {
	if err := requireManageDesigns(e); err != nil {
		return err
	}
	col, err := e.App.FindCachedCollectionByNameOrId(forumAssetsCollectionName)
	if err != nil {
		return internalError("forum_assets collection unavailable", err)
	}

	records, err := e.App.FindRecordsByFilter(col, "", "", 0, 0)
	if err != nil {
		return internalError("failed to query forum assets", err)
	}

	var totalBytes int64
	for _, r := range records {
		totalBytes += int64(r.GetInt("size_bytes"))
	}

	var diskFreeBytes, diskTotalBytes int64
	if free, total, err := diskStats(e.App.DataDir()); err == nil {
		diskFreeBytes = int64(free)
		diskTotalBytes = int64(total)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"count":          len(records),
		"totalBytes":     totalBytes,
		"diskFreeBytes":  diskFreeBytes,
		"diskTotalBytes": diskTotalBytes,
		"request_id":     requestIDFrom(e),
	})
}
