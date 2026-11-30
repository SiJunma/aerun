package pocketbase

// Tests for the PWA manifest icon fallback.
//
// An untouched forum ships no PWA icons, so its manifest used to carry
// "icons": [] and no browser would install it. The 192/512 entries now fall
// back to the forum favicon — the built-in /favicon.jpg (1024x1024) when
// nothing custom is set — so the forum is installable out of the box and
// the admin uploads only override the fallback.

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func setManifestSettings(t testing.TB, app *tests.TestApp, set func(rec *core.Record)) {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		t.Fatalf("forum_settings collection missing: %v", err)
	}
	rec, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || rec == nil {
		rec = core.NewRecord(col)
		rec.Set("id", forumSettingsID)
	}
	set(rec)
	if err := app.Save(rec); err != nil {
		t.Fatalf("failed to save settings: %v", err)
	}
}

func manifestIcons(t testing.TB, app *tests.TestApp) []manifestIcon {
	t.Helper()
	icons, ok := pwaManifest(app, "dark", "en")["icons"].([]manifestIcon)
	if !ok {
		t.Fatalf("manifest icons have unexpected type %T", pwaManifest(app, "dark", "en")["icons"])
	}
	return icons
}

func TestManifestFallsBackToDefaultFavicon(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	icons := manifestIcons(t, app)
	if len(icons) != 2 {
		t.Fatalf("expected 2 fallback icons (192 + 512), got %d: %+v", len(icons), icons)
	}
	if got := icons[0]; got.Src != "/favicon.jpg" || got.Sizes != "192x192" || got.Type != "image/jpeg" || got.Purpose != "any" {
		t.Errorf("192 icon = %+v, want /favicon.jpg 192x192 image/jpeg any", got)
	}
	if got := icons[1]; got.Src != "/favicon.jpg" || got.Sizes != "512x512" || got.Type != "image/jpeg" || got.Purpose != "any" {
		t.Errorf("512 icon = %+v, want /favicon.jpg 512x512 image/jpeg any", got)
	}
}

func TestManifestFallsBackToCustomFavicon(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	setManifestSettings(t, app, func(rec *core.Record) {
		rec.Set("favicon_url", "/api/files/forum_settings/abc/custom.png")
	})

	icons := manifestIcons(t, app)
	if len(icons) != 2 {
		t.Fatalf("expected 2 fallback icons, got %d: %+v", len(icons), icons)
	}
	for _, icon := range icons {
		if icon.Src != "/api/files/forum_settings/abc/custom.png" || icon.Type != "image/png" {
			t.Errorf("fallback icon = %+v, want the custom PNG favicon", icon)
		}
	}
}

func TestManifestIgnoresNonRasterFavicon(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	setManifestSettings(t, app, func(rec *core.Record) {
		rec.Set("favicon_url", "/api/files/forum_settings/abc/custom.svg")
	})

	icons := manifestIcons(t, app)
	if len(icons) != 2 {
		t.Fatalf("expected 2 fallback icons, got %d: %+v", len(icons), icons)
	}
	for _, icon := range icons {
		if icon.Src != "/favicon.jpg" {
			t.Errorf("fallback icon = %+v, want /favicon.jpg for an SVG favicon", icon)
		}
	}
}

func TestManifestKeepsUploadedIcons(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	setManifestSettings(t, app, func(rec *core.Record) {
		rec.Set("pwa_icon_192_url", "/api/files/forum_settings/abc/pwa-icon-192.jpg")
	})

	icons := manifestIcons(t, app)
	if len(icons) != 2 {
		t.Fatalf("expected 2 icons, got %d: %+v", len(icons), icons)
	}
	if got := icons[0]; got.Src != "/api/files/forum_settings/abc/pwa-icon-192.jpg" || got.Sizes != "192x192" || got.Type != "image/jpeg" {
		t.Errorf("192 icon = %+v, want the uploaded JPEG", got)
	}
	if got := icons[1]; got.Src != "/favicon.jpg" || got.Sizes != "512x512" {
		t.Errorf("512 icon = %+v, want the /favicon.jpg fallback", got)
	}
}
