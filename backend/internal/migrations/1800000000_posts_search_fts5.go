package migrations

// 1800000000_posts_search_fts5.go builds the full-text search index
// (markdowns/PLAN_SEARCH_PAGE_SPRINTS.md Sprint 1, seam with premoderation):
//
//   - posts_fts — an FTS5 virtual table over every APPROVED, non-draft post:
//     post_id/topic_id/category_id are UNINDEXED routing columns, title is the
//     parent topic's title, content is the post body, author_name is the
//     AuthorRef display name (character mask > guest name > user nickname).
//   - The backfill indexes ONLY approved rows: a pending/rejected post must
//     never be findable — neither by its own text nor through its topic's
//     title — and a NULL/'' moderation_state reads as approved everywhere
//     else in the codebase, so the backfill reads it the same way.
//
// The index is a DENORMALIZED copy. Every mutation that creates, edits,
// moves, deletes or (un)approves a post rewrites it inside the same
// transaction (search.go in the pocketbase platform package); this migration
// only establishes the table and seeds it once.
//
// PocketBase applies migration files by name, so this file sorts after
// 1799950000_topic_approved_at.go. Applying it twice is a no-op: the table is
// created IF NOT EXISTS and the backfill only inserts posts that are not
// indexed yet.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

// postsFtsTable is the FTS5 virtual table name. The runtime search code
// (search.go) mirrors this literal — a virtual table has no PocketBase
// collection, so there is no shared constant to import across packages
// without a cycle; both sides name it `posts_fts`.
const postsFtsTable = "posts_fts"

func init() {
	m.Register(applyPostsSearchFts5, revertPostsSearchFts5)
}

func applyPostsSearchFts5(app core.App) error {
	if _, err := app.DB().NewQuery(
		"CREATE VIRTUAL TABLE IF NOT EXISTS " + postsFtsTable + " USING fts5(" +
			"post_id UNINDEXED, " +
			"topic_id UNINDEXED, " +
			"category_id UNINDEXED, " +
			"title, " +
			"content, " +
			"author_name, " +
			"tokenize='unicode61 remove_diacritics 2'" +
			")",
	).Execute(); err != nil {
		return fmt.Errorf("create %s: %w", postsFtsTable, err)
	}

	// Backfill: every existing APPROVED non-draft post whose topic still
	// exists. The author name follows the AuthorRef chain (plan §1.1): a
	// mask's name when the post was written under one, the stored guest
	// display name for a guest post, otherwise the account nickname.
	// `NOT EXISTS` keeps a re-run from duplicating rows a live write path
	// already indexed.
	if _, err := app.DB().NewQuery(
		"INSERT INTO " + postsFtsTable + " (post_id, topic_id, category_id, title, content, author_name) " +
			"SELECT p.id, p.topic_id, t.category_id, t.title, p.content, " +
			"CASE " +
			"WHEN p.author_character_id IS NOT NULL AND p.author_character_id != '' " +
			"THEN COALESCE((SELECT c.name FROM characters c WHERE c.id = p.author_character_id), '') " +
			"WHEN p.author_kind = 'guest' THEN COALESCE(p.guest_display_name, '') " +
			"ELSE COALESCE((SELECT u.nickname FROM users u WHERE u.id = p.author_id), '') " +
			"END " +
			"FROM posts p " +
			"JOIN topics t ON t.id = p.topic_id " +
			"WHERE (p.is_draft = 0 OR p.is_draft IS NULL) " +
			"AND (p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = '') " +
			"AND NOT EXISTS (SELECT 1 FROM " + postsFtsTable + " f WHERE f.post_id = p.id)",
	).Execute(); err != nil {
		return fmt.Errorf("backfill %s: %w", postsFtsTable, err)
	}
	return nil
}

func revertPostsSearchFts5(app core.App) error {
	if _, err := app.DB().NewQuery("DROP TABLE IF EXISTS " + postsFtsTable).Execute(); err != nil {
		return fmt.Errorf("drop %s: %w", postsFtsTable, err)
	}
	return nil
}
