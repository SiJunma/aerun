package migrations

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// 1800700000_scheduled_posts.go adds delayed (scheduled) posts
// (markdowns/TODO_Scheduled posts concept.md).
//
// Storage model: a scheduled post is a posts row with is_draft=true AND a
// non-empty publish_at. Riding on is_draft is deliberate — every existing
// read path (topic feed, counters, search index gate, economy, analytics,
// user posts, premoderation queue) already excludes drafts, so a scheduled
// post is invisible to everyone but its author by construction, and
// publication is the exact draft-publish transition (publishDraftRowTx),
// inheriting premoderation, economy accruals, notifications and realtime
// signals instead of reimplementing them.
//
// Changes:
//   - posts.publish_at — when the worker should publish (empty = plain draft).
//   - posts.scheduled_status — ” (plain draft) | 'pending' | 'stale' |
//     'failed'. Stale/failed rows stay scheduled and flagged; the worker
//     only ever picks up 'pending' rows, so a flagged row is never retried
//     (or re-notified) until the author edits/reschedules it.
//   - posts.scheduled_error — machine reason code for stale/failed rows.
//   - idx_posts_drafts_unique gains the predicate publish_at empty: the
//     "one draft per user per topic" contract must not cap scheduled posts,
//     of which an author may hold many in one topic next to their draft.
//   - idx_posts_scheduled_due — the worker's due-row lookup.
//   - System roles reconcile to the compiled specs, which now grant
//     create_scheduled_posts to player and above; custom roles untouched.
func init() {
	m.Register(applyScheduledPosts, revertScheduledPosts)
}

func applyScheduledPosts(app core.App) error {
	posts, err := app.FindCollectionByNameOrId(postsCollectionTable)
	if err != nil {
		return fmt.Errorf("find posts: %w", err)
	}
	ensureField(posts, &core.DateField{Name: "publish_at"})
	ensureField(posts, &core.TextField{Name: "scheduled_status", Max: 32})
	ensureField(posts, &core.TextField{Name: "scheduled_error", Max: 64})
	posts.RemoveIndex("idx_posts_drafts_unique")
	posts.AddIndex("idx_posts_drafts_unique", true, "author_id, topic_id",
		"is_draft = true AND (publish_at IS NULL OR publish_at = '')")
	posts.RemoveIndex("idx_posts_scheduled_due")
	posts.AddIndex("idx_posts_scheduled_due", false, "publish_at",
		"is_draft = true AND scheduled_status = 'pending'")
	if err := app.Save(posts); err != nil {
		return fmt.Errorf("posts scheduled fields: %w", err)
	}
	if err := repairRolePermissionDictionary(app); err != nil {
		return fmt.Errorf("roles permissions dictionary: %w", err)
	}
	if err := reconcileSystemRolePermissions(app); err != nil {
		return fmt.Errorf("roles permissions reconcile: %w", err)
	}
	return nil
}

func revertScheduledPosts(app core.App) error {
	posts, err := app.FindCollectionByNameOrId(postsCollectionTable)
	if err != nil || posts == nil {
		return nil
	}
	posts.RemoveIndex("idx_posts_scheduled_due")
	posts.RemoveIndex("idx_posts_drafts_unique")
	posts.AddIndex("idx_posts_drafts_unique", true, "author_id, topic_id", "is_draft = true")
	for _, name := range []string{"publish_at", "scheduled_status", "scheduled_error"} {
		if posts.Fields.GetByName(name) != nil {
			posts.Fields.RemoveByName(name)
		}
	}
	if err := app.Save(posts); err != nil {
		return fmt.Errorf("posts scheduled fields revert: %w", err)
	}
	// create_scheduled_posts stays in the dictionary/role rows: the compiled
	// registry of the reverted build would not know it, but stripping a key
	// an admin may have granted to custom roles is not a revert's business.
	return nil
}
