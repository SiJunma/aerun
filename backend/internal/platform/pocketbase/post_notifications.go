package pocketbase

// Post notifications (2026-10-02).
//
// THE RULE: a notification is a CONSEQUENCE of an action, written in the SAME
// transaction as the action. A client may never write one. The legacy client
// called a PocketBase SDK write on `notifications`, which is locked to the
// server — so those notifications failed silently while the UI reported
// success. Server-side creation is not a refactor here, it is the only shape
// that can work, and it is what the legacy Cloud Function did.
//
// The three kinds are reproduced from the legacy implementation
// (functions/index.js, handlePostNotifications), because the behaviour is a
// product contract, not an implementation detail:
//
//	QUOTE   `[quote="#pPOSTID,tAUTHORID,Nick"]` — the embedded author id is NOT
//	        trusted. Only the POST id is used and the author is read back from
//	        that post. Otherwise a client could quote a post and name somebody
//	        else as its author to aim the notification at them.
//	MENTION `[b]Name[/b]` — anything bold, as long as it contains no further
//	        `[`. Resolved against a member nickname first and a CHARACTER name
//	        second, because the forum lets people post under a mask. A mask
//	        resolves to its OWNER: mentioning the mask mentions the person.
//	REPLY   every subscriber of the topic except the author.
//
// The author is never notified about their own post, in all three.
//
// EMAIL, REPLY ONLY. A subscribed topic's first unread reply also queues an
// outbox email through the shared template; see notification_email.go for
// the first-unread gate and the Firebase contract it reproduces.
//
// ONE DEVIATION, DELIBERATE. Mention lookup there matched `nickname` for EXACT
// string equality, so "[b]alice [/b]" notified nobody. Here it uses
// `nickname_normalized` — the key the uniqueness index enforces — so bold text
// resolves the way a reader reads it. Character names keep an exact match: a
// mask name is free text with no normalisation contract of its own.
//
// Dedupe is per (recipient, type, post), so one post can never produce two
// identical notifications for the same person.

import (
	"regexp"
	"slices"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/forum"
)

// quoteRegex captures the POST id. The author id and nickname are optional
// in the pattern so it matches both legacy and hand-typed markup.
var quoteRegex = regexp.MustCompile(`\[quote\s*=\s*"?#p([a-zA-Z0-9_-]+)(?:,[^\]]*?)?"?\]`)

// mentionRegex matches bold text containing no further opening bracket. The
// `[^[]+` is the legacy's guard: a bold span wrapping markup is not a name.
var mentionRegex = regexp.MustCompile(`\[b\]([^[]+)\[\/b\]`)

// mentionAllRegex matches a standalone @all token in any casing. The
// casing was exact (@All) until 2026-12-31: the token is the word, not
// its capitalisation, and [b]@all[/b] must fire like @All does.
var mentionAllRegex = regexp.MustCompile(`(?i)(?:^|[^a-zA-Z0-9_])@all(?:[^a-zA-Z0-9_]|$)`)

// dispatchPostNotifications writes every notification a new post produces.
//
// It runs INSIDE the caller's transaction and never returns an error to abort
// the post: a notification that cannot be delivered must not cost somebody
// their reply.
func dispatchPostNotifications(txApp core.App, actorID string, post *core.Record, topicTitle string) {
	content := post.GetString("content")
	topicID := post.GetString("topic_id")

	seen := map[string]bool{}
	deliver := func(recipientID, notifType string) {
		if recipientID == "" || recipientID == actorID {
			return
		}
		// Blacklist (CONCEPT_Blacklist.md §7): a recipient who
		// blacklisted the actor gets no reply/quote/mention
		// notification (and no reply email below) while the feature
		// and their muting switch are on. Staff actors are immune.
		if notificationMutedByBlacklist(txApp, recipientID, actorID) {
			return
		}
		key := recipientID + "|" + notifType
		if seen[key] {
			return
		}
		seen[key] = true

		// The email gate runs BEFORE the current notification exists: the
		// reply being dispatched must not count itself as "an earlier
		// unread" and silence its own mail (Firebase parity).
		firstUnreadReply := notifType != "topic_reply" || !hasUnreadTopicReply(txApp, recipientID, topicID)

		payload := map[string]any{
			"topic_id":        topicID,
			"topic_title":     topicTitle,
			"post_id":         post.Id,
			"author_nickname": postAuthorNickname(txApp, actorID, post),
		}
		_, _ = createNotification(txApp, recipientID, actorID, notifType, notificationTitle(notifType, topicTitle), payload)

		// The email half of a topic reply — outbox, same transaction, shared
		// template (see notification_email.go). Quotes and mentions stay
		// in-app only until their own mail types are designed.
		if notifType == "topic_reply" && firstUnreadReply {
			maybeEnqueueTopicReplyEmail(txApp, recipientID, topicID, post.Id)
		}
	}

	// ── 1. Subscribers ──────────────────────────────────────────────────────
	for _, subscriber := range topicSubscribers(txApp, topicID) {
		deliver(subscriber, "topic_reply")
	}

	if content == "" {
		return
	}

	// ── 2. Quotes ───────────────────────────────────────────────────────────
	for _, quotedPostID := range quotePostIDs(content) {
		// PREMODERATION (§2): quoting an unapproved post must not notify its
		// author about content nobody may see yet. The author quoting their
		// own pending post is already skipped by deliver (lower down); a
		// third party who somehow knows the id gets no notification until
		// approval re-dispatches (dispatchPostNotifications runs there too
		// with the post approved — and this same guard then passes).
		if quoted, err := txApp.FindRecordById(postsCollectionName, quotedPostID); err != nil || quoted == nil || !isPostApproved(quoted) {
			continue
		}
		deliver(postAuthor(txApp, quotedPostID), "post_quoted")
	}

	// ── 3. Mentions ─────────────────────────────────────────────────────────
	for _, name := range mentionedNames(content) {
		deliver(resolveMention(txApp, name), "post_mentioned")
	}

	// ── 4. Broadcast @all mention (Part 9) ──────────────────────────────────
	broadcastMentionAll(txApp, actorID, post, deliver)

	// ── 5. Addressed [hide=@uid1,@uid2] recipients ───────────────────────────
	for _, uid := range forum.ExtractHideAddresseeUIDs(content) {
		if u, err := txApp.FindRecordById(usersCollectionName, uid); err == nil && u != nil && !isUserDeleted(u) {
			deliver(uid, "post_hide_addressed")
		}
	}
}

// broadcastMentionAll delivers a post_mentioned notification to every
// account except the actor when the post carries the @all token and the
// actor holds PermMentionAll. Without the permission the token is plain
// text and the post still publishes. Delivery is the caller's closure:
// creation dedupes against named mentions in the same dispatch, editing
// dedupes against notifications the post already produced.
func broadcastMentionAll(txApp core.App, actorID string, post *core.Record, deliver func(recipientID, notifType string)) {
	if actorID == "" || !mentionAllRegex.MatchString(post.GetString("content")) {
		return
	}
	actorRecord, err := txApp.FindRecordById(usersCollectionName, actorID)
	if err != nil || actorRecord == nil {
		return
	}
	if !auth.Has(accessForUser(txApp, actorRecord).Permissions, auth.PermMentionAll) {
		return
	}
	var allUsers []*core.Record
	if err := txApp.RecordQuery(usersCollectionName).
		AndWhere(dbx.NewExp("id != {:actor}", dbx.Params{"actor": actorID})).
		All(&allUsers); err != nil {
		return
	}
	for _, u := range allUsers {
		deliver(u.Id, "post_mentioned")
	}
}

// dispatchMentionAllForEdit notifies everyone when an edit ADDS the @all
// token to a published post. Creation-only was the Part 9 spec; an
// edit-added token silently notifying nobody overturned it on
// 2026-12-31, the same exception addressed hides already had. Two
// guards keep it from becoming a spam lever: the token must be new in
// this edit, and a recipient who already holds a post_mentioned
// notification for this post — from creation, a named mention, or an
// earlier add-remove-add cycle — is never notified twice for one post.
// The editor's permission is what counts, and neither the editor nor
// the post's author is notified about the author's own post.
func dispatchMentionAllForEdit(txApp core.App, actorID string, post *core.Record, topicTitle, oldContent string) {
	if post == nil {
		return
	}
	// PREMODERATION (§2): an edit of an unapproved post notifies nobody —
	// approval re-dispatches with the final content, token included.
	if !isPostApproved(post) {
		return
	}
	if mentionAllRegex.MatchString(oldContent) {
		return
	}

	already := map[string]bool{}
	var rows []*core.Record
	if err := txApp.RecordQuery(notificationsCollectionName).
		AndWhere(dbx.HashExp{"type": "post_mentioned"}).
		AndWhere(dbx.NewExp("json_extract(payload, '$.post_id') = {:post_id}", dbx.Params{"post_id": post.Id})).
		All(&rows); err == nil {
		for _, row := range rows {
			already[row.GetString("recipient_id")] = true
		}
	}

	topicID := post.GetString("topic_id")
	authorID := post.GetString("author_id")
	broadcastMentionAll(txApp, actorID, post, func(recipientID, notifType string) {
		if recipientID == authorID || already[recipientID] {
			return
		}
		if notificationMutedByBlacklist(txApp, recipientID, actorID) {
			return
		}
		payload := map[string]any{
			"topic_id":        topicID,
			"topic_title":     topicTitle,
			"post_id":         post.Id,
			"author_nickname": postAuthorNickname(txApp, actorID, post),
		}
		_, _ = createNotification(txApp, recipientID, actorID, notifType, notificationTitle(notifType, topicTitle), payload)
	})
}

// dispatchNewHideNotificationsForEdit notifies users newly added to a
// `[hide=@uid1,@uid2]` tag during post editing (only once per user per post).
func dispatchNewHideNotificationsForEdit(txApp core.App, actorID string, post *core.Record, topicTitle, oldContent string) {
	if post == nil {
		return
	}
	// PREMODERATION (§2): an edit of an unapproved post must not notify
	// hide-addressees — approval re-dispatches with the post approved.
	if !isPostApproved(post) {
		return
	}
	newUIDs := forum.ExtractHideAddresseeUIDs(post.GetString("content"))
	if len(newUIDs) == 0 {
		return
	}
	oldSet := map[string]bool{}
	for _, uid := range forum.ExtractHideAddresseeUIDs(oldContent) {
		oldSet[uid] = true
	}
	topicID := post.GetString("topic_id")
	postAuthorID := post.GetString("author_id")
	seen := map[string]bool{}
	for _, uid := range newUIDs {
		if uid == "" || uid == actorID || uid == postAuthorID || oldSet[uid] || seen[uid] {
			continue
		}
		seen[uid] = true

		u, err := txApp.FindRecordById(usersCollectionName, uid)
		if err != nil || u == nil || isUserDeleted(u) {
			continue
		}

		// Ensure each addressee is notified at most once per post even across
		// remove-then-readd edits.
		existing, err := txApp.FindFirstRecordByFilter(
			notificationsCollectionName,
			"recipient_id = {:recipient} && type = {:type}",
			dbx.Params{"recipient": uid, "type": "post_hide_addressed"},
		)
		alreadyNotified := false
		if err == nil && existing != nil {
			var rows []*core.Record
			if qErr := txApp.RecordQuery(notificationsCollectionName).
				AndWhere(dbx.HashExp{"recipient_id": uid, "type": "post_hide_addressed"}).
				AndWhere(dbx.NewExp("json_extract(payload, '$.post_id') = {:post_id}", dbx.Params{"post_id": post.Id})).
				Limit(1).
				All(&rows); qErr == nil && len(rows) > 0 {
				alreadyNotified = true
			}
		}
		if alreadyNotified {
			continue
		}

		payload := map[string]any{
			"topic_id":        topicID,
			"topic_title":     topicTitle,
			"post_id":         post.Id,
			"author_nickname": postAuthorNickname(txApp, actorID, post),
		}
		_, _ = createNotification(txApp, uid, actorID, "post_hide_addressed", notificationTitle("post_hide_addressed", topicTitle), payload)
	}
}

// quotePostIDs returns the DISTINCT quoted post ids, in the order they appear.
func quotePostIDs(content string) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range quoteRegex.FindAllStringSubmatch(content, -1) {
		if id := m[1]; id != "" && !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// mentionedNames returns the DISTINCT bold spans that look like a name.
func mentionedNames(content string) []string {
	var out []string
	seen := map[string]bool{}
	for _, m := range mentionRegex.FindAllStringSubmatch(content, -1) {
		name := strings.TrimSpace(m[1])
		if name == "" || seen[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
	}
	return out
}

// resolveMention maps a bold span to an account: a member nickname first, then
// a character's name, which resolves to that mask's OWNER.
//
// The character lookup is EXACT, not normalised: a mask name is free text the
// owner chose, and folding case or whitespace across different people's masks
// would notify the wrong person.
func resolveMention(txApp core.App, name string) string {
	if key := auth.NormalizeNickname(name); key != "" {
		if user, err := txApp.FindFirstRecordByFilter(
			usersCollectionName,
			"nickname_normalized = {:k}",
			dbx.Params{"k": key},
		); err == nil && user != nil {
			return user.Id
		}
	}
	if character, err := txApp.FindFirstRecordByFilter(
		charactersCollectionName,
		"name = {:n}",
		dbx.Params{"n": name},
	); err == nil && character != nil {
		return character.GetString("owner_id")
	}
	return ""
}

// postAuthor reads the author of a quoted post. The quote markup also embeds an
// author id and it is IGNORED: only the database knows who wrote a post now.
func postAuthor(txApp core.App, postID string) string {
	if post, err := txApp.FindRecordById(postsCollectionName, postID); err == nil && post != nil {
		return post.GetString("author_id")
	}
	return ""
}

// topicSubscribers returns the user ids subscribed to a topic.
func topicSubscribers(txApp core.App, topicID string) []string {
	rows, err := txApp.FindAllRecords(
		topicSubscriptionsCollectionName,
		dbx.NewExp("topic_id = {:t}", dbx.Params{"t": topicID}),
	)
	if err != nil {
		return nil
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		if id := row.GetString("user_id"); id != "" {
			out = append(out, id)
		}
	}
	slices.Sort(out)
	return out
}

func authorNickname(txApp core.App, userID string) string {
	if user, err := txApp.FindRecordById(usersCollectionName, userID); err == nil && user != nil {
		return user.GetString("nickname")
	}
	return ""
}

func postAuthorNickname(txApp core.App, actorID string, post *core.Record) string {
	if actorID == "" && post != nil {
		actorID = post.GetString("author_id")
	}
	if actorID != "" {
		if user, err := txApp.FindRecordById(usersCollectionName, actorID); err == nil && user != nil {
			return user.GetString("nickname")
		}
	}
	if post != nil {
		if name := post.GetString(guestDisplayNameField); name != "" {
			return name
		}
		if name := post.GetString("guest_nickname"); name != "" {
			return name
		}
	}
	return ""
}

func notificationTitle(notifType, topicTitle string) string {
	if topicTitle == "" {
		topicTitle = "Topic"
	}
	switch notifType {
	case "post_quoted":
		return "Your post was quoted in: " + topicTitle
	case "post_mentioned":
		return "You were mentioned in: " + topicTitle
	case "post_hide_addressed":
		return "Hidden content was shared with you in: " + topicTitle
	default:
		return "New reply in: " + topicTitle
	}
}
