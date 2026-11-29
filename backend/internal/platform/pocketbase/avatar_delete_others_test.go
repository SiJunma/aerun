package pocketbase

// Tests for DELETE /api/aerun/users/{id}/avatar — removing ANOTHER account's
// avatar — and for the `edit_self_avatar` gate on the self path.
//
// The properties that matter: only a holder of `edit_others_avatars` may
// clear somebody else's avatar, the staff rank matrix bounds WHOM the key may
// be aimed at, and the target's status is never checked — a soft-deleted,
// pending or banned target is edited by the same permission and rank checks
// as an active one. The audit names the actor as performer — only when
// something was actually deleted.

import (
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/tests"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// deleteUserAvatarOnce performs one authenticated staff delete against a live
// test server and returns the status code and the raw response body.
func deleteUserAvatarOnce(t testing.TB, serverURL, targetID, token string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodDelete, serverURL+"/api/aerun/users/"+targetID+"/avatar", nil)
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
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, raw
}

// avatarFieldsOf reads both avatar columns of a users row.
func avatarFieldsOf(t testing.TB, app *tests.TestApp, userID string) (string, string) {
	t.Helper()
	record, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil {
		t.Fatal(err)
	}
	return record.GetString(avatarFieldName), record.GetString(avatarURLFieldName)
}

// assertAvatarStored fails unless the user still holds a stored file and a
// /api/files reference — the "untouched by a refused delete" assertion.
func assertAvatarStored(t testing.TB, app *tests.TestApp, userID string) {
	t.Helper()
	file, url := avatarFieldsOf(t, app, userID)
	if file == "" {
		t.Errorf("users.avatar of %s is empty, want a stored file", userID)
	}
	if !strings.HasPrefix(url, "/api/files/") {
		t.Errorf("avatar_url of %s = %q, want an /api/files/ reference", userID, url)
	}
}

// assertAvatarDeleteAudit pins the audit rows for avatar deletions: how many
// there are, who performed the (single) one, and which target it names.
func assertAvatarDeleteAudit(t testing.TB, app *tests.TestApp, wantCount int, wantPerformer, wantTargetID, wantTargetNickname string) {
	t.Helper()
	logs, err := app.FindRecordsByFilter(auditLogsCollectionName, "action_type = 'avatar_delete'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != wantCount {
		t.Fatalf("want %d avatar_delete audit rows, got %d", wantCount, len(logs))
	}
	if wantCount == 0 {
		return
	}
	if got := logs[0].GetString("performer_id"); got != wantPerformer {
		t.Errorf("audit performer_id = %q, want %q", got, wantPerformer)
	}
	details, ok := parseRecordDetails(logs[0]).(map[string]any)
	if !ok {
		t.Fatalf("audit details are not an object: %#v", parseRecordDetails(logs[0]))
	}
	if details["target_id"] != wantTargetID {
		t.Errorf("audit target_id = %v, want %q", details["target_id"], wantTargetID)
	}
	if wantTargetNickname != "" && details["target_nickname"] != wantTargetNickname {
		t.Errorf("audit target_nickname = %v, want %q", details["target_nickname"], wantTargetNickname)
	}
}

// TestDeleteUserAvatarByStaffClearsBothFieldsAndFile pins the whole point of
// the endpoint: root clears the player's avatar — both columns empty, the
// file gone from storage — and the audit names root as the performer and the
// player as the target.
func TestDeleteUserAvatarByStaffClearsBothFieldsAndFile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	storedDir := filepath.Join(app.DataDir(), "storage", users.Id, fixPlayerID)

	status, raw := deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %s", status, raw)
	}
	var parsed struct {
		ID        string `json:"id"`
		AvatarURL string `json:"avatar_url"`
		RequestID string `json:"request_id"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode response %s: %v", raw, err)
	}
	if parsed.ID != fixPlayerID {
		t.Errorf("id = %q, want %q", parsed.ID, fixPlayerID)
	}
	if parsed.AvatarURL != "" {
		t.Errorf("avatar_url = %q, want empty", parsed.AvatarURL)
	}
	if parsed.RequestID == "" {
		t.Error("response carries no request_id")
	}

	if file, url := avatarFieldsOf(t, app, fixPlayerID); file != "" || url != "" {
		t.Errorf("avatar columns after delete = (%q, %q), want both empty", file, url)
	}

	waitForNoAvatarFiles(t, storedDir)

	assertAvatarDeleteAudit(t, app, 1, fixRootID, fixPlayerID, "PlayerOne")
}

// TestDeleteUserAvatarIsIdempotent pins that deleting with nothing stored is
// a 200, and that a repeat delete after a real one is a 200 that writes no
// second audit row.
func TestDeleteUserAvatarIsIdempotent(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, raw := deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("delete with no avatar returned %d: %s", status, raw)
	}
	if got := responseAvatarURL(t, raw); got != "" {
		t.Errorf("avatar_url = %q, want empty", got)
	}

	uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)
	status, _ = deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("first delete returned %d", status)
	}
	status, raw = deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("repeat delete returned %d: %s", status, raw)
	}
	if got := responseAvatarURL(t, raw); got != "" {
		t.Errorf("avatar_url = %q, want empty", got)
	}

	assertAvatarDeleteAudit(t, app, 1, fixRootID, fixPlayerID, "PlayerOne")
}

// TestDeleteUserAvatarAccessMatrix pins the access rules: guests get 401, and
// every authenticated account without `edit_others_avatars` — an ordinary
// player, a moderator, a banned account — gets 403 with the target's avatar
// untouched.
func TestDeleteUserAvatarAccessMatrix(t *testing.T) {
	cases := []struct {
		name       string
		actor      string
		wantStatus int
	}{
		{name: "guest is unauthenticated", actor: "", wantStatus: http.StatusUnauthorized},
		{name: "player holds no others key", actor: "player", wantStatus: http.StatusForbidden},
		{name: "moderator holds no others key", actor: "moderator", wantStatus: http.StatusForbidden},
		{name: "banned account holds nothing", actor: "banned", wantStatus: http.StatusForbidden},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app := newAerunTestApp(t)
			defer app.Cleanup()

			tokens := seedIdentityFixtures(t, app)
			server := newTestServer(t, app)
			defer server.Close()

			uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)

			status, _ := deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens[tc.actor])
			if status != tc.wantStatus {
				t.Fatalf("delete returned %d, want %d", status, tc.wantStatus)
			}
			if tc.wantStatus == http.StatusForbidden {
				assertAvatarStored(t, app, fixPlayerID)
				assertAvatarDeleteAudit(t, app, 0, "", "", "")
			}
		})
	}
}

// TestDeleteUserAvatarNotFound pins that a missing user answers 404. A
// soft-deleted user is NOT a 404: the target's status is never checked, so
// it is edited like an active one (see
// TestDeleteUserAvatarSoftDeletedTargetIsEditable).
func TestDeleteUserAvatarNotFound(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, _ := deleteUserAvatarOnce(t, server.URL, "does-not-exist", tokens["root"])
	if status != http.StatusNotFound {
		t.Fatalf("delete of a missing user returned %d, want 404", status)
	}
}

// TestDeleteUserAvatarSoftDeletedTargetIsEditable pins that the target's
// status does not gate the staff delete: root clears a soft-deleted
// player's avatar exactly like an active one — 200, both columns empty, one
// audit row — while an actor without `edit_others_avatars` still gets 403
// and the avatar stays untouched.
func TestDeleteUserAvatarSoftDeletedTargetIsEditable(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)
	softDeleteUserDirectly(t, app, fixPlayerID)

	// No others key, soft-deleted target or not: 403, avatar untouched.
	status, _ := deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["player"])
	if status != http.StatusForbidden {
		t.Fatalf("delete of a soft-deleted user without the right returned %d, want 403", status)
	}
	assertAvatarStored(t, app, fixPlayerID)
	assertAvatarDeleteAudit(t, app, 0, "", "", "")

	// With the right: 200, both columns empty, audit names root.
	status, raw := deleteUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("delete of a soft-deleted user returned %d: %s, want 200", status, raw)
	}
	if file, url := avatarFieldsOf(t, app, fixPlayerID); file != "" || url != "" {
		t.Errorf("avatar columns after delete = (%q, %q), want both empty", file, url)
	}
	assertAvatarDeleteAudit(t, app, 1, fixRootID, fixPlayerID, "PlayerOne")
}

// TestDeleteUserAvatarRefusesSelfTargetAndHigherRank pins the two guards the
// staff path adds on top of the permission: your own avatar belongs on
// /me/avatar, and the rank matrix bounds whom the key may be aimed at — an
// admin may not clear the chief admin's avatar, while root may clear an
// admin's.
func TestDeleteUserAvatarRefusesSelfTargetAndHigherRank(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	server := newTestServer(t, app)
	defer server.Close()

	// Root's own avatar cannot go through the staff path.
	uploadAvatarOnce(t, server.URL, tokens["root"], uploadPNGBytes)
	status, _ := deleteUserAvatarOnce(t, server.URL, fixRootID, tokens["root"])
	if status != http.StatusForbidden {
		t.Fatalf("self-target delete returned %d, want 403", status)
	}
	assertAvatarStored(t, app, fixRootID)

	// An admin may not reach up to root.
	status, _ = deleteUserAvatarOnce(t, server.URL, fixRootID, adminToken)
	if status != http.StatusForbidden {
		t.Fatalf("admin deleting root's avatar returned %d, want 403", status)
	}
	assertAvatarStored(t, app, fixRootID)

	// Root may reach down to an admin.
	uploadAvatarOnce(t, server.URL, adminToken, uploadPNGBytes)
	status, _ = deleteUserAvatarOnce(t, server.URL, fixAdminID, tokens["root"])
	if status != http.StatusOK {
		t.Fatalf("root deleting admin's avatar returned %d, want 200", status)
	}
	if file, url := avatarFieldsOf(t, app, fixAdminID); file != "" || url != "" {
		t.Errorf("admin avatar columns after delete = (%q, %q), want both empty", file, url)
	}
}

// TestDeleteMyAvatarRequiresEditSelfAvatar pins the self-path gate: a role
// that never held `edit_self_avatar` — spectator holds only view_forum —
// gets 403, while an ordinary player keeps the self-service right.
func TestDeleteMyAvatarRequiresEditSelfAvatar(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, raw := deleteAvatarOnce(t, server.URL, tokens["spectator"])
	if status != http.StatusForbidden {
		t.Fatalf("spectator self-delete returned %d: %s, want 403", status, raw)
	}
	if !strings.Contains(string(raw), "not allowed to delete your avatar") {
		t.Errorf("spectator refusal %s does not name the missing right", raw)
	}

	status, raw = deleteAvatarOnce(t, server.URL, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("player self-delete returned %d: %s, want 200", status, raw)
	}
}
