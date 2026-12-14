package pocketbase

// profile_commands_test.go pins the save path the legacy profile form never had.
//
// The bug this exists for was invisible from the UI: editing YOUR OWN profile
// merged the values into local React state and never called the server, so a
// changed status line looked saved and vanished on reload. These tests assert
// the value is in the DATABASE afterwards, not merely that the call returned
// 200 — a 200 with nothing written is exactly the failure being fixed.

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func profileField(t *testing.T, app core.App, userID, field string) string {
	t.Helper()
	record, err := app.FindRecordById(usersCollectionName, userID)
	if err != nil || record == nil {
		t.Fatalf("account %s missing: %v", userID, err)
	}
	return record.GetString(field)
}

func TestProfileEditIsPersistedForSelf(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	body := `{"status_line":"Deep in the fog","bio":"long time reader","location":"Mistford","occupation":"Archivist"}`
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("self profile save = %d, want 200", res.StatusCode)
	}

	// The whole point: read the DATABASE, not the response.
	for field, want := range map[string]string{
		"status_line": "Deep in the fog",
		"bio":         "long time reader",
		"location":    "Mistford",
		"occupation":  "Archivist",
	} {
		if got := profileField(t, app, fixPlayerID, field); got != want {
			t.Errorf("%s = %q, want %q — the value did not persist", field, got, want)
		}
	}
}

// TestPendingAccountMayEditOwnProfile: pending is a STATUS, not a lack of
// role — the UI exposes bio/status fields to an unapproved member (the OAuth
// registration flow even saves a profile while pending), so the save must not
// 403. This pins BOTH halves of the earlier bug: the pending allowlist in
// internal/auth/status.go must keep PermEditSelfProfile, and the stored role
// row must carry the key (the repair migration's job on old databases).
func TestPendingAccountMayEditOwnProfile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	body := `{"status_line":"Awaiting approval","bio":"fresh arrival"}`
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
	req.Header.Set("Authorization", tokens["pending"])
	req.Header.Set("Content-Type", "application/json")

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("pending self profile save = %d, want 200 (the allowlist must keep edit_self_profile)", res.StatusCode)
	}

	for field, want := range map[string]string{
		"status_line": "Awaiting approval",
		"bio":         "fresh arrival",
	} {
		if got := profileField(t, app, fixPendingID, field); got != want {
			t.Errorf("%s = %q, want %q — the value did not persist", field, got, want)
		}
	}
}

// TestProfileEditIsPartialNotWholesale: sending one field must not blank the
// others. Every field is a pointer for this reason.
func TestProfileEditIsPartialNotWholesale(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile",
		strings.NewReader(`{"status_line":"only this"}`))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()

	if got := profileField(t, app, fixPlayerID, "status_line"); got != "only this" {
		t.Errorf("status_line = %q", got)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != "" {
		t.Errorf("bio = %q, want it left untouched", got)
	}
}

func TestProfileEditOfAnotherAccountIsRankBounded(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	server := newTestServer(t, app)
	defer server.Close()

	patch := func(actor, target, body, key string) int {
		req, _ := http.NewRequest(http.MethodPatch,
			fmt.Sprintf("%s/api/aerun/users/%s/profile", server.URL, target), strings.NewReader(body))
		req.Header.Set("Authorization", actor)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}

	// WHO may edit another account follows the PROFILE matrix, not the nickname
	// one. `edit_others_profile` is admin-only by default and is deliberately
	// not `edit_others_statuses`: that key names the one-line status under a
	// nickname, and borrowing it made the permission list describe something the
	// code did not do. Moderators edit content (posts, topics, nicknames); these
	// are personal facts.
	//
	// The RANK matrix from renaming still applies on top — see the root case.
	if got := patch(adminToken, fixPlayerID, `{"bio":"moderated"}`, "prof-adm-1"); got != http.StatusOK {
		t.Errorf("admin editing a player's bio = %d, want 200", got)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != "moderated" {
		t.Errorf("admin-edited bio did not persist: %q", got)
	}

	if got := patch(tokens["moderator"], fixPlayerID, `{"bio":"nope"}`, "prof-mod-1"); got != http.StatusForbidden {
		t.Errorf("moderator editing a player's bio = %d, want 403 (no edit_others_profile)", got)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != "moderated" {
		t.Errorf("a refused edit changed the bio: %q", got)
	}

	// An admin may edit a peer, but NOT root — the rank matrix from renaming,
	// reused so staff authority cannot be aimed upward.
	if got := patch(adminToken, fixAdminID, `{"bio":"peer"}`, "prof-adm-2"); got != http.StatusOK {
		t.Errorf("admin editing another admin = %d, want 200", got)
	}
	if got := patch(adminToken, fixRootID, `{"bio":"up"}`, "prof-adm-3"); got != http.StatusForbidden {
		t.Errorf("admin editing root = %d, want 403", got)
	}
	if got := patch(tokens["player"], fixModeratorID, `{"bio":"nope"}`, "prof-plr-1"); got != http.StatusForbidden {
		t.Errorf("player editing a moderator = %d, want 403", got)
	}
}

// TestProfileEditAcceptsRichBio: a bio longer than the old 4096-char cap
// must save. The bio cap is 65536 since migration 1798700000 (parity with
// posts.content) and the command layer dropped "bio" from
// profileFieldLengths — a rich BBCode "About me" of 10000 chars is the
// proof the old cap is gone.
func TestProfileEditAcceptsRichBio(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	bio := strings.Repeat("x", 10000)
	body := fmt.Sprintf(`{"bio":%q}`, bio)
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("a 10000-char bio = %d, want 200 (bio cap is 65536 since migration 1798700000)", res.StatusCode)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != bio {
		t.Errorf("bio length = %d, want 10000 — the value did not persist in full", len([]rune(got)))
	}
}

// TestProfileEditRejectsOverlongFields: the bound is enforced with a readable
// message rather than left to the database constraint. Bio has no practical
// cap now (65536), so the overlong case uses status_line (256) instead.
func TestProfileEditRejectsOverlongFields(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	body := fmt.Sprintf(`{"status_line":%q}`, strings.Repeat("x", 300))
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode == http.StatusOK {
		t.Error("an overlong status_line must be refused, not truncated")
	}
}

func TestProfileEditSavesSelectedCharacter(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	// Picking the mask you post as. The legacy UI saved this through the ADMIN
	// endpoint, which answers 403 for an ordinary member — so the control was
	// broken in the core posting flow. Set and clear both have to work.
	for _, tc := range []struct{ name, value string }{
		{"select a character", "charplayer00001"},
		{"clear the selection", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := fmt.Sprintf(`{"last_selected_character_id":%q}`, tc.value)
			req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
			req.Header.Set("Authorization", tokens["player"])
			req.Header.Set("Content-Type", "application/json")
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != http.StatusOK {
				t.Fatalf("status = %d, want 200", res.StatusCode)
			}
			if got := profileField(t, app, fixPlayerID, "last_selected_character_id"); got != tc.value {
				t.Errorf("last_selected_character_id = %q, want %q", got, tc.value)
			}
		})
	}
}

// TestProfileEditDoesNotWriteNickname: nickname keeps its own audited command
// and its rank matrix, so it must not be reachable through this one.
func TestProfileEditDoesNotWriteNickname(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	before := profileField(t, app, fixPlayerID, "nickname")
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile",
		strings.NewReader(`{"nickname":"Smuggled","bio":"fine"}`))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()

	if after := profileField(t, app, fixPlayerID, "nickname"); after != before {
		t.Errorf("nickname changed from %q to %q through the profile command — it has its own audited path", before, after)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != "fine" {
		t.Errorf("bio = %q, the allowed field should still have saved", got)
	}
}

// TestProfileEditSavesAvatarURLForSelf pins the by-URL avatar's save path:
// a staged remote URL is applied by the profile PATCH on Save, together
// with the other profile fields — it used to be written into the form and
// silently discarded, so the member picked a URL and nothing changed.
func TestProfileEditSavesAvatarURLForSelf(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	body := `{"avatar_url":"https://example.com/avatars/new.png","bio":"with a new picture"}`
	req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
	req.Header.Set("Authorization", tokens["player"])
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("self profile save with avatar_url = %d, want 200", res.StatusCode)
	}
	if got := profileField(t, app, fixPlayerID, "avatar_url"); got != "https://example.com/avatars/new.png" {
		t.Errorf("avatar_url = %q, want the staged remote URL — the value did not persist", got)
	}
	if got := profileField(t, app, fixPlayerID, "bio"); got != "with a new picture" {
		t.Errorf("bio = %q, the fields sent with the avatar URL should still have saved", got)
	}
}

// TestProfileEditRejectsAvatarURLShapes: the URL column is 512 characters
// and the readers trust it as an image source, so anything that is not an
// external image URL must be refused — and a refused write must leave the
// stored avatar exactly as it was, not half-applied.
func TestProfileEditRejectsAvatarURLShapes(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	ts := newTestServer(t, app)
	defer ts.Close()

	patch := func(body string) int {
		req, _ := http.NewRequest(http.MethodPatch, ts.URL+"/api/aerun/me/profile", strings.NewReader(body))
		req.Header.Set("Authorization", tokens["player"])
		req.Header.Set("Content-Type", "application/json")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}

	for _, tc := range []struct{ name, body string }{
		{"data URL", `{"avatar_url":"data:image/png;base64,iVBORw0KGgo="}`},
		{"blob URL", `{"avatar_url":"blob:https://example.com/1234"}`},
		{"own stored-file path as an absolute URL", `{"avatar_url":"https://example.com/api/files/coll123/userplayer00001/old.png"}`},
		{"non-image extension", `{"avatar_url":"https://example.com/avatars/new.svg"}`},
		{"schemeless URL", `{"avatar_url":"//example.com/avatars/new.png"}`},
		{"overlong URL", fmt.Sprintf(`{"avatar_url":%q}`, "https://example.com/"+strings.Repeat("a", 600)+".png")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := patch(tc.body); got == http.StatusOK {
				t.Errorf("avatar_url %s answered 200, want a refusal", tc.name)
			}
			if got := profileField(t, app, fixPlayerID, "avatar_url"); got != "" {
				t.Errorf("avatar_url = %q after a refused write — a rejected avatar must not persist", got)
			}
		})
	}
}

// TestProfileEditAvatarURLClearsStoredFile: the readers prefer the stored
// FILE over the URL column, so accepting a remote URL while a file is stored
// would keep painting the old picture over the new one. applyProfile clears
// the file field in the same save — the delete endpoint's mechanism, which
// removes the stored file from storage instead of orphaning it.
func TestProfileEditAvatarURLClearsStoredFile(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	collection, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		t.Fatalf("users collection missing: %v", err)
	}
	record := core.NewRecord(collection)
	record.Set(avatarFieldName, "old.png")
	record.Set(avatarURLFieldName, "/api/files/"+collection.Id+"/someid/old.png")

	remote := "https://example.com/avatars/new.png"
	if err := applyProfile(app, record, profileForm{AvatarURL: &remote}); err != nil {
		t.Fatalf("applyProfile with a remote avatar URL = %v, want nil", err)
	}
	if got := record.GetString(avatarFieldName); got != "" {
		t.Errorf("avatar file field = %q, want empty — the stored file would keep rendering over the new URL", got)
	}
	if got := record.GetString(avatarURLFieldName); got != remote {
		t.Errorf("avatar_url = %q, want %q", got, remote)
	}
}

// TestProfileEditAvatarURLForAnotherAccount: staff may set a remote avatar
// URL on a lower account through the staff path, under the same gates as
// the staff upload — `edit_others_profile` for the profile itself, plus
// `edit_others_avatars` for the avatar write, and the rank matrix on top.
func TestProfileEditAvatarURLForAnotherAccount(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	adminToken := createTestUser(t, app, fixAdminID, "admin@example.com", "AdminOne", auth.RoleAdmin, auth.StatusActive)
	server := newTestServer(t, app)
	defer server.Close()

	patch := func(actor, body, key string) int {
		req, _ := http.NewRequest(http.MethodPatch,
			fmt.Sprintf("%s/api/aerun/users/%s/profile", server.URL, fixPlayerID), strings.NewReader(body))
		req.Header.Set("Authorization", actor)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", key)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}

	// The stock roles cannot separate the two staff keys (an admin holds
	// both, a moderator holds neither), so this pins the reachable halves:
	// an admin's URL persists, a moderator is refused before the avatar
	// gate is even reached.
	if got := patch(adminToken, `{"avatar_url":"https://example.com/avatars/staff-set.webp"}`, "prof-avt-1"); got != http.StatusOK {
		t.Errorf("admin setting a player's avatar_url = %d, want 200", got)
	}
	if got := profileField(t, app, fixPlayerID, "avatar_url"); got != "https://example.com/avatars/staff-set.webp" {
		t.Errorf("admin-set avatar_url = %q, want the staged remote URL", got)
	}
	if got := patch(tokens["moderator"], `{"avatar_url":"https://example.com/avatars/nope.png"}`, "prof-avt-2"); got != http.StatusForbidden {
		t.Errorf("moderator setting a player's avatar_url = %d, want 403", got)
	}
	if got := profileField(t, app, fixPlayerID, "avatar_url"); got != "https://example.com/avatars/staff-set.webp" {
		t.Errorf("a refused staff edit changed the avatar_url: %q", got)
	}
}
