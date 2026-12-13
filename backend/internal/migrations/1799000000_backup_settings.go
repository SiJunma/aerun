package migrations

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"time"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// Migration 1799000000: backup settings on the forum_settings singleton
// (PLAN_Admin_Backups.md phases 1-2).
//
// instance_id is the stable per-install identifier the backup manifest
// carries as forum_id: phase 1 compares it to tell "this forum's backup"
// from "a backup carried in from another install" (§1.6). It is generated
// once, here, only when empty -- re-running the migration must never mint
// a new identity for an installed forum, or every existing backup would
// suddenly read as foreign.
//
// The auto-backup run-state columns (last run time/status/error and the
// last success time) are written by the scheduler; they are display state
// for the admin section, never configuration, and the generic settings
// write has no allowlist entry for them (same reasoning as the design
// force marker in 1796077205).

func init() {
	m.Register(applyBackupSettings, revertBackupSettings)
}

func applyBackupSettings(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}

	ensureField(col, &core.TextField{Name: "instance_id", Max: 64})
	ensureField(col, &core.NumberField{Name: "backup_retention_count", OnlyInt: true})
	ensureField(col, &core.BoolField{Name: "auto_backup_enabled"})
	ensureField(col, &core.TextField{Name: "auto_backup_frequency", Max: 32})
	ensureField(col, &core.NumberField{Name: "auto_backup_interval_days", OnlyInt: true})
	ensureField(col, &core.TextField{Name: "auto_backup_time", Max: 8})
	ensureField(col, &core.NumberField{Name: "auto_backup_weekday", OnlyInt: true})
	ensureField(col, &core.TextField{Name: "auto_backup_timezone", Max: 64})
	ensureField(col, &core.TextField{Name: "backup_last_run_at", Max: 32})
	ensureField(col, &core.TextField{Name: "backup_last_run_status", Max: 32})
	ensureField(col, &core.TextField{Name: "backup_last_run_error", Max: 512})
	ensureField(col, &core.TextField{Name: "backup_last_success_at", Max: 32})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s backup settings fields: %w", forumSettingsCollectionName, err)
	}

	record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || record == nil {
		return nil
	}
	seeded := false
	if record.GetString("instance_id") == "" {
		record.Set("instance_id", newInstanceID())
		seeded = true
	}
	if record.GetInt("backup_retention_count") < 1 {
		record.Set("backup_retention_count", 7)
		seeded = true
	}
	if record.GetString("auto_backup_frequency") == "" {
		record.Set("auto_backup_frequency", "daily")
		seeded = true
	}
	if record.GetInt("auto_backup_interval_days") < 1 {
		record.Set("auto_backup_interval_days", 7)
		seeded = true
	}
	if record.GetString("auto_backup_time") == "" {
		record.Set("auto_backup_time", "03:00")
		seeded = true
	}
	if record.GetString("auto_backup_timezone") == "" {
		record.Set("auto_backup_timezone", "America/Toronto")
		seeded = true
	}
	if seeded {
		if err := app.Save(record); err != nil {
			return fmt.Errorf("seed backup settings: %w", err)
		}
	}
	return nil
}

// newInstanceID mints the stable install identifier: "inst" plus 24 hex
// chars of crypto randomness. It is an identity, not a secret -- the only
// requirement is that two installs never mint the same one, for which
// crypto/rand is the honest tool (a timestamp+pid mix could collide when
// two installs are seeded in the same second on cloned images).
func newInstanceID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		// crypto/rand failing is a broken OS entropy source; fall back to
		// a pid+time fingerprint rather than failing the migration -- a
		// shorter-lived risk than a forum that never boots.
		seed := uint64(time.Now().UnixNano()) ^ uint64(os.Getpid())<<32
		for i := range b {
			seed = seed*6364136223846793005 + 1442695040888963407
			b[i] = byte(seed >> 56)
		}
	}
	return "inst" + hex.EncodeToString(b[:])
}

func revertBackupSettings(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	changed := false
	for _, name := range []string{
		"instance_id",
		"backup_retention_count",
		"auto_backup_enabled",
		"auto_backup_frequency",
		"auto_backup_interval_days",
		"auto_backup_time",
		"auto_backup_weekday",
		"auto_backup_timezone",
		"backup_last_run_at",
		"backup_last_run_status",
		"backup_last_run_error",
		"backup_last_success_at",
	} {
		if col.Fields.GetByName(name) == nil {
			continue
		}
		col.Fields.RemoveByName(name)
		changed = true
	}
	if !changed {
		return nil
	}
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s backup settings fields revert: %w", forumSettingsCollectionName, err)
	}
	return nil
}
