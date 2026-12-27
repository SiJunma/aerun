package pocketbase

// [hide] handling for search (PLAN_SEARCH_PAGE_SPRINTS.md Sprint 2).
//
// The redaction rule is the live one the topic feed already uses:
// forum.RedactHides with the viewer's identity, post count and bypass
// right, computed exactly as redactPostHides computes them (bypass holders
// and the author see everything; everyone else loses the blocks their
// post count / addressee does not unlock).

import (
	"database/sql"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
)

// searchViewerHideParams mirrors redactPostHides: the bypass right, and
// the viewer's own published-post count for [hide=N] thresholds (0 for a
// guest or a bypass holder, who never needs it).
func searchViewerHideParams(app core.App, acc AccessContext, viewerID string) (canBypass bool, viewerPosts int) {
	canBypass = auth.Has(acc.Permissions, auth.PermBypassHideTags)
	if viewerID != "" && !canBypass {
		if userRec, err := app.FindRecordById(usersCollectionName, viewerID); err == nil && userRec != nil {
			viewerPosts = userRec.GetInt("posts_count")
		}
	}
	return canBypass, viewerPosts
}

// sanitizeContentForViewer returns the post body with every hide block the
// viewer may not open removed — the only text a snippet may ever be cut
// from.
func sanitizeContentForViewer(app core.App, post *core.Record, acc AccessContext, viewerID string) string {
	if post == nil {
		return ""
	}
	canBypass, viewerPosts := searchViewerHideParams(app, acc, viewerID)
	return forum.RedactHides(post.GetString("content"), viewerID, post.GetString("author_id"), viewerPosts, canBypass)
}

// A raw MATCH can both add hits (AND) and remove them (NOT). Include
// every hide-bearing candidate independently of its hidden words, then run
// the exact same FTS5 expression and tokenizer over the visible projection.
// Never use the shared index's rank, even for plain posts: its corpus
// statistics include private text. The scratch index is request-local.
func visibleSearchCandidates(app core.App, from string, params dbx.Params, match, order string, acc AccessContext, viewerID string) ([]searchCandidate, error) {
	bypass, count := searchViewerHideParams(app, acc, viewerID)
	db, err := sql.Open("sqlite", ":memory:")
	if err != nil {
		return nil, err
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`CREATE VIRTUAL TABLE visible USING fts5(
		post_id UNINDEXED, topic_id UNINDEXED, author_name UNINDEXED, created UNINDEXED,
		title, content, tokenize='unicode61 remove_diacritics 2')`); err != nil {
		return nil, err
	}
	insert, err := tx.Prepare("INSERT INTO visible VALUES (?,?,?,?,?,?)")
	if err != nil {
		return nil, err
	}
	defer insert.Close()

	params["candidates"] = "(" + match + `) OR content : "hide"*`
	rows, err := app.DB().NewQuery("SELECT p.id,p.topic_id,f.author_name,p.created,t.title,p.content,p.author_id " + from +
		" AND " + searchFtsTable + " MATCH {:candidates}").Bind(params).Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id, topic, author, created, title, content, uid string
		if err := rows.Scan(&id, &topic, &author, &created, &title, &content, &uid); err != nil {
			return nil, err
		}
		body := forum.RedactHides(content, viewerID, uid, count, bypass)
		if _, err := insert.Exec(id, topic, author, created, title, body); err != nil {
			return nil, err
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	result, err := tx.Query("SELECT post_id,topic_id,author_name,created,rank FROM visible WHERE visible MATCH ? "+order+" LIMIT ?", match, maxSearchCandidates)
	if err != nil {
		return nil, err
	}
	defer result.Close()
	var candidates []searchCandidate
	for result.Next() {
		var c searchCandidate
		if err := result.Scan(&c.PostID, &c.TopicID, &c.AuthorName, &c.Created, &c.Rank); err != nil {
			return nil, err
		}
		candidates = append(candidates, c)
	}
	return candidates, result.Err()
}
