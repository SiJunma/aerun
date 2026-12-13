package pocketbase

// Backup HTTP handlers (PLAN_Admin_Backups.md phase 1). Every handler
// here is bound behind requireRoot in registerRoutes -- the server
// refuses non-chief admins with 403 regardless of what any client
// renders. Handlers audit their outcome; failures audit too (§1.8).

import (
	"archive/tar"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// backupSettingsPayload is the settings block of every backups
// response: the operator's configuration plus the scheduler's view of
// it, so the section renders from one read.
type backupSettingsPayload struct {
	RetentionCount   int    `json:"retention_count"`
	AutoEnabled      bool   `json:"auto_enabled"`
	AutoFrequency    string `json:"auto_frequency"`
	AutoIntervalDays int    `json:"auto_interval_days"`
	AutoTime         string `json:"auto_time"`
	AutoWeekday      int    `json:"auto_weekday"`
	AutoTimezone     string `json:"auto_timezone"`
	NextRunAt        string `json:"next_run_at,omitempty"`
	LastRunAt        string `json:"last_run_at,omitempty"`
	LastRunStatus    string `json:"last_run_status,omitempty"`
	LastRunError     string `json:"last_run_error,omitempty"`
	LastSuccessAt    string `json:"last_success_at,omitempty"`
	MigrationHead    int64  `json:"migration_head"`
}

// backupSettingsPayloadFor builds the payload from the settings row.
func backupSettingsPayloadFor(app core.App) backupSettingsPayload {
	s := loadForumSettings(app)
	p := backupSettingsPayload{
		RetentionCount:   s.BackupRetentionCount,
		AutoEnabled:      s.AutoBackupEnabled,
		AutoFrequency:    s.AutoBackupFrequency,
		AutoIntervalDays: s.AutoBackupIntervalDays,
		AutoTime:         s.AutoBackupTime,
		AutoWeekday:      s.AutoBackupWeekday,
		AutoTimezone:     s.AutoBackupTimezone,
		LastRunAt:        s.BackupLastRunAt,
		LastRunStatus:    s.BackupLastRunStatus,
		LastRunError:     s.BackupLastRunError,
		LastSuccessAt:    s.BackupLastSuccessAt,
		MigrationHead:    currentMigrationHead(),
	}
	if s.AutoBackupEnabled {
		if next, ok := nextAutoBackupRunAt(app, s, time.Now()); ok {
			p.NextRunAt = next.UTC().Format(time.RFC3339)
		}
	}
	return p
}

// backupSummary aggregates the list response header (plan §1.2).
type backupSummary struct {
	Count           int   `json:"count"`
	TotalBytes      int64 `json:"total_bytes"`
	FreeBytes       int64 `json:"free_bytes"`
	DiskTotalBytes  int64 `json:"disk_total_bytes"`
	LowSpaceWarning bool  `json:"low_space_warning"`
	LastBackupBytes int64 `json:"last_backup_bytes,omitempty"`
}

// backupSummaryFor computes the header numbers. The low-space warning
// fires when free space drops below twice the newest backup's size --
// the point where the next backup plus its staging copy may not fit.
func backupSummaryFor(app core.App, entries []backupEntry) backupSummary {
	sum := backupSummary{Count: len(entries)}
	for _, e := range entries {
		sum.TotalBytes += e.SizeBytes
	}
	if len(entries) > 0 {
		sum.LastBackupBytes = entries[0].SizeBytes
	}
	if free, total, err := diskStatsExisting(backupCatalogDir(app)); err == nil {
		sum.FreeBytes = int64(free)
		sum.DiskTotalBytes = int64(total)
		if sum.LastBackupBytes > 0 && sum.FreeBytes > 0 && sum.FreeBytes < 2*sum.LastBackupBytes {
			sum.LowSpaceWarning = true
		}
	}
	return sum
}

// listBackupsHandler serves GET /admin/backups: entries, summary and
// settings in one read, so the section never renders half-fresh.
func listBackupsHandler(e *core.RequestEvent) error {
	entries, err := listBackupEntries(e.App)
	if err != nil {
		return internalError("failed to list backups", err)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"backups":        entries,
		"summary":        backupSummaryFor(e.App, entries),
		"settings":       backupSettingsPayloadFor(e.App),
		"restore_status": readRestoreStatus(e.App),
		"request_id":     requestIDFrom(e),
	})
}

// createBackupHandler serves POST /admin/backups: one manual backup
// through the same pipeline (and write lock) the scheduler uses.
func createBackupHandler(e *core.RequestEvent) error {
	now := time.Now()
	name, err := runBackupCreation(e.App, backupSourceManual, e.Auth.Id, now)
	if err != nil {
		return backupFailureError(err)
	}
	entries, _ := listBackupEntries(e.App)
	var created *backupEntry
	for i := range entries {
		if entries[i].Name == name {
			created = &entries[i]
			break
		}
	}
	if created == nil {
		return internalError("backup created but missing from the catalog", nil)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"backup":     *created,
		"backups":    entries,
		"summary":    backupSummaryFor(e.App, entries),
		"settings":   backupSettingsPayloadFor(e.App),
		"request_id": requestIDFrom(e),
	})
}

// backupFailureError maps a creation failure onto the wire: a backup
// already running is a 409 conflict with the machine-readable marker
// the frontend turns into the "backup in progress" toast; everything
// else is a 500 carrying the reason.
func backupFailureError(err error) error {
	if err == errBackupInProgress {
		apiErr := newContractError(http.StatusConflict, errKindConflict,
			"a backup is already in progress", nil)
		apiErr.Data["backup_in_progress"] = true
		return apiErr
	}
	return internalError("backup failed: "+err.Error(), nil)
}

// downloadBackupHandler serves GET /admin/backups/{name}/download by
// streaming the canonical file.
func downloadBackupHandler(e *core.RequestEvent) error {
	name := strings.TrimSpace(e.Request.PathValue("name"))
	if !backupNamePattern.MatchString(name) {
		return validationError("invalid backup name")
	}
	path := filepath.Join(backupCatalogDir(e.App), name)
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return notFoundError("backup not found")
		}
		return internalError("failed to open backup", err)
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return internalError("failed to stat backup", err)
	}
	_ = recordAuditLog(e.App, "backup_downloaded", e.Auth.Id, map[string]any{"name": name})
	e.Response.Header().Set("Content-Type", "application/gzip")
	e.Response.Header().Set("Content-Disposition",
		fmt.Sprintf(`attachment; filename="%s"`, name))
	e.Response.Header().Set("Content-Length", fmt.Sprintf("%d", info.Size()))
	e.Response.WriteHeader(http.StatusOK)
	if e.Request.Method == http.MethodHead {
		return nil
	}
	_, _ = io.Copy(e.Response, f)
	return nil
}

// deleteBackupHandler serves DELETE /admin/backups/{name}.
func deleteBackupHandler(e *core.RequestEvent) error {
	name := strings.TrimSpace(e.Request.PathValue("name"))
	if !backupNamePattern.MatchString(name) {
		return validationError("invalid backup name")
	}
	path := filepath.Join(backupCatalogDir(e.App), name)
	if _, err := os.Stat(path); err != nil {
		if os.IsNotExist(err) {
			return notFoundError("backup not found")
		}
		return internalError("failed to stat backup", err)
	}
	// A delete during a backup creation would race the rename; the
	// write lock serializes it (creation holds the lock exclusively).
	if !backupWriteLock.TryAcquire() {
		apiErr := newContractError(http.StatusConflict, errKindConflict,
			"a backup is in progress; try again in a moment", nil)
		apiErr.Data["backup_in_progress"] = true
		return apiErr
	}
	defer backupWriteLock.Release()
	entries, _ := listBackupEntries(e.App)
	lastOne := len(entries) <= 1
	if err := os.Remove(path); err != nil {
		return internalError("failed to delete backup", err)
	}
	details := map[string]any{"name": name}
	if lastOne {
		details["last_backup"] = true
	}
	_ = recordAuditLog(e.App, "backup_deleted", e.Auth.Id, details)
	// Phase 6: a local delete removes the cloud copies too (async
	// fan-out; failures are recorded per destination).
	go deleteBackupFromClouds(e.App, name, e.Auth.Id)
	entries, _ = listBackupEntries(e.App)
	return e.JSON(http.StatusOK, map[string]any{
		"deleted":    true,
		"name":       name,
		"backups":    entries,
		"summary":    backupSummaryFor(e.App, entries),
		"settings":   backupSettingsPayloadFor(e.App),
		"request_id": requestIDFrom(e),
	})
}

// uploadBackupHandler serves POST /admin/backups/upload (multipart,
// field "file"). Verification happens entirely in staging -- an
// archive that fails any check never reaches the catalog and the list
// is unchanged (plan §1.5). A same-timestamp archive is overwritten
// when the caller sent overwrite=true (the frontend asks first when
// sizes differ).
func uploadBackupHandler(e *core.RequestEvent) error {
	// Serialize with creation/delete/restore/retention: without the
	// lock an upload could install over a backup being created in the
	// same second, or retention from a concurrent creation could prune
	// the archive mid-install. Held for the whole verify+repack+
	// install+retention pipeline; a concurrent backup operation gets
	// the same 409 shape as everywhere else.
	if !backupWriteLock.TryAcquire() {
		apiErr := newContractError(http.StatusConflict, errKindConflict,
			"a backup is in progress; try again in a moment", nil)
		apiErr.Data["backup_in_progress"] = true
		return apiErr
	}
	defer backupWriteLock.Release()
	overwrite := e.Request.FormValue("overwrite") == "true"
	src, fileHeader, err := e.Request.FormFile("file")
	if err != nil || fileHeader == nil {
		return validationError("a backup file is required (multipart field \"file\")")
	}
	defer src.Close()

	now := time.Now().UTC()
	catalog, err := ensureBackupCatalogDir(e.App)
	if err != nil {
		return internalError("failed to prepare the backup catalog", err)
	}
	hardenBackupCatalogPermissions(catalog)
	name := uploadTargetName(fileHeader.Filename, now)
	// A non-canonical upload name takes the upload moment; if that
	// second is taken, advance instead of failing a collision the
	// operator never chose. A canonical name keeps the explicit
	// collision/overwrite contract below.
	if _, canonical := parseBackupStamp(filepath.Base(fileHeader.Filename)); !canonical {
		if freeName, _, _, ferr := freeBackupName(catalog, now); ferr == nil {
			name = freeName
		}
	}
	dest := filepath.Join(catalog, name)

	// Same-timestamp collision without explicit consent is a conflict,
	// not a silent overwrite.
	if _, err := os.Stat(dest); err == nil && !overwrite {
		apiErr := newContractError(http.StatusConflict, errKindConflict,
			"a backup with this timestamp already exists", nil)
		apiErr.Data["backup_exists"] = true
		return apiErr
	}

	// Free-space precheck against the claimed size before streaming.
	if free, _, derr := diskStats(catalog); derr == nil && fileHeader.Size > 0 && int64(free) < fileHeader.Size {
		return validationError("not enough free space on disk for this upload")
	}

	stageDir, err := os.MkdirTemp(catalog, ".upload-*")
	if err != nil {
		return internalError("failed to stage the upload", err)
	}
	defer os.RemoveAll(stageDir)
	stagedPath := filepath.Join(stageDir, "upload.tgz")
	out, err := os.OpenFile(stagedPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return internalError("failed to stage the upload", err)
	}
	if _, err := io.Copy(out, src); err != nil {
		out.Close()
		return internalError("failed to store the upload", err)
	}
	out.Close()

	// Verify: gzip tar, pb_data/ + data.db, manifest, content hash.
	if err := verifyUploadedArchive(stagedPath); err != nil {
		_ = recordAuditLog(e.App, "backup_upload_rejected", e.Auth.Id, map[string]any{
			"name":   fileHeader.Filename,
			"reason": err.Error(),
		})
		return validationError("backup rejected: " + err.Error())
	}

	// Repack with created_by=uploaded so the catalog row tells the
	// truth about its origin; the content hash is unchanged.
	finalPath, err := repackUploadedArchive(stagedPath, stageDir)
	if err != nil {
		return validationError("backup rejected: " + err.Error())
	}

	replaced := false
	if _, err := os.Stat(dest); err == nil {
		replaced = true
	}
	tmpDest := dest + ".tmp"
	if err := os.Rename(finalPath, tmpDest); err != nil {
		return internalError("failed to install the uploaded backup", err)
	}
	if err := os.Rename(tmpDest, dest); err != nil {
		os.Remove(tmpDest)
		return internalError("failed to install the uploaded backup", err)
	}

	_ = os.Chmod(dest, 0o600)
	_ = recordAuditLog(e.App, "backup_uploaded", e.Auth.Id, map[string]any{
		"name": name, "replaced": replaced,
	})
	// Retention applies after a successful upload exactly like after a
	// creation (§1.5). An old-timestamp upload can be pruned by that
	// very retention pass; surface it instead of returning a phantom
	// catalog row for a file that no longer exists.
	removed, _ := applyBackupRetention(e.App, e.Auth.Id)
	retentionPruned := false
	for _, r := range removed {
		if r == name {
			retentionPruned = true
		}
	}
	if retentionPruned {
		_ = recordAuditLog(e.App, "backup_upload_retention_pruned", e.Auth.Id, map[string]any{
			"name": name,
		})
	}

	entries, _ := listBackupEntries(e.App)
	var uploaded any
	if !retentionPruned {
		uploaded = findBackupEntry(entries, name)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"backup":           uploaded,
		"retention_pruned": retentionPruned,
		"backups":          entries,
		"summary":          backupSummaryFor(e.App, entries),
		"settings":         backupSettingsPayloadFor(e.App),
		"request_id":       requestIDFrom(e),
	})
}

// uploadTargetName resolves the catalog name for an upload: the
// timestamp comes from the file name when it is canonical (§1.5),
// otherwise the upload moment names it.
func uploadTargetName(filename string, now time.Time) string {
	base := filepath.Base(strings.TrimSpace(filename))
	if _, ok := parseBackupStamp(base); ok {
		return base
	}
	return backupFileName(now)
}

// findBackupEntry returns the catalog row for a name as a JSON-ready
// map, or a minimal row when the rescan raced a concurrent delete
// (the client re-lists on next paint anyway).
func findBackupEntry(entries []backupEntry, name string) map[string]any {
	for _, en := range entries {
		if en.Name == name {
			return map[string]any{
				"name": en.Name, "created_at": en.CreatedAt,
				"size_bytes": en.SizeBytes, "source": en.Source,
				"migration_head": en.MigrationHead, "manifest": en.Manifest,
				"foreign": en.Foreign, "compatibility": en.Compatibility,
				"restore_allowed": en.RestoreAllowed,
			}
		}
	}
	return map[string]any{"name": name}
}

// checkBackupArchiveEntry validates one tar entry of an uploaded (or
// restore-queued) archive and accounts its unpacked size. Only regular
// files and directories under pb_data/ plus manifest.json at the root
// are allowed: absolute/traversing names, symlink/hardlink/device/fifo
// entries and anything outside those roots are rejected, and the
// cumulative unpacked size is capped (backupUploadMaxUnpackedBytes) so
// a gzip bomb cannot fill the staging disk. Returns the normalized
// name and the new cumulative total.
func checkBackupArchiveEntry(hdr *tar.Header, unpacked int64) (string, int64, error) {
	name := hdr.Name
	for strings.HasPrefix(name, "./") {
		name = strings.TrimPrefix(name, "./")
	}
	name = filepath.ToSlash(name)
	if name == "" || name == "." {
		return name, unpacked, nil
	}
	if strings.HasPrefix(name, "/") {
		return "", unpacked, fmt.Errorf("archive contains an absolute path: %q", hdr.Name)
	}
	for _, part := range strings.Split(name, "/") {
		if part == ".." {
			return "", unpacked, fmt.Errorf("archive contains a path outside pb_data/: %q", hdr.Name)
		}
	}
	switch hdr.Typeflag {
	case tar.TypeReg, tar.TypeRegA, tar.TypeDir:
	default:
		return "", unpacked, fmt.Errorf("archive contains a link or special entry: %q", hdr.Name)
	}
	if name != "manifest.json" && name != "pb_data" && !strings.HasPrefix(name, "pb_data/") {
		return "", unpacked, fmt.Errorf("archive contains an entry outside pb_data/ and manifest.json: %q", hdr.Name)
	}
	if hdr.Typeflag != tar.TypeDir {
		if hdr.Size < 0 {
			return "", unpacked, fmt.Errorf("archive entry %q has a negative size", hdr.Name)
		}
		unpacked += hdr.Size
		if unpacked > backupUploadMaxUnpackedBytes {
			return "", unpacked, fmt.Errorf("archive unpacks to more than the %d-byte limit", backupUploadMaxUnpackedBytes)
		}
	}
	return name, unpacked, nil
}

// verifyUploadedArchive is the §1.5 gate: readable gzip tar holding
// pb_data/ with a non-empty data.db and a manifest.json whose content
// hash matches the extracted pb_data.
func verifyUploadedArchive(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("not a gzip archive")
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	var man *backupManifest
	dbSeen := false
	var unpacked int64
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("archive is unreadable: %v", err)
		}
		var name string
		name, unpacked, err = checkBackupArchiveEntry(hdr, unpacked)
		if err != nil {
			return err
		}
		switch {
		case name == "manifest.json":
			if hdr.Size <= 0 || hdr.Size > 1<<20 {
				return fmt.Errorf("manifest.json has an impossible size")
			}
			raw, err := io.ReadAll(io.LimitReader(tr, 1<<20))
			if err != nil {
				return err
			}
			var m backupManifest
			if err := json.Unmarshal(raw, &m); err != nil {
				return fmt.Errorf("manifest.json is not valid JSON")
			}
			man = &m
		case name == "pb_data/data.db":
			dbSeen = hdr.Size > 0
		}
	}
	if !dbSeen {
		return fmt.Errorf("pb_data/data.db is missing or empty")
	}
	if man == nil {
		return fmt.Errorf("manifest.json is missing")
	}
	if strings.TrimSpace(man.SHA256) == "" {
		return fmt.Errorf("manifest.json carries no content hash")
	}
	return verifyUploadContentHash(path, man)
}

// verifyUploadContentHash extracts pb_data/ from the archive into a
// temp dir and compares its content hash with the manifest's.
func verifyUploadContentHash(archivePath string, man *backupManifest) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return fmt.Errorf("not a gzip archive")
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	root, err := os.MkdirTemp("", "backup-verify-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(root)
	var unpacked int64
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return fmt.Errorf("archive is unreadable: %v", err)
		}
		var name string
		name, unpacked, err = checkBackupArchiveEntry(hdr, unpacked)
		if err != nil {
			return err
		}
		if !strings.HasPrefix(name, "pb_data/") || hdr.Typeflag == tar.TypeDir {
			continue
		}
		// Path traversal guard: the extracted name must stay under root.
		target := filepath.Join(root, filepath.FromSlash(strings.TrimPrefix(name, "pb_data/")))
		rel, err := filepath.Rel(root, target)
		if err != nil || strings.HasPrefix(rel, "..") {
			return fmt.Errorf("archive contains a path outside pb_data/")
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return err
		}
		if _, err := io.Copy(out, io.LimitReader(tr, hdr.Size)); err != nil {
			out.Close()
			return err
		}
		out.Close()
	}
	got, _, err := contentHashDir(root)
	if err != nil {
		return err
	}
	if got != strings.ToLower(strings.TrimSpace(man.SHA256)) {
		return fmt.Errorf("content hash does not match the manifest")
	}
	return nil
}

// repackUploadedArchive rebuilds the archive with created_by flipped
// to "uploaded" (size fixed-point refreshed). Returns the repacked
// path inside stageDir.
func repackUploadedArchive(srcPath, stageDir string) (string, error) {
	extractDir := filepath.Join(stageDir, "tree")
	if err := os.MkdirAll(extractDir, 0o700); err != nil {
		return "", err
	}
	f, err := os.Open(srcPath)
	if err != nil {
		return "", err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return "", fmt.Errorf("not a gzip archive")
	}
	defer gz.Close()
	tr := tar.NewReader(gz)
	var unpacked int64
	for {
		hdr, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return "", err
		}
		// Same gate as verification, re-applied: only pb_data/ +
		// manifest.json survive into the repacked archive, links and
		// special entries are refused, unpacked size is capped.
		var name string
		name, unpacked, err = checkBackupArchiveEntry(hdr, unpacked)
		if err != nil {
			return "", err
		}
		if name == "" || name == "." {
			continue
		}
		target := filepath.Join(extractDir, filepath.FromSlash(name))
		rel, err := filepath.Rel(extractDir, target)
		if err != nil || strings.HasPrefix(rel, "..") {
			return "", fmt.Errorf("archive contains a path outside the backup tree")
		}
		if hdr.Typeflag == tar.TypeDir {
			if err := os.MkdirAll(target, 0o700); err != nil {
				return "", err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return "", err
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return "", err
		}
		if _, err := io.Copy(out, io.LimitReader(tr, hdr.Size)); err != nil {
			out.Close()
			return "", err
		}
		out.Close()
	}
	manPath := filepath.Join(extractDir, "manifest.json")
	raw, err := os.ReadFile(manPath)
	if err != nil {
		return "", fmt.Errorf("manifest.json is missing")
	}
	var man backupManifest
	if err := json.Unmarshal(raw, &man); err != nil {
		return "", fmt.Errorf("manifest.json is not valid JSON")
	}
	man.CreatedBy = backupSourceUploaded
	outPath := filepath.Join(stageDir, "repacked.tgz")
	for pass := 0; pass < 4; pass++ {
		if err := writeBackupArchive(extractDir, &man, outPath); err != nil {
			return "", err
		}
		info, err := os.Stat(outPath)
		if err != nil {
			return "", err
		}
		if man.SizeBytes == info.Size() {
			break
		}
		man.SizeBytes = info.Size()
		if pass == 3 {
			return "", fmt.Errorf("backup size did not converge")
		}
	}
	return outPath, nil
}

// updateBackupSettingsHandler serves PATCH /admin/backups/settings:
// retention + the auto-backup schedule. Root-only like every backup
// route; the change is audited with the keys touched.
func updateBackupSettingsHandler(e *core.RequestEvent) error {
	body := struct {
		RetentionCount   *int    `json:"retention_count"`
		AutoEnabled      *bool   `json:"auto_enabled"`
		AutoFrequency    *string `json:"auto_frequency"`
		AutoIntervalDays *int    `json:"auto_interval_days"`
		AutoTime         *string `json:"auto_time"`
		AutoWeekday      *int    `json:"auto_weekday"`
		AutoTimezone     *string `json:"auto_timezone"`
	}{}
	if err := e.BindBody(&body); err != nil {
		return validationError("invalid backup settings payload")
	}
	changed := []string{}
	if body.RetentionCount != nil {
		if *body.RetentionCount < 1 {
			return validationError("retention_count must be at least 1")
		}
		changed = append(changed, "retention_count")
	}
	if body.AutoFrequency != nil && !validAutoBackupFrequency(*body.AutoFrequency) {
		return validationError("auto_frequency must be daily, weekly, monthly or every_n_days")
	}
	if body.AutoTime != nil && !validAutoBackupTime(*body.AutoTime) {
		return validationError("auto_time must be HH:MM (00:00-23:59)")
	}
	if body.AutoTimezone != nil && !validIANATimezone(*body.AutoTimezone) {
		return validationError("auto_timezone must be a valid IANA timezone")
	}
	if body.AutoIntervalDays != nil && (*body.AutoIntervalDays < 1 || *body.AutoIntervalDays > 365) {
		return validationError("auto_interval_days must be between 1 and 365")
	}
	if body.AutoWeekday != nil && (*body.AutoWeekday < 0 || *body.AutoWeekday > 6) {
		return validationError("auto_weekday must be between 0 (Sunday) and 6 (Saturday)")
	}

	err := e.App.RunInTransaction(func(txApp core.App) error {
		record, err := txApp.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err != nil || record == nil {
			return internalError("forum settings row is missing", err)
		}
		if body.RetentionCount != nil {
			record.Set("backup_retention_count", clampBackupRetention(*body.RetentionCount))
		}
		if body.AutoEnabled != nil {
			record.Set("auto_backup_enabled", *body.AutoEnabled)
			changed = append(changed, "auto_enabled")
		}
		if body.AutoFrequency != nil {
			record.Set("auto_backup_frequency", strings.TrimSpace(*body.AutoFrequency))
			changed = append(changed, "auto_frequency")
		}
		if body.AutoIntervalDays != nil {
			record.Set("auto_backup_interval_days", clampAutoBackupIntervalDays(*body.AutoIntervalDays))
			changed = append(changed, "auto_interval_days")
		}
		if body.AutoTime != nil {
			record.Set("auto_backup_time", strings.TrimSpace(*body.AutoTime))
			changed = append(changed, "auto_time")
		}
		if body.AutoWeekday != nil {
			record.Set("auto_backup_weekday", *body.AutoWeekday)
			changed = append(changed, "auto_weekday")
		}
		if body.AutoTimezone != nil {
			record.Set("auto_backup_timezone", strings.TrimSpace(*body.AutoTimezone))
			changed = append(changed, "auto_timezone")
		}
		if len(changed) > 0 {
			_ = recordAuditLog(txApp, "backup_settings_updated", e.Auth.Id, map[string]any{"keys": changed})
		}
		return txApp.Save(record)
	})
	if err != nil {
		return internalError("failed to save backup settings", err)
	}
	entries, _ := listBackupEntries(e.App)
	// A retention shrink takes effect on the next successful backup by
	// design (§1.7 applies after creation/upload); lowering the limit
	// does not silently delete the current catalog.
	return e.JSON(http.StatusOK, map[string]any{
		"settings":   backupSettingsPayloadFor(e.App),
		"backups":    entries,
		"summary":    backupSummaryFor(e.App, entries),
		"request_id": requestIDFrom(e),
	})
}

// runNowBackupHandler serves POST /admin/backups/run-now: the
// "Retry now" button next to a failed auto-backup (plan §2.5), and a
// manual trigger in general. Identical pipeline to the scheduler run.
func runNowBackupHandler(e *core.RequestEvent) error {
	name, err := runBackupCreation(e.App, backupSourceManual, e.Auth.Id, time.Now())
	if err != nil {
		return backupFailureError(err)
	}
	entries, _ := listBackupEntries(e.App)
	return e.JSON(http.StatusOK, map[string]any{
		"backup":     findBackupEntry(entries, name),
		"backups":    entries,
		"summary":    backupSummaryFor(e.App, entries),
		"settings":   backupSettingsPayloadFor(e.App),
		"request_id": requestIDFrom(e),
	})
}
