package migrations

// Migration 1798800000: custom profile fields
// (CONCEPT_CUSTOM_PROFILE_FIELDS.md §2, §9).
//
// Two command-owned collections and one permission:
//
//   - `profile_field_definitions` — one row per admin-defined field. The
//     human-readable `key` is the stable contract themes build on
//     (`pf-<key>` classes, `data-profile-field="<key>"` attributes); it is
//     unique and never editable after creation.
//   - `profile_field_values` — one row per (account, field) value. An empty
//     value is the ABSENCE of a row, never an empty string.
//   - `manage_profile_fields` — the permission that manages definitions.
//     The dictionary extension and the system-role reconciliation reuse
//     the repair helpers from 1769400000, exactly like
//     1769500000_mention_all_permission.go.
//
// Relations are plain text ids, not RelationFields — the same deliberate
// match the rest of the schema makes (see 1766100000 / 1768300000):
// ownership and existence are resolved by the command layer, and a
// RelationField would break when a referenced row is soft-deleted.
//
// Rules are all nil (lockBrowserRules): the browser never reads or writes
// these collections directly; everything goes through /api/aerun/*.
//
// `visible_roles` is a JSON array of role ids rather than a multi-select:
// the role registry is dynamic, and a select dictionary would need
// rebuilding every time a custom role is created. The command layer
// validates every id against the registry (or the compiled system roles)
// at write time.
//
// The down migration removes the two collections and is a no-op for the
// permission dictionary (the 1769500000 reasoning): rows may still carry
// the key, and removing dictionary values would break their validation.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

const (
	profileFieldDefinitionsTable = "profile_field_definitions"
	profileFieldValuesTable      = "profile_field_values"
)

func init() {
	m.Register(applyProfileFieldsSchema, revertProfileFieldsSchema)
}

func applyProfileFieldsSchema(app core.App) error {
	if err := createProfileFieldDefinitions(app); err != nil {
		return fmt.Errorf("profile_field_definitions: %w", err)
	}
	if err := createProfileFieldValues(app); err != nil {
		return fmt.Errorf("profile_field_values: %w", err)
	}
	// Extend the vocabulary BEFORE writing rows (1769400000): a corrected
	// system-role row whose key is not in the dictionary would fail field
	// validation on save.
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

func createProfileFieldDefinitions(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(profileFieldDefinitionsTable); err == nil && existing != nil {
		return nil // already created (retried migration): idempotent
	}
	collection := core.NewBaseCollection(profileFieldDefinitionsTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "key", Required: true, Max: 64},
		&core.JSONField{Name: "label", MaxSize: 4096},
		&core.SelectField{
			Name:      "type",
			Required:  true,
			MaxSelect: 1,
			Values:    []string{"text", "textarea", "url", "image_url", "html"},
		},
		&core.NumberField{Name: "max_length", OnlyInt: true},
		&core.JSONField{Name: "placeholder", MaxSize: 4096},
		&core.NumberField{Name: "sort_order", OnlyInt: true},
		&core.BoolField{Name: "is_active"},
		&core.BoolField{Name: "show_in_profile"},
		&core.BoolField{Name: "show_in_posts"},
		&core.SelectField{
			Name:      "visibility",
			MaxSelect: 1,
			Values:    []string{"all", "members", "roles"},
		},
		&core.JSONField{Name: "visible_roles", MaxSize: 8192},
		&core.BoolField{Name: "owner_can_edit"},
	)

	lockBrowserRules(collection)

	// `key` is the theme contract: at most one definition may claim it.
	collection.AddIndex("idx_profile_field_definitions_key", true, "key", "key != ''")
	collection.AddIndex("idx_profile_field_definitions_sort", false, "sort_order", "")

	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create profile_field_definitions collection: %w", err)
	}
	return nil
}

func createProfileFieldValues(app core.App) error {
	if existing, err := app.FindCollectionByNameOrId(profileFieldValuesTable); err == nil && existing != nil {
		return nil // already created (retried migration): idempotent
	}
	collection := core.NewBaseCollection(profileFieldValuesTable)
	collection.Fields.Add(
		&core.AutodateField{Name: "created", OnCreate: true},
		&core.AutodateField{Name: "updated", OnCreate: true, OnUpdate: true},
		&core.TextField{Name: "user_id", Required: true, Max: 15},
		&core.TextField{Name: "field_id", Required: true, Max: 15},
		&core.TextField{Name: "value", Required: true, Max: 16384},
	)

	lockBrowserRules(collection)

	// One value per (account, field): a second row for the same pair is a
	// programming error, and the index is what makes the upsert race-safe.
	collection.AddIndex("idx_profile_field_values_user_field", true, "user_id, field_id", "")
	collection.AddIndex("idx_profile_field_values_field", false, "field_id", "")

	if err := app.Save(collection); err != nil {
		return fmt.Errorf("create profile_field_values collection: %w", err)
	}
	return nil
}

func revertProfileFieldsSchema(app core.App) error {
	for _, table := range []string{profileFieldValuesTable, profileFieldDefinitionsTable} {
		collection, err := app.FindCollectionByNameOrId(table)
		if err != nil || collection == nil {
			continue
		}
		if err := app.Delete(collection); err != nil {
			return fmt.Errorf("drop %s collection: %w", table, err)
		}
	}
	// No-op for the permission dictionary, deliberately (see file header).
	return nil
}
