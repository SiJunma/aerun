package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// Migration 1799100000: offsite backup destinations (PLAN_Admin_Backups.md
// phase 6).
//
// One row per cloud destination. The collection is server-only (every
// browser rule nil, like every other Aerun command table): destinations
// carry access keys and OAuth refresh tokens, so no browser path may ever
// read them -- the root-only /admin/backups/cloud/* handlers are the only
// reader and writer, and they serve masked state only.
//
// Secret columns hold the destination credentials at rest in this
// server-only collection -- the same trust class as the admin secrets of
// 1781000005 (a leaked pb_data exposes them either way; the collection's
// nil browser rules plus masked handlers are the barrier, exactly as for
// forum_settings). The passphrase column on forum_settings protects the
// ARCHIVES (internal/backupcrypto), not these credentials, and never
// appears in the public settings snapshot (explicit allowlist). Callers
// read secrets only through the root-only cloud handlers.
//
// Status columns (last_*) are written by the offsite uploader after each
// attempt; they are display state, never configuration, and no generic
// settings write has an allowlist entry for them -- the same reasoning as
// the backup run-state columns of 1799000000.

const backupCloudDestinationsCollectionName = "backup_cloud_destinations"

func init() {
	m.Register(applyBackupCloudDestinations, revertBackupCloudDestinations)
}

func backupCloudDestinationFields() []core.Field {
	return []core.Field{
		&core.TextField{Name: "provider", Required: true, Max: 32},
		&core.BoolField{Name: "enabled"},
		&core.TextField{Name: "label", Max: 128},
		// S3-compatible path (r2, s3, b2, wasabi).
		&core.TextField{Name: "endpoint", Max: 512},
		&core.TextField{Name: "bucket", Max: 256},
		&core.TextField{Name: "prefix", Max: 512},
		&core.TextField{Name: "region", Max: 64},
		&core.TextField{Name: "access_key_id", Max: 1024},
		&core.TextField{Name: "secret_access_key", Max: 1024},
		// OAuth path (google_drive, yandex_disk).
		&core.TextField{Name: "client_id", Max: 512},
		&core.TextField{Name: "client_secret", Max: 1024},
		&core.TextField{Name: "refresh_token", Max: 4096},
		&core.TextField{Name: "oauth_state", Max: 128},
		// Google Drive: the folder new archives land in (empty = My Drive root).
		&core.TextField{Name: "folder_id", Max: 256},
		// Yandex Disk: the folder path inside the disk (empty = "aerun-backups").
		&core.TextField{Name: "folder_path", Max: 512},
		// Offsite upload status (display state, written by the uploader).
		&core.TextField{Name: "last_status", Max: 32},
		&core.TextField{Name: "last_error", Max: 512},
		&core.TextField{Name: "last_attempt_at", Max: 32},
		&core.TextField{Name: "last_success_at", Max: 32},
		&core.TextField{Name: "last_backup_name", Max: 64},
		&core.NumberField{Name: "last_size_bytes", OnlyInt: true},
	}
}

func applyBackupCloudDestinations(app core.App) error {
	if _, err := app.FindCollectionByNameOrId(backupCloudDestinationsCollectionName); err != nil {
		col := core.NewBaseCollection(backupCloudDestinationsCollectionName)
		col.Fields = append(col.Fields, backupCloudDestinationFields()...)
		// Deny all browser access - only the root-only cloud handlers
		// (backups_cloud.go) may touch these rows.
		col.ListRule = nil
		col.ViewRule = nil
		col.CreateRule = nil
		col.UpdateRule = nil
		col.DeleteRule = nil
		if err := app.Save(col); err != nil {
			return fmt.Errorf("create %s collection: %w", backupCloudDestinationsCollectionName, err)
		}
	}

	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}
	ensureField(col, &core.TextField{Name: "backup_cloud_encryption_passphrase", Max: 512})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s backup cloud passphrase field: %w", forumSettingsCollectionName, err)
	}
	return nil
}

func revertBackupCloudDestinations(app core.App) error {
	if col, err := app.FindCollectionByNameOrId(backupCloudDestinationsCollectionName); err == nil && col != nil {
		if err := app.Delete(col); err != nil {
			return fmt.Errorf("drop %s collection: %w", backupCloudDestinationsCollectionName, err)
		}
	}
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("backup_cloud_encryption_passphrase") != nil {
		col.Fields.RemoveByName("backup_cloud_encryption_passphrase")
		if err := app.Save(col); err != nil {
			return fmt.Errorf("%s backup cloud passphrase field revert: %w", forumSettingsCollectionName, err)
		}
	}
	return nil
}
