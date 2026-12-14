package pocketbase

// Tests for PUT /api/aerun/users/{id}/avatar — storing ANOTHER account's
// avatar.
//
// The properties that matter: only a holder of `edit_others_avatars` may
// overwrite somebody else's avatar, the staff rank matrix bounds WHOM the key
// may be aimed at, and the target's status is never checked — a soft-deleted,
// pending or banned target is edited by the same permission and rank checks
// as an active one. A re-upload replaces the previous file instead of
// stacking a second one.

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// uploadUserAvatarRaw performs one staff upload against a live test server
// and returns the status code and the raw response body.
func uploadUserAvatarRaw(t testing.TB, serverURL, targetID, token string, payload []byte) (int, []byte) {
	t.Helper()
	body, contentType := multipartBody(t, avatarFormField, "avatar.png", payload)
	req, err := http.NewRequest(http.MethodPut, serverURL+"/api/aerun/users/"+targetID+"/avatar", body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", contentType)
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

// uploadUserAvatarOnce performs one staff upload that must succeed and
// returns the new avatar_url.
func uploadUserAvatarOnce(t testing.TB, serverURL, targetID, token string, payload []byte) string {
	t.Helper()
	status, raw := uploadUserAvatarRaw(t, serverURL, targetID, token, payload)
	if status != http.StatusOK {
		t.Fatalf("staff upload returned %d: %s", status, raw)
	}
	return responseAvatarURL(t, raw)
}

// countAvatarFiles counts stored files in a record's storage dir, ignoring a
// lingering `<name>.attrs` sidecar the same way waitForNoAvatarFiles does.
func countAvatarFiles(t testing.TB, dir string) int {
	t.Helper()
	items, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0
		}
		t.Fatal(err)
	}
	n := 0
	for _, item := range items {
		if item.IsDir() || strings.HasSuffix(item.Name(), ".attrs") {
			continue
		}
		n++
	}
	return n
}

// TestUploadUserAvatarByStaffStoresFile pins the whole point of the endpoint:
// root stores the player's avatar — the record holds a file and an
// /api/files reference, and the file is really on disk.
func TestUploadUserAvatarByStaffStoresFile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	url := uploadUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"], uploadPNGBytes)
	if !strings.HasPrefix(url, "/api/files/") {
		t.Fatalf("upload returned %q", url)
	}

	file, storedURL := avatarFieldsOf(t, app, fixPlayerID)
	if file == "" {
		t.Error("users.avatar is empty after staff upload, want a stored file")
	}
	if storedURL != url {
		t.Errorf("avatar_url = %q, want the returned %q", storedURL, url)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if n := countAvatarFiles(t, filepath.Join(app.DataDir(), "storage", users.Id, fixPlayerID)); n != 1 {
		t.Errorf("storage dir holds %d avatar files, want 1", n)
	}
}

// TestUploadUserAvatarReplacesPreviousFile pins that a second staff upload
// replaces the first file instead of stacking a second one, and the record
// points at the new reference.
func TestUploadUserAvatarReplacesPreviousFile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	firstURL := uploadUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"], uploadPNGBytes)
	secondURL := uploadUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"], uploadPNGBytes)
	if secondURL == firstURL {
		t.Errorf("second upload returned the same avatar_url %q, want a new stored file", secondURL)
	}
	if _, storedURL := avatarFieldsOf(t, app, fixPlayerID); storedURL != secondURL {
		t.Errorf("avatar_url = %q, want the latest %q", storedURL, secondURL)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	if n := countAvatarFiles(t, filepath.Join(app.DataDir(), "storage", users.Id, fixPlayerID)); n != 1 {
		t.Errorf("storage dir holds %d avatar files after re-upload, want 1", n)
	}
}

// TestUploadUserAvatarAccessMatrix pins the access rules: guests get 401, and
// every authenticated account without `edit_others_avatars` — an ordinary
// player, a moderator, a banned account — gets 403 with the target's avatar
// untouched.
func TestUploadUserAvatarAccessMatrix(t *testing.T) {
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

			before := uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)

			status, _ := uploadUserAvatarRaw(t, server.URL, fixPlayerID, tokens[tc.actor], uploadPNGBytes)
			if status != tc.wantStatus {
				t.Fatalf("upload returned %d, want %d", status, tc.wantStatus)
			}
			if tc.wantStatus == http.StatusForbidden {
				if _, after := avatarFieldsOf(t, app, fixPlayerID); after != before {
					t.Errorf("avatar_url changed to %q after a refused upload, want %q", after, before)
				}
			}
		})
	}
}

// TestUploadUserAvatarNotFound pins that a missing user answers 404. A
// soft-deleted user is NOT a 404: the target's status is never checked, so
// it is edited like an active one (see
// TestUploadUserAvatarSoftDeletedTargetIsEditable).
func TestUploadUserAvatarNotFound(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, _ := uploadUserAvatarRaw(t, server.URL, "does-not-exist", tokens["root"], uploadPNGBytes)
	if status != http.StatusNotFound {
		t.Fatalf("upload to a missing user returned %d, want 404", status)
	}
}

// TestUploadUserAvatarSoftDeletedTargetIsEditable pins that the target's
// status does not gate the staff upload: root overwrites a soft-deleted
// player's avatar exactly like an active one — 200 with a new /api/files/
// reference — while an actor without `edit_others_avatars` still gets 403
// and the avatar stays untouched.
func TestUploadUserAvatarSoftDeletedTargetIsEditable(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	before := uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)
	softDeleteUserDirectly(t, app, fixPlayerID)

	// No others key, soft-deleted target or not: 403, avatar untouched.
	status, _ := uploadUserAvatarRaw(t, server.URL, fixPlayerID, tokens["player"], uploadPNGBytes)
	if status != http.StatusForbidden {
		t.Fatalf("upload to a soft-deleted user without the right returned %d, want 403", status)
	}
	if _, after := avatarFieldsOf(t, app, fixPlayerID); after != before {
		t.Errorf("avatar_url changed to %q after a refused upload, want %q", after, before)
	}

	// With the right: 200, a new stored file and reference.
	url := uploadUserAvatarOnce(t, server.URL, fixPlayerID, tokens["root"], uploadPNGBytes)
	if !strings.HasPrefix(url, "/api/files/") {
		t.Fatalf("upload returned %q", url)
	}
	if url == before {
		t.Errorf("upload returned the same avatar_url %q, want a new stored file", url)
	}
	if _, storedURL := avatarFieldsOf(t, app, fixPlayerID); storedURL != url {
		t.Errorf("avatar_url = %q, want the returned %q", storedURL, url)
	}
}

// TestUploadUserAvatarRefusesSelfTargetAndHigherRank pins the two guards the
// staff path adds on top of the permission: your own avatar belongs on
// /me/avatar, and the rank matrix bounds whom the key may be aimed at — an
// admin may not overwrite the chief admin's avatar, while root may overwrite
// an admin's.
func TestUploadUserAvatarRefusesSelfTargetAndHigherRank(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	server := newTestServer(t, app)
	defer server.Close()

	// Root's own avatar cannot go through the staff path.
	before := uploadAvatarOnce(t, server.URL, tokens["root"], uploadPNGBytes)
	status, _ := uploadUserAvatarRaw(t, server.URL, fixRootID, tokens["root"], uploadPNGBytes)
	if status != http.StatusForbidden {
		t.Fatalf("self-target upload returned %d, want 403", status)
	}
	if _, after := avatarFieldsOf(t, app, fixRootID); after != before {
		t.Errorf("avatar_url changed to %q after a refused upload, want %q", after, before)
	}

	// An admin may not reach up to root.
	status, _ = uploadUserAvatarRaw(t, server.URL, fixRootID, adminToken, uploadPNGBytes)
	if status != http.StatusForbidden {
		t.Fatalf("admin uploading to root returned %d, want 403", status)
	}
	if _, after := avatarFieldsOf(t, app, fixRootID); after != before {
		t.Errorf("avatar_url changed to %q after a refused upload, want %q", after, before)
	}

	// Root may reach down to an admin.
	status, raw := uploadUserAvatarRaw(t, server.URL, fixAdminID, tokens["root"], uploadPNGBytes)
	if status != http.StatusOK {
		t.Fatalf("root uploading to admin returned %d: %s, want 200", status, raw)
	}
	var parsed struct {
		ID        string `json:"id"`
		AvatarURL string `json:"avatar_url"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode response %s: %v", raw, err)
	}
	if parsed.ID != fixAdminID {
		t.Errorf("id = %q, want %q", parsed.ID, fixAdminID)
	}
	if !strings.HasPrefix(parsed.AvatarURL, "/api/files/") {
		t.Errorf("avatar_url = %q, want an /api/files/ reference", parsed.AvatarURL)
	}
}
