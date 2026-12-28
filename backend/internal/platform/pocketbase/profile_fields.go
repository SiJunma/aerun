package pocketbase

// Custom profile fields — definitions, visibility and the read projections
// (CONCEPT_CUSTOM_PROFILE_FIELDS.md §2–§4).
//
// Two collections, both command-owned (rules nil, migration 1798800000):
//
//   - `profile_field_definitions` — one row per admin-defined field. The
//     human-readable `key` is the stable theme contract (`pf-<key>` class,
//     `data-profile-field="<key>"` attribute); PocketBase's own id is an
//     implementation detail the theme never sees.
//   - `profile_field_values` — one row per (account, field) value. An empty
//     value is the absence of a row, never an empty string.
//
// VISIBILITY IS DECIDED HERE, ON THE SERVER, PER READER (§3.2). The owner is
// NOT an exception: a field an admin set up as a staff-only note stays
// invisible to its owner everywhere on public surfaces — profile and posts
// alike. The only place all values are visible is the admin context (the
// definitions list, and the staff edit form over a foreign profile, gated
// by `edit_others_profile`). UI code renders what the server sent and
// nothing else.
//
// The effective role is `users.role` (ADR-2, see category_access.go):
// `custom_role_id` is the registry row behind a derived role and is
// deliberately NOT consulted for membership tests anywhere in this
// codebase, and field visibility is no exception.
//
// Relations are plain text ids, like the rest of the schema (see
// 1766100000): the command layer resolves existence and ownership, and a
// soft-deleted account keeps its rows for the baked views.

import (
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const (
	profileFieldDefinitionsCollection = "profile_field_definitions"
	profileFieldValuesCollection      = "profile_field_values"

	// profileFieldBodyBytes caps every profile-fields command body. The
	// values command carries at most 50 fields of at most 16384 runes, so
	// 1 MiB is generous headroom over the worst legal payload while still
	// bounding a hostile one.
	profileFieldBodyBytes = 1024 * 1024

	// maxActiveProfileFields bounds the number of ACTIVE definitions — the
	// payload and render cost control from §2.1. Deactivated fields do not
	// count: an admin may park any number of them.
	maxActiveProfileFields = 50
)

// profileFieldKeyPattern is the slug grammar for a field key (§1): lowercase
// ASCII, digits and underscores, 1–64 characters. The same grammar is what
// makes `pf-<key>` a safe CSS class and `data-profile-field` a safe
// attribute value, so nothing downstream needs escaping rules of its own.
var profileFieldKeyPattern = regexp.MustCompile(`^[a-z0-9_]{1,64}$`)

// profileFieldTypes is the render contract of §7. A type outside this list
// is refused at write time, so a stored definition can never name a render
// the frontend does not have.
var profileFieldTypes = map[string]bool{
	"text":      true,
	"textarea":  true,
	"url":       true,
	"image_url": true,
	"html":      true,
}

// profileFieldTypeCeilings is the hard per-type length ceiling (§2.1): an
// admin may only shrink `max_length` below it, never raise it. The `html`
// ceiling mirrors the `value` column Max in the migration.
var profileFieldTypeCeilings = map[string]int{
	"text":      256,
	"textarea":  4096,
	"url":       512,
	"image_url": 512,
	"html":      16384,
}

// profileFieldVisibilityValues is the §3.2 closed set.
var profileFieldVisibilityValues = map[string]bool{
	"all":     true,
	"members": true,
	"roles":   true,
}

// profileFieldDef is the decoded shape of one definition row. Label and
// placeholder travel as raw JSON so the {en, ru} object (or a plain string,
// which the legacy bilingual readers also accept) round-trips untouched;
// the client resolves the reader's language with the same fallback the
// rest of the forum uses (resolveField).
type profileFieldDef struct {
	ID               string
	Key              string
	Label            json.RawMessage
	Type             string
	MaxLength        int
	Placeholder      json.RawMessage
	SortOrder        int
	IsActive         bool
	ShowInProfile    bool
	ShowInPosts      bool
	HideLabelInPosts bool
	CSSOnlyInPosts   bool
	Visibility       string
	VisibleRoles     []string
	OwnerCanEdit     bool
}

// profileFieldReader is the per-request visibility snapshot: who is looking.
// Role is the reader's effective role (`users.role`, or "guest" signed
// out); Authenticated distinguishes a signed-in low-role reader from a
// guest, which `members` visibility needs. It is computed once per request
// and threaded through the projections, so a page of posts never re-derives
// it per author.
type profileFieldReader struct {
	EconomyStaff  bool
	Authenticated bool
	Role          string
	// UserID is the caller's account id ("" for a guest). Profile-field
	// visibility deliberately never consults it; the ECONOMY post-card
	// projection does (the owner arm of balance visibility, §3) — the
	// field rides here because every post-surface reader is built once
	// and shared by both projections.
	UserID string
}

// readerFromAccess builds the snapshot a request's AccessContext implies.
// The caller's account id travels on the side (userID, "" for a guest):
// post-card economy visibility needs the owner arm, profile fields never
// consult it.
func readerFromAccess(acc AccessContext, authenticated bool, userID ...string) profileFieldReader {
	role := string(acc.Role)
	if role == "" {
		role = string(auth.RoleGuest)
	}
	reader := profileFieldReader{Authenticated: authenticated, Role: role, EconomyStaff: isEconomyAdmin(acc)}
	if len(userID) > 0 {
		reader.UserID = userID[0]
	}
	return reader
}

// readerFromAuth builds the snapshot from the caller's auth record (nil for
// a guest). Used where the handler has the record but not yet an
// AccessContext — the value is the same either way, because both resolve
// the role from `users.role` (access.go).
func readerFromAuth(record *core.Record) profileFieldReader {
	if record == nil || record.Collection().Name != usersCollectionName {
		return profileFieldReader{Role: string(auth.RoleGuest)}
	}
	return profileFieldReader{
		Authenticated: true,
		Role:          record.GetString("role"),
		UserID:        record.Id,
	}
}

// canView reports whether this reader may see a value of the field (§3.2).
// The owner is deliberately not consulted: visibility is a property of the
// field and the reader, never of the relationship between them.
func (d profileFieldDef) canView(reader profileFieldReader) bool {
	switch d.Visibility {
	case "members":
		return reader.Authenticated
	case "roles":
		for _, role := range d.VisibleRoles {
			if role == reader.Role && role != "" {
				return true
			}
		}
		return false
	default:
		return d.Visibility == "all"
	}
}

// decodeBilingualJSON normalises a bilingual cell (label / placeholder) into
// the JSON the DTO serves: an object or a plain string passes through, an
// empty cell serves null so the client can fall back to its own label.
func decodeBilingualJSON(raw any) json.RawMessage {
	switch value := raw.(type) {
	case types.JSONRaw:
		if len(value) == 0 {
			return nil
		}
		return json.RawMessage(value)
	case string:
		if strings.TrimSpace(value) == "" {
			return nil
		}
		return json.RawMessage(value)
	case map[string]any:
		encoded, err := json.Marshal(value)
		if err != nil {
			return nil
		}
		return encoded
	default:
		return nil
	}
}

func profileFieldDefFromRecord(record *core.Record) profileFieldDef {
	def := profileFieldDef{
		ID:               record.Id,
		Key:              record.GetString("key"),
		Label:            decodeBilingualJSON(record.Get("label")),
		Type:             record.GetString("type"),
		MaxLength:        record.GetInt("max_length"),
		Placeholder:      decodeBilingualJSON(record.Get("placeholder")),
		SortOrder:        record.GetInt("sort_order"),
		IsActive:         record.GetBool("is_active"),
		ShowInProfile:    record.GetBool("show_in_profile"),
		ShowInPosts:      record.GetBool("show_in_posts"),
		HideLabelInPosts: record.GetBool("hide_label_in_posts"),
		CSSOnlyInPosts:   record.GetString("type") == "image_url" && record.GetBool("css_only_in_posts"),
		Visibility:       record.GetString("visibility"),
		OwnerCanEdit:     record.GetBool("owner_can_edit"),
	}
	if roles := record.GetStringSlice("visible_roles"); len(roles) > 0 {
		def.VisibleRoles = roles
	} else if raw := decodeBilingualJSON(record.Get("visible_roles")); len(raw) > 0 {
		// The column is a JSON array; GetStringSlice only understands a
		// multi-value select, so decode the JSON shape explicitly.
		var decoded []string
		if err := json.Unmarshal(raw, &decoded); err == nil {
			def.VisibleRoles = decoded
		}
	}
	if def.VisibleRoles == nil {
		def.VisibleRoles = []string{}
	}
	if def.Visibility == "" {
		def.Visibility = "all"
	}
	return def
}

// loadProfileFieldDefinitions reads every definition, in display order
// (sort_order, then key as a stable tiebreak — two fields at the same order
// must not swap between requests). A missing collection (a database the
// migration has not reached) degrades to "no fields" rather than failing
// every profile read on the page.
func loadProfileFieldDefinitions(app core.App) []profileFieldDef {
	var records []*core.Record
	if err := app.RecordQuery(profileFieldDefinitionsCollection).
		OrderBy("sort_order ASC", "key ASC").
		All(&records); err != nil {
		return nil
	}
	defs := make([]profileFieldDef, 0, len(records))
	for _, record := range records {
		defs = append(defs, profileFieldDefFromRecord(record))
	}
	return defs
}

// loadProfileFieldsForUsers resolves, in ONE query, the stored values of the
// given definitions for the given accounts, keyed by user id then field id.
// The topic page asks for "the values of fields Y for authors Z" once (§5),
// never once per author — the same one-query-per-page rule
// loadAuthorDisplays follows.
func loadProfileFieldsForUsers(app core.App, userIDs []string, defs []profileFieldDef) map[string]map[string]string {
	out := make(map[string]map[string]string)
	if len(userIDs) == 0 || len(defs) == 0 {
		return out
	}
	fieldIDs := make([]any, 0, len(defs))
	for _, def := range defs {
		fieldIDs = append(fieldIDs, def.ID)
	}
	userArgs := make([]any, 0, len(userIDs))
	seen := make(map[string]bool, len(userIDs))
	for _, id := range userIDs {
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		userArgs = append(userArgs, id)
	}
	if len(userArgs) == 0 {
		return out
	}
	var records []*core.Record
	if err := app.RecordQuery(profileFieldValuesCollection).
		AndWhere(dbx.In("user_id", userArgs...)).
		AndWhere(dbx.In("field_id", fieldIDs...)).
		All(&records); err != nil {
		return out
	}
	for _, record := range records {
		userID := record.GetString("user_id")
		if out[userID] == nil {
			out[userID] = make(map[string]string)
		}
		out[userID][record.GetString("field_id")] = record.GetString("value")
	}
	return out
}

// visibleProfileFieldDTOs is the profile-page projection (§4.2): active
// definitions shown in the profile, visible to this reader, carrying a
// non-empty stored value. Deleted accounts never reach here — the caller
// skips them, because a deleted profile is baked counters and a "Deleted"
// badge, not personal facts (§3.2).
func visibleProfileFieldDTOs(defs []profileFieldDef, values map[string]string, reader profileFieldReader) []map[string]any {
	out := []map[string]any{}
	for _, def := range defs {
		if !def.IsActive || !def.ShowInProfile {
			continue
		}
		value, ok := values[def.ID]
		if !ok || value == "" {
			continue
		}
		if !def.canView(reader) {
			continue
		}
		out = append(out, profileFieldDTO(def, value))
	}
	return out
}

// profileFieldDTO is the wire shape every surface shares: the label asks
// the client to resolve the reader's language (fallback en, as everywhere),
// the type drives the renderer, and `value` is the raw text — the client
// sanitises `html` at render, exactly like `[html]` in posts (§7.1).
func profileFieldDTO(def profileFieldDef, value string) map[string]any {
	var label any
	if len(def.Label) > 0 {
		label = json.RawMessage(def.Label)
	}
	return map[string]any{
		"key":                 def.Key,
		"label":               label,
		"type":                def.Type,
		"value":               value,
		"sort_order":          def.SortOrder,
		"hide_label_in_posts": def.HideLabelInPosts,
		"css_only_in_posts":   def.CSSOnlyInPosts,
	}
}

// validateProfileFieldValue checks one submitted value against its
// definition. Length is counted in RUNES — the same unit the profile
// commands use — and `text` is single-line: newlines are rejected rather
// than silently stripped, so a paste cannot change the field's meaning
// without the author seeing it refused.
func validateProfileFieldValue(def profileFieldDef, value string) error {
	if value == "" {
		return nil // a clear, handled by the caller as a delete
	}
	max := def.MaxLength
	if ceiling, ok := profileFieldTypeCeilings[def.Type]; ok && (max <= 0 || max > ceiling) {
		max = ceiling
	}
	if max > 0 && len([]rune(value)) > max {
		return validationError(fmt.Sprintf("value for %q is too long (max %d characters)", def.Key, max))
	}
	switch def.Type {
	case "text":
		if strings.ContainsAny(value, "\r\n") {
			return validationError(fmt.Sprintf("value for %q must be a single line", def.Key))
		}
	case "url", "image_url":
		if err := validateProfileFieldURL(def, value); err != nil {
			return err
		}
	}
	// `textarea` and `html` need no further check: html is sanitised at
	// render (§7.1), and the length cap above is its write-time bound.
	return nil
}

// validateProfileFieldURL refuses anything that is not an absolute http(s)
// URL — `javascript:`, `data:`, scheme-relative and schemeless values all
// fail here, so a stored link can never become an active-scheme href
// (§4.1, §12). The forum's own uploaded files (/api/files/...) are allowed:
// members paste asset URLs from the forum itself into image fields, and
// PocketBase file rules still govern who can read the file. `image_url`
// additionally requires an image extension, mirroring the avatar-by-URL
// rule in applyImageURL.
func validateProfileFieldURL(def profileFieldDef, value string) error {
	parsed, err := url.Parse(value)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return validationError(fmt.Sprintf("value for %q must be an http(s) URL", def.Key))
	}
	if def.Type == "image_url" {
		lower := strings.ToLower(parsed.Path)
		accepted := false
		for _, ext := range avatarURLImageExtensions {
			if strings.HasSuffix(lower, ext) {
				accepted = true
				break
			}
		}
		if !accepted {
			return validationError(fmt.Sprintf("value for %q must end in .png, .jpg, .jpeg, .webp or .gif", def.Key))
		}
	}
	return nil
}

// knownProfileFieldRole reports whether a role id exists in the registry
// (system roles from the compiled matrix, custom roles from the `roles`
// rows). visible_roles entries that do not resolve are refused at write
// time: a mistyped id would otherwise make the field invisible to
// everybody, silently.
func knownProfileFieldRole(app core.App, roleID string) bool {
	if roleID == "" {
		return false
	}
	if _, ok := auth.SpecFor(auth.Role(roleID)); ok {
		return true
	}
	record, err := app.FindFirstRecordByFilter(rolesCollectionName, "role_id = {:rid}", dbx.Params{"rid": roleID})
	return err == nil && record != nil
}

// profileFieldDefinitionDTO is the admin-context shape (§4.1): everything
// the editor needs, including the fields a public reader never sees.
func profileFieldDefinitionDTO(def profileFieldDef, filledCount int) map[string]any {
	var label, placeholder any
	if len(def.Label) > 0 {
		label = json.RawMessage(def.Label)
	}
	if len(def.Placeholder) > 0 {
		placeholder = json.RawMessage(def.Placeholder)
	}
	roles := def.VisibleRoles
	if roles == nil {
		roles = []string{}
	}
	return map[string]any{
		"id":                  def.ID,
		"key":                 def.Key,
		"label":               label,
		"type":                def.Type,
		"max_length":          def.MaxLength,
		"placeholder":         placeholder,
		"sort_order":          def.SortOrder,
		"is_active":           def.IsActive,
		"show_in_profile":     def.ShowInProfile,
		"show_in_posts":       def.ShowInPosts,
		"hide_label_in_posts": def.HideLabelInPosts,
		"css_only_in_posts":   def.CSSOnlyInPosts,
		"visibility":          def.Visibility,
		"visible_roles":       roles,
		"owner_can_edit":      def.OwnerCanEdit,
		"filled_count":        filledCount,
	}
}

// profileFieldValuesForUser returns the stored values of one account keyed
// by field id — the values half of the admin edit form over a foreign
// profile. It reads ALL definitions' values (the staff context sees every
// value, §3.2), and the caller narrows to what the actor may edit.
func profileFieldValuesForUser(app core.App, userID string, defs []profileFieldDef) map[string]string {
	values := loadProfileFieldsForUsers(app, []string{userID}, defs)
	if byUser, ok := values[userID]; ok {
		return byUser
	}
	return map[string]string{}
}

// countProfileFieldValues totals filled values per definition in one GROUP
// BY, for the admin list's counter column (§4.1).
func countProfileFieldValues(app core.App) map[string]int {
	counts := map[string]int{}
	var rows []struct {
		FieldID string `db:"field_id"`
		Total   int    `db:"total"`
	}
	if err := app.RecordQuery(profileFieldValuesCollection).
		Select("field_id", "COUNT(id) AS total").
		GroupBy("field_id").
		All(&rows); err != nil {
		return counts
	}
	for _, row := range rows {
		counts[row.FieldID] = row.Total
	}
	return counts
}

// sortProfileFieldDefsByKey keeps a deterministic order for map-built
// slices (admin responses built from a form decode).
func sortProfileFieldDefsByKey(defs []profileFieldDef) {
	sort.Slice(defs, func(i, j int) bool {
		if defs[i].SortOrder != defs[j].SortOrder {
			return defs[i].SortOrder < defs[j].SortOrder
		}
		return defs[i].Key < defs[j].Key
	})
}
