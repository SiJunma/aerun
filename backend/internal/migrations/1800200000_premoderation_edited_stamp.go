package migrations

// 1800200000_premoderation_edited_stamp.go clears the pre-publication
// `edited` stamp on posts that were approved out of the premoderation
// queue (owner, 2026-12-15): a post edited while it waited — by its author
// or a moderator's queue fix-up — carried "edited <before approval>" into
// its published header, e.g. "18:40 (ед. 18:27)". Approval is the
// publication moment (post_premoderation.go §3), so approvePostTx now
// clears a stamp that predates it; this migration repairs the rows
// already published with the stale stamp.
//
// The predicate mirrors that rule exactly: approved, moderated_at set,
// edited set and strictly before moderated_at. A post edited AFTER
// approval keeps its stamp (edited >= moderated_at). Reverting is a
// no-op by design — the cleared stamps were pre-publication history the
// header never should have shown, and there is nothing to restore.
//
// PocketBase stores an empty DateField as '' — and posts.edited is
// NOT NULL in the live schema — so clearing means SET edited = '',
// never NULL (the visits retention hit the same trap: see
// DONE_ADMIN_VISITS… §load-bearing notes). The moderated_at side of the
// comparison likewise keys on '' rather than SQL NULL, so the predicate
// reads the same on pre-moderation rows and post-migration ones.
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyPremoderationEditedStampCleanup, revertPremoderationEditedStampCleanup)
}

func applyPremoderationEditedStampCleanup(app core.App) error {
	if _, err := app.DB().NewQuery(
		"UPDATE " + postsCollectionTable + " SET edited = ''" +
			" WHERE (is_draft = false OR is_draft IS NULL)" +
			" AND moderation_state = 'approved'" +
			" AND moderated_at IS NOT NULL AND moderated_at != ''" +
			" AND edited IS NOT NULL AND edited != '' AND edited < moderated_at",
	).Execute(); err != nil {
		return fmt.Errorf("clear pre-publication edited stamps: %w", err)
	}
	return nil
}

func revertPremoderationEditedStampCleanup(app core.App) error {
	// No-op by design (see the header): the cleared stamps predated the
	// posts' publication and are not restorable history.
	return nil
}
