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
