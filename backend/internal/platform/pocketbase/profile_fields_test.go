package pocketbase

// Custom profile fields regression tests
// (CONCEPT_CUSTOM_PROFILE_FIELDS.md §12 acceptance).
//
// The point of these tests is the DATABASE and the wire, not the status
// code alone: a 200 with nothing written is exactly the failure class
// profile_commands_test.go guards. Visibility is asserted per reader
// (guest / member / owner-outside-roles), edits are asserted in the
// values collection, staff edits in audit_logs, and the post DTO is
// asserted to carry the field set for the reader who asked.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func profileFieldDefByKey(t *testing.T, app core.App, key string) *core.Record {
	t.Helper()
	record, err := app.FindFirstRecordByFilter(profileFieldDefinitionsCollection,
		"key = {:key}", dbx.Params{"key": key})
	if err != nil || record == nil {
		t.Fatalf("definition %q missing: %v", key, err)
	}
	return record
}

func profileFieldValueOf(t *testing.T, app core.App, userID, fieldID string) string {
	t.Helper()
	record, err := app.FindFirstRecordByFilter(profileFieldValuesCollection,
		"user_id = {:uid} && field_id = {:fid}", dbx.Params{"uid": userID, "fid": fieldID})
	if err != nil || record == nil {
		return ""
	}
	return record.GetString("value")
}

// seedProfileField creates one definition directly in the collection (the
// admin command has its own test) and returns its record id.
func seedProfileField(t *testing.T, app core.App, key, fieldType string, opts map[string]any) string {
	t.Helper()
	collection, err := app.FindCollectionByNameOrId(profileFieldDefinitionsCollection)
	if err != nil {
		t.Fatalf("definitions collection: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set("key", key)
	record.Set("type", fieldType)
	record.Set("label", map[string]any{"en": key, "ru": key})
	record.Set("max_length", profileFieldTypeCeilings[fieldType])
	record.Set("is_active", true)
	record.Set("show_in_profile", true)
	record.Set("show_in_posts", false)
	record.Set("visibility", "all")
	record.Set("visible_roles", []string{})
	record.Set("owner_can_edit", true)
	for name, value := range opts {
		record.Set(name, value)
	}
	if err := app.Save(record); err != nil {
		t.Fatalf("seed definition %q: %v", key, err)
	}
	return record.Id
}

func patchProfileFields(t *testing.T, tsURL, path, token, idemKey, body string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPatch, tsURL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", token)
	req.Header.Set("Content-Type", "application/json")
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var payload map[string]any
	_ = json.NewDecoder(res.Body).Decode(&payload)
	return res.StatusCode, payload
}

func getJSON(t *testing.T, tsURL, path, token string) (int, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(http.MethodGet, tsURL+path, nil)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var payload map[string]any
	_ = json.NewDecoder(res.Body).Decode(&payload)
	return res.StatusCode, payload
}

// TestProfileFieldDefinitionLifecycle: create (key + type + ceiling rules),
// key immutability on PATCH, and the manage_profile_fields gate (§12 first
// bullet, §4.1, §11.4 root-only default).
func TestProfileFieldDefinitionLifecycle(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	tokens["admin"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Player has no manage_profile_fields: the admin list must refuse.
	if status, _ := getJSON(t, ts.URL, "/api/aerun/admin/profile-fields", tokens["player"]); status != http.StatusForbidden {
		t.Fatalf("player listing definitions = %d, want 403", status)
	}

	post := func(path, body, idem string) (int, map[string]any) {
		req, err := http.NewRequest(http.MethodPost, ts.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", tokens["root"])
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", idem)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var payload map[string]any
		_ = json.NewDecoder(res.Body).Decode(&payload)
		return res.StatusCode, payload
	}

	// Root creates a field; the per-type default max_length lands.
	status, payload := post("/api/aerun/admin/profile-fields",
		`{"key":"discord","label":{"en":"Discord","ru":"Discord"},"type":"text"}`, "idem-pf-create-1")
	if status != http.StatusCreated {
		t.Fatalf("root creating field = %d (%v), want 201", status, payload)
	}
	field, _ := payload["field"].(map[string]any)
	if field == nil || field["key"] != "discord" {
		t.Fatalf("created field = %v, want key discord", payload["field"])
	}
	if field["max_length"] != float64(256) {
		t.Fatalf("default max_length = %v, want 256", field["max_length"])
	}
	defID, _ := field["id"].(string)
	if defID == "" {
		t.Fatal("created field has no id")
	}

	if field["css_only_in_posts"] != false {
		t.Fatal("ordinary fields should have an inline row")
	}
	status, payload = post("/api/aerun/admin/profile-fields",
		`{"key":"scene_42","label":{"en":"Scene"},"type":"image_url","show_in_posts":true,"css_only_in_posts":true}`, "idem-pf-image")
	scene, _ := payload["field"].(map[string]any)
	if status != http.StatusCreated || scene["css_only_in_posts"] != true {
		t.Fatalf("CSS-only image creation = %d: %v", status, payload)
	}
	rec, err := app.FindRecordById("profile_field_definitions", scene["id"].(string))
	if err != nil {
		t.Fatal(err)
	}
	dto := profileFieldDTO(profileFieldDefFromRecord(rec), "https://example.org/image.png")
	if dto["css_only_in_posts"] != true || dto["value"] != "https://example.org/image.png" {
		t.Fatalf("CSS-only image lost its value or mode: %v", dto)
	}

	// Duplicate key is a conflict, not a silent overwrite.
	status, _ = post("/api/aerun/admin/profile-fields",
		`{"key":"discord","label":{"en":"Again"},"type":"text"}`, "idem-pf-create-2")
	if status != http.StatusConflict {
		t.Fatalf("duplicate key = %d, want 409", status)
	}

	// A bad key slug is a validation error.
	status, _ = post("/api/aerun/admin/profile-fields",
		`{"key":"Bad Key!","label":{"en":"Bad"},"type":"text"}`, "idem-pf-create-3")
	if status != http.StatusBadRequest {
		t.Fatalf("bad key = %d, want 400", status)
	}

	// max_length above the type ceiling is refused (admin may only shrink).
	status, _ = post("/api/aerun/admin/profile-fields",
		`{"key":"too_long","label":{"en":"Long"},"type":"text","max_length":9999}`, "idem-pf-create-4")
	if status != http.StatusBadRequest {
		t.Fatalf("oversized max_length = %d, want 400", status)
	}

	// key is immutable after creation.
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/admin/profile-fields/"+defID, tokens["root"], "idem-pf-patch-1",
		`{"key":"renamed"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("renaming key = %d, want 400", status)
	}
	if got := profileFieldDefByKey(t, app, "discord").GetString("key"); got != "discord" {
		t.Fatalf("key after rename attempt = %q, want discord", got)
	}

	// Administrators hold manage_profile_fields by default (owner ruling,
	// superseding CONCEPT §11.4's root-only default): the list opens for
	// admin as well as root.
	status, _ = getJSON(t, ts.URL, "/api/aerun/admin/profile-fields", tokens["admin"])
	if status != http.StatusOK {
		t.Fatalf("admin listing definitions = %d, want 200 (holds the right by default)", status)
	}
}

// TestProfileFieldValuesOwnerRules: owner writes own values, unknown keys
// and javascript: URLs are 400, empty clears the row, owner_can_edit=false
// and invisibility refuse the owner (§12 third/fifth bullets).
func TestProfileFieldValuesOwnerRules(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	discordID := seedProfileField(t, app, "discord", "text", nil)
	linkID := seedProfileField(t, app, "homepage", "url", nil)
	lockedID := seedProfileField(t, app, "staff_note", "text", map[string]any{
		"owner_can_edit": false,
		"visibility":     "roles",
		"visible_roles":  []string{"admin", "root"},
	})
	_ = lockedID

	// Happy path + persistence in the DATABASE, not just the response.
	status, payload := patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-1",
		`{"values":{"discord":"arin#4242"}}`)
	if status != http.StatusOK {
		t.Fatalf("owner save = %d (%v), want 200", status, payload)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, discordID); got != "arin#4242" {
		t.Fatalf("stored discord = %q, want arin#4242", got)
	}
	_ = linkID

	// Unknown key → 400 validation (§12).
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-2",
		`{"values":{"nope":"x"}}`)
	if status != http.StatusBadRequest {
		t.Fatalf("unknown key = %d, want 400", status)
	}

	// javascript: URL → 400 (§12).
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-3",
		`{"values":{"homepage":"javascript:alert(1)"}}`)
	if status != http.StatusBadRequest {
		t.Fatalf("javascript: URL = %d, want 400", status)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, linkID); got != "" {
		t.Fatalf("javascript: value stored = %q, want empty", got)
	}

	// A valid https URL lands.
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-4",
		`{"values":{"homepage":"https://example.com/me"}}`)
	if status != http.StatusOK {
		t.Fatalf("https save = %d, want 200", status)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, linkID); got != "https://example.com/me" {
		t.Fatalf("stored homepage = %q, want https://example.com/me", got)
	}

	// owner_can_edit=false + invisible to the owner: the owner gets 400,
	// never a silent write (§3.3, §12).
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-5",
		`{"values":{"staff_note":"mine now"}}`)
	if status != http.StatusBadRequest {
		t.Fatalf("owner writing locked field = %d, want 400", status)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, lockedID); got != "" {
		t.Fatalf("locked field stored = %q, want empty", got)
	}

	// Empty string clears the row (§12).
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-6",
		`{"values":{"discord":""}}`)
	if status != http.StatusOK {
		t.Fatalf("clear save = %d, want 200", status)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, discordID); got != "" {
		t.Fatalf("discord after clear = %q, want empty", got)
	}

	// text is single-line.
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pfv-7",
		"{\"values\":{\"discord\":\"line1\\nline2\"}}")
	if status != http.StatusBadRequest {
		t.Fatalf("multiline text = %d, want 400", status)
	}
}

// customFieldKeysOf extracts the keys of a profile DTO payload's
// custom_fields list (or an empty slice when absent).
func customFieldKeysOf(payload map[string]any) []string {
	raw, _ := payload["custom_fields"].([]any)
	keys := make([]string, 0, len(raw))
	for _, item := range raw {
		if entry, ok := item.(map[string]any); ok {
			if key, ok := entry["key"].(string); ok {
				keys = append(keys, key)
			}
		}
	}
	return keys
}

// TestProfileFieldVisibilityInProfileDTO: guests see only `all`, members
// see `members`, a roles-restricted field is invisible to a member whose
// role is outside the list — INCLUDING the owner (§12 third bullet, §3.2).
func TestProfileFieldVisibilityInProfileDTO(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	pubID := seedProfileField(t, app, "pub_field", "text", nil)
	memID := seedProfileField(t, app, "mem_field", "text", map[string]any{"visibility": "members"})
	roleID := seedProfileField(t, app, "role_field", "text", map[string]any{
		"visibility":    "roles",
		"visible_roles": []string{"admin", "root"},
	})
	hiddenID := seedProfileField(t, app, "posts_only", "text", map[string]any{
		"show_in_profile": false,
		"show_in_posts":   true,
	})
	offID := seedProfileField(t, app, "off_field", "text", map[string]any{"is_active": false})

	seedValue := func(fieldID, userID, value string) {
		t.Helper()
		collection, err := app.FindCollectionByNameOrId(profileFieldValuesCollection)
		if err != nil {
			t.Fatal(err)
		}
		record := core.NewRecord(collection)
		record.Set("user_id", userID)
		record.Set("field_id", fieldID)
		record.Set("value", value)
		if err := app.Save(record); err != nil {
			t.Fatal(err)
		}
	}
	seedValue(pubID, fixPlayerID, "public")
	seedValue(memID, fixPlayerID, "members-only")
	seedValue(roleID, fixPlayerID, "staff-only")
	seedValue(hiddenID, fixPlayerID, "posts-only-value")
	seedValue(offID, fixPlayerID, "inactive-value")

	profilePath := "/api/aerun/users/" + fixPlayerID

	// Guest: only the `all` field, and the key is present at all.
	status, payload := getJSON(t, ts.URL, profilePath, "")
	if status != http.StatusOK {
		t.Fatalf("guest profile = %d, want 200", status)
	}
	keys := customFieldKeysOf(payload)
	if len(keys) != 1 || keys[0] != "pub_field" {
		t.Fatalf("guest custom_fields = %v, want [pub_field]", keys)
	}

	// The owner (player role, outside the roles list) sees pub+mem, NOT
	// their own staff-only field, and never the posts-only or inactive one.
	status, payload = getJSON(t, ts.URL, profilePath, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("owner profile = %d, want 200", status)
	}
	keys = customFieldKeysOf(payload)
	joined := strings.Join(keys, ",")
	if !strings.Contains(joined, "pub_field") || !strings.Contains(joined, "mem_field") {
		t.Fatalf("owner custom_fields = %v, want pub_field+mem_field", keys)
	}
	if strings.Contains(joined, "role_field") {
		t.Fatalf("owner sees own roles-restricted field = %v (owner is NOT an exception)", keys)
	}
	if strings.Contains(joined, "posts_only") || strings.Contains(joined, "off_field") {
		t.Fatalf("owner custom_fields = %v, want no posts_only/off_field", keys)
	}

	// A root reader sees the roles field too (root is in visible_roles,
	// and public surfaces have no admin exception beyond that).
	status, payload = getJSON(t, ts.URL, profilePath, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("root profile = %d, want 200", status)
	}
	keys = customFieldKeysOf(payload)
	if !strings.Contains(strings.Join(keys, ","), "role_field") {
		t.Fatalf("root custom_fields = %v, want role_field included", keys)
	}
}

// TestProfileFieldStaffEditAudited: a staffer with edit_others_profile
// edits another account's value; the change lands in the DB and in
// audit_logs with old/new values (§3.3, §12 fourth bullet). A role
// without the permission is refused.
func TestProfileFieldStaffEditAudited(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	tokens["admin"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	noteID := seedProfileField(t, app, "staff_note", "text", map[string]any{
		"owner_can_edit": false,
		"visibility":     "roles",
		"visible_roles":  []string{"admin", "root"},
	})
	collection, err := app.FindCollectionByNameOrId(profileFieldValuesCollection)
	if err != nil {
		t.Fatal(err)
	}
	seed := core.NewRecord(collection)
	seed.Set("user_id", fixPlayerID)
	seed.Set("field_id", noteID)
	seed.Set("value", "first note")
	if err := app.Save(seed); err != nil {
		t.Fatal(err)
	}

	// Spectator (no edit_others_profile) editing another account → 403.
	status, _ := patchProfileFields(t, ts.URL, "/api/aerun/users/"+fixPlayerID+"/profile-fields", tokens["spectator"], "idem-pfs-1",
		`{"values":{"staff_note":"hijacked"}}`)
	if status != http.StatusForbidden {
		t.Fatalf("spectator editing foreign fields = %d, want 403", status)
	}

	// Admin holds edit_others_profile and outranks the player: the edit
	// lands and is audited.
	status, payload := patchProfileFields(t, ts.URL, "/api/aerun/users/"+fixPlayerID+"/profile-fields", tokens["admin"], "idem-pfs-2",
		`{"values":{"staff_note":"second note"}}`)
	if status != http.StatusOK {
		t.Fatalf("admin editing foreign fields = %d (%v), want 200", status, payload)
	}
	if got := profileFieldValueOf(t, app, fixPlayerID, noteID); got != "second note" {
		t.Fatalf("stored staff_note = %q, want second note", got)
	}

	var audits []*core.Record
	if err := app.RecordQuery("audit_logs").
		AndWhere(dbx.HashExp{"action_type": "profile_field_edit"}).
		All(&audits); err != nil {
		t.Fatalf("audit query: %v", err)
	}
	if len(audits) != 1 {
		t.Fatalf("profile_field_edit audit rows = %d, want 1", len(audits))
	}
	details := audits[0].GetString("details")
	if !strings.Contains(details, "first note") || !strings.Contains(details, "second note") {
		t.Fatalf("audit details = %q, want old and new values", details)
	}
}

// TestProfileFieldInPostDTO: a show_in_posts value rides the author DTO
// as a JSON object keyed by field key (like reputation / posts_count),
// visible per reader; a value changed afterwards shows in OLD posts with
// no resave (§12 seventh bullet).
func TestProfileFieldInPostDTO(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	discordID := seedProfileField(t, app, "discord", "text", map[string]any{
		"show_in_posts":   true,
		"show_in_profile": true,
	})
	seedProfileField(t, app, "profile_only", "text", nil) // show_in_posts=false

	collection, err := app.FindCollectionByNameOrId(profileFieldValuesCollection)
	if err != nil {
		t.Fatal(err)
	}
	setValue := func(userID, value string) {
		t.Helper()
		record := core.NewRecord(collection)
		record.Set("user_id", userID)
		record.Set("field_id", discordID)
		record.Set("value", value)
		if err := app.Save(record); err != nil {
			t.Fatal(err)
		}
	}
	setValue(fixPlayerID, "arin#4242")

	catID := getGeneralCategoryID(t, app)
	body := fmt.Sprintf(`{"category_id":%q,"title":"Field Topic","content":"hello"}`, catID)
	status, _ := doJSON(t, ts.URL, http.MethodPost, "/api/aerun/topics", tokens["player"], "idem-pft-topic-1", body)
	if status != http.StatusCreated {
		t.Fatalf("topic create = %d, want 201", status)
	}
	topic, err := app.FindFirstRecordByFilter(topicsCollectionName, "title = 'Field Topic'")
	if err != nil || topic == nil {
		t.Fatalf("topic lookup: %v", err)
	}

	authorFields := func(payload map[string]any) (map[string]any, bool) {
		posts, _ := payload["items"].([]any)
		if len(posts) == 0 {
			return nil, false
		}
		post, _ := posts[0].(map[string]any)
		author, _ := post["author"].(map[string]any)
		fields, ok := author["custom_fields"].(map[string]any)
		return fields, ok
	}

	// Member reader: the discord field rides the DTO with its type.
	status, payload := getJSON(t, ts.URL, "/api/aerun/topics/"+topic.Id+"/posts", tokens["spectator"])
	if status != http.StatusOK {
		t.Fatalf("posts read = %d, want 200", status)
	}
	fields, ok := authorFields(payload)
	if !ok {
		t.Fatalf("author custom_fields missing in %v", payload["items"])
	}
	entry, ok := fields["discord"].(map[string]any)
	if !ok {
		t.Fatalf("author custom_fields = %v, want discord entry", fields)
	}
	if entry["value"] != "arin#4242" || entry["type"] != "text" {
		t.Fatalf("discord entry = %v, want value arin#4242 type text", entry)
	}
	if _, leaked := fields["profile_only"]; leaked {
		t.Fatalf("profile_only leaked into post DTO: %v", fields)
	}

	// Change the value through the owner command: the OLD post now shows
	// the new value with no resave of the post (§12).
	status, _ = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["player"], "idem-pft-2",
		`{"values":{"discord":"arin#9999"}}`)
	if status != http.StatusOK {
		t.Fatalf("owner value change = %d, want 200", status)
	}
	status, payload = getJSON(t, ts.URL, "/api/aerun/topics/"+topic.Id+"/posts", tokens["spectator"])
	if status != http.StatusOK {
		t.Fatalf("posts re-read = %d, want 200", status)
	}
	fields, _ = authorFields(payload)
	entry, _ = fields["discord"].(map[string]any)
	if entry["value"] != "arin#9999" {
		t.Fatalf("discord after change = %v, want arin#9999 on the old post", entry)
	}
}

// TestProfileFieldPermissionInMatrix: the compiled matrix is the bootstrap
// truth — root and admin hold manage_profile_fields by default (owner ruling,
// superseding CONCEPT §11.4's root-only default), and AllPermissions carries
// the key so the dictionary repair migration can extend roles.
// TestProfileFieldEditProjectionOwnerAllowlist pins the P0 fix: the owner's
// mode=edit projection is an ALLOWLIST. A field whose visibility excludes
// the owner's role must not ship at all (neither definition nor value —
// shipping it disabled with the secret inside is the leak §3.2/§5 forbid),
// and a visible field with owner_can_edit=false must not ship in the
// owner's form either, while still rendering on the public card. The staff
// projection over a foreign account is unchanged: everything ships.
func TestProfileFieldEditProjectionOwnerAllowlist(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	tokens["admin"] = createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	ts := newTestServer(t, app)
	defer ts.Close()

	pubID := seedProfileField(t, app, "pub_edit", "text", nil)
	secretID := seedProfileField(t, app, "staff_secret", "text", map[string]any{
		"visibility":    "roles",
		"visible_roles": []string{"admin", "root"},
	})
	staffFilledID := seedProfileField(t, app, "staff_filled", "text", map[string]any{
		"owner_can_edit": false,
	})
	inactiveID := seedProfileField(t, app, "inactive_field", "text", map[string]any{
		"is_active": false,
	})

	collection, err := app.FindCollectionByNameOrId(profileFieldValuesCollection)
	if err != nil {
		t.Fatal(err)
	}
	setValue := func(fieldID, value string) {
		t.Helper()
		record := core.NewRecord(collection)
		record.Set("user_id", fixPlayerID)
		record.Set("field_id", fieldID)
		record.Set("value", value)
		if err := app.Save(record); err != nil {
			t.Fatal(err)
		}
	}
	setValue(pubID, "public-value")
	setValue(secretID, "s3cr3t-value")
	setValue(staffFilledID, "staff-filled-value")
	setValue(inactiveID, "inactive-value")

	editPath := "/api/aerun/users/" + fixPlayerID + "/profile-fields?mode=edit"

	editableKeys := func(payload map[string]any) ([]string, map[string]map[string]any) {
		t.Helper()
		raw, _ := payload["editable_fields"].([]any)
		keys := make([]string, 0, len(raw))
		byKey := make(map[string]map[string]any, len(raw))
		for _, item := range raw {
			entry, ok := item.(map[string]any)
			if !ok {
				continue
			}
			key, _ := entry["key"].(string)
			keys = append(keys, key)
			byKey[key] = entry
		}
		return keys, byKey
	}

	// OWNER (player, outside the roles list): only pub_edit ships. The
	// secret field is absent ENTIRELY — no entry, and its value nowhere in
	// the payload. The staff-filled (visible, owner_can_edit=false) field
	// is absent from the form projection too.
	status, payload := getJSON(t, ts.URL, editPath, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("owner projection = %d, want 200", status)
	}
	keys, byKey := editableKeys(payload)
	if len(keys) != 1 || keys[0] != "pub_edit" {
		t.Fatalf("owner editable_fields = %v, want [pub_edit] only", keys)
	}
	if byKey["pub_edit"]["value"] != "public-value" {
		t.Fatalf("owner pub_edit value = %v, want public-value", byKey["pub_edit"])
	}
	if _, leaked := byKey["staff_secret"]; leaked {
		t.Fatal("owner projection leaks staff_secret (visibility=roles excludes player)")
	}
	if _, leaked := byKey["staff_filled"]; leaked {
		t.Fatal("owner projection includes staff_filled (owner_can_edit=false must be absent from the form)")
	}
	encoded, _ := json.Marshal(payload)
	if strings.Contains(string(encoded), "s3cr3t-value") {
		t.Fatal("owner projection payload contains the secret value")
	}
	if strings.Contains(string(encoded), "staff-filled-value") {
		t.Fatal("owner projection payload contains the staff-filled value")
	}

	// But the staff-filled field IS visible on the public profile card
	// (owner_can_edit=false hides it from the FORM, not from the card).
	status, payload = getJSON(t, ts.URL, "/api/aerun/users/"+fixPlayerID, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("owner public profile = %d, want 200", status)
	}
	pubKeys := customFieldKeysOf(payload)
	if !strings.Contains(strings.Join(pubKeys, ","), "staff_filled") {
		t.Fatalf("public DTO custom_fields = %v, want staff_filled present", pubKeys)
	}
	if strings.Contains(strings.Join(pubKeys, ","), "staff_secret") {
		t.Fatalf("public DTO custom_fields = %v, want staff_secret absent for the owner", pubKeys)
	}

	// STAFF (admin over the player's account): the admin context still
	// ships everything active, with can_edit flags — unchanged behaviour.
	status, payload = getJSON(t, ts.URL, editPath, tokens["admin"])
	if status != http.StatusOK {
		t.Fatalf("staff projection = %d, want 200", status)
	}
	keys, byKey = editableKeys(payload)
	joined := strings.Join(keys, ",")
	for _, want := range []string{"pub_edit", "staff_secret", "staff_filled"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("staff editable_fields = %v, want %s included", keys, want)
		}
	}
	if byKey["staff_secret"]["value"] != "s3cr3t-value" {
		t.Fatalf("staff staff_secret value = %v, want s3cr3t-value (admin context sees all)", byKey["staff_secret"])
	}
	if strings.Contains(joined, "inactive_field") {
		t.Fatalf("staff editable_fields = %v, want inactive field excluded", keys)
	}

	// STAFF-OWNER (admin over their OWN account): staff-filled metadata
	// must show and save exactly as on a foreign account (2026-12-30
	// "Bugs found" report) — the plain-owner allowlist must not swallow it.
	status, payload = getJSON(t, ts.URL, "/api/aerun/users/"+fixAdminID+"/profile-fields?mode=edit", tokens["admin"])
	if status != http.StatusOK {
		t.Fatalf("staff-owner projection = %d, want 200", status)
	}
	keys, _ = editableKeys(payload)
	joined = strings.Join(keys, ",")
	for _, want := range []string{"pub_edit", "staff_secret", "staff_filled"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("staff-owner editable_fields = %v, want %s included", keys, want)
		}
	}
	status, payload = patchProfileFields(t, ts.URL, "/api/aerun/me/profile-fields", tokens["admin"], "idem-pf-staff-owner",
		`{"values":{"staff_filled":"bugs: 42"}}`)
	if status != http.StatusOK {
		t.Fatalf("staff-owner save = %d (%v), want 200", status, payload)
	}
	if got := profileFieldValueOf(t, app, fixAdminID, staffFilledID); got != "bugs: 42" {
		t.Fatalf("stored staff_filled for admin = %q, want bugs: 42", got)
	}
}

func TestProfileFieldPermissionInMatrix(t *testing.T) {
	found := false
	for _, value := range auth.AllPermissionValues() {
		if value == string(auth.PermManageProfileFields) {
			found = true
		}
	}
	if !found {
		t.Fatal("AllPermissionValues is missing manage_profile_fields")
	}
	rootSpec, ok := auth.SpecFor(auth.RoleRoot)
	if !ok || !auth.Has(rootSpec.Permissions, auth.PermManageProfileFields) {
		t.Fatal("root spec must hold manage_profile_fields")
	}
	adminSpec, ok := auth.SpecFor(auth.RoleAdmin)
	if !ok {
		t.Fatal("admin spec missing")
	}
	if !auth.Has(adminSpec.Permissions, auth.PermManageProfileFields) {
		t.Fatal("admin spec must hold manage_profile_fields by default")
	}
	_ = tests.NewTestApp
}

func TestProfileFieldURLAllowsForumFiles(t *testing.T) {
	def := profileFieldDef{Key: "post_cover", Type: "image_url"}
	for _, value := range []string{
		"https://aerun-world.com/api/files/pbc_921045593/r1u7ul0mprjmzth/asset_qau4le76ok.png",
		"https://example.com/image.png",
	} {
		if err := validateProfileFieldValue(def, value); err != nil {
			t.Fatalf("value %q must be accepted: %v", value, err)
		}
	}
	for _, value := range []string{"javascript:alert(1)", "data:image/png;base64,xx", "//example.com/x.png"} {
		if err := validateProfileFieldValue(def, value); err == nil {
			t.Fatalf("value %q must be refused", value)
		}
	}
}
