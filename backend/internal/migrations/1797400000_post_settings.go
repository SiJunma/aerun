package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1797400000_post_settings.go adds the per-post display and game settings
// to `posts`:
//
//   - hide_edited_note: hide the "(edited …)" mark on this post only.
//   - hide_char_count_chip: hide the character-count chip on this post only.
//   - exclude_from_game_count: exclude this post from the game-post
//     counter, the "game only" profile filter and the forum game stat.
//
// All three default to false (current behaviour) and only narrow what the
// forum and topic settings allow, never widen it. They are moderation-only
// settings: the server gate lives in editPostHandler / createPostHandler /
// upsertDraftHandler, the frontend only hides the spoiler from non-staff.
func init() {
	m.Register(applyPostSettings, revertPostSettings)
}

func applyPostSettings(app core.App) error {
	posts, err := mutateCollectionForSchema(app, "posts")
	if err != nil {
		return fmt.Errorf("posts: %w", err)
	}
	ensureField(posts, &core.BoolField{Name: "hide_edited_note"})
	ensureField(posts, &core.BoolField{Name: "hide_char_count_chip"})
	ensureField(posts, &core.BoolField{Name: "exclude_from_game_count"})
	if err := app.Save(posts); err != nil {
		return fmt.Errorf("posts post settings: %w", err)
	}
	return nil
}

func revertPostSettings(app core.App) error {
	posts, err := mutateCollectionForSchema(app, "posts")
	if err != nil || posts == nil {
		return nil
	}
	posts.Fields.RemoveByName("hide_edited_note")
	posts.Fields.RemoveByName("hide_char_count_chip")
	posts.Fields.RemoveByName("exclude_from_game_count")
	return app.Save(posts)
}
