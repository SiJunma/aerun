package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1781000013_placeholder_no_avatar.go renames the "deleted user" identity
// placeholder to the "no-avatar account" placeholder, in all three places it
// lives:
//
//   - designs and default_designs: placeholder_deleted (FileField) ->
//     placeholder_no_avatar, placeholder_deleted_url ->
//     placeholder_no_avatar_url, overwrite_placeholder_deleted ->
//     overwrite_placeholder_no_avatar;
//   - forum_settings: deleted_avatar -> no_avatar, deleted_avatar_url ->
//     no_avatar_url.
//
// The old names are gone for good: deletion is soft, so a removed account
// keeps its nickname and avatar, and there is no removed-account identity
// left for a placeholder to draw. The two placeholders that remain are the
// one for an account without an avatar and the one for a guest.
//
// The stored values move with the rename, exactly like welcome_message ->
// header_html in 1781000010: the copy runs BEFORE the old field is removed
// (removing the field drops its column), and only into an empty new field,
// so a second run never wipes a value an admin set after the move. The file
// itself needs no move: the stored filename is copied as a string and the
// file lives in the same record's storage dir, so the old /api/files/...
// reference stays valid under the new field name.
//
// The FILE value moves by raw UPDATE, not through the record API: PocketBase
// rejects a plain filename set on a FileField whose stored value is still
// empty ("Invalid new files" — a bare string is only accepted when it was
// already stored), so a record save can never carry the value across the
// rename. The URL text and the overwrite toggle still go through the record
// API; only the file column needs the SQL path, with the same only-into-
// empty guard a second run must respect.
//
// Old migrations are untouched; this migration converts and removes the old
// fields.
func init() {
	m.Register(applyPlaceholderNoAvatar, revertPlaceholderNoAvatar)
}

// placeholderDesignStringRenames is one design-card TEXT field renamed, as
// (old, new) pairs. The file field is NOT here: its value moves by raw UPDATE
// (copyRenamedFile), because the record API cannot save a plain filename
// into an empty FileField. The overwrite toggle is boolean and is handled
// separately: only true carries information, false is the default on both
// sides.
var placeholderDesignStringRenames = [][2]string{
	{"placeholder_deleted_url", "placeholder_no_avatar_url"},
}

var placeholderSettingsStringRenames = [][2]string{
	{"deleted_avatar_url", "no_avatar_url"},
}

// copyRenamedFile copies a stored file-field value into its renamed field
// with a raw UPDATE, not through the record API (see the header comment:
// the record API rejects a plain filename on an empty FileField). The guard
// is the never-clobber rule: only an empty new field is filled, so a second
// run never wipes a value an admin set after the move.
func copyRenamedFile(app core.App, colName, oldName, newName string) error {
	if _, err := app.DB().NewQuery(
		"UPDATE `" + colName + "` SET `" + newName + "` = `" + oldName + "` " +
			"WHERE (`" + newName + "` IS NULL OR `" + newName + "` = '') " +
			"AND `" + oldName + "` IS NOT NULL AND `" + oldName + "` != ''",
	).Execute(); err != nil {
		return fmt.Errorf("%s placeholder copy: %w", colName, err)
	}
	return nil
}

// copyRenamedStrings copies each old string value into its new field when
// the new field is still empty. It reports whether anything changed, so the
// caller only saves records that actually moved.
func copyRenamedStrings(rec *core.Record, renames [][2]string) bool {
	changed := false
	for _, pair := range renames {
		if rec.GetString(pair[1]) != "" {
			continue
		}
		if old := rec.GetString(pair[0]); old != "" {
			rec.Set(pair[1], old)
			changed = true
		}
	}
	return changed
}

// copyRenamedToggle copies a true overwrite toggle into its new field.
func copyRenamedToggle(rec *core.Record, oldName, newName string) bool {
	if rec.GetBool(oldName) && !rec.GetBool(newName) {
		rec.Set(newName, true)
		return true
	}
	return false
}

// renameDesignPlaceholder renames the placeholder fields on one design
// collection (designs or default_designs), copying stored values first.
func renameDesignPlaceholder(app core.App, colName string) error {
	col, err := app.FindCollectionByNameOrId(colName)
	if err != nil {
		return fmt.Errorf("%s: %w", colName, err)
	}

	ensureField(col, &core.FileField{
		Name:      "placeholder_no_avatar",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	ensureField(col, &core.TextField{Name: "placeholder_no_avatar_url", Max: 512})
	ensureField(col, &core.BoolField{Name: "overwrite_placeholder_no_avatar"})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s placeholder fields: %w", colName, err)
	}

	// Copy BEFORE the old fields are removed: removing a field drops its
	// column, so a copy after the removal would read nothing.
	if col.Fields.GetByName("placeholder_deleted") != nil {
		if err := copyRenamedFile(app, colName, "placeholder_deleted", "placeholder_no_avatar"); err != nil {
			return err
		}
		records, err := app.FindAllRecords(colName)
		if err != nil {
			return fmt.Errorf("%s placeholder copy: %w", colName, err)
		}
		for _, rec := range records {
			changed := copyRenamedStrings(rec, placeholderDesignStringRenames)
			if copyRenamedToggle(rec, "overwrite_placeholder_deleted", "overwrite_placeholder_no_avatar") {
				changed = true
			}
			if !changed {
				continue
			}
			if err := app.Save(rec); err != nil {
				return fmt.Errorf("%s placeholder copy: %w", colName, err)
			}
		}
		for _, name := range []string{"placeholder_deleted", "placeholder_deleted_url", "overwrite_placeholder_deleted"} {
			col.Fields.RemoveByName(name)
		}
		if err := app.Save(col); err != nil {
			return fmt.Errorf("%s remove placeholder_deleted: %w", colName, err)
		}
	}
	return nil
}

// renameSettingsPlaceholder renames the placeholder fields on the
// forum_settings singleton, copying the stored values first.
func renameSettingsPlaceholder(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("forum_settings: %w", err)
	}

	ensureField(col, &core.FileField{
		Name:      "no_avatar",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	ensureField(col, &core.TextField{Name: "no_avatar_url", Max: 512})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("forum_settings placeholder fields: %w", err)
	}

	// The record save runs BEFORE the old fields are removed (see the
	// design rename above): a copy saved after the removal would try to
	// write columns that no longer exist.
	if col.Fields.GetByName("deleted_avatar") != nil {
		if err := copyRenamedFile(app, forumSettingsCollectionName, "deleted_avatar", "no_avatar"); err != nil {
			return err
		}
		record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err == nil && record != nil {
			if copyRenamedStrings(record, placeholderSettingsStringRenames) {
				if err := app.Save(record); err != nil {
					return fmt.Errorf("forum_settings placeholder copy: %w", err)
				}
			}
		}
		for _, name := range []string{"deleted_avatar", "deleted_avatar_url"} {
			col.Fields.RemoveByName(name)
		}
		if err := app.Save(col); err != nil {
			return fmt.Errorf("forum_settings remove deleted_avatar: %w", err)
		}
	}
	return nil
}

func applyPlaceholderNoAvatar(app core.App) error {
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		if err := renameDesignPlaceholder(app, colName); err != nil {
			return err
		}
	}
	return renameSettingsPlaceholder(app)
}

// revertDesignPlaceholder restores the old placeholder fields on one design
// collection, copying the values back first.
func revertDesignPlaceholder(app core.App, colName string) error {
	col, err := app.FindCollectionByNameOrId(colName)
	if err != nil || col == nil {
		return nil
	}

	// Re-add the old fields FIRST: a record cannot hold a value for a field
	// its collection does not have, so the copy must run after the fields
	// exist and before the new fields are removed.
	ensureField(col, &core.FileField{
		Name:      "placeholder_deleted",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	ensureField(col, &core.TextField{Name: "placeholder_deleted_url", Max: 512})
	ensureField(col, &core.BoolField{Name: "overwrite_placeholder_deleted"})
	if err := app.Save(col); err != nil {
		return err
	}

	if col.Fields.GetByName("placeholder_no_avatar") != nil {
		if err := copyRenamedFile(app, colName, "placeholder_no_avatar", "placeholder_deleted"); err != nil {
			return err
		}
		records, err := app.FindAllRecords(colName)
		if err == nil {
			for _, rec := range records {
				changed := copyRenamedStrings(rec, [][2]string{
					{"placeholder_no_avatar_url", "placeholder_deleted_url"},
				})
				if copyRenamedToggle(rec, "overwrite_placeholder_no_avatar", "overwrite_placeholder_deleted") {
					changed = true
				}
				if changed {
					_ = app.Save(rec)
				}
			}
		}
		for _, name := range []string{"placeholder_no_avatar", "placeholder_no_avatar_url", "overwrite_placeholder_no_avatar"} {
			col.Fields.RemoveByName(name)
		}
	}
	return app.Save(col)
}

func revertPlaceholderNoAvatar(app core.App) error {
	for _, colName := range []string{"designs", defaultDesignsCollectionName} {
		if err := revertDesignPlaceholder(app, colName); err != nil {
			return err
		}
	}

	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	ensureField(col, &core.FileField{
		Name:      "deleted_avatar",
		MaxSelect: 1,
		MaxSize:   identityPlaceholderFileMaxSize,
		MimeTypes: identityPlaceholderMimeTypes,
	})
	ensureField(col, &core.TextField{Name: "deleted_avatar_url", Max: 512})
	if err := app.Save(col); err != nil {
		return err
	}
	if col.Fields.GetByName("no_avatar") != nil {
		if err := copyRenamedFile(app, forumSettingsCollectionName, "no_avatar", "deleted_avatar"); err != nil {
			return err
		}
		record, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
		if err == nil && record != nil {
			if copyRenamedStrings(record, [][2]string{
				{"no_avatar_url", "deleted_avatar_url"},
			}) {
				_ = app.Save(record)
			}
		}
		for _, name := range []string{"no_avatar", "no_avatar_url"} {
			col.Fields.RemoveByName(name)
		}
	}
	return app.Save(col)
}
