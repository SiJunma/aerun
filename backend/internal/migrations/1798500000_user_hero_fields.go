package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1798500000_user_hero_fields.go gives `users` a profile hero (cover) image:
// the `hero` FileField holding the bytes and the `hero_url` reference string,
// the exact split 1767000000 established for the avatar.
//
// The hero shares the avatar's 2 MB upload cap: generous for a banner strip,
// and it keeps member uploads bounded. The mime list mirrors the avatar field — the formats the
// uploader accepts (PNG/JPEG/WebP/GIF); no SVG: a member-supplied vector served
// from the files route would be script-bearing content on the forum origin.
//
// The two columns coexist on purpose, exactly like avatar/avatar_url:
//   - `hero` is the file itself, served under the collection ViewRule, so a
//     pending/banned account's hero stops being publicly fetchable together
//     with the account (the public profile DTO already hides the personal
//     block for those statuses).
//   - `hero_url` stores the host-agnostic `/api/files/...` path of an uploaded
//     file, or an external by-URL image staged through PATCH /me/profile —
//     the one text column both shapes share, resolved client-side.
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.
func init() {
	m.Register(func(app core.App) error {
		return addUserHeroFields(app)
	}, func(app core.App) error {
		return removeUserHeroFields(app)
	})
}

// heroFileMaxSize is the per-file cap for a profile hero: 2 MB, the same
// ceiling the avatar upload enforces server-side.
const heroFileMaxSize int64 = 2 << 20

var heroMimeTypes = []string{"image/jpeg", "image/png", "image/webp", "image/gif"}

func addUserHeroFields(app core.App) error {
	users, err := mutateCollectionForSchema(app, usersCollectionName)
	if err != nil {
		return err
	}
	ensureField(users, &core.FileField{
		Name:      "hero",
		MaxSelect: 1,
		MaxSize:   heroFileMaxSize,
		MimeTypes: heroMimeTypes,
	})
	ensureField(users, &core.TextField{Name: "hero_url", Max: 512})
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users hero fields: %w", err)
	}
	return nil
}

// removeUserHeroFields restores the pre-1798500000 shape for the down path.
// The uploaded files themselves are NOT deleted: downgrading a schema must not
// destroy user data, and the bytes stay referenced by hero_url.
func removeUserHeroFields(app core.App) error {
	users, err := mutateCollectionForSchema(app, usersCollectionName)
	if err != nil {
		return err
	}
	users.Fields.RemoveByName("hero")
	users.Fields.RemoveByName("hero_url")
	if err := app.Save(users); err != nil {
		return fmt.Errorf("users hero fields: %w", err)
	}
	return nil
}
