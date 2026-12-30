package pocketbase

// Custom profile field commands (CONCEPT_CUSTOM_PROFILE_FIELDS.md §4.1).
//
//	GET    /api/aerun/admin/profile-fields           manage_profile_fields
//	POST   /api/aerun/admin/profile-fields           manage_profile_fields
//	PATCH  /api/aerun/admin/profile-fields/{id}      manage_profile_fields
//	DELETE /api/aerun/admin/profile-fields/{id}      manage_profile_fields
//	PATCH  /api/aerun/me/profile-fields              the owner (edit_self_profile)
//	PATCH  /api/aerun/users/{id}/profile-fields      edit_others_profile + rank
//
// Everything goes through the shared command contract: `Idempotency-Key`
// on every mutation (enforceIdempotency + runCommand), the body capped by
// readBodyLimited, errors in the Sprint-3 envelope (validationError /
// forbiddenError / conflictError / notFoundError). Values are NOT columns
// of `users`, so they never travel through PATCH /me/profile or applyProfile
// (§4.2) — these commands are their only path.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// profileFieldForm is the create/edit payload for one definition. Every
// field is a pointer so "absent" and "set to zero" stay distinguishable on
// PATCH (the profileForm idiom): a caller that sends only `label` must not
// silently deactivate the field.
type profileFieldForm struct {
	Key              *string         `json:"key"`
	Label            json.RawMessage `json:"label"`
	Type             *string         `json:"type"`
	MaxLength        *int            `json:"max_length"`
	Placeholder      json.RawMessage `json:"placeholder"`
	SortOrder        *int            `json:"sort_order"`
	IsActive         *bool           `json:"is_active"`
	ShowInProfile    *bool           `json:"show_in_profile"`
	ShowInPosts      *bool           `json:"show_in_posts"`
	HideLabelInPosts *bool           `json:"hide_label_in_posts"`
	CSSOnlyInPosts   *bool           `json:"css_only_in_posts"`
	Visibility       *string         `json:"visibility"`
	VisibleRoles     *[]string       `json:"visible_roles"`
	OwnerCanEdit     *bool           `json:"owner_can_edit"`
}

func decodeProfileFieldForm(raw []byte) (profileFieldForm, error) {
	var form profileFieldForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return form, validationError("invalid JSON body")
	}
	return form, nil
}

// applyProfileFieldForm validates and writes one definition onto a record.
// `creating` distinguishes POST from PATCH: on create, key/type/label and
// the §2.1 defaults are required; on update, only the sent fields move and
// `key` is immutable (§4.1 — themes depend on it).
func applyProfileFieldForm(app core.App, record *core.Record, form profileFieldForm, creating bool) error {
	if creating {
		key := ""
		if form.Key != nil {
			key = strings.TrimSpace(*form.Key)
		}
		if !profileFieldKeyPattern.MatchString(key) {
			return validationError("key must match [a-z0-9_]{1,64}")
		}
		record.Set("key", key)
	} else if form.Key != nil && strings.TrimSpace(*form.Key) != record.GetString("key") {
		return validationError("key cannot be changed after creation")
	}

	// Type: required on create, validated against the §7 closed set either
	// way. Changing the type does not rewrite stored values (§4.1) — the
	// next save of a value validates against the new type.
	fieldType := record.GetString("type")
	if form.Type != nil {
		fieldType = strings.TrimSpace(*form.Type)
	}
	if !profileFieldTypes[fieldType] {
		return validationError("type must be one of text, textarea, url, image_url, html")
	}
	record.Set("type", fieldType)

	// max_length: default per type (§2.1), hard ceiling per type. An admin
	// may only shrink.
	ceiling := profileFieldTypeCeilings[fieldType]
	maxLength := record.GetInt("max_length")
	if form.MaxLength != nil {
		maxLength = *form.MaxLength
	}
	if maxLength <= 0 {
		maxLength = ceiling
	}
	if maxLength > ceiling {
		return validationError(fmt.Sprintf("max_length for type %q cannot exceed %d", fieldType, ceiling))
	}
	record.Set("max_length", maxLength)

	// Label: required on create (a field nobody can name is invisible
	// everywhere), bilingual {en, ru} or a plain string.
	if len(form.Label) > 0 {
		record.Set("label", json.RawMessage(form.Label))
	}
	if creating && len(decodeBilingualJSON(record.Get("label"))) == 0 {
		return validationError("label is required")
	}
	if len(form.Placeholder) > 0 {
		record.Set("placeholder", json.RawMessage(form.Placeholder))
	}

	// Visibility + roles.
	visibility := record.GetString("visibility")
	if form.Visibility != nil {
		visibility = strings.TrimSpace(*form.Visibility)
	}
	if visibility == "" {
		visibility = "all"
	}
	if !profileFieldVisibilityValues[visibility] {
		return validationError("visibility must be one of all, members, roles")
	}
	record.Set("visibility", visibility)

	visibleRoles := record.GetStringSlice("visible_roles")
	if visibleRoles == nil {
		if raw := decodeBilingualJSON(record.Get("visible_roles")); len(raw) > 0 {
			var decoded []string
			if err := json.Unmarshal(raw, &decoded); err == nil {
				visibleRoles = decoded
			}
		}
	}
	if form.VisibleRoles != nil {
		visibleRoles = *form.VisibleRoles
	}
	seenRoles := map[string]bool{}
	cleanRoles := make([]string, 0, len(visibleRoles))
	for _, roleID := range visibleRoles {
		roleID = strings.TrimSpace(roleID)
		if roleID == "" || seenRoles[roleID] {
			continue
		}
		seenRoles[roleID] = true
		if !knownProfileFieldRole(app, roleID) {
			return validationError(fmt.Sprintf("visible_roles contains unknown role %q", roleID))
		}
		cleanRoles = append(cleanRoles, roleID)
	}
	encodedRoles, err := json.Marshal(cleanRoles)
	if err != nil {
		return validationError("visible_roles is invalid")
	}
	record.Set("visible_roles", json.RawMessage(encodedRoles))

	// Booleans and order: §2.1 defaults on create, sent values on update.
	if creating && record.Get("is_active") == nil {
		record.Set("is_active", true)
	}
	if creating && record.Get("show_in_profile") == nil {
		record.Set("show_in_profile", true)
	}
	if creating && record.Get("owner_can_edit") == nil {
		record.Set("owner_can_edit", true)
	}
	if form.IsActive != nil {
		record.Set("is_active", *form.IsActive)
	}
	if form.ShowInProfile != nil {
		record.Set("show_in_profile", *form.ShowInProfile)
	}
	if form.ShowInPosts != nil {
		record.Set("show_in_posts", *form.ShowInPosts)
	}
	if form.HideLabelInPosts != nil {
		record.Set("hide_label_in_posts", *form.HideLabelInPosts)
	}
	if fieldType != "image_url" {
		record.Set("css_only_in_posts", false)
	} else if form.CSSOnlyInPosts != nil {
		record.Set("css_only_in_posts", *form.CSSOnlyInPosts)
	}
	if form.OwnerCanEdit != nil {
		record.Set("owner_can_edit", *form.OwnerCanEdit)
	}
	if form.SortOrder != nil {
		record.Set("sort_order", *form.SortOrder)
	}
	return nil
}

// countActiveProfileFields counts ACTIVE definitions — the §2.1 cap of 50.
func countActiveProfileFields(app core.App) (int, error) {
	total, err := app.CountRecords(profileFieldDefinitionsCollection,
		dbx.NewExp("is_active = 1"))
	if err != nil {
		return 0, err
	}
	return int(total), nil
}

// ── Admin definition commands (§4.1) ───────────────────────────────────────

// listAdminProfileFieldsHandler serves GET /api/aerun/admin/profile-fields:
// every definition (including inactive ones), each with its filled count.
func listAdminProfileFieldsHandler(e *core.RequestEvent) error {
	defs := loadProfileFieldDefinitions(e.App)
	counts := countProfileFieldValues(e.App)
	items := make([]map[string]any, 0, len(defs))
	for _, def := range defs {
		items = append(items, profileFieldDefinitionDTO(def, counts[def.ID]))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"fields":     items,
		"request_id": requestIDFrom(e),
	})
}

// createAdminProfileFieldHandler serves POST /api/aerun/admin/profile-fields.
func createAdminProfileFieldHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, profileFieldBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileFieldForm(raw)
	if err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		key := ""
		if form.Key != nil {
			key = strings.TrimSpace(*form.Key)
		}
		existing, findErr := txApp.FindFirstRecordByFilter(profileFieldDefinitionsCollection,
			"key = {:key}", dbx.Params{"key": key})
		if findErr == nil && existing != nil {
			return 0, nil, conflictError(fmt.Sprintf("a profile field with key %q already exists", key))
		}
		// The 50-active cap (§2.1) applies to the RESULTING state: a field
		// created inactive does not consume a slot.
		wantsActive := form.IsActive == nil || *form.IsActive
		if wantsActive {
			active, countErr := countActiveProfileFields(txApp)
			if countErr != nil {
				return 0, nil, internalError("failed to count profile fields", countErr)
			}
			if active >= maxActiveProfileFields {
				return 0, nil, conflictError(fmt.Sprintf("the limit of %d active profile fields is reached", maxActiveProfileFields))
			}
		}

		collection, err := txApp.FindCollectionByNameOrId(profileFieldDefinitionsCollection)
		if err != nil {
			return 0, nil, internalError("profile field definitions collection unavailable", err)
		}
		record := core.NewRecord(collection)
		if err := applyProfileFieldForm(txApp, record, form, true); err != nil {
			return 0, nil, err
		}
		if err := txApp.Save(record); err != nil {
			return 0, nil, internalError("failed to create the profile field", err)
		}
		def := profileFieldDefFromRecord(record)
		return http.StatusCreated, map[string]any{
			"field":      profileFieldDefinitionDTO(def, 0),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateAdminProfileFieldHandler serves
// PATCH /api/aerun/admin/profile-fields/{id}. `key` is immutable (§4.1).
func updateAdminProfileFieldHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	fieldID := strings.TrimSpace(e.Request.PathValue("id"))
	raw, err := readBodyLimited(e, profileFieldBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileFieldForm(raw)
	if err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		record, err := txApp.FindRecordById(profileFieldDefinitionsCollection, fieldID)
		if err != nil || record == nil {
			return 0, nil, notFoundError("profile field not found")
		}
		// Activating a parked field consumes a slot in the 50-active cap.
		if form.IsActive != nil && *form.IsActive && !record.GetBool("is_active") {
			active, countErr := countActiveProfileFields(txApp)
			if countErr != nil {
				return 0, nil, internalError("failed to count profile fields", countErr)
			}
			if active >= maxActiveProfileFields {
				return 0, nil, conflictError(fmt.Sprintf("the limit of %d active profile fields is reached", maxActiveProfileFields))
			}
		}
		if err := applyProfileFieldForm(txApp, record, form, false); err != nil {
			return 0, nil, err
		}
		if err := txApp.Save(record); err != nil {
			return 0, nil, internalError("failed to update the profile field", err)
		}
		def := profileFieldDefFromRecord(record)
		counts := countProfileFieldValues(txApp)
		return http.StatusOK, map[string]any{
			"field":      profileFieldDefinitionDTO(def, counts[def.ID]),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// deleteAdminProfileFieldHandler serves
// DELETE /api/aerun/admin/profile-fields/{id}. A definition that still
// holds values cannot be deleted (§4.1): the admin deactivates it first,
// and the values are preserved for a possible reactivation.
func deleteAdminProfileFieldHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	fieldID := strings.TrimSpace(e.Request.PathValue("id"))

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		record, err := txApp.FindRecordById(profileFieldDefinitionsCollection, fieldID)
		if err != nil || record == nil {
			return 0, nil, notFoundError("profile field not found")
		}
		filled, err := txApp.CountRecords(profileFieldValuesCollection,
			dbx.HashExp{"field_id": fieldID})
		if err != nil {
			return 0, nil, internalError("failed to count profile field values", err)
		}
		if filled > 0 {
			return 0, nil, conflictError("this profile field still holds values; deactivate it instead of deleting")
		}
		if err := txApp.Delete(record); err != nil {
			return 0, nil, internalError("failed to delete the profile field", err)
		}
		return http.StatusOK, map[string]any{
			"deleted":    true,
			"id":         fieldID,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ── Value commands (§4.1, §3.3) ────────────────────────────────────────────

// profileFieldValuesForm is the values payload: a map from field KEY (the
// stable slug themes use, never the PocketBase id) to the raw value. An
// empty string clears the value.
type profileFieldValuesForm struct {
	Values map[string]string `json:"values"`
}

func decodeProfileFieldValuesForm(raw []byte) (profileFieldValuesForm, error) {
	var form profileFieldValuesForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return form, validationError("invalid JSON body")
	}
	if form.Values == nil {
		return form, validationError("values is required")
	}
	return form, nil
}

// editableFieldDTO is the form-projection half of §3.3: what the editor may
// prefill for one field, and whether it may save it. `hidden_reason` names
// why a field the actor can see in the staff context is not editable by
// them, so the form can say so instead of silently disabling the control.
func editableProfileFieldDTO(def profileFieldDef, value string, canEdit bool, hiddenReason string) map[string]any {
	var label, placeholder any
	if len(def.Label) > 0 {
		label = json.RawMessage(def.Label)
	}
	if len(def.Placeholder) > 0 {
		placeholder = json.RawMessage(def.Placeholder)
	}
	visibility := def.Visibility
	if visibility == "" {
		visibility = "all"
	}
	return map[string]any{
		"key":            def.Key,
		"label":          label,
		"type":           def.Type,
		"max_length":     def.MaxLength,
		"placeholder":    placeholder,
		"value":          value,
		"can_edit":       canEdit,
		"hidden_reason":  hiddenReason,
		"visibility":     visibility,
		"visible_roles":  def.VisibleRoles,
		"owner_can_edit": def.OwnerCanEdit,
	}
}

// applyProfileFieldValue writes one value row (or deletes it on clear)
// inside the command transaction. The unique (user_id, field_id) index
// makes the find-then-write race-safe: a concurrent loser gets the index
// violation and its whole transaction rolls back (§4.1 idempotency).
func applyProfileFieldValue(txApp core.App, userID string, def profileFieldDef, value string) (string, error) {
	value = strings.TrimSpace(value)
	if err := validateProfileFieldValue(def, value); err != nil {
		return "", err
	}
	var existing *core.Record
	if record, err := txApp.FindFirstRecordByFilter(profileFieldValuesCollection,
		"user_id = {:uid} && field_id = {:fid}",
		dbx.Params{"uid": userID, "fid": def.ID}); err == nil {
		existing = record
	}
	if value == "" {
		if existing != nil {
			if err := txApp.Delete(existing); err != nil {
				return "", internalError("failed to clear the profile field value", err)
			}
		}
		return "", nil
	}
	if existing == nil {
		collection, err := txApp.FindCollectionByNameOrId(profileFieldValuesCollection)
		if err != nil {
			return "", internalError("profile field values collection unavailable", err)
		}
		existing = core.NewRecord(collection)
		existing.Set("user_id", userID)
		existing.Set("field_id", def.ID)
	}
	existing.Set("value", value)
	if err := txApp.Save(existing); err != nil {
		return "", internalError("failed to save the profile field value", err)
	}
	return value, nil
}

// updateMyProfileFieldsHandler serves PATCH /api/aerun/me/profile-fields:
// the owner's own values. The allowlist is per-field (§3.3): a key the
// owner may not edit — invisible to them, `owner_can_edit = false`, or
// inactive — is a 400 validation, never a silent skip, so a stale form
// learns exactly which field it tried to write. Unknown keys are likewise
// 400 (§12). Own edits are not audited, like bio edits.
func updateMyProfileFieldsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required for this action")
	}
	if e.Auth.Collection().Name != usersCollectionName {
		return forbiddenError("this endpoint serves forum accounts only")
	}
	acc := AccessFrom(e)
	if acc.Status == auth.StatusBanned {
		return forbiddenError("banned accounts cannot edit their profile fields")
	}
	if !auth.Has(acc.Permissions, auth.PermEditSelfProfile) {
		return forbiddenError("you are not allowed to edit your profile")
	}

	raw, err := readBodyLimited(e, profileFieldBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileFieldValuesForm(raw)
	if err != nil {
		return err
	}

	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	reader := readerFromAuth(e.Auth)
	// A staffer editing their OWN profile keeps staff authority over
	// staff-filled metadata (owner_can_edit=false, role-gated visibility):
	// the same fields they see and save on foreign accounts must not vanish
	// on their own (owner report 2026-12-30, "Bugs found"). Plain owners
	// keep the allowlist below unchanged.
	staffOwner := auth.Has(acc.Permissions, auth.PermEditOthersProfile)

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		defs := loadProfileFieldDefinitions(txApp)
		byKey := make(map[string]profileFieldDef, len(defs))
		for _, def := range defs {
			byKey[def.Key] = def
		}
		current := profileFieldValuesForUser(txApp, e.Auth.Id, defs)
		keys := make([]string, 0, len(form.Values))
		for key := range form.Values {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		saved := make(map[string]string, len(keys))
		for _, key := range keys {
			def, ok := byKey[key]
			if !ok {
				return 0, nil, validationError(fmt.Sprintf("unknown profile field %q", key))
			}
			if !def.IsActive {
				return 0, nil, validationError(fmt.Sprintf("profile field %q is not active", key))
			}
			if !staffOwner && !def.canView(reader) {
				return 0, nil, validationError(fmt.Sprintf("you cannot edit profile field %q", key))
			}
			if !staffOwner && !def.OwnerCanEdit {
				return 0, nil, validationError(fmt.Sprintf("profile field %q cannot be edited by its owner", key))
			}
			stored, err := applyProfileFieldValue(txApp, e.Auth.Id, def, form.Values[key])
			if err != nil {
				return 0, nil, err
			}
			saved[key] = stored
			// Staff-authority writes audit like the foreign-account path;
			// ordinary own edits stay unaudited.
			if staffOwner && (!def.OwnerCanEdit || !def.canView(reader)) && stored != current[def.ID] {
				_ = recordAuditLog(txApp, "profile_field_edit", e.Auth.Id, map[string]any{
					"target_id":      e.Auth.Id,
					"field_key":      def.Key,
					"old_value":      current[def.ID],
					"new_value":      stored,
					"visibility":     def.Visibility,
					"visible_roles":  def.VisibleRoles,
					"owner_can_edit": def.OwnerCanEdit,
				})
			}
		}
		return http.StatusOK, map[string]any{
			"values":     saved,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// updateUserProfileFieldsHandler serves
// PATCH /api/aerun/users/{id}/profile-fields: a staffer editing ANOTHER
// account's values. The gate is the same one the biographical block uses
// (§3.1): `edit_others_profile`, plus the shared staff rank matrix — a
// staffer may not aim authority upward (checkStaffRank, the rule nickname
// and profile edits already follow). Every CHANGED value is audited with
// old/new (§3.3); unchanged submissions write no row and no audit noise.
func updateUserProfileFieldsHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	targetID := strings.TrimSpace(e.Request.PathValue("id"))
	acc := AccessFrom(e)
	if !auth.Has(acc.Permissions, auth.PermEditOthersProfile) {
		return forbiddenError("you are not allowed to edit other members' profile fields")
	}

	raw, err := readBodyLimited(e, profileFieldBodyBytes)
	if err != nil {
		return err
	}
	form, err := decodeProfileFieldValuesForm(raw)
	if err != nil {
		return err
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		target, err := txApp.FindRecordById(usersCollectionName, targetID)
		if err != nil || target == nil {
			return 0, nil, notFoundError("user not found")
		}
		if isUserDeleted(target) {
			return 0, nil, forbiddenError("a deleted account has no editable profile fields")
		}
		if err := checkStaffRank(txApp, acc.Role, auth.Role(target.GetString("role")), staffRankMessages{
			targetAbove: "you cannot edit the profile fields of a higher-ranked account",
			notLower:    "you can only edit the profile fields of a strictly lower-ranked account",
			notStaff:    "you are not allowed to edit other members' profile fields",
		}); err != nil {
			return 0, nil, err
		}

		defs := loadProfileFieldDefinitions(txApp)
		byKey := make(map[string]profileFieldDef, len(defs))
		for _, def := range defs {
			byKey[def.Key] = def
		}
		current := profileFieldValuesForUser(txApp, targetID, defs)

		keys := make([]string, 0, len(form.Values))
		for key := range form.Values {
			keys = append(keys, key)
		}
		sort.Strings(keys)

		saved := make(map[string]string, len(keys))
		for _, key := range keys {
			def, ok := byKey[key]
			if !ok {
				return 0, nil, validationError(fmt.Sprintf("unknown profile field %q", key))
			}
			if !def.IsActive {
				return 0, nil, validationError(fmt.Sprintf("profile field %q is not active", key))
			}
			next := strings.TrimSpace(form.Values[key])
			stored, err := applyProfileFieldValue(txApp, targetID, def, next)
			if err != nil {
				return 0, nil, err
			}
			saved[key] = stored
			previous := current[def.ID]
			if stored == previous {
				continue
			}
			_ = recordAuditLog(txApp, "profile_field_edit", e.Auth.Id, map[string]any{
				"target_id":      targetID,
				"field_key":      def.Key,
				"old_value":      previous,
				"new_value":      stored,
				"visibility":     def.Visibility,
				"visible_roles":  def.VisibleRoles,
				"owner_can_edit": def.OwnerCanEdit,
			})
		}
		return http.StatusOK, map[string]any{
			"id":         targetID,
			"values":     saved,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// getUserProfileFieldsHandler serves
// GET /api/aerun/users/{id}/profile-fields?mode=edit — the form projection
// (§3.2 admin exception, §3.3). TWO audiences with opposite rules:
//
//   - STAFF (foreign account): every ACTIVE field with its stored value —
//     this is the admin context, where all values are visible. A field the
//     actor may not save still ships, marked with `can_edit: false` and a
//     `hidden_reason`, so the form can say why instead of silently
//     disabling the control.
//   - OWNER (own account): ONLY the fields the owner may actually edit —
//     visible to them (§3.2) AND `owner_can_edit`. A field the owner must
//     not see is ABSENT from the response entirely (neither definition nor
//     value: §5 "в форме отсутствует вообще"), and so is a visible field
//     the owner may not edit — it still renders on the public card via the
//     profile DTO, never as a disabled control in the owner's form.
//
// The public profile DTO must never carry values the reader may not see,
// so the staff form reads them here, behind the same permission and rank
// gates as the PATCH. Without an actor permission the route refuses.
func getUserProfileFieldsHandler(e *core.RequestEvent) error {
	targetID := strings.TrimSpace(e.Request.PathValue("id"))
	acc := AccessFrom(e)
	target, err := e.App.FindRecordById(usersCollectionName, targetID)
	if err != nil || target == nil {
		return notFoundError("user not found")
	}
	isOwner := e.Auth != nil && e.Auth.Id == targetID
	// Staff editing their own profile: staff projection, not the plain
	// owner allowlist (see updateMyProfileFieldsHandler).
	staffOwner := isOwner && auth.Has(acc.Permissions, auth.PermEditOthersProfile)

	if isOwner {
		if acc.Status == auth.StatusBanned {
			return forbiddenError("banned accounts cannot edit their profile fields")
		}
		if !auth.Has(acc.Permissions, auth.PermEditSelfProfile) {
			return forbiddenError("you are not allowed to edit your profile")
		}
	} else {
		if !auth.Has(acc.Permissions, auth.PermEditOthersProfile) {
			return forbiddenError("you are not allowed to edit other members' profile fields")
		}
		if err := checkStaffRank(e.App, acc.Role, auth.Role(target.GetString("role")), staffRankMessages{
			targetAbove: "you cannot edit the profile fields of a higher-ranked account",
			notLower:    "you can only edit the profile fields of a strictly lower-ranked account",
			notStaff:    "you are not allowed to edit other members' profile fields",
		}); err != nil {
			return err
		}
	}

	defs := loadProfileFieldDefinitions(e.App)
	values := profileFieldValuesForUser(e.App, targetID, defs)
	reader := readerFromAuth(e.Auth)
	items := make([]map[string]any, 0, len(defs))
	for _, def := range defs {
		if !def.IsActive {
			continue
		}
		if isOwner && !staffOwner {
			// The owner's form projection is an ALLOWLIST, not an annotated
			// dump (§3.2/§5): a field the owner cannot see, or may see but
			// not edit, does not exist here at all — no definition, no
			// value, no disabled placeholder carrying the secret along.
			if !def.canView(reader) || !def.OwnerCanEdit {
				continue
			}
			items = append(items, editableProfileFieldDTO(def, values[def.ID], true, ""))
			continue
		}
		value := values[def.ID]
		canEdit := true
		reason := ""
		if isUserDeleted(target) {
			canEdit, reason = false, "deleted"
		}
		items = append(items, editableProfileFieldDTO(def, value, canEdit, reason))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"id":              targetID,
		"editable_fields": items,
		"request_id":      requestIDFrom(e),
	})
}
