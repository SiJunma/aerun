package pocketbase

// Tests for DELETE /api/aerun/me/avatar.
//
// The properties that matter: the stored file is really gone (not just
// unlinked from the record), both columns are empty afterwards, a repeat
// delete is a 200 rather than an error, and the access rule matches the
// upload — guests get 401, banned accounts get 403.

import (
	"encoding/json"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// deleteAvatarOnce performs one authenticated delete against a live test
// server and returns the status code and the raw response body.
func deleteAvatarOnce(t testing.TB, serverURL, token string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequest(http.MethodDelete, serverURL+"/api/aerun/me/avatar", nil)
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

// waitForNoAvatarFiles asserts the record's storage dir holds no stored file,
// retrying briefly: like the replaced-file delete the upload test waits for,
// the removal runs through the field's after-save hook, so the assertion must
// not race it. A missing dir counts as empty; a lingering `<name>.attrs`
// sidecar does not — PocketBase deletes only the named file key, and the
// sidecar is not a stored avatar.
func waitForNoAvatarFiles(t testing.TB, dir string) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		items, err := os.ReadDir(dir)
		if err != nil {
			if os.IsNotExist(err) {
				return
			}
			t.Fatal(err)
		}
		var left []string
		for _, item := range items {
			if item.IsDir() || strings.HasSuffix(item.Name(), ".attrs") {
				continue
			}
			left = append(left, item.Name())
		}
		if len(left) == 0 {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("storage dir %s still holds avatar files", dir)
}

// TestDeleteMyAvatarClearsBothFieldsAndFile pins the whole point of the
// endpoint: after the delete the record holds no file, avatar_url is empty,
// the file is gone from storage, and the deletion is audited.
func TestDeleteMyAvatarClearsBothFieldsAndFile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	firstURL := uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)
	if !strings.HasPrefix(firstURL, "/api/files/") {
		t.Fatalf("upload returned %q", firstURL)
	}

	users, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatal(err)
	}
	storedDir := filepath.Join(app.DataDir(), "storage", users.Id, fixPlayerID)

	status, raw := deleteAvatarOnce(t, server.URL, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("delete returned %d: %s", status, raw)
	}
	var parsed struct {
		AvatarURL string `json:"avatar_url"`
		RequestID string `json:"request_id"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode response %s: %v", raw, err)
	}
	if parsed.AvatarURL != "" {
		t.Errorf("avatar_url = %q, want empty", parsed.AvatarURL)
	}
	if parsed.RequestID == "" {
		t.Error("response carries no request_id")
	}

	after, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	if got := after.GetString(avatarFieldName); got != "" {
		t.Errorf("users.avatar = %q after delete, want empty", got)
	}
	if got := after.GetString(avatarURLFieldName); got != "" {
		t.Errorf("avatar_url = %q after delete, want empty", got)
	}

	waitForNoAvatarFiles(t, storedDir)

	logs, err := app.FindRecordsByFilter(auditLogsCollectionName, "action_type = 'avatar_delete'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 {
		t.Fatalf("want exactly one avatar_delete audit row, got %d", len(logs))
	}
	if got := logs[0].GetString("performer_id"); got != fixPlayerID {
		t.Errorf("audit performer_id = %q, want %q", got, fixPlayerID)
	}
}

// TestDeleteMyAvatarIsIdempotent pins that deleting with nothing stored is a
// 200 with an empty avatar_url, not an error — before any upload and after a
// delete that already cleared the avatar. A double-clicked or retried delete
// must converge.
func TestDeleteMyAvatarIsIdempotent(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	// No avatar stored yet.
	status, raw := deleteAvatarOnce(t, server.URL, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("delete with no avatar returned %d: %s", status, raw)
	}
	if got := responseAvatarURL(t, raw); got != "" {
		t.Errorf("avatar_url = %q, want empty", got)
	}

	// Upload, delete, delete again.
	uploadAvatarOnce(t, server.URL, tokens["player"], uploadPNGBytes)
	status, raw = deleteAvatarOnce(t, server.URL, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("first delete returned %d: %s", status, raw)
	}
	status, raw = deleteAvatarOnce(t, server.URL, tokens["player"])
	if status != http.StatusOK {
		t.Fatalf("repeat delete returned %d: %s", status, raw)
	}
	if got := responseAvatarURL(t, raw); got != "" {
		t.Errorf("avatar_url = %q, want empty", got)
	}

	// The repeat delete wrote no second audit row: there was nothing to delete.
	logs, err := app.FindRecordsByFilter(auditLogsCollectionName, "action_type = 'avatar_delete'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 {
		t.Fatalf("want exactly one avatar_delete audit row, got %d", len(logs))
	}
}

// TestDeleteMyAvatarAccessMatrix pins the access rules: guests cannot delete,
// a banned account is refused even with a valid token, and a pending account
// keeps the legacy self-service right — the same matrix as the upload.
func TestDeleteMyAvatarAccessMatrix(t *testing.T) {
	cases := []struct {
		name        string
		actor       string
		wantStatus  int
		wantContent []string
	}{
		{
			name:        "guest is unauthenticated",
			actor:       "",
			wantStatus:  http.StatusUnauthorized,
			wantContent: []string{"Authentication is required"},
		},
		{
			name:        "banned account is forbidden",
			actor:       "banned",
			wantStatus:  http.StatusForbidden,
			wantContent: []string{"Banned accounts cannot delete their avatar"},
		},
		{
			name:        "pending account keeps self-service",
			actor:       "pending",
			wantStatus:  http.StatusOK,
			wantContent: []string{`"avatar_url":""`},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var scenario tests.ApiScenario
			scenario = tests.ApiScenario{
				Name:            tc.name,
				Method:          http.MethodDelete,
				URL:             "/api/aerun/me/avatar",
				TestAppFactory:  newAerunTestApp,
				ExpectedStatus:  tc.wantStatus,
				ExpectedContent: tc.wantContent,
				BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
					tokens := seedIdentityFixtures(t, app)
					scenario.Headers = authHeader(tokens[tc.actor])
				},
			}
			scenario.Test(t)
		})
	}
}
