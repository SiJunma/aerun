package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1798300000_navbar_logo_fields.go adds the `navbar_logo` FileField and the
// `navbar_logo_url` reference to `forum_settings` so administrators can upload
// a custom logo shown in the top navigation bar (it replaces the home icon
// there), while keeping `navbar_logo_url` as the host-agnostic
// `/api/files/...` or external reference — the same split the favicon,
// spinner and PWA icons use.
//
// The field name is deliberately NOT the historical `logo_url`: migrations
// 1781000006/1781000007 replaced logo_url with favicon_url on purpose ("the
// forum header no longer renders a custom logo image"), and
// catalog_designs.go still rejects a legacy `logo_url` key on design writes.
// This is a new, narrower concept — a bounded navbar logo on the settings
// row only, with no per-design overwrite — so it gets its own names and
// cannot be confused with the retired header logo.
//
// ICO is deliberately absent from the mime list, like the spinner: a navbar
// logo is never a browser-tab icon.
const navbarLogoFileMaxSize int64 = 5 << 20

var navbarLogoMimeTypes = []string{
	"image/png",
	"image/jpeg",
	"image/webp",
	"image/gif",
	"image/svg+xml",
}

func init() {
	m.Register(applyNavbarLogoFields, revertNavbarLogoFields)
}

func applyNavbarLogoFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil {
		return fmt.Errorf("%s: %w", forumSettingsCollectionName, err)
	}

	ensureField(col, &core.FileField{
		Name:      "navbar_logo",
		MaxSelect: 1,
		MaxSize:   navbarLogoFileMaxSize,
		MimeTypes: navbarLogoMimeTypes,
	})
	ensureField(col, &core.TextField{Name: "navbar_logo_url", Max: 2048})
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s navbar logo fields: %w", forumSettingsCollectionName, err)
	}
	return nil
}

func revertNavbarLogoFields(app core.App) error {
	col, err := app.FindCollectionByNameOrId(forumSettingsCollectionName)
	if err != nil || col == nil {
		return nil
	}
	changed := false
	for _, name := range []string{"navbar_logo", "navbar_logo_url"} {
		if col.Fields.GetByName(name) == nil {
			continue
		}
		col.Fields.RemoveByName(name)
		changed = true
	}
	if !changed {
		return nil
	}
	if err := app.Save(col); err != nil {
		return fmt.Errorf("%s navbar logo fields revert: %w", forumSettingsCollectionName, err)
	}
	return nil
}
