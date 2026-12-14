package pocketbase

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func putNavbarLogoMultipart(t testing.TB, url, token, filename string, payload []byte) (int, []byte) {
	t.Helper()
	body, contentType := multipartBody(t, avatarFormField, filename, payload)
	req, err := http.NewRequest(http.MethodPut, url, body)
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

// TestUploadDesignNavbarLogoAccessAndPersistence mirrors the favicon card
// test onto the navbar logo: a custom design upload rewrites the card's
// navbar_logo_url, and the full record (plus the settings snapshot's
// embedded active card) carries it next to the overwrite toggle.
func TestUploadDesignNavbarLogoAccessAndPersistence(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	status, body := postAerunWithHeaders(t, server.URL+"/api/aerun/designs", `{"name":"Navbar Logo Test Design"}`, map[string]string{
		"Authorization":   tokens["root"],
		"Idempotency-Key": "test-idem-design-navbar-logo-create",
	})
	if status != http.StatusCreated {
		t.Fatalf("POST /designs = %d: %s", status, body)
	}
	var created map[string]any
	if err := json.Unmarshal(body, &created); err != nil {
		t.Fatal(err)
	}
	designID := created["id"].(string)

	endpoint := server.URL + "/api/aerun/designs/" + designID + "/navbar-logo"

	if st, _ := putNavbarLogoMultipart(t, endpoint, "", "logo.png", uploadPNGBytes); st != http.StatusUnauthorized {
		t.Fatalf("guest upload status = %d, want 401", st)
	}
	if st, _ := putNavbarLogoMultipart(t, endpoint, tokens["player"], "logo.png", uploadPNGBytes); st != http.StatusForbidden {
		t.Fatalf("player upload status = %d, want 403", st)
	}
	if st, _ := putNavbarLogoMultipart(t, endpoint, tokens["root"], "logo.ico", uploadICOBytes); st != http.StatusBadRequest {
		t.Fatalf("ico payload status = %d, want 400 (a navbar logo is never a tab icon)", st)
	}

	st, raw := putNavbarLogoMultipart(t, endpoint, tokens["root"], "logo.svg", uploadSVGBytes)
	if st != http.StatusOK {
		t.Fatalf("root upload status = %d: %s", st, raw)
	}
	var parsed struct {
		NavbarLogoURL string         `json:"navbar_logo_url"`
		Design        map[string]any `json:"design"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(parsed.NavbarLogoURL, "/api/files/") || !strings.HasSuffix(parsed.NavbarLogoURL, ".svg") {
		t.Fatalf("navbar_logo_url = %q, want /api/files/....svg", parsed.NavbarLogoURL)
	}
	if got, _ := parsed.Design["navbar_logo_url"].(string); got != parsed.NavbarLogoURL {
		t.Errorf("design.navbar_logo_url = %q, want %q", got, parsed.NavbarLogoURL)
	}

	// Turn the card's overwrite on and make it the forum default: the
	// snapshot's embedded active card must carry both the logo reference
	// and the toggle, which is how the client resolves the effective logo.
	patch := `{"overwrite_navbar_logo":true}`
	st, raw = patchAerunWithHeaders(t, server.URL+"/api/aerun/designs/"+designID, patch, map[string]string{
		"Authorization":   tokens["root"],
		"Idempotency-Key": "test-idem-design-navbar-logo-patch",
	})
	if st != http.StatusOK {
		t.Fatalf("PATCH /designs/{id} = %d: %s", st, raw)
	}
	st, raw = patchAerunWithHeaders(t, server.URL+"/api/aerun/admin/settings", `{"defaultDesignId":"`+designID+`"}`, map[string]string{
		"Authorization":   tokens["root"],
		"Idempotency-Key": "test-idem-design-navbar-logo-default",
	})
	if st != http.StatusOK {
		t.Fatalf("PATCH /admin/settings = %d: %s", st, raw)
	}

	sSt, snap := getAerun(t, server.URL+"/api/aerun/settings")
	if sSt != http.StatusOK {
		t.Fatalf("GET /settings = %d: %s", sSt, snap)
	}
	if !bytes.Contains(snap, []byte(`"navbar_logo_url":"`+parsed.NavbarLogoURL+`"`)) {
		t.Errorf("embedded active card missing navbar_logo_url=%q: %s", parsed.NavbarLogoURL, snap)
	}
	if !bytes.Contains(snap, []byte(`"overwrite_navbar_logo":true`)) {
		t.Errorf("embedded active card missing overwrite_navbar_logo=true: %s", snap)
	}
}

func TestUploadSettingsNavbarLogoFormatsAndRejections(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()

	endpoint := server.URL + "/api/aerun/admin/settings/navbar-logo"

	// Access control checks: the settings-row upload is admin-only.
	if status, _ := putNavbarLogoMultipart(t, endpoint, "", "logo.png", uploadPNGBytes); status != http.StatusUnauthorized {
		t.Fatalf("guest upload status = %d, want 401", status)
	}
	if status, _ := putNavbarLogoMultipart(t, endpoint, tokens["player"], "logo.png", uploadPNGBytes); status != http.StatusForbidden {
		t.Fatalf("player upload status = %d, want 403", status)
	}

	// Reject plain text masquerading as .png.
	if status, _ := putNavbarLogoMultipart(t, endpoint, tokens["root"], "fake.png", []byte("not an image")); status != http.StatusBadRequest {
		t.Fatalf("invalid payload status = %d, want 400", status)
	}

	// Reject an ICO payload: a navbar logo is never a browser-tab icon,
	// so the format is refused even though the favicon endpoint accepts it.
	if status, _ := putNavbarLogoMultipart(t, endpoint, tokens["root"], "logo.ico", uploadICOBytes); status != http.StatusBadRequest {
		t.Fatalf("ico payload status = %d, want 400", status)
	}

	// Accept PNG and SVG; the reference is rewritten to /api/files/... and
	// the public settings snapshot exposes it to guests (the navbar renders
	// for signed-out visitors too).
	for _, tc := range []struct {
		name    string
		file    string
		payload []byte
		wantExt string
	}{
		{name: "png", file: "logo.png", payload: uploadPNGBytes, wantExt: ".png"},
		{name: "svg", file: "logo.svg", payload: uploadSVGBytes, wantExt: ".svg"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, raw := putNavbarLogoMultipart(t, endpoint, tokens["root"], tc.file, tc.payload)
			if status != http.StatusOK {
				t.Fatalf("upload %s status = %d: %s", tc.name, status, raw)
			}
			var parsed struct {
				NavbarLogoURL string `json:"navbar_logo_url"`
			}
			if err := json.Unmarshal(raw, &parsed); err != nil {
				t.Fatal(err)
			}
			if !strings.HasPrefix(parsed.NavbarLogoURL, "/api/files/") || !strings.HasSuffix(parsed.NavbarLogoURL, tc.wantExt) {
				t.Fatalf("navbar_logo_url = %q, want /api/files/...%s", parsed.NavbarLogoURL, tc.wantExt)
			}

			st, snap := getAerun(t, server.URL+"/api/aerun/settings")
			if st != http.StatusOK {
				t.Fatalf("GET /settings = %d: %s", st, snap)
			}
			if !bytes.Contains(snap, []byte(`"navbarLogoUrl":"`+parsed.NavbarLogoURL+`"`)) {
				t.Errorf("settings snapshot missing navbarLogoUrl=%q: %s", parsed.NavbarLogoURL, snap)
			}
		})
	}
}
