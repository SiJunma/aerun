package pocketbase

// User counter recompute (post-import pass, map §5 "derived data is
// recomputed, never copied").
//
// The legacy snapshot carries cached post_count/topics_count/reputation values
// and the rehearsal already reports where they disagree with the real rows
// (importer.Reconcile). Those cached numbers are never written to the target:
// this pass derives every counter from the rows that actually exist, which is
// the only value that cannot go stale.
//
// It is also the repair tool. A counter that is only ever moved by a command
// starts at zero, so a database populated by the import (or by direct PB edits)
// has correct columns and wrong numbers until this runs. It is idempotent: it
// recomputes from the rows every time, so running it twice is
// indistinguishable from running it once, and a value that is already correct
// is reported as unchanged rather than rewritten.
//
// The post/topic predicates are the ones the schema documents: non-deleted
// rows, drafts excluded. They are stated as SQL here rather than reusing the
// command layer's incremental arithmetic on purpose — an independent
// derivation is what makes this a real recompute instead of a second place
// that can drift the same way.

import (
	"fmt"
	"sort"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// UserCounterRecomputeReport states what a recompute run changed.
type UserCounterRecomputeReport struct {
	// Updated and Unchanged hold user record ids (not legacy uids): this pass
	// works on the target rows and never reads the staging ledger, so the id is
	// the only identity both sides share.
	Updated   []string
	Unchanged []string
	// Values maps a user id to the counters the pass derived for it, so a run
	// is auditable: "why does this member have 4 posts" is answerable from the
	// report without querying the database. It is populated in dry runs too.
	Values map[string]UserCounters
}

// UserCounters is one user's derived activity counters.
type UserCounters struct {
	Posts     int
	Topics    int
	Rep       int
	GamePosts int
}

// Changed reports whether the recompute modified anything.
func (r UserCounterRecomputeReport) Changed() bool {
	return len(r.Updated) > 0
}

// UserCounterRecomputeOptions configures one pass.
type UserCounterRecomputeOptions struct {
	// DryRun derives every counter and reports the result without writing, so
	// the operator can see the exact outcome against a snapshot first. The
	// derivation is identical to a real run — only the Save is skipped — so
	// "would_update=N" is a promise the real run keeps.
	DryRun bool
}

// RecomputeUserCounters rebuilds users.posts_count, users.topics_count and
// users.reputation from the posts, topics and reputation_votes rows.
//
// reputation is recomputed too even though the command layer already maintains
// it: the vote commands only run from the cutover onwards, so an imported
// database has no votes to have moved it, and the legacy reputation logs are
// the authority for the pre-cutover period.
//
// The whole pass runs in one transaction: a failure halfway through would leave
// half the board with real counts and half with zeros, which is worse than not
// having run at all because it looks authoritative.
func RecomputeUserCounters(app core.App, opts UserCounterRecomputeOptions) (UserCounterRecomputeReport, error) {
	report := UserCounterRecomputeReport{Values: map[string]UserCounters{}}

	postsCount, err := countByAuthor(app, postsCollectionName, countablePostRows)
	if err != nil {
		return UserCounterRecomputeReport{}, fmt.Errorf("count posts: %w", err)
	}
	topicsCount, err := countByAuthor(app, topicsCollectionName, countableTopicRows)
	if err != nil {
		return UserCounterRecomputeReport{}, fmt.Errorf("count topics: %w", err)
	}
	reputation, err := sumVotes(app)
	if err != nil {
		return UserCounterRecomputeReport{}, fmt.Errorf("sum reputation: %w", err)
	}

	usersCol, err := app.FindCollectionByNameOrId(usersCollectionName)
	if err != nil {
		return UserCounterRecomputeReport{}, fmt.Errorf("users collection unavailable: %w", err)
	}
	// A collection that predates 1767100000 has no counter columns. Adding them
	// is the migration's job, so the pass reports nothing rather than writing a
	// column that does not exist.
	if usersCol.Fields.GetByName("posts_count") == nil ||
		usersCol.Fields.GetByName("topics_count") == nil ||
		usersCol.Fields.GetByName("reputation") == nil {
		return report, fmt.Errorf(
			"users collection has no counter columns; run the migrations first")
	}

	hasGamePostCount := usersCol.Fields.GetByName("game_post_count") != nil
	var gamePostsCount map[string]int
	if hasGamePostCount {
		gamePostsCount, err = countGamePostsByAuthor(app)
		if err != nil {
			return UserCounterRecomputeReport{}, fmt.Errorf("count game posts: %w", err)
		}
	}

	users, err := app.FindAllRecords(usersCol)
	if err != nil {
		return UserCounterRecomputeReport{}, fmt.Errorf("read users: %w", err)
	}
	for _, rec := range users {
		report.Values[rec.Id] = UserCounters{
			Posts:     postsCount[rec.Id],
			Topics:    topicsCount[rec.Id],
			Rep:       reputation[rec.Id],
			GamePosts: gamePostsCount[rec.Id],
		}
	}

	if opts.DryRun {
		for _, rec := range users {
			if userCountersCurrent(rec, report.Values[rec.Id], hasGamePostCount) {
				report.Unchanged = append(report.Unchanged, rec.Id)
				continue
			}
			report.Updated = append(report.Updated, rec.Id)
		}
		sort.Strings(report.Updated)
		sort.Strings(report.Unchanged)
		return report, nil
	}

	err = app.RunInTransaction(func(txApp core.App) error {
		for _, rec := range users {
			want := report.Values[rec.Id]
			if userCountersCurrent(rec, want, hasGamePostCount) {
				report.Unchanged = append(report.Unchanged, rec.Id)
				continue
			}

			rec.Set("posts_count", want.Posts)
			rec.Set("topics_count", want.Topics)
			rec.Set("reputation", want.Rep)
			if hasGamePostCount {
				rec.Set("game_post_count", want.GamePosts)
			}
			if err := txApp.Save(rec); err != nil {
				return fmt.Errorf("update counters for %s: %w", rec.Id, err)
			}
			report.Updated = append(report.Updated, rec.Id)
		}
		return nil
	})
	if err != nil {
		return UserCounterRecomputeReport{}, err
	}

	sort.Strings(report.Updated)
	sort.Strings(report.Unchanged)
	return report, nil
}

// userCountersCurrent reports whether a record already holds the derived
// values, which is what makes the pass idempotent: a correct row is left
// alone and reported as unchanged instead of being rewritten on every run.
func userCountersCurrent(rec *core.Record, want UserCounters, checkGame bool) bool {
	ok := rec.GetInt("posts_count") == want.Posts &&
		rec.GetInt("topics_count") == want.Topics &&
		rec.GetInt("reputation") == want.Rep
	if checkGame {
		ok = ok && rec.GetInt("game_post_count") == want.GamePosts
	}
	return ok
}

// adjustUserPostCount moves a user's denormalized post counter by delta inside
// the caller's transaction.
//
// It refuses to go below zero and clamps there instead of writing a negative
// number: a counter that reads -1 is a bug report waiting to happen, whereas a
// counter stuck at 0 is merely imprecise and is repaired by
// RecomputeUserCounters. The clamp is the second line of defence — the first is
// that every caller moves the counter in the same transaction as the row that
// justifies the move, so the two cannot disagree after a crash.
//
// A user id that does not resolve is NOT an error. Posts and topics are
// imported with author ids mapped through the identity table, and a post whose
// author was dropped has no users row to write to. Failing the whole
// transaction there would make one orphan post block a topic from being
// created.
func adjustUserPostCount(txApp core.App, userID string, delta int) error {
	return adjustUserCount(txApp, userID, "posts_count", delta)
}

// adjustUserTopicCount is adjustUserPostCount for topics_count.
func adjustUserTopicCount(txApp core.App, userID string, delta int) error {
	return adjustUserCount(txApp, userID, "topics_count", delta)
}

// adjustUserGamePostCount adjusts users.game_post_count by delta inside txApp.
func adjustUserGamePostCount(txApp core.App, userID string, delta int) error {
	return adjustUserCount(txApp, userID, "game_post_count", delta)
}

// countGamePostsByAuthor returns the exact game_post_count for every account
// author from current rows: published non-opening posts inside topics where
// is_game_topic = true.
func countGamePostsByAuthor(app core.App) (map[string]int, error) {
	topicsCol, err := app.FindCachedCollectionByNameOrId(topicsCollectionName)
	if err != nil || topicsCol == nil || topicsCol.Fields.GetByName("is_game_topic") == nil {
		return map[string]int{}, nil
	}
	type authorCount struct {
		AuthorID string `db:"author_id"`
		Cnt      int    `db:"cnt"`
	}
	var rows []authorCount
	query := "WITH ranked AS (" +
		"SELECT p.author_id, ROW_NUMBER() OVER (PARTITION BY p.topic_id ORDER BY p.created ASC, p.id ASC) AS rn " +
		"FROM " + postsCollectionName + " p " +
		"JOIN " + topicsCollectionName + " t ON t.id = p.topic_id " +
		// Approved only (plan §2: «включая игровые посты»): a pending game
		// reply counts when approved, never before. The rn>1 opening-post
		// exclusion now partitions over APPROVED rows, so an unapproved
		// opener does not consume the slot.
		"WHERE t.is_game_topic = true AND (p.is_draft = false OR p.is_draft IS NULL)" +
		" AND (p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = '')" +
		" AND (p.exclude_from_game_count = false OR p.exclude_from_game_count IS NULL)" +
		") SELECT author_id, COUNT(*) AS cnt FROM ranked WHERE rn > 1 AND author_id != '' GROUP BY author_id"
	if err := app.DB().NewQuery(query).All(&rows); err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, row := range rows {
		if row.AuthorID != "" {
			out[row.AuthorID] = row.Cnt
		}
	}
	return out, nil
}

// recomputeGamePostCountsForUsers recalculates `users.game_post_count` for a
// specific set of account IDs inside the caller's transaction so toggling
// `is_game_topic`, moving posts, or bulk-marking a category stays exact.
func recomputeGamePostCountsForUsers(txApp core.App, userIDs []string) error {
	if len(userIDs) == 0 {
		return nil
	}
	usersCol, err := txApp.FindCachedCollectionByNameOrId(usersCollectionName)
	if err != nil || usersCol == nil || usersCol.Fields.GetByName("game_post_count") == nil {
		return nil
	}
	unique := make([]string, 0, len(userIDs))
	seen := make(map[string]bool, len(userIDs))
	for _, uid := range userIDs {
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		unique = append(unique, uid)
	}
	if len(unique) == 0 {
		return nil
	}

	counts, err := countGamePostsByAuthor(txApp)
	if err != nil {
		return internalError("failed to count game posts", err)
	}
	for _, uid := range unique {
		u, err := txApp.FindRecordById(usersCol, uid)
		if err != nil || u == nil {
			continue
		}
		want := counts[uid]
		if u.GetInt("game_post_count") == want {
			continue
		}
		u.Set("game_post_count", want)
		if err := txApp.Save(u); err != nil {
			return internalError("failed to update user game_post_count", err)
		}
	}
	return nil
}

// topicPublishedAuthorIDs returns distinct account author IDs with at least one
// published post in topicID.
func topicPublishedAuthorIDs(app core.App, topicID string) ([]string, error) {
	type row struct {
		AuthorID string `db:"author_id"`
	}
	var rows []row
	if err := app.DB().NewQuery(
		"SELECT DISTINCT author_id FROM " + postsCollectionName +
			" WHERE topic_id = {:topic} AND author_id != '' AND (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')",
	).Bind(dbx.Params{"topic": topicID}).All(&rows); err != nil {
		return nil, err
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		if r.AuthorID != "" {
			out = append(out, r.AuthorID)
		}
	}
	return out, nil
}

// adjustUserCount applies a delta to one of the denormalized user counters,
// clamping the result at zero (see applyUserCountDelta).
func adjustUserCount(txApp core.App, userID, field string, delta int) error {
	return applyUserCountDelta(txApp, userID, field, delta, true)
}

// adjustUserReputation moves a user's denormalized reputation by delta WITHOUT
// the zero clamp the count helpers apply.
//
// A negative score is legitimate here: reputation is the sum of vote values, and
// downvotes are negative. Clamping would make this helper disagree with
// sumVotes, which derives the same field from the same rows and does not clamp —
// and a command layer that disagrees with the repair tool is how drift comes
// back (see the deletion rules in
// markdowns/POST_DELETE_WIPED_TOPIC_INCIDENT.md).
func adjustUserReputation(txApp core.App, userID string, delta int) error {
	return applyUserCountDelta(txApp, userID, "reputation", delta, false)
}

// applyUserCountDelta is the shared body. An unresolvable user or a missing
// column is deliberately NOT an error: the import maps author ids through the
// identity table, so a row whose author was dropped has nowhere to write, and
// failing there would make one orphan post block an unrelated command.
func applyUserCountDelta(txApp core.App, userID, field string, delta int, clampAtZero bool) error {
	if userID == "" || delta == 0 {
		return nil
	}
	usersCol, err := txApp.FindCachedCollectionByNameOrId(usersCollectionName)
	if err != nil || usersCol == nil || usersCol.Fields.GetByName(field) == nil {
		// Pre-1767100000 collection; the recompute pass is the fix.
		return nil
	}
	user, err := txApp.FindRecordById(usersCol, userID)
	if err != nil || user == nil {
		// See the doc comment: an unresolvable author is not fatal.
		return nil
	}
	next := user.GetInt(field) + delta
	if clampAtZero && next < 0 {
		next = 0
	}
	user.Set(field, next)
	if err := txApp.Save(user); err != nil {
		return internalError("failed to update user "+field, err)
	}
	return nil
}

// countablePostRows and countableTopicRows are the two predicates the counters
// are defined by. They are separate statements, not one shared query with a
// NULL-tolerant extra condition: `topics` has no `is_draft` column at all, and
// SQLite raises "no such column" on an unknown identifier rather than treating
// it as NULL, so a single statement covering both tables would fail outright
// the moment it was pointed at topics.
//
// The rule is EXISTENCE, not visibility: count the rows that are really there.
// A deleted post or topic has no row at all (1767700000 dropped the `deleted`
// column and made deletion a hard delete), so there is nothing left to exclude —
// which is precisely why this predicate can no longer disagree with the feed.
// Before that change this read `deleted = false AND is_draft = false` while
// listPostsHandler filtered drafts only, so a tombstone sat in the feed and was
// missing from the counter, and the counter is the pagination window.
//
// A DRAFT is the one thing excluded: it is authored content the forum has
// never shown, so counting it would make a member's number disagree with what
// anyone can read. Drafts are promoted to real posts by publishDraft, which is
// where the author's count increments.
//
// Nothing here mentions the topic's own state. A post inside a topic a member
// has hidden from themselves still counts, and so does one inside a topic the
// admin board does not display — the counter answers "how much did this person
// write", and a per-viewer visibility filter (the planned blocklist) must never
// touch it. This is the property that lets a post be hidden from one reader
// while remaining a real, counted post for everyone else.
const (
	countablePostRows = "is_draft = false OR is_draft IS NULL" +
		" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')"
	// countableTopicRows counts only PUBLICLY VISIBLE topics: a topic whose
	// opening post is unapproved is hidden from every public list, so it must
	// not count toward its author's topics_count either (plan §2 — «неодобренная
	// тема не увеличивает счётчик тем … автора»). The opening-post test is the
	// same EXISTS the topic lists use (publiclyVisibleTopicIDs).
	countableTopicRows = "EXISTS (SELECT 1 FROM posts p2 WHERE p2.topic_id = topics.id" +
		" AND (p2.is_draft = false OR p2.is_draft IS NULL)" +
		" AND (p2.moderation_state = 'approved' OR p2.moderation_state IS NULL OR p2.moderation_state = '')" +
		" AND p2.id = (SELECT id FROM posts p3 WHERE p3.topic_id = topics.id" +
		" AND (p3.is_draft = false OR p3.is_draft IS NULL) ORDER BY p3.created ASC, p3.id ASC LIMIT 1))"
)

// countByAuthor counts the countable rows of a collection per author_id.
//
// The table name and the predicate are interpolated because SQLite cannot bind
// either. Both call sites pass a package constant, never request data, so there
// is no injection surface here.
//
// An EMPTY predicate is the "every row counts" case — countableTopicRows, since
// a deleted topic no longer has a row left to exclude. Emitting `WHERE ` with
// nothing after it is a syntax error in SQLite, so the clause is dropped rather
// than concatenated blindly.
func countByAuthor(app core.App, collection, predicate string) (map[string]int, error) {
	type authorCount struct {
		AuthorID string `db:"author_id"`
		Cnt      int    `db:"cnt"`
	}
	var rows []authorCount

	query := fmt.Sprintf("SELECT author_id, COUNT(*) AS cnt FROM %s", collection)
	if predicate != "" {
		query += " WHERE " + predicate
	}
	query += " GROUP BY author_id"

	if err := app.DB().NewQuery(query).All(&rows); err != nil {
		return nil, err
	}

	out := make(map[string]int, len(rows))
	for _, row := range rows {
		if row.AuthorID == "" {
			continue
		}
		out[row.AuthorID] = row.Cnt
	}
	return out, nil
}

// sumVotes sums reputation_votes per target_id.
//
// EVERY vote counts — profile votes and post votes alike. This was previously
// restricted to profile votes (`post_id = ”`) on the reasoning that a post vote
// "already moved the author as a side effect", so counting it again would double
// it. That reasoning was wrong in a way that mattered: the side effect it named
// is exactly the thing being recomputed. A post vote moves BOTH posts.reputation
// and users.reputation in one command (reputation.go, the create and replace
// paths both do `targetUser.Set("reputation", ... + val)`), so leaving post votes
// out rebuilds a base that the command layer does not agree with — the first live
// post vote after cutover would move a member by a delta computed from a
// different total than every other vote they ever received.
//
// Checked against the 2026-09 export rather than argued: the legacy cached
// `reputation` matches the all-votes sum for 10 of 11 users, and the
// profile-only sum for 4. The single all-votes mismatch is off by one point,
// which is the legacy cache drift this whole pass exists to discard.
//
// The two partial unique indexes from 1766300000 still make the sum safe: one
// vote per (voter, post) and one per (voter, profile), so re-voting replaces
// rather than accumulates and the total cannot be inflated.
func sumVotes(app core.App) (map[string]int, error) {
	type targetTotal struct {
		TargetID string `db:"target_id"`
		Total    int    `db:"total"`
	}
	var rows []targetTotal
	// A vote counts only while the thing it was cast on EXISTS. Deleting a post
	// or a topic now removes the row, and deletePostHandler / deleteTopicPosts
	// remove the vote rows in the same transaction, so the two cannot drift: if
	// a vote is still here, its post and topic are still here too.
	//
	// The EXISTS clauses are therefore no longer a correctness requirement for
	// the normal path — they are what makes this pass agree with a database that
	// reached that state some other way (a partial older import, a hand-edited
	// row, a restore). Keeping them costs a subquery and removes a whole class
	// of "recompute silently re-grants what the delete paid back", which is the
	// drift class be6ca82 had to repair by hand on Firestore.
	//
	// Profile votes (empty post_id) are about the person, not a topic, so they
	// are unconditional.
	if err := app.DB().NewQuery(
		"SELECT target_id, SUM(value) AS total FROM " + reputationVotesCollectionName +
			" WHERE post_id = '' OR post_id IN (" +
			"SELECT id FROM posts WHERE (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')" +
			" AND topic_id IN (SELECT id FROM topics))" +
			" GROUP BY target_id",
	).All(&rows); err != nil {
		return nil, err
	}

	out := make(map[string]int, len(rows))
	for _, row := range rows {
		if row.TargetID == "" {
			continue
		}
		out[row.TargetID] = row.Total
	}
	return out, nil
}
