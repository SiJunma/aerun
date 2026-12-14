package pocketbase

// Tests for the profile hero (cover banner): PUT /api/aerun/me/hero,
// DELETE /api/aerun/me/hero, the by-URL form through PATCH /me/profile, and
// the hero_url key on the public profile DTO.
//
// The hero mirrors the avatar contract (see avatar_upload_test.go), so the
// properties pinned here are the avatar's, restated for the banner: bytes
// become a file the record owns behind a short host-agnostic reference, the
// format is sniffed from the payload, and the access matrix is the avatar's.

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

// responseHeroURL pulls hero_url out of a hero command response.
func responseHeroURL(t testing.TB, raw []byte) string {
	t.Helper()
	var parsed struct {
		HeroURL string `json:"hero_url"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("decode response %s: %v", raw, err)
	}
	return parsed.HeroURL
}

// uploadHeroOnce performs one authenticated self upload against a live test
// server and returns the hero_url the command reported.
func uploadHeroOnce(t testing.TB, serverURL, token string, payload []byte) string {
	t.Helper()
	body, contentType := multipartBody(t, avatarFormField, "hero.png", payload)
	req, err := http.NewRequest(http.MethodPut, serverURL+"/api/aerun/me/hero", body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Authorization", token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("hero upload failed: %d %s", res.StatusCode, raw)
	}
	return responseHeroURL(t, raw)
}

// TestUploadMyHeroStoresAFile pins the split: a short /api/files reference in
// hero_url, a real file in `hero`, never inline bytes.
func TestUploadMyHeroStoresAFile(t *testing.T) {
	var scenario tests.ApiScenario
	scenario = tests.ApiScenario{
		Name:           "player uploads a hero and gets a file path back",
		Method:         http.MethodPut,
		URL:            "/api/aerun/me/hero",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"hero_url":"/api/files/`,
			`.png"`,
		},
		NotExpectedContent: []string{
			`data:image`,
			`base64,`,
			`"avatar_url"`,
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			body, contentType := multipartBody(t, avatarFormField, "hero.txt", uploadPNGBytes)
			scenario.Body = body
			scenario.Headers = map[string]string{
				"Content-Type":  contentType,
				"Authorization": seedIdentityFixtures(t, app)["player"],
			}
		},
		AfterTestFunc: func(t testing.TB, app *tests.TestApp, res *http.Response) {
			user, err := app.FindRecordById(usersCollectionName, fixPlayerID)
			if err != nil {
				t.Fatal(err)
			}
			if got := user.GetString(heroFieldName); got == "" {
				t.Error("users.hero must hold a stored file after an upload")
			}
			url := user.GetString(heroURLFieldName)
			if !strings.HasPrefix(url, "/api/files/") {
				t.Errorf("hero_url = %q, want a host-agnostic /api/files path", url)
			}
			if len(url) > 512 {
				t.Errorf("hero_url is %d characters; the column caps at 512", len(url))
			}
		},
	}
	scenario.Test(t)
}

// TestUploadMyHeroRejectsNonImage: the format is decided by the bytes.
func TestUploadMyHeroRejectsNonImage(t *testing.T) {
	var scenario tests.ApiScenario
	scenario = tests.ApiScenario{
		Name:           "a non-image hero payload is refused",
		Method:         http.MethodPut,
		URL:            "/api/aerun/me/hero",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusBadRequest,
		ExpectedContent: []string{
			"PNG, JPEG, WebP or GIF",
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			body, contentType := multipartBody(t, avatarFormField, "hero.png", []byte("not an image at all"))
			scenario.Body = body
			scenario.Headers = map[string]string{
				"Content-Type":  contentType,
				"Authorization": seedIdentityFixtures(t, app)["player"],
			}
		},
	}
	scenario.Test(t)
}

// TestUploadMyHeroRejectsOversized proves the 2 MB ceiling is enforced
// server-side, mirroring the avatar upload: the client cap is a courtesy.
func TestUploadMyHeroRejectsOversized(t *testing.T) {
	var scenario tests.ApiScenario
	scenario = tests.ApiScenario{
		Name:           "an oversized hero is refused",
		Method:         http.MethodPut,
		URL:            "/api/aerun/me/hero",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusBadRequest,
		ExpectedContent: []string{
			"exceeds the maximum allowed size",
		},
		NotExpectedContent: []string{
			"multipart/form-data",
		},
		BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
			oversized := append(append([]byte{}, uploadPNGBytes...),
				make([]byte, heroUploadMaxBytes+1024)...)
			body, contentType := multipartBody(t, avatarFormField, "hero.png", oversized)
			scenario.Body = body
			scenario.Headers = map[string]string{
				"Content-Type":  contentType,
				"Authorization": seedIdentityFixtures(t, app)["player"],
			}
		},
	}
	scenario.Test(t)
}

// TestUploadMyHeroAccessMatrix mirrors the avatar matrix: guests cannot
// upload, a banned account is refused, a pending one keeps self-service.
func TestUploadMyHeroAccessMatrix(t *testing.T) {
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
			wantContent: []string{"Banned accounts cannot change their profile hero"},
		},
		{
			name:        "pending account keeps self-service",
			actor:       "pending",
			wantStatus:  http.StatusOK,
			wantContent: []string{`"hero_url":"/api/files/`},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var scenario tests.ApiScenario
			scenario = tests.ApiScenario{
				Name:            tc.name,
				Method:          http.MethodPut,
				URL:             "/api/aerun/me/hero",
				TestAppFactory:  newAerunTestApp,
				ExpectedStatus:  tc.wantStatus,
				ExpectedContent: tc.wantContent,
				BeforeTestFunc: func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
					tokens := seedIdentityFixtures(t, app)
					body, contentType := multipartBody(t, avatarFormField, "hero.png", uploadPNGBytes)
					scenario.Body = body
					scenario.Headers = map[string]string{
						"Content-Type":  contentType,
						"Authorization": tokens[tc.actor],
					}
				},
			}
			scenario.Test(t)
		})
	}
}

// TestDeleteMyHeroClearsBothColumns: one DELETE empties the file field and
// the reference, audits once, and a repeat delete stays a 200 no-op without a
// second audit row.
func TestDeleteMyHeroClearsBothColumns(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	uploadHeroOnce(t, server.URL, tokens["player"], uploadPNGBytes)

	deleteHeroOnce := func() (int, []byte) {
		req, err := http.NewRequest(http.MethodDelete, server.URL+"/api/aerun/me/hero", nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Authorization", tokens["player"])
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

	status, raw := deleteHeroOnce()
	if status != http.StatusOK {
		t.Fatalf("first delete: expected 200, got %d: %s", status, raw)
	}
	if got := responseHeroURL(t, raw); got != "" {
		t.Errorf("delete response hero_url = %q, want empty", got)
	}

	user, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	if got := user.GetString(heroFieldName); got != "" {
		t.Errorf("users.hero = %q after delete, want empty", got)
	}
	if got := user.GetString(heroURLFieldName); got != "" {
		t.Errorf("users.hero_url = %q after delete, want empty", got)
	}

	status, raw = deleteHeroOnce()
	if status != http.StatusOK {
		t.Fatalf("repeat delete: expected 200, got %d: %s", status, raw)
	}

	logs, err := app.FindRecordsByFilter(auditLogsCollectionName, "action_type = 'hero_delete'", "", 0, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(logs) != 1 {
		t.Fatalf("want exactly one hero_delete audit row, got %d", len(logs))
	}
}

// TestProfileHeroByURLThroughPatch: a staged external hero URL is accepted by
// the profile command and REPLACES a stored hero file; a resolved /api/files
// URL — the avatar trap — is refused for the hero too.
func TestProfileHeroByURLThroughPatch(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	uploadHeroOnce(t, server.URL, tokens["player"], uploadPNGBytes)

	patch := func(body string) (int, []byte) {
		req, err := http.NewRequest(http.MethodPatch, server.URL+"/api/aerun/me/profile", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Authorization", tokens["player"])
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

	status, raw := patch(`{"hero_url":"https://example.com/banner.jpg"}`)
	if status != http.StatusOK {
		t.Fatalf("by-URL hero: expected 200, got %d: %s", status, raw)
	}
	user, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil {
		t.Fatal(err)
	}
	if got := user.GetString(heroURLFieldName); got != "https://example.com/banner.jpg" {
		t.Errorf("hero_url = %q, want the external URL", got)
	}
	if got := user.GetString(heroFieldName); got != "" {
		t.Errorf("stored hero file = %q after a by-URL replace, want empty", got)
	}

	status, raw = patch(`{"hero_url":"https://forum.example/api/files/x/y/hero.png"}`)
	if status != http.StatusBadRequest {
		t.Fatalf("resolved-files hero URL: expected 400, got %d: %s", status, raw)
	}
}

// TestPublicProfileCarriesTheHero: hero_url rides the public DTO for a
// signed-out visitor too — a banner is a public face picture, unlike the
// login-gated personal block.
func TestPublicProfileCarriesTheHero(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	heroURL := uploadHeroOnce(t, server.URL, tokens["player"], uploadPNGBytes)

	status, body := getAerunAuthed(t, server.URL+"/api/aerun/users/"+fixPlayerID, tokens[""])
	if status != http.StatusOK {
		t.Fatalf("guest: expected 200 reading a profile, got %d: %s", status, body)
	}
	if !bytes.Contains([]byte(body), []byte(`"hero_url":"`+heroURL+`"`)) {
		t.Errorf("guest profile must carry the stored hero_url %q: %s", heroURL, body)
	}
}
