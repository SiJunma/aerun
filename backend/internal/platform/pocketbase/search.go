package pocketbase

// Full-text forum search (PLAN_SEARCH_PAGE_SPRINTS.md).
//
// The index is the FTS5 virtual table posts_fts created by migration
// 1800000000. It is a DENORMALIZED copy of every APPROVED, non-draft post —
// title from the parent topic, body, and the AuthorRef display name — and
// every mutation that creates, edits, moves, deletes or (un)approves a post
// rewrites it INSIDE the same transaction (the handlers call the fts*
// helpers below next to the rows they already write). A pending or rejected
// post is NEVER indexed: approval inserts the row, rejection removes it
// (premoderation seam, brief).
//
// Security (Sprint 2, search_hide.go / search_snippet.go): scope through
// canViewCategory/canViewTopic; a topic whose opener is unapproved stays
// hidden from strangers (its approved replies are indexed but filtered by
// publiclyVisibleTopicIDs/topicVisibleToReader); every candidate is
// re-checked against the LIVE post/topic rows; a match living only inside
// an inaccessible [hide] block drops the post before counting (Zero
// Leakage) and never reaches a snippet.

import (
	"net/http"
	"sort"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

const (
	searchFtsTable = "posts_fts"

	defaultSearchLimit  = 20
	maxSearchLimit      = 50
	maxSearchCandidates = 500
)

// searchFtsAvailable reports whether the FTS5 table exists. Migration
// 1800000000 creates it, but a database restored from an older snapshot may
// predate it — a missing index degrades to an honest empty result, never a
// 500 and never a mutation failure. Sync helpers no-op when absent.
func searchFtsAvailable(app core.App) bool {
	var row struct {
		Name string `db:"name"`
	}
	err := app.DB().NewQuery(
		"SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name = {:t}",
	).Bind(dbx.Params{"t": searchFtsTable}).One(&row)
	return err == nil && row.Name == searchFtsTable
}

// ftsAuthorName resolves the indexed author_name: mask name, then guest
// display name, then account nickname (plan §1.1). Reads through app, so a
// command transaction sees its own rows.
func ftsAuthorName(app core.App, post *core.Record) string {
	if post == nil {
		return ""
	}
	if charID := post.GetString("author_character_id"); charID != "" {
		if char, err := app.FindRecordById(charactersCollectionName, charID); err == nil && char != nil {
			if name := char.GetString("name"); name != "" {
				return name
			}
		}
	}
	if post.GetString(authorKindField) == authorKindGuest {
		return post.GetString(guestDisplayNameField)
	}
	if authorID := post.GetString("author_id"); authorID != "" {
		if user, err := app.FindRecordById(usersCollectionName, authorID); err == nil && user != nil {
			if nick := user.GetString("nickname"); nick != "" {
				return nick
			}
		}
	}
	return post.GetString(guestDisplayNameField)
}

// ftsIndexPost (re)writes the index row for one post inside the caller's
// transaction. No-op for drafts and unapproved posts — the premoderation
// seam: a post enters the index exactly when it becomes publicly readable.
// Delete-then-insert makes it convergent (edit, re-approval retry).
func ftsIndexPost(txApp core.App, post *core.Record, topic *core.Record) error {
	if post == nil || topic == nil || post.GetBool("is_draft") || !isPostApproved(post) {
		return nil
	}
	if !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + searchFtsTable + " WHERE post_id = {:post}",
	).Bind(dbx.Params{"post": post.Id}).Execute(); err != nil {
		return internalError("failed to refresh search index row", err)
	}
	if _, err := txApp.DB().NewQuery(
		"INSERT INTO " + searchFtsTable + " (post_id, topic_id, category_id, title, content, author_name) VALUES ({:post}, {:topic}, {:cat}, {:title}, {:content}, {:author})",
	).Bind(dbx.Params{
		"post":    post.Id,
		"topic":   topic.Id,
		"cat":     topic.GetString("category_id"),
		"title":   topic.GetString("title"),
		"content": post.GetString("content"),
		"author":  ftsAuthorName(txApp, post),
	}).Execute(); err != nil {
		return internalError("failed to index post for search", err)
	}
	return nil
}

// ftsRemovePost drops one post from the index; absent row is a no-op.
func ftsRemovePost(txApp core.App, postID string) error {
	if postID == "" || !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + searchFtsTable + " WHERE post_id = {:post}",
	).Bind(dbx.Params{"post": postID}).Execute(); err != nil {
		return internalError("failed to remove post from search index", err)
	}
	return nil
}

// ftsRemoveTopic drops every indexed post of a topic.
func ftsRemoveTopic(txApp core.App, topicID string) error {
	if topicID == "" || !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"DELETE FROM " + searchFtsTable + " WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"topic": topicID}).Execute(); err != nil {
		return internalError("failed to remove topic from search index", err)
	}
	return nil
}

// ftsRetitleTopic rewrites the denormalized title on every indexed post.
func ftsRetitleTopic(txApp core.App, topicID, title string) error {
	if topicID == "" || !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"UPDATE " + searchFtsTable + " SET title = {:title} WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"title": title, "topic": topicID}).Execute(); err != nil {
		return internalError("failed to update search index titles", err)
	}
	return nil
}

// ftsRecategorizeTopic rewrites the denormalized category on every
// indexed post of a moved topic.
func ftsRecategorizeTopic(txApp core.App, topicID, categoryID string) error {
	if topicID == "" || !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"UPDATE " + searchFtsTable + " SET category_id = {:cat} WHERE topic_id = {:topic}",
	).Bind(dbx.Params{"cat": categoryID, "topic": topicID}).Execute(); err != nil {
		return internalError("failed to update search index categories", err)
	}
	return nil
}

// ftsRefilePost rewrites topic/category/title for moved posts.
func ftsRefilePost(txApp core.App, postID string, target *core.Record) error {
	if postID == "" || target == nil || !searchFtsAvailable(txApp) {
		return nil
	}
	if _, err := txApp.DB().NewQuery(
		"UPDATE " + searchFtsTable + " SET topic_id = {:topic}, category_id = {:cat}, title = {:title} WHERE post_id = {:post}",
	).Bind(dbx.Params{
		"topic": target.Id,
		"cat":   target.GetString("category_id"),
		"title": target.GetString("title"),
		"post":  postID,
	}).Execute(); err != nil {
		return internalError("failed to re-file post in search index", err)
	}
	return nil
}

// ── searchHandler ──────────────────────────────────────────────────────────

type searchCandidate struct {
	PostID     string  `db:"post_id"`
	TopicID    string  `db:"topic_id"`
	CategoryID string  `db:"category_id"`
	Title      string  `db:"title"`
	AuthorName string  `db:"author_name"`
	Rank       float64 `db:"rank"`
	Created    string  `db:"created"`
}

// searchHit is one candidate that survived every filter, together with its
// live post/topic rows. Pagination, sorting and item building all speak
// this shape.
type searchHit struct {
	cand       searchCandidate
	candAuthor string
	post       *core.Record
	topic      *core.Record
}

type searchParams struct {
	Q           string
	Author      string
	ExactAuthor bool
	CategoryID  string
	TopicID     string
	In          string
	Sort        string
	Order       string
	As          string
	Page        int
	Limit       int
}

func parseSearchParams(e *core.RequestEvent) searchParams {
	q := e.Request.URL.Query()
	p := searchParams{
		Q:           strings.TrimSpace(q.Get("q")),
		Author:      strings.TrimSpace(q.Get("author")),
		ExactAuthor: q.Get("exact_author") == "1" || strings.EqualFold(q.Get("exact_author"), "true"),
		CategoryID:  strings.TrimSpace(q.Get("category_id")),
		TopicID:     strings.TrimSpace(q.Get("topic_id")),
		In:          q.Get("in"),
		Sort:        q.Get("sort"),
		Order:       q.Get("order"),
		As:          q.Get("as"),
		Page:        parseIntParam(q.Get("page"), 1),
		Limit:       parseIntParam(q.Get("limit"), defaultSearchLimit),
	}
	switch p.In {
	case "content", "title":
	default:
		p.In = "both"
	}
	switch p.Sort {
	case "relevance", "author", "title", "category":
	default:
		p.Sort = "created"
	}
	if p.Order != "asc" {
		p.Order = "desc"
	}
	if p.As != "topics" {
		p.As = "posts"
	}
	if p.Page < 1 {
		p.Page = 1
	}
	if p.Limit < 1 {
		p.Limit = 1
	}
	if p.Limit > maxSearchLimit {
		p.Limit = maxSearchLimit
	}
	return p
}

// searchHandler serves GET /api/aerun/search (contract §6.2).
//
// Empty q with no author filter is an empty result, not a full-table dump.
// A bare author filter lists that author's indexed posts (the profile
// «Сообщения автора» tab reads through the same route in Sprint 6).
func searchHandler(e *core.RequestEvent) error {
	p := parseSearchParams(e)
	matchExpr, terms := buildSearchMatch(p.Q, p.In)
	hasAuthor := strings.TrimSpace(p.Author) != ""
	authorIDs, charIDs, guestPattern, authorErr := resolveAuthorIDs(e.App, p.Author, p.ExactAuthor)
	if authorErr != nil {
		return internalError("failed to resolve author filter", authorErr)
	}
	if matchExpr == "" && !hasAuthor {
		return emptySearchResponse(e, p)
	}
	if !searchFtsAvailable(e.App) {
		return emptySearchResponse(e, p)
	}

	acc := AccessFrom(e)
	viewerID := viewerIDFromEvent(e)

	// Scope: topic > category > every category the caller may read.
	var scopeCatIDs []string
	switch {
	case p.TopicID != "":
		allowed, topic, err := canViewTopic(e.App, acc, p.TopicID)
		if err != nil || !allowed || topic == nil || !hiddenTopicGate(e.App, acc, viewerID, topic) {
			return validationError("topic not accessible or not found")
		}
	case p.CategoryID != "":
		allowed, err := canViewCategory(e.App, acc, p.CategoryID)
		if err != nil || !allowed {
			return validationError("category not accessible or not found")
		}
	default:
		ids, err := resolveAllowedCategoryIDs(e.App, acc)
		if err != nil {
			return internalError("failed to resolve visible categories", err)
		}
		if len(ids) == 0 {
			return emptySearchResponse(e, p)
		}
		scopeCatIDs = ids
	}

	params := dbx.Params{}
	var where []string
	if matchExpr != "" {
		where = append(where, searchFtsTable+" MATCH {:match}")
		params["match"] = matchExpr
	}
	if p.TopicID != "" {
		where = append(where, "topic_id = {:scope_topic}")
		params["scope_topic"] = p.TopicID
	} else if p.CategoryID != "" {
		where = append(where, "category_id = {:scope_cat}")
		params["scope_cat"] = p.CategoryID
	} else {
		ph := make([]string, 0, len(scopeCatIDs))
		for i, id := range scopeCatIDs {
			key := "cat" + itoaPM(i)
			ph = append(ph, "{:"+key+"}")
			params[key] = id
		}
		where = append(where, "category_id IN ("+strings.Join(ph, ",")+")")
	}
	if hasAuthor {
		cond, bindErr := searchAuthorCondition(params, authorIDs, charIDs, guestPattern)
		if bindErr != nil {
			return bindErr
		}
		if cond == "" {
			return emptySearchResponse(e, p)
		}
		where = append(where, cond)
	}

	orderBy := "ORDER BY p.created DESC, p.id DESC"
	if p.Sort == "relevance" && matchExpr != "" {
		orderBy = "ORDER BY rank ASC, p.created DESC, p.id DESC"
	} else if p.Sort == "created" && p.Order == "asc" {
		orderBy = "ORDER BY p.created ASC, p.id ASC"
	}
	params["cand_limit"] = maxSearchCandidates

	// FTS5 exposes the auxiliary `rank` column only for MATCH scans; an
	// author-only browse has no MATCH clause, so selecting f.rank there
	// fails the whole query (500). Without keywords every candidate ranks
	// equally, so the constant 0 keeps the scan shape identical.
	rankExpr := "0 AS rank"
	if matchExpr != "" {
		rankExpr = "f.rank AS rank"
	}

	query := "SELECT f.post_id AS post_id, f.topic_id AS topic_id, f.category_id AS category_id, " +
		"f.title AS title, f.author_name AS author_name, " + rankExpr + ", p.created AS created " +
		"FROM " + searchFtsTable + " f JOIN posts p ON p.id = f.post_id " +
		"WHERE " + strings.Join(where, " AND ") + " " + orderBy + " LIMIT {:cand_limit}"

	var candidates []searchCandidate
	if err := e.App.DB().NewQuery(query).Bind(params).All(&candidates); err != nil {
		return internalError("search query failed", err)
	}

	hits, err := filterSearchCandidates(e.App, candidates, p, terms, acc, viewerID)
	if err != nil {
		return internalError("failed to filter search results", err)
	}

	if p.As == "topics" {
		return searchTopicsResponse(e, p, hits, terms, acc, viewerID)
	}
	return searchPostsResponse(e, p, hits, terms, acc, viewerID)
}

// filterSearchCandidates re-checks every FTS candidate against the LIVE
// rows: draft/pending/rejected posts are gone from the public feed even if
// a stale index row survived, and a hit inside a still-hidden topic is kept
// only for its author and moderate_content holders. The [hide] Zero
// Leakage re-check (searchMatchesVisible) runs last, per candidate.
func filterSearchCandidates(app core.App, candidates []searchCandidate, p searchParams, terms []string, acc AccessContext, viewerID string) ([]searchHit, error) {
	postsByID := make(map[string]*core.Record, len(candidates))
	topicIDs := make([]string, 0)
	seenTopic := map[string]bool{}
	for _, c := range candidates {
		if _, ok := postsByID[c.PostID]; ok {
			continue
		}
		post, err := app.FindRecordById(postsCollectionName, c.PostID)
		if err != nil || post == nil || post.GetBool("is_draft") || !isPostApproved(post) {
			continue
		}
		postsByID[c.PostID] = post
		if !seenTopic[c.TopicID] {
			seenTopic[c.TopicID] = true
			topicIDs = append(topicIDs, c.TopicID)
		}
	}
	topicsByID := make(map[string]*core.Record, len(topicIDs))
	for _, tid := range topicIDs {
		if topic, err := app.FindRecordById(topicsCollectionName, tid); err == nil && topic != nil {
			topicsByID[tid] = topic
		}
	}
	publicVisible := publiclyVisibleTopicIDs(app, topicIDs)

	hits := make([]searchHit, 0, len(postsByID))
	for _, c := range candidates {
		post, ok := postsByID[c.PostID]
		if !ok {
			continue
		}
		topic, ok := topicsByID[c.TopicID]
		if !ok || topic == nil {
			continue
		}
		if !publicVisible[c.TopicID] && !topicVisibleToReader(app, acc, viewerID, topic) {
			continue
		}
		if !searchMatchesVisible(app, post, topic, p, terms, acc, viewerID) {
			continue
		}
		hits = append(hits, searchHit{cand: c, candAuthor: c.AuthorName, post: post, topic: topic})
	}
	return hits, nil
}

func emptySearchResponse(e *core.RequestEvent, p searchParams) error {
	return e.JSON(http.StatusOK, map[string]any{
		"as": p.As, "page": p.Page, "per_page": p.Limit,
		"total": 0, "total_pages": 0, "query": p.Q, "topic_id": p.TopicID,
		"items": []map[string]any{}, "request_id": requestIDFrom(e),
	})
}

func paginateSearchHits(hits []searchHit, p searchParams) (page []searchHit, total, totalPages int) {
	total = len(hits)
	if total > 0 {
		totalPages = (total + p.Limit - 1) / p.Limit
	}
	start := (p.Page - 1) * p.Limit
	if start > total {
		start = total
	}
	end := start + p.Limit
	if end > total {
		end = total
	}
	return hits[start:end], total, totalPages
}

// sortSearchHits applies the Go-side sort keys SQL cannot express over the
// FTS table (author/title/category live on joined rows). `created` and
// `relevance` arrive pre-ordered from SQL; the sort here only has to stay
// total and stable, so created/relevance keep SQL order via SliceStable
// with a no-op comparator on the primary key.
func sortSearchHits(hits []searchHit, p searchParams) {
	primary := func(a, b searchHit) int { return 0 }
	switch p.Sort {
	case "author":
		primary = func(a, b searchHit) int {
			aa, bb := strings.ToLower(a.candAuthor), strings.ToLower(b.candAuthor)
			switch {
			case aa < bb:
				return -1
			case aa > bb:
				return 1
			}
			return 0
		}
	case "title":
		primary = func(a, b searchHit) int {
			at, bt := strings.ToLower(a.topic.GetString("title")), strings.ToLower(b.topic.GetString("title"))
			switch {
			case at < bt:
				return -1
			case at > bt:
				return 1
			}
			return 0
		}
	case "category":
		primary = func(a, b searchHit) int {
			ac, bc := a.topic.GetString("category_id"), b.topic.GetString("category_id")
			switch {
			case ac < bc:
				return -1
			case ac > bc:
				return 1
			}
			return 0
		}
	}
	asc := p.Order == "asc"
	sort.SliceStable(hits, func(i, j int) bool {
		if c := primary(hits[i], hits[j]); c != 0 {
			if asc {
				return c < 0
			}
			return c > 0
		}
		// Tiebreak: created follows `order`; the post id keeps the order
		// total without depending on storage order.
		if hits[i].cand.Created != hits[j].cand.Created {
			if asc {
				return hits[i].cand.Created < hits[j].cand.Created
			}
			return hits[i].cand.Created > hits[j].cand.Created
		}
		if asc {
			return hits[i].cand.PostID < hits[j].cand.PostID
		}
		return hits[i].cand.PostID > hits[j].cand.PostID
	})
}

// ── Response builders ──────────────────────────────────────────────────────

// searchPostsResponse renders `as=posts`: one card per surviving post,
// newest page cut AFTER filtering, so `total` never counts a dropped row.
func searchPostsResponse(e *core.RequestEvent, p searchParams, hits []searchHit, terms []string, acc AccessContext, viewerID string) error {
	sortSearchHits(hits, p)
	page, total, totalPages := paginateSearchHits(hits, p)

	payloads := make([]map[string]any, 0, len(page))
	catNames := map[string]string{}
	for _, h := range page {
		sanitized := sanitizeContentForViewer(e.App, h.post, acc, viewerID)
		catID := h.topic.GetString("category_id")
		catName, ok := catNames[catID]
		if !ok {
			catName = ""
			if cat, err := e.App.FindRecordById(categoriesCollectionName, catID); err == nil && cat != nil {
				// labelFromRecord is the bilingual {en, ru} shape every
				// other category payload uses; the search card renders
				// through the same i18n-aware label the board shows.
				catName = cat.GetString("name")
				_ = labelFromRecord(cat, "name_i18n", "name")
			}
			catNames[catID] = catName
		}
		payload := map[string]any{
			"id":                h.post.Id,
			"topic_id":          h.topic.Id,
			"topic_title":       h.topic.GetString("title"),
			"category_id":       catID,
			"category_name":     catName,
			"created":           h.post.GetDateTime("created").String(),
			"highlighted_title": highlightSearchTerms(h.topic.GetString("title"), terms),
			"snippet":           generateSearchSnippet(sanitized, terms),
		}
		payload["author"] = authorDTOFromRecord(h.post)
		payloads = append(payloads, payload)
	}
	// Author decoration resolves display_name/character/role badges through
	// the same pass every other post surface uses.
	decoratePostAuthors(e.App, payloads, readerFromAccess(acc, viewerID != "", viewerID))

	return e.JSON(http.StatusOK, map[string]any{
		"as": p.As, "page": p.Page, "per_page": p.Limit,
		"total": total, "total_pages": totalPages, "query": p.Q, "topic_id": p.TopicID,
		"items": payloads, "request_id": requestIDFrom(e),
	})
}

// searchTopicsResponse renders `as=topics`: hits grouped by topic (the
// best-ranked surviving post per topic decides the row order), each row a
// decorated topicPayload so TopicRow renders it unchanged.
func searchTopicsResponse(e *core.RequestEvent, p searchParams, hits []searchHit, terms []string, acc AccessContext, viewerID string) error {
	sortSearchHits(hits, p)

	seen := map[string]bool{}
	var topicHits []searchHit
	for _, h := range hits {
		if seen[h.topic.Id] {
			continue
		}
		seen[h.topic.Id] = true
		topicHits = append(topicHits, h)
	}
	page, total, totalPages := paginateSearchHits(topicHits, p)

	payloads := make([]map[string]any, 0, len(page))
	for _, h := range page {
		payload := topicPayload(h.topic)
		payload["highlighted_title"] = highlightSearchTerms(h.topic.GetString("title"), terms)
		catID := h.topic.GetString("category_id")
		payload["category_id"] = catID
		if cat, err := e.App.FindRecordById(categoriesCollectionName, catID); err == nil && cat != nil {
			payload["category_name"] = labelFromRecord(cat, "name_i18n", "name")
		}
		payloads = append(payloads, payload)
	}
	decorateTopicAuthors(e.App, payloads)

	return e.JSON(http.StatusOK, map[string]any{
		"as": p.As, "page": p.Page, "per_page": p.Limit,
		"total": total, "total_pages": totalPages, "query": p.Q, "topic_id": p.TopicID,
		"items": payloads, "request_id": requestIDFrom(e),
	})
}
