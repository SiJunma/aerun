package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/messaging"
)

const notificationsCollectionName = "notifications"

// topicReadStatesCollectionName is the server-side read state the unread-topic
// count reads. Created by migration 1768300000; named here as well because the
// SQL in countUnreadTopics joins the table by name, and a silent "no such table"
// would degrade the badge to zero rather than fail loudly.
const topicReadStatesCollectionName = "topic_read_states"

// markTopicReadHandler records where the caller stopped reading a topic.
//
//	POST /api/aerun/topics/:id/read
//
// This is what makes the unread badge correct across devices, and it is the only
// writer of the read state the count reads. It replaces a localStorage map
// (`aerun_readmap_<uid>`) that only the browser that wrote it could see — so
// reading a topic on the desktop left the phone's badge untouched, and there was
// no way to tell a stale count from a correct one.
//
// TWO THINGS ARE DELIBERATELY NOT HERE.
//
// The timestamp is the caller's arrival time, not the topic's last post time.
// Writing `topics.last_post_created` instead would be self-fulfilling: the topic
// would always be exactly read-up-to and never unread again, and a reply landing
// while the topic was open in another tab would be marked read without anybody
// having seen it.
//
// A GET is not a read. The topic is fetched constantly — by the list, by the
// badge, by quote tracking — and marking on every fetch would clear the badge the
// moment the member looked at their own inbox.
//
// The write is an UPSERT, so revisiting a topic moves the position forward
// instead of failing on the unique (user, topic) index. It is not wrapped in the
// command layer's idempotency machinery: it has no side effect beyond the row it
// owns, and requiring a client-generated key for "I am here" would only add a
// failure mode in which a member opened a topic and the badge did not move.
func markTopicReadHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	topicID := e.Request.PathValue("id")
	acc := AccessFrom(e)

	topic, err := e.App.FindRecordById(topicsCollectionName, topicID)
	if err != nil || topic == nil {
		return notFoundError("topic not found")
	}
	// Read state is a fact about a topic you can see. Writing one for a topic you
	// cannot read would be a blind write into another category's space, and the
	// row would outlive the access that made it meaningless.
	allowed, err := canViewCategory(e.App, acc, topic.GetString("category_id"))
	if err != nil {
		return internalError("failed to check category access", err)
	}
	if !allowed {
		return forbiddenError("you do not have permission to view this category")
	}

	// PREMODERATION (§1/§6): a read-state write for a hidden topic would be
	// a write into a topic the caller may not see — and the 403/404 split
	// below would confirm a hidden topic exists. Author/staff only.
	if !hiddenTopicGate(e.App, acc, e.Auth.Id, topic) {
		return notFoundError("topic not found")
	}

	var body struct {
		// last_visible_post_id is the id of the post the client last rendered.
		// The server validates it belongs to this topic and pins the read
		// cursor to that post's (created, id), so a post created between page
		// load and this write cannot be marked read without being seen.
		LastVisiblePostID string `json:"last_visible_post_id"`
	}
	if e.Request.Body != nil {
		if err := json.NewDecoder(e.Request.Body).Decode(&body); err != nil {
			return validationError("invalid request body")
		}
	}

	var lastReadPostID, lastReadCreated, lastReadTiebreakID string
	if body.LastVisiblePostID != "" {
		post, err := e.App.FindRecordById(postsCollectionName, body.LastVisiblePostID)
		if err != nil || post == nil {
			return notFoundError("post not found")
		}
		if post.GetString("topic_id") != topicID {
			return forbiddenError("post does not belong to this topic")
		}
		// The read cursor lives on the publication axis (the same one
		// last_post_created projects and the feed sorts by): a queued
		// post approved last is the tail, and pinning the cursor to its
		// authorship time would leave the tail forever "unread" — or
		// refuse the write as exceeding the topic's last post time.
		postCreated := postPublishedAtOf(post)
		topicLastPostCreated := topic.GetDateTime("last_post_created")
		if !topicLastPostCreated.IsZero() && postCreated.After(topicLastPostCreated) {
			return validationError("post creation time cannot exceed topic last post time")
		}
		lastReadPostID = post.Id
		lastReadCreated = postCreated.String()
		lastReadTiebreakID = post.Id
	} else {
		// No post id supplied: fall back to "now" so legacy clients still
		// advance the read position, but without a post cursor the topic can
		// never be proven fully read against individual posts.
		lastReadCreated = types.NowDateTime().String()
	}

	if err := upsertTopicReadState(e.App, e.Auth.Id, topicID, lastReadPostID, lastReadCreated, lastReadTiebreakID); err != nil {
		return internalError("failed to save read state", err)
	}

	publishSignal(e.App, realtimeSignalTopicRead, "", e.Auth.Id)

	// Invalidation version: the topic's own last-post timestamp lets clients
	// know when the read state may have become stale (a new reply landed).
	invalidationVersion := topic.GetDateTime("last_post_created").String()

	return e.JSON(http.StatusOK, map[string]any{
		"topic_id":             topicID,
		"last_read_post_id":    lastReadPostID,
		"last_read_created":    lastReadCreated,
		"invalidation_version": invalidationVersion,
		"request_id":           requestIDFrom(e),
	})
}

// upsertTopicReadState moves (or creates) the read position for one topic.
//
// Extracted because markTopicReadHandler and markAllTopicsReadHandler must not be
// able to disagree about what a read position is — the same reasoning that made
// both notification paths share one helper.
func upsertTopicReadState(app core.App, userID, topicID, lastReadPostID, lastReadCreated, lastReadTiebreakID string) error {
	existing, err := app.FindFirstRecordByFilter(
		topicReadStatesCollectionName,
		"user_id = {:user} && topic_id = {:topic}",
		dbx.Params{"user": userID, "topic": topicID},
	)
	if err == nil && existing != nil {
		return applyTopicReadStateUpdate(app, existing, lastReadPostID, lastReadCreated, lastReadTiebreakID)
	}

	col, err := app.FindCollectionByNameOrId(topicReadStatesCollectionName)
	if err != nil {
		return err
	}
	rec := core.NewRecord(col)
	rec.Set("user_id", userID)
	rec.Set("topic_id", topicID)
	rec.Set("last_read_post_id", lastReadPostID)
	rec.Set("last_read_created", lastReadCreated)
	rec.Set("last_read_post_tiebreak_id", lastReadTiebreakID)
	if err := app.Save(rec); err != nil {
		// The insert can lose a race: a concurrent write (two tabs opening
		// the same cold topic, or one page double-firing its mark effect)
		// committed the row after the lookup above had already read
		// "absent". PocketBase v0.40 surfaces that as a wrapped validation
		// error whose field codes ("validation_not_unique") do NOT appear in
		// err.Error() — a string match alone misses it, and the loser used
		// to answer 500 on the very first visit to a topic. Re-lookup
		// instead: if the row now exists, the concurrent writer won and this
		// caller degrades into the same forward-only update a warm visit
		// performs.
		if winner, lookupErr := app.FindFirstRecordByFilter(
			topicReadStatesCollectionName,
			"user_id = {:user} && topic_id = {:topic}",
			dbx.Params{"user": userID, "topic": topicID},
		); lookupErr == nil && winner != nil {
			return applyTopicReadStateUpdate(app, winner, lastReadPostID, lastReadCreated, lastReadTiebreakID)
		}
		// No winner appeared, so the violation is not the insert race above.
		// Only a raw unique violation in a format the re-lookup cannot see
		// through (a row deleted concurrently between save and lookup) is
		// still treated as the idempotent no-op: the concurrent writer's row
		// already said the same thing, and the loser must not see an error.
		errStr := err.Error()
		if strings.Contains(errStr, "UNIQUE constraint failed") ||
			strings.Contains(errStr, "validation_not_unique") ||
			strings.Contains(errStr, "must be unique") {
			return nil
		}
		return err
	}
	return nil
}

// applyTopicReadStateUpdate moves an existing read row forward, never backward.
//
// Never move the read cursor backward: a visit to an earlier page must not
// overwrite a later read position, or the topic will appear unread again
// (badge relights with 1).
func applyTopicReadStateUpdate(app core.App, existing *core.Record, lastReadPostID, lastReadCreated, lastReadTiebreakID string) error {
	existingCreated := existing.GetDateTime("last_read_created")
	newCreated, parseErr := types.ParseDateTime(lastReadCreated)
	if parseErr == nil && !existingCreated.IsZero() {
		if newCreated.Before(existingCreated) {
			return nil // backward write: ignore
		}
		if newCreated.Equal(existingCreated) && existing.GetString("last_read_post_tiebreak_id") != "" && lastReadTiebreakID != "" && lastReadTiebreakID < existing.GetString("last_read_post_tiebreak_id") {
			return nil // backward tiebreak write: ignore
		}
	}
	existing.Set("last_read_post_id", lastReadPostID)
	existing.Set("last_read_created", lastReadCreated)
	existing.Set("last_read_post_tiebreak_id", lastReadTiebreakID)
	return app.Save(existing)
}

// markAllTopicsReadHandler moves the caller's read position across many topics at
// once, for the "mark all read" button on /new-replies.
//
//	POST /api/aerun/me/topics/read-all
//
// The ids are validated against the same category gate as a single read, and an
// id the caller may not read is REFUSED rather than skipped. Skipping it would let
// the response report success while quietly leaving another category's read state
// untouched — and the button would claim to have read everything when it had not
// even looked. The client's previous behaviour (a localStorage write) marked every
// id it happened to hold, which was the top 50 topics regardless of visibility.
func markAllTopicsReadHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	var body struct {
		TopicIDs []string `json:"topic_ids"`
		// All asks the server to resolve the set itself, from the SAME predicate
		// that drives the unread feed and the counter. A client-supplied list can
		// only ever be a stale snapshot of that set — the feed it is drawn from is
		// polled and paginated — so a "mark all read" that trusts the client
		// leaves real unread topics behind: the badge drops, the page the client
		// sent empties, and the topics that were on page two, or that arrived
		// after the last poll, stay unread and keep their row indicator. The
		// server owns the read states, so the server decides what "all" means.
		All bool `json:"all"`
	}
	if e.Request.Body != nil {
		if err := json.NewDecoder(e.Request.Body).Decode(&body); err != nil {
			return validationError("invalid request body")
		}
	}

	acc := AccessFrom(e)

	topicIDs := body.TopicIDs
	if body.All {
		ids, err := unreadTopicIDs(e)
		if err != nil {
			return internalError("failed to resolve unread topics", err)
		}
		topicIDs = ids
	}

	if len(topicIDs) == 0 {
		return e.JSON(http.StatusOK, map[string]any{
			"marked":     0,
			"ids":        []string{},
			"request_id": requestIDFrom(e),
		})
	}

	marked := 0
	// The ids echo back ONLY what was actually marked (§ below): a hidden
	// topic the caller cannot see is skipped, never an error — aborting the
	// whole batch on one invisible id would leave every other topic lit,
	// and a 404/403 would confirm the hidden topic exists (§6).
	markedIDs := make([]string, 0, len(topicIDs))
	for _, topicID := range topicIDs {
		topic, err := e.App.FindRecordById(topicsCollectionName, topicID)
		if err != nil || topic == nil {
			return notFoundError("topic not found")
		}
		if !hiddenTopicGate(e.App, acc, e.Auth.Id, topic) {
			continue
		}
		allowed, err := canViewCategory(e.App, acc, topic.GetString("category_id"))
		if err != nil {
			return internalError("failed to check category access", err)
		}
		if !allowed {
			return forbiddenError("you do not have permission to view one of these categories")
		}
		lastReadPostID := topic.GetString("last_post_id")
		lastReadCreated := topic.GetDateTime("last_post_created").String()

		if err := upsertTopicReadState(e.App, e.Auth.Id, topicID, lastReadPostID, lastReadCreated, lastReadPostID); err != nil {
			return internalError("failed to save read state", err)
		}
		marked++
		markedIDs = append(markedIDs, topicID)
	}

	if marked > 0 {
		publishSignal(e.App, realtimeSignalTopicRead, "", e.Auth.Id)
	}

	// `ids` is the FULL set the server actually marked, echoed back. With
	// `all:true` this is every unread topic the server resolved — including the
	// ones that were NOT on the caller's screen (page two, or posted after the
	// last poll). The client renders its row indicators from a local map that
	// knows nothing about the server's predicate, so without this echo it would
	// mark only what it had sent and leave those off-screen rows lit until a full
	// reload. Marking read and the row going dark are the same act, decided in
	// one place.
	return e.JSON(http.StatusOK, map[string]any{
		"marked":     marked,
		"ids":        markedIDs,
		"request_id": requestIDFrom(e),
	})
}

// Resolve once per feed/count, and afresh in the writer and push worker.
// The queued title and link are never evidence of current access.
type notificationReader struct {
	app core.App
	id  string
	acc AccessContext
}

func newNotificationReader(app core.App, id string) notificationReader {
	user, err := app.FindRecordById(usersCollectionName, id)
	if err != nil || user == nil || isUserDeleted(user) || user.GetString("status") != string(auth.StatusActive) {
		return notificationReader{}
	}
	return notificationReader{app: app, id: id, acc: accessForUser(app, user)}
}

func (r notificationReader) visible(n *core.Record) bool {
	if r.id == "" || n == nil || n.GetString("recipient_id") != r.id {
		return false
	}
	payload := decodeNotificationPayload(n)
	topicID, _ := payload["topic_id"].(string)
	postID, _ := payload["post_id"].(string)
	kind := n.GetString("type")
	switch kind {
	case "topic_reply", "post_quoted", "post_mentioned", "POST_MENTIONED", "post_hide_addressed", "post_reaction", "post_approved", "post_rejected", "scheduled_post_published":
		if topicID == "" || postID == "" {
			return false
		}
	case "scheduled_post_failed":
		if topicID == "" {
			return false
		}
	}
	if postID != "" {
		// Rejection returns the post to its owner's draft slot. The receipt
		// belongs to that author only, still subject to topic access.
		if kind == "post_rejected" {
			post, err := r.app.FindRecordById(postsCollectionName, postID)
			if err != nil || post == nil || post.GetString("author_id") != r.id || post.GetString("topic_id") != topicID {
				return false
			}
		} else {
			post, _ := visiblePostSource(r.app, r.acc, r.id, postID, topicID)
			return post != nil
		}
	}
	if topicID != "" {
		allowed, topic, err := canViewTopic(r.app, r.acc, topicID)
		return err == nil && allowed && hiddenTopicGate(r.app, r.acc, r.id, topic)
	}
	return true
}

// Apply visibility before counting or constructing a cursor. Keep the scan
// bounded in memory even when many old notifications have become private.
func (r notificationReader) scan(query *dbx.SelectQuery, visit func(*core.Record) bool) error {
	if r.id == "" {
		return nil
	}
	const batch = 100
	query.OrderBy("created DESC", "id DESC").Limit(batch)
	for offset := int64(0); ; offset += batch {
		var rows []*core.Record
		if err := query.Offset(offset).All(&rows); err != nil {
			return err
		}
		for _, row := range rows {
			if r.visible(row) && !visit(row) {
				return nil
			}
		}
		if len(rows) < batch {
			return nil
		}
	}
}

// createNotification inserts an in-app notification within a transaction.
//
// Direct messages never come through here: DMs are signalled only by the DM
// unread counter (see dms.go). A "dm" type is rejected so a future caller
// cannot reintroduce DM rows into the notifications feed.
func createNotification(txApp core.App, recipientID, senderID, notifType, title string, payload any) (*core.Record, error) {
	if notifType == "dm" {
		return nil, validationError("direct messages do not create in-app notifications")
	}
	col, err := txApp.FindCollectionByNameOrId(notificationsCollectionName)
	if err != nil {
		return nil, internalError("notifications collection unavailable", err)
	}

	record := core.NewRecord(col)
	record.Set("recipient_id", recipientID)
	record.Set("sender_id", senderID)
	record.Set("type", notifType)
	record.Set("title", title)
	record.Set("read", false)
	record.Set("archived", false)

	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, internalError("failed to serialize notification payload", err)
		}
		record.Set("payload", types.JSONRaw(raw))
	}

	if !newNotificationReader(txApp, recipientID).visible(record) {
		return nil, nil
	}
	if err := txApp.Save(record); err != nil {
		return nil, internalError("failed to save notification", err)
	}

	// The nudge, inside the same transaction as the notification it announces.
	//
	// Publishing from here rather than from each caller is what keeps the signal
	// and the notification from disagreeing: there is exactly one place a
	// notification is born, so there is exactly one place its signal is written,
	// and a new notification type cannot forget to signal.
	//
	// It goes through txApp, not the outer app, so a subscriber can never be told
	// about a notification that the surrounding transaction then rolls back.
	// A member who somehow sees the signal for a rolled-back row re-reads
	// /api/aerun and gets nothing, which is the correct answer, not a phantom.
	publishSignal(txApp, realtimeSignalNotificationNew, record.Id, recipientID)

	// Push, best-effort and inside the same transaction. A push that cannot be
	// queued must not cost the notification itself, so a failure is logged
	// and the record still returns.
	if err := maybeEnqueuePushNotification(txApp, recipientID, "push:notification", "push:notification:"+record.Id, pushContentForNotification(title, payload)); err != nil {
		txApp.Logger().Warn("push enqueue failed",
			"error", err, "recipient_id", recipientID, "notification_id", record.Id)
	}

	return record, nil
}

func notificationPayload(rec *core.Record) map[string]any {
	var payload any
	raw := rec.Get("payload")
	if raw != nil {
		switch p := raw.(type) {
		case types.JSONRaw:
			_ = json.Unmarshal([]byte(p), &payload)
		case string:
			_ = json.Unmarshal([]byte(p), &payload)
		default:
			payload = p
		}
	}

	return map[string]any{
		"id":           rec.Id,
		"recipient_id": rec.GetString("recipient_id"),
		"sender_id":    rec.GetString("sender_id"),
		"type":         rec.GetString("type"),
		"title":        rec.GetString("title"),
		"payload":      payload,
		"read":         rec.GetBool("read"),
		"archived":     rec.GetBool("archived"),
		"created":      rec.GetDateTime("created").String(),
		"updated":      rec.GetDateTime("updated").String(),
	}
}

// notificationSenderDTO is the public sender projection of one notification:
// the account that caused it, resolved at READ time (never baked into the
// payload — the same rule forum_authors.go follows for posts and topics, so
// a renamed member's old notifications name them by their current nickname
// and avatar instead of a frozen snapshot).
//
// The shape mirrors the nested AuthorRef DTO the post/topic projections
// emit — kind/user_id/display_name/avatar_url/character_id — because the
// frontend renders authors through ONE component family (ForumAuthorAvatar /
// ForumAuthorName) fed by that shape. Only the display fields this page
// needs are filled: nickname + avatar. A notification has no "posted as"
// voice of its own to resolve a mask from — the payload's author_nickname
// (post types) carries the as-posted name when the sender wrote under a
// mask, and the frontend prefers it for the NAME while this DTO supplies
// the account avatar. System notices (role_change by a staffer, a welcome)
// still name their human sender through sender_id.
type notificationSenderDTO struct {
	Kind        string
	UserID      string
	DisplayName string
	AvatarURL   string
	Deleted     bool
}

// resolveNotificationSenders loads the sender projection for a whole page of
// notifications in ONE query (the loadAuthorDisplays batch), never one per
// row — an inbox page is up to 100 rows naming a handful of senders.
func resolveNotificationSenders(app core.App, records []*core.Record) map[string]notificationSenderDTO {
	ids := make([]string, 0, len(records))
	for _, rec := range records {
		if id := rec.GetString("sender_id"); id != "" {
			ids = append(ids, id)
		}
	}
	displays := loadAuthorDisplays(app, ids)

	out := make(map[string]notificationSenderDTO, len(ids))
	for _, rec := range records {
		senderID := rec.GetString("sender_id")
		if senderID == "" {
			continue
		}
		display, ok := displays[senderID]
		if !ok {
			// The account is gone (hard-deleted) or never existed: carry the
			// id with explicit nulls, like the decorated AuthorRef DTOs, so
			// the reader renders the placeholder instead of inventing a name.
			out[senderID] = notificationSenderDTO{Kind: "account", UserID: senderID}
			continue
		}
		out[senderID] = notificationSenderDTO{
			Kind:        "account",
			UserID:      senderID,
			DisplayName: display.Nickname,
			AvatarURL:   display.AvatarURL,
			Deleted:     display.IsDeleted,
		}
	}
	return out
}

func (s notificationSenderDTO) toMap() map[string]any {
	dto := map[string]any{
		"kind":         s.Kind,
		"user_id":      s.UserID,
		"display_name": s.DisplayName,
		"character_id": nil,
	}
	if s.AvatarURL != "" {
		dto["avatar_url"] = s.AvatarURL
	} else {
		dto["avatar_url"] = nil
	}
	if s.Deleted {
		dto["deleted"] = true
	}
	return dto
}

// withNotificationSenders attaches the resolved sender DTO to each payload
// map, in place. A record WITHOUT a sender_id (legacy/manual rows) gets an
// explicit nil sender — the same "no data, no element" rule the AuthorRef
// projections follow — so the client never has to guess whether the field
// was simply forgotten.
func withNotificationSenders(app core.App, records []*core.Record, items []map[string]any) []map[string]any {
	senders := resolveNotificationSenders(app, records)
	for i, rec := range records {
		if i >= len(items) {
			break
		}
		senderID := rec.GetString("sender_id")
		if senderID == "" {
			items[i]["sender"] = nil
			continue
		}
		items[i]["sender"] = senders[senderID].toMap()
	}
	return items
}

// withNotificationBadgeImages resolves the badge picture for award and
// achievement notifications at READ time, like the sender projection:
// the stored payload carries only the definition id (and level), so
// rows written before this existed gain their picture too, and an
// edited definition image is the one the card shows. Award look is
// per level (awardLookForLevel, achievementLookForLevel). A deleted
// definition leaves the payload untouched and
// the card falls back to its generic icon.
func withNotificationBadgeImages(app core.App, records []*core.Record, items []map[string]any) []map[string]any {
	caches := map[string]map[string]*core.Record{
		economyAwardDefsCollection: {},
		achievementDefsCollection:  {},
	}
	load := func(collection, id string) *core.Record {
		if id == "" {
			return nil
		}
		cache := caches[collection]
		if def, seen := cache[id]; seen {
			return def
		}
		def, err := app.FindRecordById(collection, id)
		if err != nil {
			def = nil
		}
		cache[id] = def
		return def
	}

	for i, rec := range records {
		if i >= len(items) {
			break
		}
		payload, _ := items[i]["payload"].(map[string]any)
		if payload == nil {
			continue
		}
		switch rec.GetString("type") {
		case "economy_award":
			defID, _ := payload["award_def_id"].(string)
			def := load(economyAwardDefsCollection, defID)
			if def == nil {
				continue
			}
			level := 1
			if raw, ok := payload["level"].(float64); ok && raw > 0 {
				level = int(raw)
			}
			imageURL, icon := awardLookForLevel(def, level)
			if imageURL != "" {
				payload["award_image_url"] = imageURL
			}
			if icon != "" {
				payload["award_icon"] = icon
			}
		case "achievement_unlocked":
			rawItems, _ := payload["items"].([]any)
			for _, raw := range rawItems {
				item, _ := raw.(map[string]any)
				if item == nil {
					continue
				}
				defID, _ := item["def_id"].(string)
				if def := load(achievementDefsCollection, defID); def != nil {
					level := 0
					if raw, ok := item["level"].(float64); ok && raw > 0 {
						level = int(raw)
					}
					if imageURL, _ := achievementLookForLevel(def, level); imageURL != "" {
						item["image_url"] = imageURL
					}
				}
			}
		}
	}
	return items
}

// withNotificationRegistrationNames resolves the newcomer's nickname
// at READ time. A provider registration (Google, Telegram) creates
// the account under a generated random nickname and only afterwards
// applies the name chosen on step 1 of the form, so the payload
// snapshot taken at creation names WiseLlama12 while the member is
// somebody else entirely (owner, 2026-12-31). The current nickname
// is the one staff need; a deleted account keeps the snapshot.
func withNotificationRegistrationNames(app core.App, records []*core.Record, items []map[string]any) []map[string]any {
	names := map[string]string{}
	for i, rec := range records {
		if i >= len(items) {
			break
		}
		if rec.GetString("type") != "new_registration" {
			continue
		}
		payload, _ := items[i]["payload"].(map[string]any)
		if payload == nil {
			continue
		}
		uid, _ := payload["uid"].(string)
		if uid == "" {
			continue
		}
		name, seen := names[uid]
		if !seen {
			if user, err := app.FindRecordById(usersCollectionName, uid); err == nil && user != nil && !isUserDeleted(user) {
				name = user.GetString("nickname")
			}
			names[uid] = name
		}
		if name != "" {
			payload["nickname"] = name
		}
	}
	return items
}

// notificationPayloadResolved is notificationPayload with the badge
// picture resolved, for the single-notification responses.
func notificationPayloadResolved(app core.App, rec *core.Record) map[string]any {
	items := withNotificationBadgeImages(app, []*core.Record{rec},
		[]map[string]any{notificationPayload(rec)})
	return withNotificationRegistrationNames(app, []*core.Record{rec}, items)[0]
}

// listUserNotificationsHandler returns keyset-paginated notifications for the caller.
func listUserNotificationsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	limit := messaging.ClampLimit(parseIntParam(e.Request.URL.Query().Get("limit"), messaging.DefaultPageLimit), messaging.DefaultPageLimit)
	cursor := strings.TrimSpace(e.Request.URL.Query().Get("cursor"))
	unreadOnly := e.Request.URL.Query().Get("unread") == "true"
	includeArchived := e.Request.URL.Query().Get("archived") == "true"

	query := e.App.RecordQuery(notificationsCollectionName).
		AndWhere(dbx.HashExp{"recipient_id": e.Auth.Id}).
		AndWhere(dbx.NewExp("type != {:t}", dbx.Params{"t": "dm"}))

	if unreadOnly {
		query = query.AndWhere(dbx.HashExp{"read": false})
	}
	if !includeArchived {
		query = query.AndWhere(dbx.HashExp{"archived": false})
	}

	typeFilter := strings.TrimSpace(e.Request.URL.Query().Get("type"))
	if typeFilter == "topic" {
		// TopicPage's auto-read loop: quotes, mentions, hide addresses and reactions for one
		// topic. Reaction notifications carry the same post_id/topic_id
		// payload, so the scroll-into-view observer marks them read too.
		query = query.AndWhere(dbx.In("type", "post_quoted", "post_mentioned", "POST_MENTIONED", "post_hide_addressed", "post_reaction"))
	} else if typeFilter == "quote" {
		query = query.AndWhere(dbx.In("type", "post_quoted", "post_mentioned", "POST_MENTIONED", "post_hide_addressed"))
	} else if typeFilter != "" {
		query = query.AndWhere(dbx.HashExp{"type": typeFilter})
	}

	if topicID := strings.TrimSpace(e.Request.URL.Query().Get("topic_id")); topicID != "" {
		query = query.AndWhere(dbx.NewExp(
			"json_extract(payload, '$.topic_id') = {:topic_id}",
			dbx.Params{"topic_id": topicID},
		))
	}

	// Keyset pagination: created DESC, id DESC
	if cursor != "" {
		parts := strings.Split(cursor, "|")
		if len(parts) == 2 {
			created := parts[0]
			id := parts[1]
			query = query.AndWhere(dbx.NewExp(
				"(created < {:created}) OR (created = {:created} AND id < {:id})",
				dbx.Params{"created": created, "id": id},
			))
		}
	}

	records := make([]*core.Record, 0, limit+1)
	if err := newNotificationReader(e.App, e.Auth.Id).scan(query, func(n *core.Record) bool {
		records = append(records, n)
		return len(records) <= limit
	}); err != nil {
		return internalError("failed to query notifications", err)
	}

	hasMore := len(records) > limit
	if hasMore {
		records = records[:limit]
	}

	items := make([]map[string]any, len(records))
	for i, r := range records {
		items[i] = notificationPayload(r)
	}
	// The sender projection for the whole page in one batch — a card renders
	// "avatar + nickname" of whoever caused the notification, resolved at
	// read time like every other author projection (forum_authors.go).
	items = withNotificationSenders(e.App, records, items)
	items = withNotificationBadgeImages(e.App, records, items)
	items = withNotificationRegistrationNames(e.App, records, items)

	var nextCursor string
	if hasMore && len(records) > 0 {
		last := records[len(records)-1]
		nextCursor = last.GetDateTime("created").String() + "|" + last.Id
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":       items,
		"has_more":    hasMore,
		"next_cursor": nextCursor,
		"request_id":  requestIDFrom(e),
	})
}

// markNotificationReadHandler marks a specific notification as read.
func markNotificationReadHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	id := e.Request.PathValue("id")
	rec, err := e.App.FindRecordById(notificationsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("notification not found")
	}

	if rec.GetString("recipient_id") != e.Auth.Id {
		return forbiddenError("you do not own this notification")
	}
	if !newNotificationReader(e.App, e.Auth.Id).visible(rec) {
		return notFoundError("notification not found")
	}

	rec.Set("read", true)
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to mark notification as read", err)
	}
	publishSignal(e.App, realtimeSignalNotificationUpdate, id, e.Auth.Id)

	return e.JSON(http.StatusOK, map[string]any{
		"notification": notificationPayloadResolved(e.App, rec),
		"request_id":   requestIDFrom(e),
	})
}

// markAllNotificationsReadHandler marks all notifications for caller as read.
func markAllNotificationsReadHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	_, err := e.App.DB().Update(
		notificationsCollectionName,
		dbx.Params{"read": true},
		dbx.HashExp{"recipient_id": e.Auth.Id, "read": false},
	).Execute()
	if err != nil {
		return internalError("failed to mark all notifications as read", err)
	}
	publishSignal(e.App, realtimeSignalNotificationUpdate, "", e.Auth.Id)

	return e.JSON(http.StatusOK, map[string]any{
		"marked_all_read": true,
		"request_id":      requestIDFrom(e),
	})
}

// archiveNotificationHandler archives a notification.
func archiveNotificationHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	id := e.Request.PathValue("id")
	rec, err := e.App.FindRecordById(notificationsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("notification not found")
	}

	if rec.GetString("recipient_id") != e.Auth.Id {
		return forbiddenError("you do not own this notification")
	}
	if !newNotificationReader(e.App, e.Auth.Id).visible(rec) {
		return notFoundError("notification not found")
	}

	rec.Set("archived", true)
	if err := e.App.Save(rec); err != nil {
		return internalError("failed to archive notification", err)
	}
	publishSignal(e.App, realtimeSignalNotificationUpdate, id, e.Auth.Id)

	return e.JSON(http.StatusOK, map[string]any{
		"notification": notificationPayloadResolved(e.App, rec),
		"request_id":   requestIDFrom(e),
	})
}

// archiveAllNotificationsHandler archives every notification the caller owns.
//
// This exists because the client used to implement "clear all" by calling the
// read-all route: the rows were marked read and NOTHING was removed, while the
// toast announced they had been cleared. Marking read and removing are
// different acts, and a button labelled "delete" that only marks read is a lie
// about the state of the member's inbox.
func archiveAllNotificationsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	_, err := e.App.DB().Update(
		notificationsCollectionName,
		dbx.Params{"archived": true},
		dbx.HashExp{"recipient_id": e.Auth.Id, "archived": false},
	).Execute()
	if err != nil {
		return internalError("failed to archive all notifications", err)
	}
	publishSignal(e.App, realtimeSignalNotificationUpdate, "", e.Auth.Id)

	return e.JSON(http.StatusOK, map[string]any{
		"archived_all": true,
		"request_id":   requestIDFrom(e),
	})
}

// getUnreadCountsHandler returns aggregated unread counters (DMs, notifications
// and topics). Replaces the legacy RTDB unread badges.
//
// UNREAD TOPICS LIVE HERE, not on the topic list, and that is the point of this
// endpoint's shape. The main-page projection used to carry `topics?limit=50` —
// fifty whole topic records — so the navbar badge could render a number. Every
// member on every page paid for fifty rows to be told "3". And the number was
// wrong twice over: `limit=50` silently caps it (a member with 60 unread is told
// 50), and `AuthProvider` held `unreadTopicsCount` in a `useState` with NO
// setter, so the badge and the tab title rendered a permanent 0.
//
// A count belongs with the other counts. Computing it here costs one indexed
// aggregate over rows the caller can already see, and it cannot be capped by a
// page size: this counts every unread topic, not the first fifty.
//
// The predicate is the one the unread feed shares (unreadTopicsPredicate):
//
// last post after the read cursor (last_read_created, last_read_post_id),
// fallback to the last_read_at timestamp for rows written before the cursor
//
// with two differences only the server can settle. The cursor comes from a
// per-user read-state table rather than a localStorage map, so the count follows
// the member to another browser; and the category filter is `canViewCategory`,
// so a topic in a category the caller may not read does not merely stay out of
// the list - it does not inflate the badge, which is how a count ends up larger
// than the list it summarises.
//
// Topics whose last post is the caller's own are excluded, matching the client,
// so replying does not make your own topic unread.
func getUnreadCountsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication required")
	}

	// 1. Unread notifications
	notifCount := 0
	unread := e.App.RecordQuery(notificationsCollectionName).
		AndWhere(dbx.HashExp{"recipient_id": e.Auth.Id, "read": false, "archived": false}).
		AndWhere(dbx.NewExp("type != {:t}", dbx.Params{"t": "dm"}))
	if err := newNotificationReader(e.App, e.Auth.Id).scan(unread, func(*core.Record) bool {
		notifCount++
		return true
	}); err != nil {
		return internalError("failed to count unread notifications", err)
	}

	// 2. Unread DMs: counted over the rows the member can still SEE and has
	// not read yet.
	//
	// The old formula (`messages_count - last_read_sequence`, summed over
	// every membership row) counted messages the member can no longer read:
	// the ones behind their own erase point and the ones behind the horizon
	// of a chat they cleared. The badge then disagreed with the thread it
	// described — the double count the owner's ruling (В4) removes.
	//
	// The count is the member's VISIBLE, UNREAD window: after the read
	// watermark, after the lower edge of their window (`visible_from_sequence`
	// — the lower edge of a chat that came back as a new dialogue) and after
	// the horizon that hides what they erased or cleared. An archived chat
	// therefore counts zero, and a revived one counts its single new message.
	var dmSummary struct {
		UnreadConversations int `db:"unread_conversations"`
		TotalUnreadMessages int `db:"total_unread_messages"`
	}
	query := `
		SELECT 
			COUNT(CASE WHEN unread > 0 THEN 1 END) AS unread_conversations,
			COALESCE(SUM(unread), 0) AS total_unread_messages
		FROM (
			SELECT (
				SELECT COUNT(*) FROM dm_messages msg
				WHERE msg.conversation_id = c.id
				  AND msg.sequence > m.last_read_sequence
				  AND msg.sequence >= m.visible_from_sequence
				  AND msg.sequence > MAX(m.cleared_sequence, m.erased_sequence)
			) AS unread
			FROM dm_members m
			JOIN dm_conversations c ON c.id = m.conversation_id
			WHERE m.user_id = {:user}
		) AS per_conversation
	`
	_ = e.App.DB().NewQuery(query).Bind(dbx.Params{"user": e.Auth.Id}).One(&dmSummary)

	// 3. Unread topics, restricted to categories this caller may read.
	unreadTopics, err := countUnreadTopics(e)
	if err != nil {
		// The cause travels with the message on purpose. A bare "failed to count"
		// is unactionable: the difference between a missing table (a migration that
		// did not run) and a bad query (a typo in the SQL) is invisible, and both
		// present to the client as the same 500.
		return internalError("failed to count unread topics: "+err.Error(), err)
	}

	return e.JSON(http.StatusOK, map[string]any{
		"unread_notifications":  notifCount,
		"unread_conversations":  dmSummary.UnreadConversations,
		"total_unread_messages": dmSummary.TotalUnreadMessages,
		"unread_topics":         unreadTopics,
		"request_id":            requestIDFrom(e),
	})
}

// countUnreadTopics counts topics with a post newer than the caller's last read,
// in categories they may read.
//
// THE LEFT JOIN IS LOAD-BEARING. A caller who has never read anything has no
// read-state row, and an INNER JOIN would skip their topics entirely — reporting
// a brand-new member as having zero unread topics, the opposite of the truth.
// Their floor is their registration instead: nothing posted before they joined
// can be something they have not seen.
func countUnreadTopics(e *core.RequestEvent) (int, error) {
	where, params, err := unreadTopicsPredicate(e)
	if err != nil || where == "" {
		return 0, err
	}

	var counter struct {
		Count int `db:"count"`
	}
	err = e.App.DB().NewQuery(`
		SELECT COUNT(*) AS count
		FROM ` + topicsCollectionName + ` t
		LEFT JOIN ` + topicReadStatesCollectionName + ` r
			ON r.topic_id = t.id AND r.user_id = {:user}
		WHERE ` + where).
		Bind(params).
		One(&counter)
	if err != nil {
		return 0, err
	}
	return counter.Count, nil
}

// unreadTopicIDs returns EVERY topic the caller has unread replies in, as ids.
//
// It exists because a count is not a list. The "new replies" feed has to page
// over unread topics, and the client cannot supply that set: its read map covers
// only the fifty topics it happened to fetch, so any unread topic past that
// window was not merely unsorted — it was absent, and the feed reported the
// member as having fewer new replies than they had.
//
// The predicate is shared with countUnreadTopics on purpose. A list and a count
// that disagreed would produce a pager whose last page is empty while the tab
// badge claims more unread topics than the feed can ever show — which is the
// "lost messages" this is meant to prevent.
func unreadTopicIDs(e *core.RequestEvent) ([]string, error) {
	where, params, err := unreadTopicsPredicate(e)
	if err != nil || where == "" {
		return nil, err
	}

	var rows []struct {
		ID string `db:"id"`
	}
	err = e.App.DB().NewQuery(`
		SELECT t.id AS id
		FROM ` + topicsCollectionName + ` t
		LEFT JOIN ` + topicReadStatesCollectionName + ` r
			ON r.topic_id = t.id AND r.user_id = {:user}
		WHERE ` + where).
		Bind(params).
		All(&rows)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.ID)
	}
	return ids, nil
}

// unreadTopicsPredicate builds the shared WHERE fragment and its parameters.
//
// An empty fragment means "the caller can read nothing", which callers treat as
// zero rather than as an error: no readable categories is a real state for a
// brand-new member with no categories granted, not a failure.
func unreadTopicsPredicate(e *core.RequestEvent) (string, dbx.Params, error) {
	acc := AccessFrom(e)

	cats, err := e.App.FindAllRecords(categoriesCollectionName, nil)
	if err != nil {
		return "", nil, err
	}

	readable := make([]string, 0, len(cats))
	for _, c := range cats {
		allowed, err := canViewCategory(e.App, acc, c.Id)
		if err != nil {
			return "", nil, err
		}
		if allowed {
			readable = append(readable, c.Id)
		}
	}
	// Blacklist content filters: hidden categories/topics do not feed
	// the unread counter or the new-replies list (shared predicate, so
	// badge and feed agree). Toggle off = loadUserFilters is empty.
	var hiddenTopicIDs []string
	if e.Auth != nil {
		filters := loadUserFilters(e.App, e.Auth.Id)
		if len(filters.HiddenCategories) > 0 {
			kept := readable[:0]
			for _, id := range readable {
				if !filters.HiddenCategories[id] {
					kept = append(kept, id)
				}
			}
			readable = kept
		}
		for id := range filters.HiddenTopics {
			hiddenTopicIDs = append(hiddenTopicIDs, id)
		}
	}
	if len(readable) == 0 {
		return "", nil, nil
	}

	var registered struct {
		Created string `db:"created"`
	}
	_ = e.App.DB().NewQuery("SELECT created FROM " + usersCollectionName + " WHERE id = {:user}").
		Bind(dbx.Params{"user": e.Auth.Id}).One(&registered)

	// The category filter is a generated IN list rather than a bound slice
	// parameter. dbx only expands a slice into `IN (...)` inside a HashExp; a
	// []string bound into raw SQL reaches SQLite as one quoted token, which it
	// rejects with "unrecognized token" rather than matching nothing — so the
	// attempt costs a 500 on an endpoint every member hits.
	//
	// Placeholders are generated rather than the ids interpolated: a category id is
	// data, and this is the difference between a query no row can break and one a
	// row could.
	placeholders := make([]string, 0, len(readable))
	params := dbx.Params{
		"user":       e.Auth.Id,
		"registered": registered.Created,
	}
	for i, id := range readable {
		key := fmt.Sprintf("cat%d", i)
		placeholders = append(placeholders, "{:"+key+"}")
		params[key] = id
	}

	// PREMODERATION: a hidden topic has no last post (last_post_created is
	// empty) and so cannot be unread; the predicate keeps it out regardless.
	hiddenClause := ""
	if len(hiddenTopicIDs) > 0 {
		hiddenPlaceholders := make([]string, 0, len(hiddenTopicIDs))
		for i, id := range hiddenTopicIDs {
			key := fmt.Sprintf("hidden%d", i)
			hiddenPlaceholders = append(hiddenPlaceholders, "{:"+key+"}")
			params[key] = id
		}
		hiddenClause = `
		AND t.id NOT IN (` + strings.Join(hiddenPlaceholders, ", ") + `)`
	}
	where := `
		t.category_id IN (` + strings.Join(placeholders, ", ") + `)` + hiddenClause + `
		AND ` + publiclyVisibleTopicsExpr() + `
		AND COALESCE(t.last_post_author_id, '') != {:user}
		AND (
			datetime(t.last_post_created) > datetime(COALESCE(r.last_read_created, r.last_read_at, {:registered}, t.last_post_created))
			OR (
				datetime(t.last_post_created) = datetime(COALESCE(r.last_read_created, r.last_read_at, {:registered}, t.last_post_created))
				AND COALESCE(r.last_read_post_id, '') <> ''
				AND t.last_post_id > r.last_read_post_id
			)
		)`
	return where, params, nil
}
