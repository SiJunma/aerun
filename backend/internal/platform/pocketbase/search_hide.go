package pocketbase

// [hide] handling for search (PLAN_SEARCH_PAGE_SPRINTS.md Sprint 2).
//
// The redaction rule is the live one the topic feed already uses:
// forum.RedactHides with the viewer's identity, post count and bypass
// right, computed exactly as redactPostHides computes them (bypass holders
// and the author see everything; everyone else loses the blocks their
// post count / addressee does not unlock).
//
// Zero Leakage (the brief's hard invariant): when keywords were searched,
// a candidate survives ONLY if at least one of its query terms is present
// in what THIS viewer may see — the sanitized content or the topic title.
// A match that exists solely inside an inaccessible hide block means the
// post is dropped before counting: neither `items` nor `total` ever learn
// it existed, and its hidden text never reaches a snippet. With no keyword
// search (author-only browsing) there is no match to leak, so the post
// survives and its snippet is built from sanitized text only.

import (
	"strings"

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

// containsSearchTerm reports whether any query term occurs in text
// (case-insensitive substring — the FTS prefix/phrase nuance is irrelevant
// here: a term that only matched inside a removed hide block is absent
// from the sanitized text by construction).
func containsSearchTerm(text string, terms []string) bool {
	if len(terms) == 0 {
		return true
	}
	lower := strings.ToLower(text)
	for _, term := range terms {
		if strings.Contains(lower, strings.ToLower(term)) {
			return true
		}
	}
	return false
}

// searchMatchesVisible is the Zero-Leakage gate for one candidate. With no
// keyword terms the post always passes (author-only browse); with terms,
// at least one must be visible in the sanitized body or the title.
func searchMatchesVisible(app core.App, post *core.Record, topic *core.Record, p searchParams, terms []string, acc AccessContext, viewerID string) bool {
	if len(terms) == 0 {
		return true
	}
	// Title matches are never inside a hide block (the title is a topic
	// column, not post content), so a title hit is always safe to surface
	// — subject to the topic-visibility filter the caller already ran.
	if topic != nil && containsSearchTerm(topic.GetString("title"), terms) {
		return true
	}
	return containsSearchTerm(sanitizeContentForViewer(app, post, acc, viewerID), terms)
}
