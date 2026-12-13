package pocketbase

// Auto-backup scheduler and the write lock (PLAN_Admin_Backups.md
// phase 2).
//
// The scheduler lives inside the backend process on purpose: when the
// service is down there are no backups, and a scheduler outside the
// service could overwrite history with bad copies while the forum is
// stopped (§2.1). PocketBase's cron fires a lightweight tick every
// five minutes; the tick reads the schedule from forum_settings and
// starts a run only when the configured moment has been reached and
// not yet served today (the LastRunAt/LastSuccessAt state is the
// dedupe store, so a restart mid-window does not double-run).

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// errBackupInProgress is returned by runBackupCreation when a backup
// (manual, scheduled or restore staging) already holds the lock.
var errBackupInProgress = errors.New("a backup is already in progress")

// backupLock is the process-wide write lock: held for the whole
// creation pipeline (snapshot, archive, verify, retention). It is an
// atomic flag, not a file -- if the process dies the lock dies with
// it, which is exactly the plan's rule (§2.3).
type backupLock struct {
	held atomic.Bool
}

// TryAcquire takes the lock without blocking.
func (l *backupLock) TryAcquire() bool {
	return l.held.CompareAndSwap(false, true)
}

// Release frees the lock. Safe to call when not held (defer pattern).
func (l *backupLock) Release() {
	l.held.Store(false)
}

// Held reports whether a backup is currently running.
func (l *backupLock) Held() bool {
	return l.held.Load()
}

// backupWriteLock is the single instance every backup path shares.
var backupWriteLock backupLock

// backupWriteGuard is the group middleware that turns the lock into
// the plan's refusal shape: while a backup runs, MUTATING requests
// outside the backup routes themselves get 503 with
// data.backup_in_progress=true; reads keep working, nobody is logged
// out, maintenance mode is unrelated (§2.3).
//
// Exemptions, deliberately narrow:
//   - the /admin/backups routes themselves (creation, delete, upload,
//     settings -- they own the lock or refuse themselves);
//   - presence leave/heartbeat, so a member can still depart cleanly
//     during the window;
//   - /auth/* sign-in commands are NOT exempt -- a sign-in writes a
//     session row, and a backup taken mid-sign-in is exactly the tear
//     the lock exists to prevent.
func backupWriteGuard(e *core.RequestEvent) error {
	switch e.Request.Method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return e.Next()
	}
	path := e.Request.URL.Path
	if strings.HasPrefix(path, "/api/aerun/admin/backups") {
		return e.Next()
	}
	if strings.HasSuffix(path, "/presence/leave") ||
		strings.HasSuffix(path, "/presence/guest/leave") ||
		strings.HasSuffix(path, "/presence/heartbeat") {
		return e.Next()
	}
	if backupWriteLock.Held() {
		apiErr := newContractError(http.StatusServiceUnavailable, errKindInternal,
			"a backup is in progress; please wait a moment and retry", nil)
		apiErr.Data["backup_in_progress"] = true
		return apiErr
	}
	return e.Next()
}

// runBackupCreation is the one creation pipeline every trigger shares
// (manual button, scheduler, retry-now): acquire, build, verify,
// record run state, prune. The lock is released in a defer -- failures
// included -- and retention runs only after a verified archive exists.
func runBackupCreation(app core.App, source, performerID string, now time.Time) (string, error) {
	if !backupWriteLock.TryAcquire() {
		return "", errBackupInProgress
	}
	defer backupWriteLock.Release()

	name, err := buildBackupArchive(app, source, now)
	if err != nil {
		recordBackupRunState(app, now, false, err.Error())
		_ = recordAuditLog(app, "backup_failed", performerID, map[string]any{
			"source": source, "error": err.Error(),
		})
		return "", err
	}
	recordBackupRunState(app, now, true, "")
	_ = recordAuditLog(app, "backup_created", performerID, map[string]any{
		"name": name, "source": source,
	})
	if _, err := applyBackupRetention(app, performerID); err != nil {
		// Retention failure must not un-create a good backup; the
		// archive is verified and in the catalog. Log it and let the
		// caller see the backup.
		app.Logger().Warn("backup retention pruning failed", "error", err)
	}
	return name, nil
}

// recordBackupRunState persists the scheduler's display state:
// last run time/status always, last success only on success. A failed
// state write never fails a backup -- it is display state, and the
// next run rewrites it.
func recordBackupRunState(app core.App, now time.Time, ok bool, errText string) {
	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return
	}
	status := "ok"
	if !ok {
		status = "failed"
		if len(errText) > 512 {
			errText = errText[:512]
		}
	}
	record.Set("backup_last_run_at", now.UTC().Format(time.RFC3339))
	record.Set("backup_last_run_status", status)
	if ok {
		record.Set("backup_last_run_error", "")
		record.Set("backup_last_success_at", now.UTC().Format(time.RFC3339))
	} else {
		record.Set("backup_last_run_error", errText)
	}
	_ = app.Save(record)
}

// registerAutoBackupCron binds the five-minute scheduler tick. Bound
// on OnServe next to the other crons (PocketBase starts its scheduler
// at priority 999, after this hook).
func registerAutoBackupCron(app core.App) error {
	return app.Cron().Add("autoBackup", "*/5 * * * *", func() {
		runAutoBackupTick(app)
	})
}

// runAutoBackupTick checks the schedule once. Failures notify the
// chief admin (in-app notification + audit) and are shown in the
// section with a retry button (§2.5); nothing is pruned on failure.
func runAutoBackupTick(app core.App) {
	settings := loadForumSettings(app)
	if !settings.AutoBackupEnabled {
		return
	}
	now := time.Now()
	if !autoBackupDue(settings, now) {
		return
	}
	// A manual backup running right now wins the race quietly -- the
	// tick simply skips; the next tick re-evaluates against the
	// fresh LastSuccessAt.
	name, err := runBackupCreation(app, backupSourceAuto, "", now)
	if err != nil {
		if err == errBackupInProgress {
			return
		}
		app.Logger().Warn("auto-backup failed", "error", err)
		notifyRootBackupFailure(app, err)
		return
	}
	app.Logger().Info("auto-backup created", "name", name)
}

// notifyRootBackupFailure sends the chief admin an in-app notification
// about a failed automatic backup. Failures to notify never mask the
// original error -- both are best-effort by design here.
func notifyRootBackupFailure(app core.App, cause error) {
	roots, err := app.FindAllRecords(usersCollectionName,
		dbx.HashExp{"role": string(auth.RoleRoot)})
	if err != nil {
		return
	}
	for _, rec := range roots {
		_, _ = createNotification(app, rec.Id, rec.Id, "backup_failed",
			"Automatic backup failed",
			map[string]any{"error": cause.Error()})
	}
}

// ── Schedule arithmetic ────────────────────────────────────────────────
//
// The stored schedule is local wall-clock (frequency + HH:MM in an IANA
// timezone); the comparison runs in that timezone and the result is
// reported back in UTC. "Due" means: the most recent scheduled moment
// is in the past-or-now and no successful run covers it. Frequency and
// time are REQUIRED fields in the panel (§2.2) -- a disabled schedule
// never reaches this code, and a malformed stored value reads as
// "not due" rather than guessing a time to write backups at.

const (
	autoBackupDaily      = "daily"
	autoBackupWeekly     = "weekly"
	autoBackupMonthly    = "monthly"
	autoBackupEveryNDays = "every_n_days"
)

// validAutoBackupFrequency reports whether the value is one of the
// four plan frequencies.
func validAutoBackupFrequency(v string) bool {
	switch strings.TrimSpace(v) {
	case autoBackupDaily, autoBackupWeekly, autoBackupMonthly, autoBackupEveryNDays:
		return true
	}
	return false
}

// validAutoBackupTime validates an HH:MM wall-clock time strictly:
// two digits, colon, two digits, 00:00-23:59.
func validAutoBackupTime(v string) bool {
	_, _, ok := parseAutoBackupTime(v)
	return ok
}

// parseAutoBackupTime splits an HH:MM value into hour/minute.
func parseAutoBackupTime(v string) (int, int, bool) {
	v = strings.TrimSpace(v)
	if len(v) != 5 || v[2] != ':' {
		return 0, 0, false
	}
	hour, err1 := strconv.Atoi(v[:2])
	minute, err2 := strconv.Atoi(v[3:])
	if err1 != nil || err2 != nil || hour < 0 || hour > 23 || minute < 0 || minute > 59 {
		return 0, 0, false
	}
	return hour, minute, true
}

// validIANATimezone reports whether the value loads as an IANA zone.
func validIANATimezone(v string) bool {
	if strings.TrimSpace(v) == "" {
		return false
	}
	_, err := time.LoadLocation(strings.TrimSpace(v))
	return err == nil
}

// loadAutoBackupLocation resolves the configured timezone, falling
// back to UTC for a missing/invalid stored value (the settings write
// validates on the way in; the read path must still never panic).
func loadAutoBackupLocation(tz string) *time.Location {
	if loc, err := time.LoadLocation(strings.TrimSpace(tz)); err == nil {
		return loc
	}
	return time.UTC
}

// autoBackupDue reports whether a run should start now: the most
// recent scheduled moment has arrived and no successful run covers it.
func autoBackupDue(s forumSettings, now time.Time) bool {
	moment, ok := scheduledMoment(s, now)
	if !ok || moment.After(now) {
		return false
	}
	if s.BackupLastSuccessAt != "" {
		if t, err := time.Parse(time.RFC3339, s.BackupLastSuccessAt); err == nil {
			if !t.Before(moment) {
				return false
			}
		}
	}
	return true
}

// nextAutoBackupTime returns the next scheduled run strictly after
// `now` in the configured timezone (converted to UTC for the wire).
func nextAutoBackupTime(s forumSettings, now time.Time) (time.Time, bool) {
	loc := loadAutoBackupLocation(s.AutoBackupTimezone)
	hour, minute, ok := parseAutoBackupTime(s.AutoBackupTime)
	if !ok || !validAutoBackupFrequency(s.AutoBackupFrequency) {
		return time.Time{}, false
	}
	local := now.In(loc)
	switch s.AutoBackupFrequency {
	case autoBackupDaily:
		candidate := time.Date(local.Year(), local.Month(), local.Day(), hour, minute, 0, 0, loc)
		if !candidate.After(local) {
			candidate = candidate.AddDate(0, 0, 1)
		}
		return candidate.UTC(), true
	case autoBackupWeekly:
		weekday := time.Weekday(clampAutoBackupWeekday(s.AutoBackupWeekday))
		candidate := time.Date(local.Year(), local.Month(), local.Day(), hour, minute, 0, 0, loc)
		for guard := 0; guard < 9; guard++ {
			if candidate.After(local) && candidate.Weekday() == weekday {
				return candidate.UTC(), true
			}
			candidate = candidate.AddDate(0, 0, 1)
		}
		return time.Time{}, false
	case autoBackupMonthly:
		candidate := time.Date(local.Year(), local.Month(), 1, hour, minute, 0, 0, loc)
		if !candidate.After(local) {
			candidate = candidate.AddDate(0, 1, 0)
		}
		return candidate.UTC(), true
	case autoBackupEveryNDays:
		n := clampAutoBackupIntervalDays(s.AutoBackupIntervalDays)
		anchor := local
		if s.BackupLastSuccessAt != "" {
			if t, err := time.Parse(time.RFC3339, s.BackupLastSuccessAt); err == nil {
				anchor = t.In(loc)
			}
		}
		base := time.Date(anchor.Year(), anchor.Month(), anchor.Day(), hour, minute, 0, 0, loc)
		elapsedDays := int(local.Sub(base).Hours() / 24)
		if elapsedDays < 0 {
			elapsedDays = 0
		}
		steps := elapsedDays/n + 1
		return base.AddDate(0, 0, steps*n).UTC(), true
	}
	return time.Time{}, false
}

// scheduledMoment returns the most recent scheduled moment at or
// before `now` (the moment a due run serves).
func scheduledMoment(s forumSettings, now time.Time) (time.Time, bool) {
	loc := loadAutoBackupLocation(s.AutoBackupTimezone)
	hour, minute, ok := parseAutoBackupTime(s.AutoBackupTime)
	if !ok || !validAutoBackupFrequency(s.AutoBackupFrequency) {
		return time.Time{}, false
	}
	local := now.In(loc)
	switch s.AutoBackupFrequency {
	case autoBackupDaily:
		candidate := time.Date(local.Year(), local.Month(), local.Day(), hour, minute, 0, 0, loc)
		if candidate.After(local) {
			candidate = candidate.AddDate(0, 0, -1)
		}
		return candidate.UTC(), true
	case autoBackupWeekly:
		weekday := time.Weekday(clampAutoBackupWeekday(s.AutoBackupWeekday))
		candidate := time.Date(local.Year(), local.Month(), local.Day(), hour, minute, 0, 0, loc)
		for guard := 0; guard < 9; guard++ {
			if !candidate.After(local) && candidate.Weekday() == weekday {
				return candidate.UTC(), true
			}
			candidate = candidate.AddDate(0, 0, -1)
		}
		return time.Time{}, false
	case autoBackupMonthly:
		candidate := time.Date(local.Year(), local.Month(), 1, hour, minute, 0, 0, loc)
		if candidate.After(local) {
			candidate = candidate.AddDate(0, -1, 0)
		}
		return candidate.UTC(), true
	case autoBackupEveryNDays:
		n := clampAutoBackupIntervalDays(s.AutoBackupIntervalDays)
		anchor := local
		if s.BackupLastSuccessAt != "" {
			if t, err := time.Parse(time.RFC3339, s.BackupLastSuccessAt); err == nil {
				anchor = t.In(loc)
			}
		}
		base := time.Date(anchor.Year(), anchor.Month(), anchor.Day(), hour, minute, 0, 0, loc)
		elapsedDays := int(local.Sub(base).Hours() / 24)
		if elapsedDays < 0 {
			elapsedDays = 0
		}
		steps := elapsedDays / n
		return base.AddDate(0, 0, steps*n).UTC(), true
	}
	return time.Time{}, false
}

// clampAutoBackupWeekday bounds a stored weekday to Sunday..Saturday.
func clampAutoBackupWeekday(n int) int {
	if n < 0 {
		return 0
	}
	if n > 6 {
		return 6
	}
	return n
}
