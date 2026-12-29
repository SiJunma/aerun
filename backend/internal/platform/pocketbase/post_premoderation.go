package pocketbase

// Post premoderation (PLAN_Post_Premoderation.md).
//
// A post in a premoderated topic/category is stored with
// moderation_state = "pending": it exists, but until a holder of
// moderate_content approves it, it is visible only to its author and to
// staff, moves no counter, does not advance last_post, and notifies nobody.
// Rejection stores "rejected" plus the (optional) reason; the author keeps
// seeing their own post with the reason and an edit returns it to "pending".
//
// The master toggle (forum_settings.enable_post_premoderation, off by
// default) gates only the TRIGGER: with it off, new posts are never born
// pending. Rows already pending stay exactly as they are — the filter does
// not consult the toggle, because "the feature is off" must never publish a
// post nobody reviewed (§0: «данные не трогаются»).
//
// INVARIANTS (§6): every read path in this package filters through
// readerPostsExpr / countablePostsExpr / topicPubliclyVisible, and every
// counter derivation counts approved rows only. scripts/
// check-premoderation-visibility.mjs pins that contract statically.
//
// ECONOMY SEAM (§2): no economy code exists on this branch yet. When the
// economy lands, its post-creation accrual MUST be gated on isPostApproved
// (or called from approvePostTx, where the post becomes approved) alongside
// the counter moves below — both move at the same points.

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
)

const (
	moderationApproved = "approved"
	moderationPending  = "pending"
	moderationRejected = "rejected"

	maxModerationReasonLen = 512
	maxBatchApproveIDs     = 200
)

// moderationStateOf reads a post's stored state. "" (a row written before
// migration 1799300000, or by an older binary) is approved — the column
// default the migration states, read back here so an un-migrated row can
// never vanish from the feed.
func moderationStateOf(record *core.Record) string {
	if record == nil {
		return moderationApproved
	}
	switch record.GetString("moderation_state") {
	case moderationPending, moderationRejected:
		return record.GetString("moderation_state")
	default:
		return moderationApproved
	}
}

func isPostApproved(record *core.Record) bool {
	return moderationStateOf(record) == moderationApproved
}

// canModerateContent is the premoderation audience and the approve/reject
// gate: holders of the existing moderate_content key (§3 — no new
// permission). isTopicStaff reads the same key among others; the plan names
// moderate_content holders specifically, so this helper is the narrower one.
func canModerateContent(acc AccessContext) bool {
	return auth.Has(acc.Permissions, auth.PermModerateContent)
}

// postVisibleTo reports whether `viewerID` may see this post row: approved
// posts are public within their category; a pending/rejected post is
// visible to its author and to moderate_content holders. Authorship is
// matched two ways: an account post by author_id == viewerID, a guest post
// by guest_principal_id == the verified guest principal resolved into the
// access context (acc.GuestPrincipalID, from the HttpOnly capability
// cookie — the forum knows this browser wrote the post, so the author
// keeps seeing it while it waits, instead of the post flashing on the
// optimistic card and vanishing on the next read). An empty principal
// never matches: a guest without a verified cookie is anonymous here.
func postVisibleTo(record *core.Record, viewerID string, acc AccessContext) bool {
	if record == nil {
		return false
	}
	if isPostApproved(record) {
		return true
	}
	if canModerateContent(acc) {
		return true
	}
	if viewerID != "" && record.GetString("author_id") == viewerID {
		return true
	}
	return acc.GuestPrincipalID != "" && record.GetString("guest_principal_id") == acc.GuestPrincipalID
}

// approvedPostsExpr is the public-feed predicate: non-draft AND approved.
// The moderation half is NULL-tolerant for the same reason the draft half
// is: rows predating the column carry NULL, and NULL means approved.
func approvedPostsExpr() dbx.Expression {
	// The is_draft half is load-bearing, not decoration: a draft (and a
	// scheduled post, which rides on is_draft) carries moderation_state
	// ''/approved, so the moderation arm alone admits it into the public
	// feed. This predicate once shipped without the draft half and plain
	// drafts leaked into every reader's topic feed — caught by the
	// scheduled-posts invisibility test.
	return dbx.NewExp("((is_draft = {:no} OR is_draft IS NULL) AND (moderation_state = {:approved} OR moderation_state IS NULL OR moderation_state = ''))",
		dbx.Params{"no": false, "approved": moderationApproved})
}

// countablePostsExpr is the counter predicate: the same rows the public feed
// shows (non-draft, approved). Drafts were already excluded; premoderation
// extends the definition, so counters, last_post and stats all derive from
// one predicate.
func countablePostsExpr() dbx.Expression {
	return dbx.NewExp("((is_draft = {:no} OR is_draft IS NULL) AND (moderation_state = {:approved} OR moderation_state IS NULL OR moderation_state = ''))",
		dbx.Params{"no": false, "approved": moderationApproved})
}

// approvedPostsExpr (above) is the FEED predicate: approved non-draft rows
// only, for every reader alike. The topic feed (listPostsHandler) and its
// page math (resolveListPage) run on it, so a pending/rejected post never
// takes a numbered slot, never moves a page boundary and never shows up in
// the middle of the thread. Each reader's waiting posts ride ONE separate
// out-of-band list (queued_posts in the feed response, rendered by the
// client after the last published page, before the author's draft) —
// readerPostsExpr below remains the predicate for that queue and for the
// single-post / pinned-opening reads.

// readerPostsExpr returns the predicate for ONE reader's view of a topic's
// posts: staff (moderate_content) read everything non-draft; an author
// reads their own pending/rejected rows too; everyone else reads approved
// only. The author arm is keyed on author_id for accounts and on
// guest_principal_id for a guest whose verified principal rode in on the
// access context (see postVisibleTo) — so a guest author keeps seeing
// their own queued post in the feed instead of watching it vanish after
// the optimistic card. An empty principal adds no arm: an anonymous
// guest reads approved only.
func readerPostsExpr(acc AccessContext, viewerID string) dbx.Expression {
	if canModerateContent(acc) {
		return dbx.NewExp("(is_draft = {:no} OR is_draft IS NULL)", dbx.Params{"no": false})
	}
	params := dbx.Params{"no": false, "approved": moderationApproved}
	approvedArm := "(moderation_state = {:approved} OR moderation_state IS NULL OR moderation_state = '')"
	authorArms := []string{}
	if viewerID != "" {
		params["viewer"] = viewerID
		authorArms = append(authorArms, "author_id = {:viewer}")
	}
	if acc.GuestPrincipalID != "" {
		params["guest"] = acc.GuestPrincipalID
		authorArms = append(authorArms, "guest_principal_id = {:guest}")
	}
	if len(authorArms) == 0 {
		return approvedPostsExpr()
	}
	return dbx.NewExp("((is_draft = {:no} OR is_draft IS NULL) AND ("+approvedArm+" OR "+strings.Join(authorArms, " OR ")+"))", params)
}

// requiresApproval reports whether a new post in this topic must be approved
// first: the master toggle is on AND (the topic requires it OR its category
// does). The category is stronger — a topic inside a premoderated category
// cannot switch itself off (enforced at topic update).
func requiresApproval(app core.App, topic *core.Record) bool {
	if topic == nil || !loadForumSettings(app).EnablePostPremoderation {
		return false
	}
	if topic.GetBool("require_post_approval") {
		return true
	}
	catID := topic.GetString("category_id")
	if catID == "" {
		return false
	}
	cat, err := app.FindRecordById(categoriesCollectionName, catID)
	return err == nil && cat != nil && cat.GetBool("require_post_approval")
}

// requiresApprovalForCategory is requiresApproval at topic-creation time,
// before the topic row exists: master toggle AND (category OR the form's
// own require_post_approval choice).
func requiresApprovalForCategory(app core.App, category *core.Record, topicFlag bool) bool {
	if category == nil || !loadForumSettings(app).EnablePostPremoderation {
		return false
	}
	return topicFlag || category.GetBool("require_post_approval")
}

// premodexempt reports whether the caller is exempt from premoderation:
// holders of moderate_content are never queued (§1). This is the ONLY
// exemption — premoderation keys off the permission, never off a user flag.
func premodexempt(acc AccessContext) bool {
	return canModerateContent(acc)
}

// topicPubliclyVisible reports whether a topic may appear in public lists
// (topic feeds, index last-post, forum stats, unread sets). A topic whose
// opening post is not yet approved is hidden from everyone but its author
// and staff; once the first post is approved the topic is public — later
// pending replies do not re-hide it (§1/§3).
//
// "Opening post" is the earliest non-draft post by (created, id) — the same
// total order the feed uses everywhere (isTopicOpeningPost). A topic with no
// non-draft post at all (every post moved away) is a husk and stays hidden.
func topicPubliclyVisible(app core.App, topic *core.Record) bool {
	if topic == nil {
		return false
	}
	var opening struct {
		State string `db:"moderation_state"`
	}
	err := app.DB().NewQuery(
		"SELECT moderation_state FROM " + postsCollectionName +
			" WHERE topic_id = {:topic} AND (is_draft = false OR is_draft IS NULL)" +
			" ORDER BY created ASC, id ASC LIMIT 1",
	).Bind(dbx.Params{"topic": topic.Id}).One(&opening)
	if err != nil {
		return false
	}
	return opening.State == "" || opening.State == moderationApproved
}

// topicVisibleToReader extends topicPubliclyVisible with the two audiences
// who always see the topic: its author and staff. Authorship matches
// author_id for accounts and guest_principal_id (the verified principal
// in the access context) for a guest-authored topic — the same two arms
// as postVisibleTo, so a guest keeps their own hidden topic (with its
// pending indicator) in the lists and can open it by direct link. Used by
// the topic lists so a hidden topic still shows — with a pending
// indicator — to the people allowed to act on it (§3).
func topicVisibleToReader(app core.App, acc AccessContext, viewerID string, topic *core.Record) bool {
	return topicVisibleWithOpener(acc, viewerID, topic, topicPubliclyVisible(app, topic))
}

func topicVisibleWithOpener(acc AccessContext, viewerID string, topic *core.Record, published bool) bool {
	if published {
		return true
	}
	if canModerateContent(acc) {
		return true
	}
	if viewerID != "" && topic.GetString("author_id") == viewerID {
		return true
	}
	return acc.GuestPrincipalID != "" && topic.GetString("guest_principal_id") == acc.GuestPrincipalID
}

// hiddenTopicGate is the write/read gate for a topic whose opener is not yet
// approved (§1): only its author and moderate_content holders may act on it.
// Every handler that touches a topic by id — create-post, draft upsert and
// publish, subscribe, read-state, post reads and the reactions/voters reads
// below — must consult it, because knowing a hidden topic's id is not a
// capability (§6: an approved REPLY inside a still-hidden topic is just as
// invisible as the pending opener — the topic itself stays hidden until the
// opener itself is approved, so post-level checks are not enough). The
// caller answers with its own "not there" shape when this returns false.
func hiddenTopicGate(app core.App, acc AccessContext, viewerID string, topic *core.Record) bool {
	return topic != nil && topicVisibleToReader(app, acc, viewerID, topic)
}

// postPublishedSortExpr is the SQL sort key for ONE reader's post feed:
// the moment the post became PUBLIC. A post approved out of the queue
// publishes at its approval moment (moderated_at — the moment a
// moderator chose; moderators may publish queued posts in ANY order,
// and that order IS the feed order), every other post at its created.
// The CASE keys on moderation_state because moderated_at alone is not
// the publication moment on every row: a REJECTED post carries the
// rejection moment there, and reading it as publication would move a
// rejected-then-resubmitted post to where its rejection happened
// instead of where its approval later lands it. Never-moderated rows
// carry moderated_at as an EMPTY STRING, not NULL (PocketBase stores a
// zero DateTime that way), so the CASE excludes ” too — without that
// every approved post sorted by ” and the id tie-break alone decided
// the feed order. Such rows fall back to created, so ordinary topics sort
// exactly as before. The tie-break stays id ASC — the total order the
// pagination math relies on (and the reason batch approval stamps a
// strictly increasing moderated_at — see nextModeratedAt).
// postPublishedExpr is the publication-instant SQL fragment both
// sort expressions and the locate/cursor counts share, so the feed
// order and every page computation over it cannot drift apart.
// It is wrapped in parentheses because dbx's OrderBy quotes a bare
// column name (`QuoteColumnName`): a parenthesised fragment is
// recognised as raw SQL and passed through, a bare CASE is backticked
// into a nonexistent column named after the whole expression.
const postPublishedExpr = "(CASE WHEN moderation_state = 'approved' AND moderated_at IS NOT NULL AND moderated_at != '' THEN moderated_at ELSE created END)"

// The DESC twin for the "last published post" lookups
// (rebuildApprovedLastPost, rebuildTopicProjection) is passed at the
// call sites as OrderBy(postPublishedExpr+" DESC", "id DESC"):
// dbx's OrderBy quotes each argument as a column name unless it
// contains "(", so the axis and the id tie-breaker must travel as
// SEPARATE arguments — one combined "expr DESC, id DESC" string
// would be backticked wholesale into a nonexistent column.

// postPublishedAtOf is the Go twin of postPublishedSortExpr: the
// publication moment of one row. setLastPostProjection stores it into
// topics.last_post_created, so every topic-list surface (recency sort
// via sortCreatedOf, category last-post rows, unread comparisons)
// reads the same axis the feed sorts by — a post approved out of the
// queue is the topic's last word at its APPROVAL time, never at the
// moment its author wrote it.
func postPublishedAtOf(record *core.Record) types.DateTime {
	if record == nil {
		return types.DateTime{}
	}
	if moderationStateOf(record) == moderationApproved {
		if at := record.GetDateTime("moderated_at"); !at.IsZero() {
			return at
		}
	}
	return record.GetDateTime("created")
}

// nextModeratedAt stamps one moderation decision strictly after the
// previous one in the same transaction. approvePostTx consumes one
// types.NowDateTime() per call, and a batch approval of several posts
// inside ONE transaction can land inside the same millisecond — with
// the id tie-breaker taking over, the feed would then order the batch
// by post id (i.e. roughly by authorship), not by the order the
// moderator submitted them in. The approval moment is the moderator's
// chosen publication order, so each subsequent stamp steps one
// millisecond past the last: the feed order is the submission order,
// and no two rows share a publication instant they picked apart.
func nextModeratedAt(last types.DateTime) types.DateTime {
	now := types.NowDateTime()
	if now.After(last) {
		return now
	}
	return last.Add(1)
}

// sortCreatedOf is the recency key a topic sorts by in the lists (§3: «тема
// появляется в публичных списках с датой одобрения как датой публикации для
// сортировки»). A topic that was born public sorts by its last approved post;
// a topic born hidden (opener pending at creation) sorts by the approval
// moment instead — `last_post_created` alone would bury a long-queued topic
// at its original `created` position the day a moderator finally approves it.
//
// The comparison is done in Go over the two stored timestamps, never as a
// string max: PocketBase DateTime strings compare lexicographically only
// within one format, and the approval timestamp here is a fresh
// NowDateTime while the stored ones ride the column's format.
func sortCreatedOf(topic *core.Record) types.DateTime {
	if topic == nil {
		return types.DateTime{}
	}
	last := topic.GetDateTime("last_post_created")
	approvedAt := topic.GetDateTime("approved_at")
	if approvedAt.After(last) {
		return approvedAt
	}
	return last
}

// touchTopicSortAfterApproval stamps the approval moment onto a topic that
// becomes public through this approval, so the lists sort it by when it was
// approved, not by when its opener was written (§3). Only the transition
// stamps: a topic born public already carries approved_at = created (see
// createTopicHandler), and a RE-approval after a moderator edit must not
// move a live topic to the top of the list — approval keys off the opener
// becoming the visible first post, and that transition happens exactly once
// per topic (a pending opener can be approved only once; approval clears the
// pending state permanently).
func touchTopicSortAfterApproval(topic *core.Record, now types.DateTime) {
	if topic == nil {
		return
	}
	if topic.GetDateTime("approved_at").IsZero() {
		topic.Set("approved_at", now)
	}
}

// publiclyVisibleTopicIDs resolves, for a whole page of topics in ONE
// statement, which of them have an approved opening post. A topic maps to
// true iff its earliest non-draft post is approved; no posts at all is
// false (a husk stays out of public lists).
func publiclyVisibleTopicIDs(app core.App, topicIDs []string) map[string]bool {
	out := make(map[string]bool, len(topicIDs))
	if len(topicIDs) == 0 {
		return out
	}
	placeholders := make([]string, 0, len(topicIDs))
	params := dbx.Params{}
	for i, id := range topicIDs {
		key := "topic" + itoaPM(i)
		placeholders = append(placeholders, "{:"+key+"}")
		params[key] = id
	}
	type row struct {
		TopicID string `db:"topic_id"`
	}
	var rows []row
	query := "SELECT id AS topic_id FROM " + topicsCollectionName + " t WHERE t.id IN (" +
		strings.Join(placeholders, ",") + ") AND EXISTS (" +
		"SELECT 1 FROM " + postsCollectionName + " p WHERE p.topic_id = t.id" +
		" AND (p.is_draft = false OR p.is_draft IS NULL)" +
		" AND (p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = '')" +
		" AND p.id = (SELECT id FROM " + postsCollectionName + " p2 WHERE p2.topic_id = t.id" +
		" AND (p2.is_draft = false OR p2.is_draft IS NULL) ORDER BY p2.created ASC, p2.id ASC LIMIT 1)" +
		")"
	if err := app.DB().NewQuery(query).Bind(params).All(&rows); err != nil {
		return out
	}
	for _, r := range rows {
		out[r.TopicID] = true
	}
	return out
}

func itoaPM(i int) string {
	if i == 0 {
		return "0"
	}
	digits := ""
	for i > 0 {
		digits = string(rune('0'+i%10)) + digits
		i /= 10
	}
	return digits
}

// rebuildApprovedLastPost recomputes posts_count + last_post from approved
// rows only (delete/move rebuild counts the same approved predicate — both
// funnel through countablePostsExpr so they cannot disagree).
func rebuildApprovedLastPost(txApp core.App, topic *core.Record) error {
	type countResult struct {
		Cnt int `db:"cnt"`
	}
	var cRes countResult
	if err := txApp.DB().NewQuery(
		"SELECT COUNT(*) AS cnt FROM " + postsCollectionName +
			" WHERE topic_id = {:topic_id} AND (is_draft = false OR is_draft IS NULL)" +
			" AND (moderation_state = 'approved' OR moderation_state IS NULL OR moderation_state = '')",
	).Bind(dbx.Params{"topic_id": topic.Id}).One(&cRes); err != nil {
		return internalError("count approved topic posts", err)
	}
	topic.Set("posts_count", cRes.Cnt)

	var latestPosts []*core.Record
	if err := txApp.RecordQuery(postsCollectionName).
		AndWhere(dbx.HashExp{"topic_id": topic.Id}).
		AndWhere(dbx.NewExp("(is_draft = {:no} OR is_draft IS NULL) AND (moderation_state = {:a} OR moderation_state IS NULL OR moderation_state = '')",
			dbx.Params{"no": false, "a": moderationApproved})).
		// The last word of a topic is its last PUBLISHED post, not the
		// last one written: a reply approved out of the queue after a
		// newer-written one is still the topic tail (the feed order).
		OrderBy(postPublishedExpr+" DESC", "id DESC").
		Limit(1).
		All(&latestPosts); err != nil {
		return internalError("find the new last approved post", err)
	}
	if len(latestPosts) > 0 {
		setLastPostProjection(topic, latestPosts[0])
	} else {
		clearLastPostProjection(topic)
	}
	return nil
}

// notifyPostApproved tells the author their post passed. Guest authors have
// no account to notify; staff-authored pending posts cannot exist (staff
// are exempt), so the recipient is always a real account here.
func notifyPostApproved(txApp core.App, post, topic *core.Record, moderatorID string) {
	authorID := post.GetString("author_id")
	if authorID == "" || authorID == moderatorID {
		return
	}
	payload := map[string]any{
		"topic_id":    topic.Id,
		"topic_title": topic.GetString("title"),
		"post_id":     post.Id,
	}
	_, _ = createNotification(txApp, authorID, moderatorID, "post_approved",
		"Your post was approved in: "+topic.GetString("title"), payload)
}

// notifyPostRejected tells the author their post was rejected, with the
// reason in the payload, so the author can fix and resubmit (§1/§3).
func notifyPostRejected(txApp core.App, post, topic *core.Record, moderatorID, reason string) {
	authorID := post.GetString("author_id")
	if authorID == "" || authorID == moderatorID {
		return
	}
	payload := map[string]any{
		"topic_id":          topic.Id,
		"topic_title":       topic.GetString("title"),
		"post_id":           post.Id,
		"moderation_reason": reason,
		"moderator_id":      moderatorID,
	}
	_, _ = createNotification(txApp, authorID, moderatorID, "post_rejected",
		"Your post was rejected in: "+topic.GetString("title"), payload)
}

// redactPostModeration strips the rejection reason (and moderator identity
// on non-approved posts) from payloads served to readers who are neither
// the post's author nor moderate_content holders. The reason is mail from
// the moderator to the author (§1: «причина отклонения, видна автору») — a
// third reader must never learn it, and on an APPROVED post the moderator
// identity is public record already.
func redactPostModeration(payloads []map[string]any, acc AccessContext, viewerID string) {
	if canModerateContent(acc) {
		return
	}
	for _, p := range payloads {
		if p == nil {
			continue
		}
		state, _ := p["moderation_state"].(string)
		// The reason survives only for the account author (author_id
		// match) and moderate_content holders (early return above).
		// A guest author's own rejected post is VISIBLE to them through
		// the feed predicates (guest_principal_id arm), but its reason
		// is still stripped: payloads never carry guest_principal_id, so
		// own-ness cannot be proven from the DTO alone, and a rejection
		// notice to a guest has no account to land on anyway (§1).
		// Fail closed: strip unless authorship is proven.
		authorID := ""
		if author, ok := p["author"].(map[string]any); ok && author != nil {
			authorID, _ = author["user_id"].(string)
		}
		isAuthor := viewerID != "" && authorID == viewerID
		if isAuthor {
			continue
		}
		delete(p, "moderation_reason")
		if state != moderationApproved {
			delete(p, "moderated_by")
			delete(p, "moderated_at")
		}
	}
}

func truncateReason(reason string) string {
	reason = strings.TrimSpace(reason)
	r := []rune(reason)
	if len(r) > maxModerationReasonLen {
		reason = string(r[:maxModerationReasonLen])
	}
	return reason
}

// activateCarriedWidgetSpec activates the draft-carried widget spec of an
// approved post exactly once, inside the caller's transaction. It is the
// recovery half of the economy×premoderation seam: activation failure at
// approval time leaves the spec on the row (the approval itself is never
// rolled back), and a repeated approve call — or the startup sweep —
// finishes the job here. The once-only guards are threefold: the spec
// column is cleared on success, an already-created PENDING widget for the
// same post+kind is left alone (the first attempt committed the widget row
// but died before clearing the column), and activateWidgetSpec's hold is
// only placed with the widget row, so a second call never doubles it.
// Best-effort by contract: an error leaves the spec in place for the next
// retry instead of failing the approval.
func activateCarriedWidgetSpec(txApp core.App, post *core.Record, creatorID string) {
	if post == nil || creatorID == "" {
		return
	}
	spec, derr := decodeWidgetSpec(post.Get("economy_widget_spec"))
	if derr != nil || spec == nil {
		return
	}
	existing, _ := txApp.FindAllRecords(economyWidgetsCollection, dbx.HashExp{"post_id": post.Id, "kind": spec.Kind, "status": economyLedgerStatusPending})
	for _, row := range existing {
		if row != nil && row.GetString("creator_id") == creatorID {
			post.Set("economy_widget_spec", nil)
			_ = txApp.Save(post)
			return
		}
	}
	if _, err := activateWidgetSpec(txApp, loadEconomySettings(txApp), post, spec, creatorID); err == nil {
		post.Set("economy_widget_spec", nil)
		_ = txApp.Save(post)
	}
}

// retryStrandedWidgetSpecs sweeps approved posts that still carry a widget
// spec — the artefacts of an activation that failed at approval time.
// Called at startup (run.go) so a failure that nobody retries by hand still
// converges. Every candidate re-checks through activateCarriedWidgetSpec,
// so the sweep is idempotent by construction and never doubles a hold.
func retryStrandedWidgetSpecs(app core.App) {
	posts, err := app.FindAllRecords(postsCollectionName, dbx.NewExp("economy_widget_spec IS NOT NULL AND (is_draft = false OR is_draft IS NULL)"))
	if err != nil {
		return
	}
	_ = app.RunInTransaction(func(txApp core.App) error {
		for _, post := range posts {
			// Re-load inside the transaction: a concurrent approval may
			// already have cleared the spec, and the loaded copy above is stale.
			fresh, err := txApp.FindRecordById(postsCollectionName, post.Id)
			if err != nil || fresh == nil || fresh.GetBool("is_draft") {
				continue
			}
			if !isPostApproved(fresh) {
				continue
			}
			activateCarriedWidgetSpec(txApp, fresh, fresh.GetString("author_id"))
		}
		return nil
	})
}

// approvePostTx moves one pending post to approved inside the caller's
// transaction: state + moderated_by/at, the author's post counter (and the
// game counter for a non-opening game reply), the topic's posts_count and
// last_post projection, the subscriber/quote/mention notifications, and the
// author notice. Approving the opening post also makes the hidden topic
// public and counts it for its author.
//
// Already-approved posts are a convergent no-op (false, no error): a
// double-clicked approve must neither double counters nor re-notify.
//
// prevStamp is the previous approval's moderated_at inside the SAME
// transaction (batch approval threads it through): the stamp taken
// here is strictly later (nextModeratedAt), so a batch publishes in
// exactly the order submitted instead of falling back to the id
// tie-breaker when several approvals share a millisecond. The zero
// value (single approve) just means "no predecessor".
func approvePostTx(txApp core.App, post *core.Record, moderatorID string, prevStamp types.DateTime) (bool, error) {
	if post == nil || post.GetBool("is_draft") {
		return false, nil
	}
	if moderationStateOf(post) == moderationRejected {
		// A rejected guest row (or a pre-migration rejected row) is not a
		// queue item anymore: approval must not resurrect it into the feed.
		// An account author's rejected post was returned as a draft, which
		// the handlers above already refuse; this guard is the row-level twin.
		return false, nil
	}
	if moderationStateOf(post) == moderationApproved {
		// SEAM RETRY (new-features остаточный шов 1): if widget activation
		// failed during the original approval, the carried spec is still on
		// the row and approval itself was never rolled back. A repeated
		// approve call must therefore be able to finish the activation
		// idempotently instead of stranding the spec forever. The cleared
		// column plus the already-active widget check keep this once-only.
		activateCarriedWidgetSpec(txApp, post, post.GetString("author_id"))
		return false, nil
	}

	topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id"))
	if err != nil || topic == nil {
		return false, internalError("parent topic not found", err)
	}

	authorID := post.GetString("author_id")

	// The opener question is settled BEFORE this post becomes approved, by
	// the raw feed order over non-draft rows (isEarliestPost), never by
	// isTopicOpeningPost: that helper counts APPROVED rows only (its
	// post-approval form exists for edit/delete), so asked after the save
	// below it would crown THIS post "the opener" whenever the real opener
	// is still pending — and the topic counter would move for a reply, then
	// move AGAIN when the opener itself is approved. The double-count is
	// structural, not a race: every reader of an approved reply inside a
	// still-hidden topic would see the topic counter already charged.
	isOpening, oErr := isEarliestPost(txApp, topic.Id, post.Id)
	if oErr != nil {
		return false, internalError("failed to check opening post", oErr)
	}

	now := nextModeratedAt(prevStamp)
	post.Set("moderation_state", moderationApproved)
	post.Set("moderated_by", moderatorID)
	post.Set("moderated_at", now)
	post.Set("moderation_reason", "")
	// A draft published back through the queue carries no rejection receipt
	// into its published life (publishDraft clears it too — belt and braces
	// if this row arrived here through an older binary).
	post.Set("moderated_by", moderatorID)
	// Approval is the publication moment: an edit made while the post was
	// still waiting (by its author, or a moderator's fix-up in the queue)
	// must not surface as "(edited <before it existed>)" in the published
	// header. The stamp is cleared at this first publication; edits AFTER
	// approval stamp it again through the ordinary edit path.
	if editedAt := post.GetDateTime("edited"); !editedAt.IsZero() && editedAt.String() < now.String() {
		post.Set("edited", types.DateTime{})
	}
	if err := txApp.Save(post); err != nil {
		return false, internalError("failed to approve post", err)
	}

	// SEARCH INDEX (same transaction): approval is the moment the post
	// becomes publicly readable, so it enters posts_fts exactly here —
	// and a still-hidden topic's approved opener stays filtered for
	// strangers by the search handler's visibility gate.
	if err := ftsIndexPost(txApp, post, topic); err != nil {
		return false, err
	}
	if authorID != "" {
		if err := adjustUserPostCount(txApp, authorID, 1); err != nil {
			return false, err
		}
		if topic.GetBool("is_game_topic") && !isOpening && !post.GetBool("exclude_from_game_count") {
			if err := adjustUserGamePostCount(txApp, authorID, 1); err != nil {
				return false, err
			}
		}
	}

	if err := rebuildApprovedLastPost(txApp, topic); err != nil {
		return false, err
	}
	// §3: a topic whose opener is approved here enters the public lists with
	// the approval date as its publication date for sorting — stamp it onto
	// the row in the same transaction, before the save below.
	if isOpening {
		touchTopicSortAfterApproval(topic, now)
	}
	if err := txApp.Save(topic); err != nil {
		return false, internalError("failed to update topic projection on approval", err)
	}
	if isOpening {
		if err := adjustUserTopicCount(txApp, topic.GetString("author_id"), 1); err != nil {
			return false, err
		}
	}

	// ECONOMY SEAM (§8): approval is the publication moment for a
	// premoderated post. Enqueue metrics/outbox exactly once — the
	// creation paths skip pending posts, and this function returns
	// before any side effect on a repeated approval.
	if err := enqueuePostCreatedSideEffects(txApp, post, topic, authorID, isOpening); err != nil {
		return false, err
	}

	// Notifications fire on approval, not on creation (§2).
	dispatchPostNotifications(txApp, authorID, post, topic.GetString("title"))
	notifyPostApproved(txApp, post, topic, moderatorID)

	// ECONOMY×PREMODERATION SEAM: a widget spec carried by a draft that
	// was born pending activates only now that the post is public (see
	// activateCarriedWidgetSpec; failure leaves the spec on the row for a
	// later retry and never rolls the approval back).
	activateCarriedWidgetSpec(txApp, post, authorID)

	if err := recordAuditLog(txApp, "post_approved", moderatorID, map[string]any{
		"post_id":    post.Id,
		"topic_id":   topic.Id,
		"author_id":  authorID,
		"is_opening": isOpening,
	}); err != nil {
		return false, err
	}

	publishTopicChange(txApp, topic, topicChange{content: realtimeSignalTopicPost, list: true, moderation: true})
	return true, nil
}

// rejectPostTx sends a pending post back to its author AS A DRAFT (owner,
// 2026-12-15): rejected is no longer a topic-post state. An authorized
// author's rejected reply stops counting as a post in the topic — it leaves
// the feed, the queue (`queued_posts` is pending-only now) and every count —
// and lands in the author's own draft slot for this topic, carrying the
// rejection reason on the row so the draft card can show why it came back.
// A guest post cannot become a draft (there is no account to own it): its
// author_id is empty, so it is simply no longer a post of the topic — the
// row stays rejected and invisible to everyone, reachable only through the
// audit trail. Nothing is counted either way (a pending post had counted
// nothing). Rejecting an approved post is refused: rejection is a queue
// decision, and removing an approved post is the delete command's job (§3).
func rejectPostTx(txApp core.App, post *core.Record, moderatorID, reason string) (bool, error) {
	if post == nil || post.GetBool("is_draft") {
		return false, nil
	}
	if moderationStateOf(post) == moderationApproved {
		return false, conflictError("only a pending post can be rejected")
	}
	if moderationStateOf(post) == moderationRejected {
		return false, nil
	}

	topic, err := txApp.FindRecordById(topicsCollectionName, post.GetString("topic_id"))
	if err != nil || topic == nil {
		return false, internalError("parent topic not found", err)
	}
	reason = truncateReason(reason)
	// The row's moderation_reason/moderated_by/moderated_at are the return
	// receipt: they stay on the row in both arms, so the author's draft (or,
	// for a guest, the invisible rejected row) still says who sent it back
	// and why. The state itself is cleared for the draft arm — a draft is
	// not a moderation state, and publishDraft re-decides pending/approved
	// from scratch.
	post.Set("moderated_by", moderatorID)
	post.Set("moderated_at", types.NowDateTime())
	post.Set("moderation_reason", reason)
	displacedContent := ""
	if authorID := post.GetString("author_id"); authorID != "" {
		post.Set("is_draft", true)
		post.Set("moderation_state", moderationApproved)
		// The draft slot is unique per (author, topic): a draft the author
		// saved earlier in this topic would collide with the returned one.
		// The returned post wins the slot — it is the text a moderator just
		// read — and the displaced draft's content is written to the audit
		// row below, so nothing is silently lost.
		if existing, ferr := txApp.FindFirstRecordByFilter(
			postsCollectionName,
			"topic_id = {:topic} && author_id = {:author} && is_draft = true && (publish_at = '' || publish_at = null)",
			dbx.Params{"topic": topic.Id, "author": authorID},
		); ferr == nil && existing != nil && existing.Id != post.Id {
			displacedContent = existing.GetString("content")
			if err := txApp.Delete(existing); err != nil {
				return false, internalError("failed to replace the author's draft on rejection", err)
			}
		}
		if err := txApp.Save(post); err != nil {
			return false, internalError("failed to reject post", err)
		}
	} else {
		post.Set("moderation_state", moderationRejected)
		if err := txApp.Save(post); err != nil {
			return false, internalError("failed to reject post", err)
		}
	}

	// SEARCH INDEX (same transaction): a rejected post must not be
	// findable. It was never indexed while pending, so this is a
	// convergent no-op today — kept explicit so the invariant does not
	// depend on that accident.
	if err := ftsRemovePost(txApp, post.Id); err != nil {
		return false, err
	}

	// ECONOMY×PREMODERATION SEAM: rejection settles the post like a
	// delete does (§5) — every pending widget cancels with its hold
	// returned, and a not-yet-activated draft spec is dropped so no
	// offer hold can ever be placed for a rejected post.
	if err := cancelWidgetsForPost(txApp, post.Id); err != nil {
		return false, err
	}
	if spec, _ := decodeWidgetSpec(post.Get("economy_widget_spec")); spec != nil {
		post.Set("economy_widget_spec", nil)
		_ = txApp.Save(post)
	}

	notifyPostRejected(txApp, post, topic, moderatorID, reason)

	auditDetails := map[string]any{
		"post_id":           post.Id,
		"topic_id":          topic.Id,
		"author_id":         post.GetString("author_id"),
		"reason":            reason,
		"returned_as_draft": post.GetBool("is_draft"),
	}
	if displacedContent != "" {
		// The author's earlier draft in this topic lost the slot to the
		// returned post; its text survives only here.
		auditDetails["displaced_draft_content"] = displacedContent
	}
	if err := recordAuditLog(txApp, "post_rejected", moderatorID, auditDetails); err != nil {
		return false, err
	}
	// The author's open topic page must drop the rejected card now (and
	// staff's queue surfaces re-read the badge), in the same transaction.
	publishQueueChange(txApp, topic, post)
	return true, nil
}

// ---- HTTP: approve / reject / batch-approve --------------------------------

type rejectPostForm struct {
	Reason string `json:"reason"`
}

type batchApproveForm struct {
	PostIDs []string `json:"post_ids"`
}

// approvePostHandler serves POST /api/aerun/posts/{id}/approve.
func approvePostHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	postID := e.Request.PathValue("id")

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		post, err := txApp.FindRecordById(postsCollectionName, postID)
		if err != nil || post == nil || post.GetBool("is_draft") {
			return 0, nil, notFoundError("post not found")
		}
		ok, err := approvePostTx(txApp, post, e.Auth.Id, types.DateTime{})
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"post":       postPayload(post),
			"approved":   ok,
			"post_id":    post.Id,
			"topic_id":   post.GetString("topic_id"),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// rejectPostHandler serves POST /api/aerun/posts/{id}/reject.
func rejectPostHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	postID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, 16*1024)
	if err != nil {
		return err
	}
	var form rejectPostForm
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &form); err != nil {
			return validationError("invalid JSON body")
		}
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		post, err := txApp.FindRecordById(postsCollectionName, postID)
		if err != nil || post == nil || post.GetBool("is_draft") {
			return 0, nil, notFoundError("post not found")
		}
		ok, err := rejectPostTx(txApp, post, e.Auth.Id, form.Reason)
		if err != nil {
			return 0, nil, err
		}
		return http.StatusOK, map[string]any{
			"post":       postPayload(post),
			"rejected":   ok,
			"post_id":    post.Id,
			"topic_id":   post.GetString("topic_id"),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// batchApprovePostsHandler serves POST /api/aerun/posts/batch-approve — the
// queue's multi-approve (§3). One transaction for the whole batch: a single
// failure rolls the batch back, matching the single-approve semantics.
func batchApprovePostsHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	raw, err := readBodyLimited(e, 64*1024)
	if err != nil {
		return err
	}
	var form batchApproveForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	if len(form.PostIDs) == 0 {
		return validationError("at least one post_id is required")
	}
	if len(form.PostIDs) > maxBatchApproveIDs {
		return validationError("too many post_ids in one batch")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		approved := 0
		seen := map[string]bool{}
		// The submission order IS the publication order: each approval
		// stamps strictly after the previous one (nextModeratedAt), so
		// the feed lands exactly as the moderator submitted the batch.
		var prevStamp types.DateTime
		for _, pid := range form.PostIDs {
			pid = strings.TrimSpace(pid)
			if pid == "" || seen[pid] {
				continue
			}
			seen[pid] = true
			post, err := txApp.FindRecordById(postsCollectionName, pid)
			if err != nil || post == nil || post.GetBool("is_draft") {
				return 0, nil, notFoundError("post not found: " + pid)
			}
			ok, err := approvePostTx(txApp, post, e.Auth.Id, prevStamp)
			if err != nil {
				return 0, nil, err
			}
			if ok {
				approved++
				prevStamp = post.GetDateTime("moderated_at")
			}
		}
		return http.StatusOK, map[string]any{
			"approved":   approved,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// ---- HTTP: the premoderation queue ----------------------------------------

// listModerationQueueHandler serves GET /api/aerun/admin/premoderation:
// one server page of pending posts (page/limit + total/total_pages, like
// every other list in this package) grouped by category, plus the hidden
// topics whose opening post has not been approved yet. The count is
// distinct waiting items (see moderationQueueCount): a pending opener is
// ONE waiting thing even though it appears in both lists.
func listModerationQueueHandler(e *core.RequestEvent) error {
	acc := AccessFrom(e)
	if !canModerateContent(acc) {
		return forbiddenError("you cannot moderate content")
	}
	empty := map[string]any{
		"groups":         []map[string]any{},
		"pending_topics": []map[string]any{},
		"count":          0,
		"total":          int64(0),
		"page":           1,
		"per_page":       forum.DefaultPageLimit,
		"total_pages":    int64(0),
		"request_id":     requestIDFrom(e),
	}
	settings := loadForumSettings(e.App)
	limit := forum.ClampLimit(parseIntParam(e.Request.URL.Query().Get("limit"), settings.PostsPerPage), settings.PostsPerPage)
	page := parseIntParam(e.Request.URL.Query().Get("page"), 1)
	if page < 1 {
		page = 1
	}
	empty["page"] = page
	empty["per_page"] = limit
	if !settings.EnablePostPremoderation {
		empty["enabled"] = false
		return e.JSON(http.StatusOK, empty)
	}
	// The navbar and the admin sidebar poll this endpoint for the badge
	// number alone; count_only answers it without shipping the queue's post
	// texts to a surface that renders none of them.
	if e.Request.URL.Query().Get("count_only") == "1" {
		empty["enabled"] = true
		empty["count"] = moderationQueueCount(e.App)
		return e.JSON(http.StatusOK, empty)
	}

	// The WHERE clause is built ONCE and handed to both the page query and
	// the count: re-deriving it in two places is how a filtered read ends up
	// paginating against an unfiltered total. Paging is by POST — a flat
	// LIMIT/OFFSET slice of the oldest-first queue — so the render stays
	// bounded however deep the queue grows; a topic spoiler may split across
	// the page boundary (its badge and "select topic" then cover only this
	// page's slice, which is what the moderator sees and acts on).
	pendingExpr := dbx.NewExp("(is_draft = {:no} OR is_draft IS NULL) AND moderation_state = {:pendingState}",
		dbx.Params{"no": false, "pendingState": moderationPending})
	total, err := e.App.CountRecords(postsCollectionName, pendingExpr)
	if err != nil {
		if isMissingColumnErr(err) {
			empty["enabled"] = true
			return e.JSON(http.StatusOK, empty)
		}
		return internalError("failed to count the moderation queue", err)
	}
	totalPages := int64(0)
	if total > 0 {
		totalPages = (total + int64(limit) - 1) / int64(limit)
		// Past-the-end clamps to the last page: after the moderator drains
		// the tail page, the reload lands on content, not an empty list.
		if int64(page) > totalPages {
			page = int(totalPages)
		}
	} else {
		page = 1
	}

	var pending []*core.Record
	err = e.App.RecordQuery(postsCollectionName).
		AndWhere(pendingExpr).
		OrderBy("created ASC", "id ASC").
		Limit(int64(limit)).
		Offset(int64((page - 1) * limit)).
		All(&pending)
	if err != nil {
		if isMissingColumnErr(err) {
			empty["enabled"] = true
			return e.JSON(http.StatusOK, empty)
		}
		return internalError("failed to list the moderation queue", err)
	}

	topicCategory := map[string]string{}
	topicTitle := map[string]string{}
	topicIDs := make([]string, 0, len(pending))
	seenTopic := map[string]bool{}
	for _, p := range pending {
		if tid := p.GetString("topic_id"); tid != "" && !seenTopic[tid] {
			seenTopic[tid] = true
			topicIDs = append(topicIDs, tid)
		}
	}
	if len(topicIDs) > 0 {
		inArgs := make([]any, len(topicIDs))
		for i, id := range topicIDs {
			inArgs[i] = id
		}
		var topics []*core.Record
		if err := e.App.RecordQuery(topicsCollectionName).
			AndWhere(dbx.In("id", inArgs...)).All(&topics); err == nil {
			for _, t := range topics {
				topicCategory[t.Id] = t.GetString("category_id")
				topicTitle[t.Id] = t.GetString("title")
			}
		}
	}
	catNames := map[string]string{}
	if cats, err := e.App.FindAllRecords(categoriesCollectionName, nil); err == nil {
		for _, c := range cats {
			catNames[c.Id] = c.GetString("name")
		}
	}

	groupsByCat := map[string][]map[string]any{}
	var catOrder []string
	for _, p := range pending {
		payload := postPayload(p)
		payload["topic_title"] = topicTitle[p.GetString("topic_id")]
		catID := topicCategory[p.GetString("topic_id")]
		if _, ok := groupsByCat[catID]; !ok {
			catOrder = append(catOrder, catID)
		}
		groupsByCat[catID] = append(groupsByCat[catID], payload)
	}
	groups := make([]map[string]any, 0, len(catOrder))
	for _, catID := range catOrder {
		groups = append(groups, map[string]any{
			"category_id":   catID,
			"category_name": catNames[catID],
			"items":         groupsByCat[catID],
		})
	}

	pendingTopics, err := pendingOpeningTopics(e.App)
	if err != nil {
		return internalError("failed to list pending topics", err)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"enabled":        true,
		"groups":         groups,
		"pending_topics": pendingTopics,
		"count":          moderationQueueCount(e.App),
		"total":          total,
		"page":           page,
		"per_page":       limit,
		"total_pages":    totalPages,
		"request_id":     requestIDFrom(e),
	})
}

// pendingOpeningTopics lists topics whose earliest non-draft post is not
// approved (the hidden topics of §1).
func pendingOpeningTopics(app core.App) ([]map[string]any, error) {
	type row struct {
		ID         string `db:"id"`
		CategoryID string `db:"category_id"`
		Title      string `db:"title"`
		AuthorID   string `db:"author_id"`
		Created    string `db:"created"`
	}
	var rows []row
	query := "SELECT t.id AS id, t.category_id AS category_id, t.title AS title, t.author_id AS author_id, t.created AS created" +
		" FROM " + topicsCollectionName + " t" +
		" WHERE EXISTS (SELECT 1 FROM " + postsCollectionName + " p WHERE p.topic_id = t.id" +
		" AND (p.is_draft = false OR p.is_draft IS NULL)" +
		" AND p.id = (SELECT id FROM " + postsCollectionName + " p2 WHERE p2.topic_id = t.id" +
		" AND (p2.is_draft = false OR p2.is_draft IS NULL) ORDER BY p2.created ASC, p2.id ASC LIMIT 1)" +
		" AND NOT (p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = ''))" +
		" ORDER BY t.created ASC, t.id ASC"
	if err := app.DB().NewQuery(query).All(&rows); err != nil {
		if isMissingColumnErr(err) {
			return []map[string]any{}, nil
		}
		return nil, err
	}
	out := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		out = append(out, map[string]any{
			"id":          r.ID,
			"category_id": r.CategoryID,
			"title":       r.Title,
			"author_id":   r.AuthorID,
			"created":     r.Created,
		})
	}
	return out, nil
}

// moderationQueueCount answers the badge number: pending posts only. A
// rejected reply is no longer a waiting item — rejection returned it to its
// author as a draft (or, for a guest, ended it) — so it never inflates the
// queue badge. A hidden topic whose opener was rejected and came back as
// the author's draft is likewise nothing staff are waiting on.
func moderationQueueCount(app core.App) int {
	var posts int64
	_ = app.DB().NewQuery("SELECT COUNT(*) FROM " + postsCollectionName +
		" WHERE (is_draft = false OR is_draft IS NULL) AND moderation_state = 'pending'").Row(&posts)
	return int(posts)
}

// publiclyVisibleTopicsExpr is the SQL twin of publiclyVisibleTopicIDs: a
// topic row qualifies iff its earliest non-draft post is approved. For
// derived-count queries (category projections, forum stats, unread sets)
// where the feed is SQL, not Go. The topics table alias must be `t` at
// every call site (or no alias, when `topics` is the table name).
func publiclyVisibleTopicsExpr() string {
	return publiclyVisibleTopicsExprOn("t")
}

// publiclyVisibleTopicsExprOn is publiclyVisibleTopicsExpr qualified by the
// topics table name/alias the calling query actually uses (`t` in raw SQL,
// the bare table name under PocketBase's RecordQuery/CountRecords).
func publiclyVisibleTopicsExprOn(topicsTable string) string {
	return "EXISTS (SELECT 1 FROM posts p WHERE p.topic_id = " + topicsTable + ".id" +
		" AND (p.is_draft = false OR p.is_draft IS NULL)" +
		" AND (p.moderation_state = 'approved' OR p.moderation_state IS NULL OR p.moderation_state = '')" +
		" AND p.id = (SELECT id FROM posts p2 WHERE p2.topic_id = " + topicsTable + ".id" +
		" AND (p2.is_draft = false OR p2.is_draft IS NULL) ORDER BY p2.created ASC, p2.id ASC LIMIT 1))"
}
