package pocketbase

import (
	"encoding/json"
	"strings"
	"testing"
)

// Sprint 4 gate-page validation (PLAN_Gate_Pages_Whitelist_Leak).
//
// The validator is the security boundary for the config the admin panel
// writes: unknown pages/fields refused, closed enums, size limits, and
// image paths that must be same-host /api/files/... (external URLs never
// enter the config — the upload endpoint is the only minter).

func TestValidateGatePagesAcceptsValidConfig(t *testing.T) {
	raw := json.RawMessage(`{
		"login": {
			"title": "Welcome back",
			"message": "Line one\nLine two",
			"layout": "split",
			"imagePosition": "left",
			"imageUrl": "/api/files/abc123/forumsettings01/gate.png",
			"showProviders": true,
			"customCss": ".x{color:red}"
		},
		"register": {
			"termsUrl": "https://example.com/terms",
			"termsHtml": "<p>Terms</p>"
		},
		"banned": {}
	}`)
	got, err := validateGatePages(raw)
	if err != nil {
		t.Fatalf("valid config refused: %v", err)
	}
	login := got["login"].(map[string]any)
	if login["title"] != "Welcome back" || login["layout"] != "split" {
		t.Errorf("login page not normalised: %v", login)
	}
	if login["showProviders"] != true {
		t.Errorf("bool toggle must survive validation: %v", login["showProviders"])
	}
}

// The admin editor always sends the FULL page object (every field present,
// terms included, usually empty). An empty termsHtml/termsUrl on a
// non-register page must pass — only a non-empty value off-register is a
// violation (regression: "GatePages.login.termsUrl is only valid on the
// register page" on every save from the panel).
func TestValidateGatePagesAcceptsEmptyTermsOffRegister(t *testing.T) {
	raw := json.RawMessage(`{
		"login": {
			"title": "", "message": "",
			"imageUrl": "/api/files/pbc_3848100021/forumsettings01/avatar_uvler1919h.png",
			"backgroundUrl": "/api/files/pbc_3848100021/forumsettings01/avatar_63xwwzfw8h.png",
			"layout": "", "imagePosition": "",
			"termsHtml": "", "termsUrl": "",
			"customCss": "", "customJs": "", "customHtml": "",
			"showProviders": true, "showRegisterLink": true, "showForgotPassword": true
		}
	}`)
	if _, err := validateGatePages(raw); err != nil {
		t.Fatalf("full-page payload with empty terms off-register refused: %v", err)
	}
}

// The shared `default` pseudo-page is a first-class config key: the admin
// tab's top card edits it, every real page inherits from it. It carries
// the same field shape and limits — terms fields stay register-only even
// there (the client applies default terms only when resolving register).
func TestValidateGatePagesAcceptsDefaultPage(t *testing.T) {
	raw := json.RawMessage(`{
		"default": {
			"imageUrl": "/api/files/pbc_3848100021/forumsettings01/gate_side.png",
			"backgroundUrl": "/api/files/pbc_3848100021/forumsettings01/gate_bg.png",
			"layout": "split", "imagePosition": "left",
			"customCss": ".x{}", "customJs": "window.x=1", "customHtml": "<p>hi</p>",
			"showProviders": true
		},
		"login": {"title": "Welcome back"}
	}`)
	got, err := validateGatePages(raw)
	if err != nil {
		t.Fatalf("default page config refused: %v", err)
	}
	def := got["default"].(map[string]any)
	if def["layout"] != "split" || def["imagePosition"] != "left" {
		t.Errorf("default page not normalised: %v", def)
	}
	if _, err := validateGatePages(json.RawMessage(`{"default":{"termsHtml":"<p>x</p>"}}`)); err == nil {
		t.Error("termsHtml on the default page must be refused (register-only, applied there by the client)")
	}
	if _, err := validateGatePages(json.RawMessage(`{"default":{"termsUrl":"https://example.com/terms"}}`)); err == nil {
		t.Error("termsUrl on the default page must be refused (register-only, applied there by the client)")
	}
}

func TestValidateGatePagesRefuses(t *testing.T) {
	long := strings.Repeat("a", 300)
	cases := []struct {
		name string
		raw  string
	}{
		{"unknown page", `{"nope":{}}`},
		{"unknown field", `{"login":{"bogus":"x"}}`},
		{"external imageUrl", `{"login":{"imageUrl":"https://evil.example/x.png"}}`},
		{"external backgroundUrl", `{"login":{"backgroundUrl":"http://evil.example/bg.png"}}`},
		{"bad layout", `{"login":{"layout":"diagonal"}}`},
		{"bad imagePosition", `{"login":{"imagePosition":"top"}}`},
		{"title too long", `{"login":{"title":"` + long + `"}}`},
		{"terms on login page", `{"login":{"termsHtml":"<p>x</p>"}}`},
		{"termsUrl on login page", `{"login":{"termsUrl":"https://example.com/terms"}}`},
		{"termsUrl not absolute", `{"register":{"termsUrl":"/local/terms"}}`},
		{"termsUrl bad scheme", `{"register":{"termsUrl":"javascript:alert(1)"}}`},
		{"bool field as string", `{"login":{"showProviders":"yes"}}`},
		{"string field as number", `{"login":{"title":42}}`},
		{"page not an object", `{"login":"x"}`},
		{"root not an object", `"login"`},
	}
	for _, tc := range cases {
		if _, err := validateGatePages(json.RawMessage(tc.raw)); err == nil {
			t.Errorf("%s: expected refusal, got accepted config", tc.name)
		}
	}
}

func TestValidateGatePagesSizeLimits(t *testing.T) {
	tooLong := func(field string, size int) string {
		return `{"login":{"` + field + `":"` + strings.Repeat("a", size) + `"}}`
	}
	if _, err := validateGatePages(json.RawMessage(tooLong("customCss", 64*1024+1))); err == nil {
		t.Error("customCss over 64 KiB must be refused")
	}
	if _, err := validateGatePages(json.RawMessage(tooLong("customJs", 64*1024+1))); err == nil {
		t.Error("customJs over 64 KiB must be refused")
	}
	if _, err := validateGatePages(json.RawMessage(tooLong("customHtml", 32*1024+1))); err == nil {
		t.Error("customHtml over 32 KiB must be refused")
	}
	if _, err := validateGatePages(json.RawMessage(tooLong("message", 4001))); err == nil {
		t.Error("message over 4000 runes must be refused")
	}
	termsTooLong := `{"register":{"termsHtml":"` + strings.Repeat("a", 16*1024+1) + `"}}`
	if _, err := validateGatePages(json.RawMessage(termsTooLong)); err == nil {
		t.Error("termsHtml over 16 KiB must be refused")
	}
	// Exactly at the limits passes.
	if _, err := validateGatePages(json.RawMessage(tooLong("customCss", 64*1024))); err != nil {
		t.Errorf("customCss at exactly 64 KiB must pass: %v", err)
	}
}
