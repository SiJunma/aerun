package pocketbase

// Backup restore task queue (PLAN_Admin_Backups.md phase 4).
//
// The backend cannot replace the live pb_data under itself, so the
// endpoint only VERIFIES the archive and writes a task file; an
// external helper (scripts/restore-backup.sh) performs the swap while
// the service is stopped -- write-lock, stop service, stage the
// insurance copy, swap, health-check, and roll back from the insurance
// copy on any failure. The outcome lands in the status file below
// (read by the section after the service is back) and in the journal.

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
)

// restoreTask is the on-disk queue item the helper consumes.
type restoreTask struct {
	Name              string `json:"name"`
	Path              string `json:"path"`
	RequestedBy       string `json:"requested_by"`
	RequestedAt       string `json:"requested_at"`
	ConfirmNoManifest bool   `json:"confirm_no_manifest"`
	ConfirmForeign    bool   `json:"confirm_foreign,omitempty"`
}

// restoreStatus is the helper's outcome report, read by the panel.
type restoreStatus struct {
	Name      string `json:"name"`
	State     string `json:"state"` // running | succeeded | failed
	Reason    string `json:"reason,omitempty"`
	UpdatedAt string `json:"updated_at"`
	Operator  string `json:"operator_id,omitempty"`
}

// restoreTaskPath is the queue file the helper consumes.
func restoreTaskPath(app core.App) string {
	return filepath.Join(backupCatalogDir(app), ".restore-task.json")
}

// restoreStatusPath is the outcome file the section reads.
func restoreStatusPath(app core.App) string {
	return filepath.Join(backupCatalogDir(app), ".restore-status.json")
}

// readRestoreStatus returns the last outcome, or nil when none exists.
func readRestoreStatus(app core.App) *restoreStatus {
	raw, err := os.ReadFile(restoreStatusPath(app))
	if err != nil {
		return nil
	}
	var st restoreStatus
	if err := json.Unmarshal(raw, &st); err != nil {
		return nil
	}
	return &st
}

// clearRestoreStatus removes a consumed status file.
func clearRestoreStatus(app core.App) {
	_ = os.Remove(restoreStatusPath(app))
}

// requestRestoreHandler serves POST /admin/backups/{name}/restore.
// It runs the full pre-flight (§4.1): existence, manifest + content
// hash, compatibility verdict, free space (archive + extracted copy),
// then writes the task file for the external helper. The actual swap
// never happens inside this process. Body:
// {confirm_no_manifest?:bool, confirm_foreign?:bool} -- foreign (a
// manifest from another install, e.g. a prod backup carried onto a
// local instance) and no-manifest archives queue only after the
// caller explicitly re-asks with the matching flag, the same shape
// the no-manifest confirmation already uses.
func requestRestoreHandler(e *core.RequestEvent) error {
	name := strings.TrimSpace(e.Request.PathValue("name"))
	if !backupNamePattern.MatchString(name) {
		return validationError("invalid backup name")
	}
	body := struct {
		ConfirmNoManifest bool `json:"confirm_no_manifest"`
		ConfirmForeign    bool `json:"confirm_foreign"`
	}{}
	_ = e.BindBody(&body)

	path := filepath.Join(backupCatalogDir(e.App), name)
	info, err := os.Stat(path)
	if err != nil {
		if os.IsNotExist(err) {
			return notFoundError("backup not found")
		}
		return internalError("failed to stat backup", err)
	}

	// One restore task at a time, and never while a backup operation
	// is running: the helper stops the service, so racing creation,
	// upload or delete would corrupt the snapshot the task is about
	// to replace. The lock is HELD (not just peeked) across pre-flight
	// and queueing so no backup operation can start in between.
	if !backupWriteLock.TryAcquire() {
		apiErr := newContractError(http.StatusConflict, errKindConflict,
			"a backup is in progress; try again in a moment", nil)
		apiErr.Data["backup_in_progress"] = true
		return apiErr
	}
	defer backupWriteLock.Release()
	if _, err := os.Stat(restoreTaskPath(e.App)); err == nil {
		return conflictError("a restore is already queued")
	}

	// Manifest + compatibility (§1.6).
	man, mstatus := readBackupManifest(path)
	instanceID := loadForumSettings(e.App).InstanceID
	compat := backupCompatNoManifest
	if mstatus == "ok" && man != nil {
		compat = backupCompatibility(man, currentMigrationHead(), instanceID)
	} else if mstatus == "broken" {
		compat = backupCompatBroken
	}
	switch compat {
	case backupCompatNewer:
		return validationError("this backup is newer than the running code; restoring it is refused")
	case backupCompatBroken:
		return validationError("this backup's manifest is broken; restoring it is refused")
	case backupCompatForeign:
		// Another install's archive (e.g. a prod backup carried onto
		// a local instance): restorable, but only after the operator
		// explicitly confirmed the foreign identity. Checked before
		// the no-manifest case, which is disjoint by construction.
		if !body.ConfirmForeign {
			apiErr := newContractError(http.StatusConflict, errKindConflict,
				"this backup belongs to another forum instance; confirm explicitly to restore it here", nil)
			apiErr.Data["restore_needs_foreign_confirm"] = true
			return apiErr
		}
	case backupCompatNoManifest, backupCompatUnverifiable:
		if !body.ConfirmNoManifest {
			apiErr := newContractError(http.StatusConflict, errKindConflict,
				"this backup has no verified manifest; confirm explicitly to restore it", nil)
			apiErr.Data["restore_needs_no_manifest_confirm"] = true
			return apiErr
		}
	}

	// Content-hash check when a manifest exists: the archive must be
	// what its manifest claims, before anyone stops the service.
	if man != nil && strings.TrimSpace(man.SHA256) != "" {
		if err := verifyUploadContentHash(path, man); err != nil {
			return validationError("backup integrity check failed: " + err.Error())
		}
	}
	// Free space: archive + extracted copy. pb_data_size_bytes is the
	// writer's claim; the archive size on disk is law -- require room
	// for the archive itself plus one full extracted copy.
	need := info.Size()
	if man != nil && man.PBDataSizeBytes > 0 {
		need = info.Size() + man.PBDataSizeBytes
	}
	if free, _, err := diskStats(backupCatalogDir(e.App)); err == nil && int64(free) < need {
		return validationError("not enough free disk space to restore this backup")
	}

	task := restoreTask{
		Name:              name,
		Path:              path,
		RequestedBy:       e.Auth.Id,
		RequestedAt:       time.Now().UTC().Format(time.RFC3339),
		ConfirmNoManifest: body.ConfirmNoManifest,
		ConfirmForeign:    body.ConfirmForeign,
	}
	raw, err := json.MarshalIndent(task, "", "  ")
	if err != nil {
		return internalError("failed to queue the restore", err)
	}
	if _, err := ensureBackupCatalogDir(e.App); err != nil {
		return internalError("failed to prepare the backup catalog", err)
	}
	hardenBackupCatalogPermissions(backupCatalogDir(e.App))
	tmp := restoreTaskPath(e.App) + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return internalError("failed to queue the restore", err)
	}
	if err := os.Rename(tmp, restoreTaskPath(e.App)); err != nil {
		os.Remove(tmp)
		return internalError("failed to queue the restore", err)
	}
	_ = recordAuditLog(e.App, "backup_restore_requested", e.Auth.Id, map[string]any{
		"name": name, "no_manifest_confirm": body.ConfirmNoManifest, "foreign_confirm": body.ConfirmForeign,
	})
	entries, _ := listBackupEntries(e.App)
	return e.JSON(http.StatusOK, map[string]any{
		"restore_queued": true,
		"name":           name,
		"backups":        entries,
		"summary":        backupSummaryFor(e.App, entries),
		"settings":       backupSettingsPayloadFor(e.App),
		"restore_status": readRestoreStatus(e.App),
		"request_id":     requestIDFrom(e),
	})
}

// clearRestoreStatusHandler serves POST /admin/backups/restore-status/clear
// so the operator can dismiss a stale outcome banner.
func clearRestoreStatusHandler(e *core.RequestEvent) error {
	clearRestoreStatus(e.App)
	_ = recordAuditLog(e.App, "backup_restore_status_cleared", e.Auth.Id, map[string]any{})
	return e.JSON(http.StatusOK, map[string]any{
		"cleared":    true,
		"request_id": requestIDFrom(e),
	})
}
