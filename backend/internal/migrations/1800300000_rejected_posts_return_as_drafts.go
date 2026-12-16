package migrations

// 1800300000_rejected_posts_return_as_drafts.go completes the owner ruling
// of 2026-12-15: a rejected post is not a post of the topic anymore. In the
// live path rejectPostTx now returns an account author's rejected post as
// that author's draft in the topic (is_draft=true, moderation_state
// cleared to 'approved', the rejection receipt kept on the row);
// a guest's rejected post stays rejected and invisible to everyone.
//
// This migration applies the same transformation to rows rejected before
// that ruling, so no rejected row keeps counting as a topic post:
//
//   - moderation_state='rejected' AND author_id != '' -> is_draft=true,
//     moderation_state='approved' (the draft-arm state rejectPostTx
//     writes). The receipt fields (moderation_reason/moderated_by/
//     moderated_at) stay on the row.
//   - moderation_state='rejected' AND author_id = '' (guest) -> untouched:
//     already invisible to everyone but staff/author reads, and there is
//     no account to own a draft.
//
// The draft slot is unique per (author, topic) (idx_posts_drafts_unique),
// so converting a rejected row that collides with an existing draft deletes
// the existing draft first — same precedence as rejectPostTx, where the
// returned text is the one a moderator just read. Counters are untouched:
// a rejected post never counted (posts_count derives from approved rows),
// and a draft counts nothing either.
//
// PocketBase stores an empty DateField as '' and posts.moderation_state
// defaults to 'approved' — the conversion writes that literal state, never
// NULL (see 1800200000 for the NOT NULL trap).
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.

import (
	"fmt"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyRejectedPostsReturnAsDrafts, revertRejectedPostsReturnAsDrafts)
}

func applyRejectedPostsReturnAsDrafts(app core.App) error {
	if _, err := app.DB().NewQuery(
		"DELETE FROM " + postsCollectionTable + " AS d" +
			" WHERE d.is_draft = true" +
			" AND EXISTS (SELECT 1 FROM " + postsCollectionTable + " AS r" +
			" WHERE r.moderation_state = 'rejected' AND r.author_id != ''" +
			" AND r.author_id = d.author_id AND r.topic_id = d.topic_id)",
	).Execute(); err != nil {
		return fmt.Errorf("clear draft slots displaced by returned rejected posts: %w", err)
	}
	if _, err := app.DB().NewQuery(
		"UPDATE " + postsCollectionTable +
			" SET is_draft = true, moderation_state = 'approved'" +
			" WHERE moderation_state = 'rejected' AND author_id != ''" +
			" AND (is_draft = false OR is_draft IS NULL)",
	).Execute(); err != nil {
		return fmt.Errorf("return rejected account posts as drafts: %w", err)
	}
	// Convergent guard for any row the first UPDATE could not take (e.g. a
	// slot freed only after ordering): anything still rejected with an
	// account author is not a topic post anymore either.
	leftover, err := app.CountRecords(postsCollectionTable,
		dbx.NewExp("moderation_state = {:rejected} AND author_id != ''",
			dbx.Params{"rejected": "rejected"}))
	if err != nil {
		return fmt.Errorf("count leftover rejected account posts: %w", err)
	}
	if leftover > 0 {
		return fmt.Errorf("return rejected account posts as drafts: %d rejected account posts remain", leftover)
	}
	return nil
}

func revertRejectedPostsReturnAsDrafts(app core.App) error {
	// No-op by design: the converted rows are now their authors' drafts — a
	// legitimate, user-visible state. Reverting to 'rejected' posts would
	// resurrect exactly the topic-post shape this migration removes.
	return nil
}
