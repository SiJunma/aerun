package pocketbase

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"reflect"
	"slices"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Tests for the assigned-designer surface (Theme Sandbox S9, plan §2.4):
// `designs.assigned_user_ids` is the whole right — no permission gates
// it (owner ruling 2026-12-16). An assigned account edits and uploads
// to ONLY the cards listing it; the assignment itself, creation,
// deletion, import/export, default designs and forum assets stay
// manage_designs-only. The public card payload never reveals the
// assigned uids; an authorised caller learns "mine" from
// `assigned_to_me`.

const designerUserID = "fixdesigner0001"

// seedDesignerAccount registers an ordinary active player account —
// assignment on a card, not a role, is what makes it a designer — and
// returns its auth token.
func seedDesignerAccount(t testing.TB, app *tests.TestApp) string {
	t.Helper()
	return createTestUser(t, app, designerUserID, "designer@example.com", "DesignerOne", auth.RolePlayer, auth.StatusActive)
}

// assignDesignTo writes the assignment directly (the admin PATCH path is
// exercised separately in TestDesignDesignerAssignmentGates).
func assignDesignTo(t testing.TB, app *tests.TestApp, designID, userID string) {
	t.Helper()
	rec, err := app.FindRecordById(designsCollectionName, designID)
	if err != nil || rec == nil {
		t.Fatalf("design %s not found: %v", designID, err)
	}
	rec.Set("assigned_user_ids", []string{userID})
	if err := app.Save(rec); err != nil {
		t.Fatalf("assign design %s to %s: %v", designID, userID, err)
	}
}

func idemKey(prefix string, n int) string {
	return "test-idem-" + prefix + "-" + string(rune('a'+n))
}

func patchStatus(t testing.TB, url, token, body, idem string) int {
	t.Helper()
	status, _, _ := categoryCall(t, http.MethodPatch, url, body, token, idem)
	return status
}

func deleteStatus(t testing.TB, url, token, idemKey string) int {
	t.Helper()
	status, _, _ := categoryCall(t, http.MethodDelete, url, "", token, idemKey)
	return status
}

// The poll consumes only four fields. /me may have others, the shared
// examples must not. A missing or null flag is different from false.
type mePollFields struct {
	Permissions []string `json:"permissions"`
	Role        string   `json:"role"`
	Status      string   `json:"status"`
	Assigned    *bool    `json:"has_assigned_designs"`
}

func readMePollFields(t *testing.T, label string, data []byte, example bool) mePollFields {
	t.Helper()
	var fields mePollFields
	if err := json.Unmarshal(data, &fields); err != nil {
		t.Fatalf("%s /me field type: %v", label, err)
	}
	var keys map[string]json.RawMessage
	if err := json.Unmarshal(data, &keys); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"permissions", "role", "status", "has_assigned_designs"} {
		if _, ok := keys[k]; !ok {
			t.Fatalf("%s /me missing %s", label, k)
		}
	}
	if fields.Assigned == nil || fields.Role == "" || fields.Status == "" || fields.Permissions == nil {
		t.Fatalf("%s /me missing or null poll value", label)
	}
	// encoding/json accepts null into a string as its zero value.
	if slices.Contains(fields.Permissions, "") {
		t.Fatalf("%s /me invalid permission", label)
	}
	if example && (len(keys) != 4 || len(fields.Permissions) == 0) {
		t.Fatalf("%s example must have exactly four fields and a non-empty permission sample", label)
	}
	return fields
}

func TestDesignDesignerAssignmentGates(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	designerToken := seedDesignerAccount(t, app)
	if designerRec, err := app.FindRecordById(usersCollectionName, designerUserID); err == nil && designerRec != nil {
		designerRec.Set("avatar_url", "https://example.com/designer.png")
		if err := app.Save(designerRec); err != nil {
			t.Fatalf("set designer avatar: %v", err)
		}
	}
	server := newTestServer(t, app)
	defer server.Close()

	mineID := createTestDesign(t, server.URL, tokens["root"], "DesignerMine")
	theirsID := createTestDesign(t, server.URL, tokens["root"], "DesignerTheirs")
	assignDesignTo(t, app, mineID, designerUserID)

	cases := []struct {
		name       string
		token      string
		id         string
		body       string
		wantStatus int
	}{
		{"anonymous on own card", "", mineID, `{"css":".a{}"}`, http.StatusUnauthorized},
		{"player on assigned card", tokens["player"], mineID, `{"css":".a{}"}`, http.StatusForbidden},
		{"designer on own card with flags", designerToken, mineID, `{"css":".a{}","overwrite_css":true,"is_active":true,"show_in_list":true}`, http.StatusOK},
		{"designer on someone else's card", designerToken, theirsID, `{"css":".a{}"}`, http.StatusForbidden},
		{"designer changes assignment on own card", designerToken, mineID, `{"assigned_user_ids":["userplayer00001"]}`, http.StatusForbidden},
		{"root on own card", tokens["root"], mineID, `{"css":".b{}"}`, http.StatusOK},
		{"root assigns theirs to designer", tokens["root"], theirsID, `{"assigned_user_ids":["fixdesigner0001"]}`, http.StatusOK},
	}
	for i, tc := range cases {
		got := patchStatus(t, server.URL+"/api/aerun/designs/"+tc.id, tc.token, tc.body, idemKey("s9-gates", i))
		if got != tc.wantStatus {
			t.Fatalf("%s: PATCH = %d, want %d", tc.name, got, tc.wantStatus)
		}
	}

	// The list holds several accounts: once root lists the plain player
	// alongside the designer, the player may edit the same card too.
	if got := patchStatus(t, server.URL+"/api/aerun/designs/"+mineID, tokens["root"], `{"assigned_user_ids":["fixdesigner0001","userplayer00001"]}`, "test-idem-s9-multi-assign"); got != http.StatusOK {
		t.Fatalf("root multi-assign = %d, want 200", got)
	}
	if got := patchStatus(t, server.URL+"/api/aerun/designs/"+mineID, tokens["player"], `{"css":".a{}"}`, "test-idem-s9-second-assignee"); got != http.StatusOK {
		t.Fatalf("second assignee PATCH = %d, want 200", got)
	}

	// The designer's own-card PATCH persisted; the caller learns "mine"
	// from assigned_to_me and never sees the assigned uid.
	_, body := getAerunAuthed(t, server.URL+"/api/aerun/designs/"+mineID, designerToken)
	var mine map[string]any
	if err := json.Unmarshal(body, &mine); err != nil {
		t.Fatal(err)
	}
	if mine["css"] != ".b{}" {
		// root overwrote it last in the matrix above; either value proves persistence.
		if mine["css"] != ".a{}" {
			t.Fatalf("own-card PATCH not persisted: %s", body)
		}
	}
	if mine["assigned_to_me"] != true {
		t.Fatalf("designer must see assigned_to_me=true on own card: %s", body)
	}
	if _, leaked := mine["assigned_user_ids"]; leaked {
		t.Fatalf("designer payload must not carry assigned_user_ids: %s", body)
	}
	if _, leaked := mine["assigned_users"]; leaked {
		t.Fatalf("designer payload must not carry assigned_users: %s", body)
	}

	// --- Public payload never reveals the assigned uid -----------------------
	_, pubBody := getAerun(t, server.URL+"/api/aerun/designs/"+mineID)
	var pub map[string]any
	if err := json.Unmarshal(pubBody, &pub); err != nil {
		t.Fatal(err)
	}
	if _, ok := pub["assigned_user_ids"]; ok {
		t.Fatalf("public payload leaked assigned_user_ids: %s", pubBody)
	}
	if _, ok := pub["assigned_users"]; ok {
		t.Fatalf("public payload leaked assigned_users: %s", pubBody)
	}
	if _, ok := pub["assigned_to_me"]; ok {
		t.Fatalf("public payload leaked assigned_to_me: %s", pubBody)
	}
	if bytes.Contains(pubBody, []byte(designerUserID)) {
		t.Fatalf("public payload contains the assigned uid: %s", pubBody)
	}

	// --- Manage holder sees the assignment; designer sees it after assign --
	_, rootBody := getAerunAuthed(t, server.URL+"/api/aerun/designs/"+mineID, tokens["root"])
	var rootCard map[string]any
	if err := json.Unmarshal(rootBody, &rootCard); err != nil {
		t.Fatal(err)
	}
	assignedIDs, _ := rootCard["assigned_user_ids"].([]any)
	if len(assignedIDs) != 2 || assignedIDs[0] != designerUserID {
		t.Fatalf("manage holder must see assigned_user_ids: %s", rootBody)
	}
	// The display twin rides the same response, in assignment order,
	// so the editor chips need no per-account fetch.
	assignedUsers, _ := rootCard["assigned_users"].([]any)
	if len(assignedUsers) != 2 {
		t.Fatalf("manage holder must see assigned_users: %s", rootBody)
	}
	first, _ := assignedUsers[0].(map[string]any)
	second, _ := assignedUsers[1].(map[string]any)
	if first["id"] != designerUserID || first["nickname"] != "DesignerOne" ||
		first["avatar_url"] != "https://example.com/designer.png" {
		t.Fatalf("assigned_users[0] must carry nickname+avatar: %s", rootBody)
	}
	if second["id"] != "userplayer00001" || second["nickname"] != "PlayerOne" {
		t.Fatalf("assigned_users[1] must carry the second assignee: %s", rootBody)
	}
	// The navbar's designer-hub link rides /me: true exactly for an
	// account with an assigned card, false for root (none assigned to
	// them) and for a guest.
	data, err := os.ReadFile("testdata/contracts/me-poll.json")
	if err != nil {
		t.Fatal(err)
	}
	var examples map[string]json.RawMessage
	if err := json.Unmarshal(data, &examples); err != nil || len(examples) != 2 {
		t.Fatalf("expected guest and assigned /me examples: %v", err)
	}
	for _, tc := range []struct {
		name, token, role, example string
		want                       bool
	}{
		{"designer", designerToken, "player", "assigned", true},
		{"second assignee", tokens["player"], "player", "assigned", true},
		{"root", tokens["root"], "root", "", false},
		{"guest", "", "guest", "guest", false},
	} {
		status, meBody := getAerunAuthed(t, server.URL+"/api/aerun/me", tc.token)
		if status != http.StatusOK {
			t.Fatalf("%s /me HTTP %d", tc.name, status)
		}
		me := readMePollFields(t, tc.name, meBody, false)
		if *me.Assigned != tc.want || me.Role != tc.role || me.Status != "active" {
			t.Fatalf("%s /me role=%s status=%s has_assigned_designs=%v", tc.name, me.Role, me.Status, *me.Assigned)
		}
		if tc.example == "" {
			continue
		}
		sample := readMePollFields(t, tc.example, examples[tc.example], true)
		if sample.Role != me.Role || sample.Status != me.Status || *sample.Assigned != *me.Assigned {
			t.Fatalf("%s /me example does not match HTTP response", tc.name)
		}
		for _, permission := range sample.Permissions {
			if !slices.Contains(me.Permissions, permission) {
				t.Fatalf("%s /me missing example permission %q", tc.name, permission)
			}
		}
	}

	_, theirsBody := getAerunAuthed(t, server.URL+"/api/aerun/designs/"+theirsID, designerToken)
	var theirs map[string]any
	if err := json.Unmarshal(theirsBody, &theirs); err != nil {
		t.Fatal(err)
	}
	if theirs["assigned_to_me"] != true {
		t.Fatalf("after admin assignment designer must see assigned_to_me: %s", theirsBody)
	}
}

func TestDesignDesignerForbiddenSurfaces(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	designerToken := seedDesignerAccount(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	mineID := createTestDesign(t, server.URL, tokens["root"], "ForbiddenSurfaces")
	assignDesignTo(t, app, mineID, designerUserID)
	otherID := createTestDesign(t, server.URL, tokens["root"], "ForbiddenOther")

	status, _ := postAerunWithHeaders(t, server.URL+"/api/aerun/designs", `{"name":"Nope"}`, map[string]string{
		"Authorization":   designerToken,
		"Idempotency-Key": "test-idem-s9-create-designer",
	})
	if status != http.StatusForbidden {
		t.Fatalf("designer create = %d, want 403", status)
	}
	if got := deleteStatus(t, server.URL+"/api/aerun/designs/"+mineID, designerToken, "test-idem-s9-delete-designer"); got != http.StatusForbidden {
		t.Fatalf("designer delete own card = %d, want 403", got)
	}
	if got := patchStatus(t, server.URL+"/api/aerun/default-designs/dark", designerToken, `{"name":"X"}`, "test-idem-s9-default-patch"); got != http.StatusForbidden {
		t.Fatalf("designer PATCH default = %d, want 403", got)
	}
	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/default-designs/dark/background/default", designerToken, "bg.png", uploadPNGBytes); st != http.StatusForbidden {
		t.Fatalf("designer default background upload = %d, want 403", st)
	}

	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+mineID+"/background/default", designerToken, "bg.png", uploadPNGBytes); st != http.StatusOK {
		t.Fatalf("designer background upload on own card = %d, want 200", st)
	}
	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+otherID+"/background/default", designerToken, "bg.png", uploadPNGBytes); st != http.StatusForbidden {
		t.Fatalf("designer background upload on foreign card = %d, want 403", st)
	}
	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+mineID+"/favicon", designerToken, "icon.svg", uploadSVGBytes); st != http.StatusOK {
		t.Fatalf("designer favicon upload on own card = %d, want 200", st)
	}
	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+mineID+"/placeholder/guest", designerToken, "ph.png", uploadPNGBytes); st != http.StatusOK {
		t.Fatalf("designer placeholder upload on own card = %d, want 200", st)
	}
	if st, _ := putFaviconMultipart(t, server.URL+"/api/aerun/designs/"+mineID+"/background/default", "", "bg.png", uploadPNGBytes); st != http.StatusUnauthorized {
		t.Fatalf("guest background upload = %d, want 401", st)
	}
}

// The designer hub (/themes, S10) lists "my cards" from the PUBLIC list
// endpoint: an authorised caller's summaries carry assigned_to_me, the
// anonymous payload stays byte-identical (no field at all), and no list
// response ever carries anybody's assigned uid — the hub may filter on
// the boolean, never on data it should not have.
func TestDesignListAssignedToMe(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	designerToken := seedDesignerAccount(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	mineID := createTestDesign(t, server.URL, tokens["root"], "ListMine")
	theirsID := createTestDesign(t, server.URL, tokens["root"], "ListTheirs")
	assignDesignTo(t, app, mineID, designerUserID)

	type listItem struct {
		ID            string   `json:"id"`
		Name          string   `json:"name"`
		AssignedToMe  *bool    `json:"assigned_to_me"`
		AssignedUsers []string `json:"assigned_user_ids"`
	}
	parseList := func(body []byte) map[string]listItem {
		var payload struct {
			Items []listItem `json:"items"`
		}
		if err := json.Unmarshal(body, &payload); err != nil {
			t.Fatalf("list payload: %v (%s)", err, body)
		}
		byID := map[string]listItem{}
		for _, item := range payload.Items {
			byID[item.ID] = item
		}
		return byID
	}

	// Designer: own card true, foreign card false, never a uid.
	_, designerBody := getAerunAuthed(t, server.URL+"/api/aerun/designs", designerToken)
	designerList := parseList(designerBody)
	mine, ok := designerList[mineID]
	if !ok {
		t.Fatalf("designer list is missing the assigned card: %s", designerBody)
	}
	if mine.AssignedToMe == nil || !*mine.AssignedToMe {
		t.Fatalf("designer must see assigned_to_me=true on own card: %+v", mine)
	}
	if mine.AssignedUsers != nil {
		t.Fatalf("list must never carry assigned_user_ids: %s", designerBody)
	}
	theirs, ok := designerList[theirsID]
	if !ok {
		t.Fatalf("designer list is missing the foreign card: %s", designerBody)
	}
	if theirs.AssignedToMe == nil || *theirs.AssignedToMe {
		t.Fatalf("designer must see assigned_to_me=false on a foreign card: %+v", theirs)
	}
	if bytes.Contains(designerBody, []byte(designerUserID)) {
		t.Fatalf("designer list leaked an assigned uid: %s", designerBody)
	}

	// Anonymous: the field is absent entirely (public payload unchanged)
	// and no uid appears anywhere.
	_, pubBody := getAerun(t, server.URL+"/api/aerun/designs")
	pubList := parseList(pubBody)
	if item, ok := pubList[mineID]; !ok || item.AssignedToMe != nil {
		t.Fatalf("anonymous list must not carry assigned_to_me: %+v", item)
	}
	if bytes.Contains(pubBody, []byte("assigned_to_me")) || bytes.Contains(pubBody, []byte(designerUserID)) {
		t.Fatalf("anonymous list leaked assignment data: %s", pubBody)
	}

	// A plain player is authorised but assigned nothing: false everywhere.
	_, playerBody := getAerunAuthed(t, server.URL+"/api/aerun/designs", tokens["player"])
	playerList := parseList(playerBody)
	if item, ok := playerList[mineID]; !ok || item.AssignedToMe == nil || *item.AssignedToMe {
		t.Fatalf("player must see assigned_to_me=false on the designer card: %+v", item)
	}

	// Manage holder: still no uid on the LIST (admins read it from the
	// single GET); assigned_to_me is computed for them too.
	_, rootBody := getAerunAuthed(t, server.URL+"/api/aerun/designs", tokens["root"])
	rootList := parseList(rootBody)
	if item, ok := rootList[mineID]; !ok || item.AssignedUsers != nil {
		t.Fatalf("manage holder's list must not carry assigned_user_ids: %+v", item)
	}
	if item, ok := rootList[mineID]; !ok || item.AssignedToMe == nil || *item.AssignedToMe {
		t.Fatalf("root is not the assignee; assigned_to_me must be false: %+v", item)
	}
	if bytes.Contains(rootBody, []byte("assigned_users")) {
		t.Fatalf("list must never carry assigned_users: %s", rootBody)
	}
}

func TestDesignerPublicationAndBan(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	token := seedDesignerAccount(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()
	mine := createTestDesign(t, ts.URL, tokens["root"], "Published")
	other := createTestDesign(t, ts.URL, tokens["root"], "Shared")
	url := ts.URL + "/api/aerun/designs/"
	assignDesignTo(t, app, mine, designerUserID)
	if got := patchStatus(t, url+mine, token, `{"js":"void 0","header_html":"hello","is_active":true,"show_in_list":true}`, "design-publish"); got != 200 {
		t.Fatal(got)
	}
	entry, err := app.FindFirstRecordByFilter(auditLogsCollectionName, "action_type='design_updated' && performer_id='fixdesigner0001'")
	if err != nil {
		t.Fatal(err)
	}
	details := parseRecordDetails(entry).(map[string]any)
	if details["code_fields"] != "js, header_html" || bytes.Contains([]byte(entry.GetString("details")), []byte("void 0")) {
		t.Errorf("audit should identify the published fields without their contents: %v", details)
	}
	if details["target_id"] != mine || details["assigned_designer"] != true || details["is_active"] != true || details["show_in_list"] != true {
		t.Errorf("publication audit: %v", details)
	}
	for i, path := range []string{designerUserID, "bulk"} {
		for j, id := range []string{mine, other} {
			if got := patchStatus(t, url+id, tokens["root"], `{"assigned_user_ids":["fixdesigner0001","userplayer00001"]}`, idemKey("design-before-ban", 2*i+j)); got != 200 {
				t.Fatal(got)
			}
		}
		setStatus := func(status string) {
			body := `{"status":"` + status + `"}`
			if path == "bulk" {
				body = `{"ids":["fixdesigner0001"],"status":"` + status + `"}`
			}
			if got := patchStatus(t, ts.URL+"/api/aerun/admin/users/"+path, tokens["root"], body, idemKey("design-"+status, i)); got != 200 {
				t.Fatal(got)
			}
		}
		setStatus("banned")
		for _, id := range []string{mine, other} {
			rec, _ := app.FindRecordById(designsCollectionName, id)
			if ids := assignedUserIDs(rec); len(ids) != 1 || ids[0] != fixPlayerID {
				t.Errorf("%s ban left %v", path, ids)
			}
		}
		setStatus("active")
		if hasAssignedDesigns(app, designerUserID) {
			t.Errorf("%s unban restored assignment", path)
		}
	}
	// A stale assignment must not be usable with a still-valid token.
	for i, who := range []string{"designer", "root"} {
		uid, tok := designerUserID, token
		if who == "root" {
			uid, tok = fixRootID, tokens["root"]
		}
		user, _ := app.FindRecordById(usersCollectionName, uid)
		user.Set("status", "banned")
		if err := app.Save(user); err != nil {
			t.Fatal(err)
		}
		assignDesignTo(t, app, mine, uid)
		assignDesignTo(t, app, other, fixPlayerID)
		for j, id := range []string{mine, other} {
			if got := patchStatus(t, url+id, tok, `{"js":"alert(1)"}`, idemKey("denied-design", 2*i+j)); got != 403 {
				t.Errorf("%s PATCH %d = %d", who, j, got)
			}
			for _, suffix := range []string{"/background/default", "/placeholder/guest", "/favicon", "/spinner", "/navbar-logo"} {
				if st, _ := putFaviconMultipart(t, url+id+suffix, tok, "image.png", uploadPNGBytes); st != 403 {
					t.Errorf("%s %d %s = %d", who, j, suffix, st)
				}
			}
		}
	}
}

// Compare the wire projection before JS supplies defaults. Only the detail
// has unrelated fields. The list items and each chip have closed key sets.
func TestDesignAssignmentContract(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	designer := seedDesignerAccount(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	url := server.URL + "/api/aerun/designs"
	const id = "assignment00001"
	type object = map[string]json.RawMessage
	decode := func(data []byte) object {
		t.Helper()
		var out object
		if err := json.Unmarshal(data, &out); err != nil || out == nil {
			t.Fatalf("invalid design object: %v", err)
		}
		return out
	}
	examples := func(name string) object {
		t.Helper()
		data, err := os.ReadFile("testdata/contracts/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		return decode(data)
	}
	list, detail := examples("design-list"), examples("design-detail")
	get := func(path, token string, status int) object {
		t.Helper()
		code, body := getAerunAuthed(t, url+path, token)
		if code != status {
			t.Fatalf("GET /designs%s: %d, want %d", path, code, status)
		}
		return decode(body)
	}
	items := func(data json.RawMessage) []object {
		t.Helper()
		var rows []object
		if err := json.Unmarshal(data, &rows); err != nil || rows == nil {
			t.Fatalf("expected array of objects, got %s", data)
		}
		return rows
	}
	checkList := func(name, token string) {
		t.Helper()
		got := items(get("", token, http.StatusOK)["items"])
		if !reflect.DeepEqual(got, items(decode(list[name])["items"])) {
			t.Fatalf("%s list: %s", name, got)
		}
	}
	checkDetail := func(name, token string) {
		t.Helper()
		got := get("/"+id, token, http.StatusOK)
		want := decode(detail[name])
		for _, key := range []string{"id", "css", "js", "assigned_to_me", "assigned_user_ids", "assigned_users"} {
			actual, expected := got[key], want[key]
			if key == "assigned_users" && expected != nil {
				if !reflect.DeepEqual(items(actual), items(expected)) {
					t.Fatalf("%s chips: %s, want %s", name, actual, expected)
				}
			} else if key == "assigned_user_ids" && expected != nil {
				var ids, wantIDs []string
				if json.Unmarshal(actual, &ids) != nil || json.Unmarshal(expected, &wantIDs) != nil ||
					ids == nil || !slices.Equal(ids, wantIDs) {
					t.Fatalf("%s ids: %s, want %s", name, actual, expected)
				}
			} else if !bytes.Equal(actual, expected) {
				t.Fatalf("%s %s: %s, want %s", name, key, actual, expected)
			}
		}
	}

	checkList("empty", "")
	missing := get("/missingcard0001", "", http.StatusNotFound)
	if string(missing["status"]) != "404" || !bytes.Equal(missing["status"], decode(detail["missing"])["status"]) {
		t.Fatal("missing design must return status 404")
	}
	col, err := app.FindCollectionByNameOrId(designsCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	card := core.NewRecord(col)
	card.Id = id
	card.Set("name", "Assignment")
	card.Set("base_theme", "dark")
	if err := app.Save(card); err != nil {
		t.Fatal(err)
	}
	checkDetail("empty", tokens["root"])
	checkDetail("member", designer)

	user, err := app.FindRecordById(usersCollectionName, designerUserID)
	if err != nil {
		t.Fatal(err)
	}
	user.Set("avatar_url", "https://example.com/designer.png")
	if err := app.Save(user); err != nil {
		t.Fatal(err)
	}
	// Keep the missing account between real ones to expose drops and sorting.
	card.Set("assigned_user_ids", []string{fixPlayerID, "missinguser0001", designerUserID})
	if err := app.Save(card); err != nil {
		t.Fatal(err)
	}
	checkDetail("member", tokens["spectator"])
	for role, token := range map[string]string{"guest": "", "assigned": designer, "manager": tokens["root"]} {
		checkList(role, token)
		checkDetail(role, token)
	}
}
