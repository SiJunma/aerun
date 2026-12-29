package pocketbase

// Draft posts (2026-09-26): a draft is a post row with is_draft=true,
// sequence 0 and no effect on topic projections until published. The legacy
// contract "one draft per user per topic" is enforced by the partial unique
// index added in 1766700000, so the upsert below can rely on it.
//
// Routes (registered in run.go):
//
//	GET    /api/aerun/me/drafts           — drafts page feed (orphans first)
//	GET    /api/aerun/topics/{id}/draft   — the caller's draft in a topic
//	PUT    /api/aerun/topics/{id}/draft   — create or update (upsert)
//	DELETE /api/aerun/drafts/{id}         — remove a draft (hard delete)
//	POST   /api/aerun/drafts/{id}/publish — become a real post atomically
//
// An "orphan" draft references a topic that is missing or deleted: it can be
// copied (the client re-saves the content into another topic) or deleted, but
// never published — the publish command refuses a dead topic.

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"

	"github.com/SiJunma/aerun/backend/internal/forum"
	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/types"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// draftPayload renders a draft row for the drafts page. Topic fields are
// attached by the caller when the topic is alive.
//
// `author_custom_fields` carries the author's post-surface custom fields for
// THIS reader (the author themselves — a draft is private to its author), so
// the draft card in the topic renders the same metadata block a published
// post does. It is the post projection (§6: active, show_in_posts, visible to
// the reader), NOT the profile projection: a field opted out of posts must
// not appear on the draft either. Absent when the author has none.
// draftPayloadWithFields is draftPayload with the author's post-surface
// fields already resolved. The drafts list resolves them ONCE for the whole
// feed (every row is the caller's own) instead of once per row.
func draftPayloadWithFields(r *core.Record, authorFields map[string]map[string]any) map[string]any {
	payload := draftPayloadBase(r)
	if len(authorFields) > 0 {
		payload["author_custom_fields"] = authorFields
	}
	return payload
}

func draftPayload(app core.App, r *core.Record, reader profileFieldReader) map[string]any {
	payload := draftPayloadBase(r)
	// The author's post-surface metadata, resolved for the reader (the
	// author). One extra batched read per draft payload — a drafts page
	// holds the caller's own rows only, and the definitions read is the
	// same one post pages already pay.
	if fields := authorCustomFieldsForReader(app, r.GetString("author_id"), reader); len(fields) > 0 {
		payload["author_custom_fields"] = fields
	}
	// Draft–post parity (§13 п.9): the draft card shows the currency
	// exactly like a published post when the posts surface is on. The
	// draft is private to its author, so the reader IS the owner and
	// the owner arm of visibility always lets it through; the value is
	// the ACCOUNT wallet (§1), never a mask's.
	if settings := loadEconomySettings(app); settings.Enabled && settings.ShowInPosts {
		if author := r.GetString("author_id"); author != "" {
			if rec, err := app.FindRecordById(usersCollectionName, author); err == nil && rec != nil && !isUserDeleted(rec) {
				payload["economy_balance"] = rec.GetInt("economy_balance")
				payload["economy_earned_total"] = rec.GetInt("economy_earned_total")
			}
		}
	}
	return payload
}

func draftPayloadBase(r *core.Record) map[string]any {
	payload := map[string]any{
		"id":       r.Id,
		"topic_id": r.GetString("topic_id"),
		"content":  r.GetString("content"),
		"is_draft": true,
		"created":  r.GetDateTime("created").String(),
		"updated":  r.GetDateTime("updated").String(),
	}
	// The mask the draft is filed under, so a client can render the draft card
	// with the identity the text was written in. It travels raw exactly like it
	// does on postPayload: the owner check already happened in the command.
	if characterID := r.GetString("author_character_id"); characterID != "" {
		payload["author_character_id"] = characterID
	}
	// The throws a draft carries. A draft is private to its author, so there is
	// no reader to redact for here — the publish response is where that applies.
	if rolls, err := decodeRolls(r.Get("rolls")); err == nil && len(rolls) > 0 {
		payload["rolls"] = rolls
	}
	// Per-post settings, so the draft editor can pre-fill its toggles with
	// the stored values. No hide_edited_note: a draft has no edited mark.
	payload["hide_char_count_chip"] = r.GetBool("hide_char_count_chip")
	payload["exclude_from_game_count"] = r.GetBool("exclude_from_game_count")
	// The rejection receipt, when this draft is a post a moderator sent
	// back (rejectPostTx turns an account author's rejected post into
	// exactly this draft row): the reason rides along so the draft card
	// can say why the text came back. Absent on an ordinary draft — the
	// fields are empty strings there.
	if reason := r.GetString("moderation_reason"); reason != "" {
		payload["moderation_state"] = moderationRejected
		payload["moderation_reason"] = reason
		if at := r.GetDateTime("moderated_at"); !at.IsZero() {
			payload["moderated_at"] = at.String()
		}
		if by := r.GetString("moderated_by"); by != "" {
			payload["moderated_by"] = by
		}
	}
	return payload
}

// validateDraftContent validates draft text. A draft may be empty (the user
// opens the editor and saves a placeholder), but never oversized.
func validateDraftContent(content string) (string, error) {
	content = strings.TrimSpace(content)
	if len(content) > 65536 {
		return "", errDraftTooLarge
	}
	return content, nil
}

// upsertDraftHandler creates or updates the caller's draft in a topic.
// Idempotent by the (author, topic) unique index: re-saving overwrites.
func upsertDraftHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	topicID := e.Request.PathValue("id")
	raw, err := readBodyLimited(e, maxPostContentBodyBytes)
	if err != nil {
		return err
	}
	var form struct {
		Content string `json:"content"`
		// CharacterID is the mask the reply was picked in. It is stored ON THE
		// DRAFT, not reconstructed at publish time: publishing has to reproduce
		// the identity the text was written under, and by then the author may
		// have switched masks in the composer.
		CharacterID string `json:"character_id"`
		// Rolls travels with the text for the same reason it does on a post:
		// the `[roll=<id>]` reference in the body is meaningless without it.
		// A draft is published by promoting the row verbatim, so a throw lost
		// here is a throw lost for good.
		Rolls map[string]any `json:"rolls"`
		// HideCharCountChip hides the character-count chip on this post once
		// published. ExcludeFromGameCount excludes it from the game-post
		// counter. Both are moderation-only (canEditPostSettings); a
		// non-staff caller sending true is refused, not silently ignored.
		// The exclusion is only accepted in a game topic — see
		// createPostForm for why a stale flag must never be planted.
		HideCharCountChip    bool `json:"hide_char_count_chip"`
		ExcludeFromGameCount bool `json:"exclude_from_game_count"`
		// EconomyWidget is the widget SPEC the draft intends to activate
		// at publication (§5): stored verbatim now, activated atomically
		// in publishDraftHandler. Absent = no widget.
		EconomyWidget *widgetSpec `json:"economy_widget"`
	}
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("invalid JSON body")
	}
	content, err := validateDraftContent(form.Content)
	if err != nil {
		return validationError(err.Error())
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		topic, err := txApp.FindRecordById(topicsCollectionName, topicID)
		if err != nil || topic == nil {
			return 0, nil, notFoundError("topic not found")
		}

		// PREMODERATION (§1/§6): a draft into a hidden topic is a write into
		// that topic — same gate as createPostHandler, same "not found"
		// answer. (Publishing is gated separately below; a draft saved
		// before the topic hid must not become publishable either.)
		if !hiddenTopicGate(txApp, AccessFrom(e), e.Auth.Id, topic) {
			return 0, nil, notFoundError("topic not found")
		}

		// The unverified-write-rights architecture (plan PLAN_UNVERIFIED_WRITE_RIGHTS_2026-10-21):
		// categoryWriteAllowed decides whether this account may write in this
		// category — guest-zone override lets pending/unverified through, and
		// everything else refuses them. This closes the old loophole where a
		// draft saved in a guest topic could be published into a closed one.
		acc := AccessFrom(e)
		allowed, err := categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermPostReply)
		if err != nil {
			return 0, nil, internalError("failed to resolve category permission", err)
		}
		if !allowed {
			return 0, nil, forbiddenError("you cannot write in this category")
		}
		if !canPostInTopic(acc, topic, e.Auth.Id) {
			return 0, nil, forbiddenError("posting in this topic is restricted")
		}
		if topic.GetBool("forbid_mask_posts") && strings.TrimSpace(form.CharacterID) != "" {
			return 0, nil, forbiddenError("mask posts are forbidden in this topic")
		}
		// Per-post settings are moderation-only, and the game exclusion only
		// makes sense in a game topic (see createPostForm).
		if (form.HideCharCountChip || form.ExcludeFromGameCount) && !canEditPostSettings(acc) {
			return 0, nil, forbiddenError("you cannot change post settings")
		}
		if form.ExcludeFromGameCount && !topic.GetBool("is_game_topic") {
			return 0, nil, validationError("post can only be excluded from the game count in a game topic")
		}
		if !topic.GetBool("forbid_dice") {
			if err := ensureForumDiceAllowed(txApp, acc, topic.GetString("category_id"), content); err != nil {
				return 0, nil, err
			}
		} else if forum.HasDiceTags(content) && !loadForumSettings(txApp).EnableDice {
			return 0, nil, forbiddenError("dice rolls are disabled on this forum")
		}

		existing, _ := txApp.FindFirstRecordByFilter(
			postsCollectionName,
			"topic_id = {:topic} && author_id = {:author} && is_draft = true && (publish_at = '' || publish_at = null)",
			dbx.Params{"topic": topicID, "author": e.Auth.Id},
		)

		var post *core.Record
		if existing != nil {
			post = existing
		} else {
			postsCol, err := txApp.FindCollectionByNameOrId(postsCollectionName)
			if err != nil {
				return 0, nil, internalError("posts collection unavailable", err)
			}
			post = core.NewRecord(postsCol)
			post.Set("topic_id", topicID)
			setAccountAuthorRef(post, e.Auth.Id)
		}
		post.Set("is_draft", true)
		// A manual save over a returned-as-draft row starts a fresh draft:
		// the rejection receipt belongs to the return, not to the text the
		// author is now writing. (The upsert reuses the existing draft row,
		// which may be the returned one.)
		post.Set("moderation_reason", "")
		post.Set("moderated_by", "")
		post.Set("moderated_at", types.DateTime{})
		post.Set("content", content)
		// A draft holds its dice tags RAW — the throw happens at
		// publication (publishDraftHandler → RollDraftDice), exactly
		// as before. The client-supplied map is ignored here: it was
		// provisional (optimistic card), and the server decides each
		// value at publication with crypto/rand.
		if err := writeRolls(post, content, nil); err != nil {
			return 0, nil, validationError(err.Error())
		}
		// The client names the mask it wants and the server answers with
		// the one it will accept (403 on a borrowed mask).
		//
		// An explicit empty string means "draft as my account", not "whatever
		// mask was last selected in the composer". `resolveAuthorCharacter`
		// treats empty as "fall back to last_selected_character_id", which is
		// right for a fresh reply but wrong for a draft that may be edited
		// back onto the account while the composer still holds a mask.
		var characterID string
		if strings.TrimSpace(form.CharacterID) != "" {
			resolved, err := resolveAuthorCharacter(txApp, e.Auth.Id, form.CharacterID)
			if err != nil {
				return 0, nil, err
			}
			characterID = resolved
		}
		post.Set("author_character_id", characterID)

		// Per-post settings, gated above: a draft is a post row, so the
		// flags ride on it and survive publication verbatim.
		post.Set("hide_char_count_chip", form.HideCharCountChip)
		post.Set("exclude_from_game_count", form.ExcludeFromGameCount)

		// Economy widget specification (§5): stored, not activated. The
		// spec is validated NOW so a malformed widget fails the draft
		// save with a named field, not the publish later.
		if form.EconomyWidget != nil {
			if err := validateWidgetSpec(form.EconomyWidget); err != nil {
				return 0, nil, err
			}
			specJSON, _ := json.Marshal(form.EconomyWidget)
			post.Set("economy_widget_spec", specJSON)
		} else if existing != nil {
			// A draft edit that drops the widget clears the spec:
			// absent means "no widget on this draft".
			post.Set("economy_widget_spec", nil)
		}

		if err := txApp.Save(post); err != nil {
			return 0, nil, internalError("failed to save draft", err)
		}
		return http.StatusOK, map[string]any{
			"draft":      draftPayload(txApp, post, readerFromAccess(AccessFrom(e), e.Auth != nil, viewerIDFromEvent(e))),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// errDraftTooLarge is the oversized-draft validation error.
var errDraftTooLarge = &fieldError{"content", "draft content exceeds the size limit"}

// fieldError is a minimal validation error carrying a field name.
type fieldError struct{ field, message string }

func (f *fieldError) Error() string { return f.field + ": " + f.message }

// getDraftHandler returns the caller's draft in a topic, or {"draft": null}.
func getDraftHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication is required to view drafts")
	}
	topicID := e.Request.PathValue("id")
	post, _ := e.App.FindFirstRecordByFilter(
		postsCollectionName,
		"topic_id = {:topic} && author_id = {:author} && is_draft = true && (publish_at = '' || publish_at = null)",
		dbx.Params{"topic": topicID, "author": e.Auth.Id},
	)
	var payload any
	if post != nil {
		payload = draftPayload(e.App, post, readerFromAccess(AccessFrom(e), e.Auth != nil, viewerIDFromEvent(e)))
	}
	return e.JSON(http.StatusOK, map[string]any{
		"draft":      payload,
		"request_id": requestIDFrom(e),
	})
}

// listMyDraftsHandler is the drafts page feed: orphan drafts (topic missing or
// deleted) come first, then the live ones, newest edit first.
func listMyDraftsHandler(e *core.RequestEvent) error {
	if e.Auth == nil {
		return forbiddenError("authentication is required to view drafts")
	}

	records, err := e.App.FindAllRecords(
		postsCollectionName,
		dbx.HashExp{"author_id": e.Auth.Id, "is_draft": true},
	)
	// Scheduled posts share is_draft=true (see scheduled_posts.go) but are
	// not drafts: they live in their own tab/feed and must never surface
	// here, or the one-draft-per-topic contract reads as broken.
	plain := records[:0]
	for _, r := range records {
		if !isScheduledPost(r) {
			plain = append(plain, r)
		}
	}
	records = plain
	if err != nil {
		return internalError("failed to query drafts", err)
	}

	// Every row is the caller's own draft, so the author's post-surface
	// fields resolve ONCE for the whole feed, not once per row.
	authorFields := authorCustomFieldsForReader(e.App, e.Auth.Id, readerFromAccess(AccessFrom(e), true))

	type item = draftItem
	items := make([]item, 0, len(records))
	acc := AccessFrom(e)
	limit := effectiveMaxPostsPerTopic(e.App)
	limitCache := map[string]bool{}
	for _, r := range records {
		it := item{payload: draftPayloadWithFields(r, authorFields), orphan: true, updated: r.GetDateTime("updated").String()}
		topic, err := e.App.FindRecordById(topicsCollectionName, r.GetString("topic_id"))
		if err == nil && topic != nil && topicVisibleToAuthor(e.App, acc, e.Auth.Id, topic) {
			it.orphan = false
			it.payload["topic_title"] = topic.GetString("title")
			it.payload["category_id"] = topic.GetString("category_id")
			// Locked/limit warnings, shared with the scheduled feed: the
			// author learns the publish would bounce BEFORE clicking it.
			it.payload["topic_locked"] = topic.GetBool("locked")
			reached, cached := limitCache[topic.Id]
			if !cached {
				if n, cerr := countPublishedPosts(e.App, topic.Id); cerr == nil {
					reached = n >= limit
				}
				limitCache[topic.Id] = reached
			}
			it.payload["topic_limit_reached"] = reached
		}
		items = append(items, it)
	}
	// Two-pass partition keeps the feed deterministic: orphans first, then
	// live drafts, each group newest-edit first.
	sortDraftItems(items)
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		it.payload["orphan"] = it.orphan
		out = append(out, it.payload)
	}
	return e.JSON(http.StatusOK, map[string]any{
		"items":      out,
		"request_id": requestIDFrom(e),
	})
}

// draftItem is one entry of the drafts feed before rendering.
type draftItem struct {
	payload map[string]any
	orphan  bool
	updated string
}

// sortDraftItems orders the feed: orphans first, then newest edit first,
// ties broken by id. Insertion sort over a small slice — a drafts page
// never holds thousands of rows.
func sortDraftItems(items []draftItem) {
	for i := 1; i < len(items); i++ {
		for j := i; j > 0; j-- {
			if draftBefore(items[j-1], items[j]) {
				break
			}
			items[j-1], items[j] = items[j], items[j-1]
		}
	}
}

// draftBefore reports whether a already precedes b in the feed order:
// orphans first, then newest edit first, ties broken by id.
func draftBefore(a, b draftItem) bool {
	if a.orphan != b.orphan {
		return a.orphan // orphan goes first
	}
	if a.updated != b.updated {
		return a.updated > b.updated
	}
	pa, _ := a.payload["id"].(string)
	pb, _ := b.payload["id"].(string)
	return pa < pb
}

// deleteDraftHandler hard-deletes a draft.
//
// AUTHOR ONLY, with no permission that widens it. The owner was explicit:
// "nobody can see anyone else's drafts except the owner, in principle", and
// a moderator deleting someone's draft is therefore not a capability at all.
// This handler previously accepted `moderate_content` for foreign drafts,
// which contradicted both that rule and the drafts page itself (whose feed is
// scoped to `author_id = caller`) — the one place in the product where a
// stranger's draft was readable and destroyable.
//
// Consequence: a draft whose author is gone is unreachable, not auto-purgeable.
// Orphan cleanup is deliberately absent rather than a staff backdoor.
func deleteDraftHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		post, err := txApp.FindRecordById(postsCollectionName, id)
		if err != nil || post == nil || !post.GetBool("is_draft") || isScheduledPost(post) {
			return 0, nil, notFoundError("draft not found")
		}
		if post.GetString("author_id") != e.Auth.Id {
			// 403, not 404: the caller proved the row exists by naming a
			// draft id, and a draft is not secret state in the way a password
			// is — but the id is never resolved to its content or author here.
			return 0, nil, forbiddenError("only the author may delete a draft")
		}
		if err := txApp.Delete(post); err != nil {
			return 0, nil, internalError("failed to delete draft", err)
		}
		return http.StatusOK, map[string]any{
			"deleted":    true,
			"id":         id,
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}

// publishDraftRowTx is the ONE draft->post transition, shared by the manual
// publish command and the scheduled-posts worker: gates (hidden topic,
// category write right, posting restriction, content bounds, mask ban, lock,
// topic limit), the premoderation decision, economy widget activation, the
// dice throw, counters/projection, subscriber+mention notifications, economy
// accrual events and the realtime topic signal. A scheduled post publishing
// through here is indistinguishable from the author pressing Publish at that
// moment — that identity is the feature's core contract, so the worker must
// never grow a second publish path.
//
// acc/authorID describe the AUTHOR (the worker resolves them from the users
// row via accessForUser; there is no request). Returns the topic and whether
// the post was born pending (premoderation).
func publishDraftRowTx(txApp core.App, acc AccessContext, authorID string, post *core.Record) (*core.Record, bool, error) {
	topicID := post.GetString("topic_id")
	topic, err := txApp.FindRecordById(topicsCollectionName, topicID)
	if err != nil || topic == nil {
		return nil, false, conflictError("draft is orphaned: its topic no longer exists")
	}

	// PREMODERATION (§1/§6): publishing into a hidden topic is the same
	// write as a fresh reply — author/staff only, "not found" otherwise.
	// Without this, a draft saved before the topic hid (or by the hidden
	// topic's author, then handed to a second account through some other
	// path) would publish straight into the queue's blind spot.
	if !hiddenTopicGate(txApp, acc, authorID, topic) {
		return nil, false, notFoundError("topic not found")
	}
	// The unverified-write-rights architecture (plan PLAN_UNVERIFIED_WRITE_RIGHTS_2026-10-21):
	// publishing a draft is a write into the topic's category, so the same
	// categoryWriteAllowed gate applies. A draft saved in a guest zone may not
	// be promoted into a closed category.
	allowed, err := categoryWriteAllowed(txApp, acc, topic.GetString("category_id"), auth.PermPostReply)
	if err != nil {
		return nil, false, internalError("failed to resolve category permission", err)
	}
	if !allowed {
		return nil, false, forbiddenError("you cannot write in this category")
	}
	if !canPostInTopic(acc, topic, authorID) {
		return nil, false, forbiddenError("posting in this topic is restricted")
	}
	if err := validateTopicReplyBounds(txApp, acc, topic, post.GetString("content")); err != nil {
		return nil, false, err
	}
	if topic.GetBool("forbid_mask_posts") && post.GetString("author_character_id") != "" {
		return nil, false, forbiddenError("mask posts are forbidden in this topic")
	}
	// Same rule as createPostHandler: `close_topics` bypasses the lock, and
	if topic.GetBool("locked") && !auth.Has(acc.Permissions, auth.PermCloseTopics) {
		return nil, false, conflictError("topic is locked")
	}

	// The same settings-backed limit as createPostHandler, and the same
	// asymmetry: `close_topics` got past the lock above, but the post cap is
	// not bypassable. A draft saved before a limit was lowered cannot be
	// published into a topic that is already full.
	limit := effectiveMaxPostsPerTopic(txApp)
	existing, err := countPublishedPosts(txApp, topicID)
	if err != nil {
		return nil, false, internalError("failed to count topic posts", err)
	}
	if existing >= limit {
		return nil, false, conflictError("topic has reached the maximum post limit")
	}

	// PREMODERATION (§1/§2): publishing checks the same trigger as a
	// fresh reply — with the master toggle on, a draft in a premoderated
	// topic/category is born pending and moves nothing here; approval
	// (approvePostTx) owes the counters, projection and notifications.
	pending := requiresApproval(txApp, topic) && !premodexempt(acc)
	if pending {
		post.Set("moderation_state", moderationPending)
	} else {
		post.Set("moderation_state", moderationApproved)
	}
	// A rejected post returned as a draft carries its return receipt
	// (moderation_reason/moderated_by/moderated_at). Publishing starts
	// the post's life over: the receipt must not ride into the queue
	// (a resubmitted pending row would show an old rejection reason) or
	// into the published header.
	post.Set("moderation_reason", "")
	post.Set("moderated_by", "")
	post.Set("moderated_at", types.DateTime{})
	post.Set("is_draft", false)
	// A scheduled row publishing through here sheds its schedule in the same
	// save that makes it a post: publish_at/scheduled_* describe an
	// unpublished row only, and a published post still carrying them would
	// read as scheduled to every payload that checks.
	post.Set("publish_at", types.DateTime{})
	post.Set("scheduled_status", "")
	post.Set("scheduled_error", "")
	// Economy widget activation (§5): the draft's stored spec becomes
	// a live widget IN THIS transaction — an offer places its hold
	// here, so a failed publish leaves no money reserved ("публикация
	// упала — транзакций нет"). The spec column is cleared after a
	// successful activation so a re-publish can never double-spend it.
	// PREMODERATION SEAM: a post born pending keeps its spec on the row.
	// approvePostTx activates it (once, guarded by the cleared column);
	// rejectPostTx clears it without ever placing a hold.
	if !pending {
		if spec, derr := decodeWidgetSpec(post.Get("economy_widget_spec")); derr == nil && spec != nil {
			if _, err := activateWidgetSpec(txApp, loadEconomySettings(txApp), post, spec, authorID); err != nil {
				return nil, false, err
			}
			post.Set("economy_widget_spec", nil)
		}
	}
	// THE THROW FREEZES HERE. A draft stores its dice tags RAW
	// ([dice=N type=T]) for as long as it is editable — the throw happens
	// at publication, server-side, exactly once. Promoting the row
	// verbatim without this pass would publish a post whose
	// [dice=...] tags render as "pending" forever.
	if content := post.GetString("content"); forum.HasDiceTags(content) {
		if !loadForumSettings(txApp).EnableDice {
			return nil, false, forbiddenError("dice rolls are disabled on this forum")
		}
		if !topic.GetBool("forbid_dice") {
			if err := ensureForumDiceAllowed(txApp, acc, topic.GetString("category_id"), content); err != nil {
				return nil, false, err
			}
			rolledContent, freshRolls := forum.RollDraftDice(content)
			storedRolls, err := decodeRolls(post.Get("rolls"))
			if err != nil {
				storedRolls = map[string]any{}
			}
			mergedRolls := map[string]any{}
			for rollID, rollEntry := range storedRolls {
				mergedRolls[rollID] = rollEntry
			}
			for rollID, rollEntry := range freshRolls {
				mergedRolls[rollID] = rollEntry
			}
			if rolledContent == "" {
				return nil, false, internalError("dice generation failed", fmt.Errorf("entropy source failed"))
			}
			post.Set("content", rolledContent)
			if err := writeRolls(post, rolledContent, mergedRolls); err != nil {
				return nil, false, validationError(err.Error())
			}
		}
	}
	// The mask lives on the draft row, so publishing keeps the identity the
	// text was written under. It is NOT re-read from the profile here: the
	// author may have switched masks since saving, and a post that silently
	// changed its author identity on publication is exactly the bug that made
	// "publish my draft" drop the mask. setLastPostProjection below copies
	// the mask from the post row, so no local copy is needed here.
	// Published post must stamped with the publication moment, not the draft's
	// original creation time. `created` is an AutodateField(onCreate: true), so
	// a plain Set is overwritten on save — SetRaw is the only way to make it
	// survive.
	now := types.NowDateTime()
	post.SetRaw("created", now)
	if err := txApp.Save(post); err != nil {
		return nil, false, internalError("failed to publish draft", err)
	}

	// SEARCH INDEX (same transaction): a draft published approved
	// enters posts_fts here; born pending, approval indexes it later.
	if err := ftsIndexPost(txApp, post, topic); err != nil {
		return nil, false, err
	}

	if !pending {
		topic.Set("posts_count", topic.GetInt("posts_count")+1)
		// Same denormalisation createPostHandler writes, through the same
		// single writer: a topic list row renders "who spoke last" without
		// loading the post, so leaving this out made the published mask show
		// in the topic but not in the list.
		setLastPostProjection(topic, post)
		if err := txApp.Save(topic); err != nil {
			return nil, false, internalError("failed to update topic projection", err)
		}

		// A published draft IS a post, so it notifies like one. Omitting this would
		// make the drafts feature a way to post without anybody being told.
		// A PENDING publication notifies nobody (§2) — approval does.
		dispatchPostNotifications(txApp, authorID, post, topic.GetString("title"))

		// Publishing turns a draft into a real post, so the author's post count
		// moves now — the draft was deliberately not counted before this.
		// An excluded draft never counted, so publishing it moves no game
		// counter.
		if err := adjustUserPostCount(txApp, authorID, 1); err != nil {
			return nil, false, err
		}
		if topic.GetBool("is_game_topic") && !post.GetBool("exclude_from_game_count") {
			if err := adjustUserGamePostCount(txApp, authorID, 1); err != nil {
				return nil, false, err
			}
		}
		// Economy automation (§8): a published draft IS a post — same
		// metrics + outbox events as a direct reply. Inside the
		// !pending guard: a pending publication enqueues nothing,
		// approval owes the side effects (economy×premoderation seam).
		if err := enqueuePostCreatedSideEffects(txApp, post, topic, authorID, false); err != nil {
			return nil, false, err
		}

		// The nudge for the topic itself, in the same transaction as the
		// publication — the same call createPostHandler makes. Without it a
		// draft published into a topic never wakes the main page or the
		// readers in the topic: their only source of news is the poll that
		// runs while the stream is dead, and a healthy stream never polls.
		publishTopicSignal(txApp, topic)
	} else {
		publishQueueChange(txApp, topic, post)
	}
	return topic, pending, nil
}

// publishDraftHandler atomically turns a draft into a real post: clears
// is_draft and advances the topic projections in one transaction. An orphan
// draft can never be published.
func publishDraftHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}
	id := e.Request.PathValue("id")

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		post, err := txApp.FindRecordById(postsCollectionName, id)
		if err != nil || post == nil || !post.GetBool("is_draft") || isScheduledPost(post) {
			return 0, nil, notFoundError("draft not found")
		}
		if post.GetString("author_id") != e.Auth.Id {
			return 0, nil, forbiddenError("only the author may publish a draft")
		}

		acc := AccessFrom(e)
		if _, _, err := publishDraftRowTx(txApp, acc, e.Auth.Id, post); err != nil {
			return 0, nil, err
		}

		// The published post rides back DECORATED, exactly like a createPost
		// answer. The raw payload carries no author DTO — the read
		// model resolves it — so an undecorated response made the client
		// re-render the fresh post with the account name and the mask appeared to
		// vanish the moment the draft was published.
		postOut := postPayload(post)
		decoratePostAuthors(txApp, []map[string]any{postOut}, readerFromAccess(AccessFrom(e), e.Auth != nil, viewerIDFromEvent(e)))
		decoratePostReactions(txApp, []map[string]any{postOut}, viewerIDFromEvent(e))
		attachPostWidgets(txApp, []map[string]any{postOut}, viewerIDFromEvent(e), isEconomyAdmin(AccessFrom(e)))
		// Publishing turns a private row into forum content, so this is the first
		// moment the answer needs the same per-reader redaction the list route
		// applies — the stored throws are promoted verbatim, master dice included.
		redactPostRolls([]map[string]any{postOut}, AccessFrom(e))
		redactPostHides(txApp, []map[string]any{postOut}, AccessFrom(e), viewerIDFromEvent(e))
		redactPostModeration([]map[string]any{postOut}, acc, viewerIDFromEvent(e))

		return http.StatusOK, map[string]any{
			"post":    postOut,
			"post_id": post.Id,
			// The ROLLED body travels back so the optimistic
			// row (showing the raw [dice=N] placeholder) can
			// reconcile onto the thrown post without a reload.
			"content":    post.GetString("content"),
			"request_id": requestIDFrom(e),
		}, nil
	})
	return writeCommandResult(e, outcome, err)
}
