package pocketbase

// Topic-reply notification emails (2026-10-07).
//
// The in-app side of this contract lives in post_notifications.go; this file
// is the email side, reproduced from the legacy Cloud Function
// (functions/index.js, handlePostNotifications) because the behaviour — not
// the implementation — is what users signed up for when they subscribed:
//
//   - ONLY the first unread reply in a topic produces mail. While the
//     subscriber has an unread topic_reply notification for the topic,
//     further replies pile up silently; the next mail comes after they read
//     (Firebase's isFirstUnreadReply). The in-app feed still gets one
//     notification per reply — only the email is coalesced.
//   - Guard: settings.email_notifications.topic_replies !== false (default
//     true), the toggle the profile page writes.
//   - The author never mails themselves (handled by the caller's dedupe in
//     dispatchPostNotifications).
//
// Delivery is outbox-only, inside the post's own transaction, and the body
// resolves through loadEmailTemplates — the .clinerules rule that every SMTP
// mail shares the admin-editable wrapper. The dispatch worker re-checks the
// toggle before sending: up to a minute (or a retry backoff far longer)
// passes between enqueue and send.

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/messaging"
)

const (
	// topicReplyUnreadScanLimit bounds the first-unread scan: only the most
	// recent notifications are inspected for an earlier unread reply. Past
	// this depth the subscriber is demonstrably not reading their feed, and
	// a missed match at worst costs one extra email — never a lost one.
	topicReplyUnreadScanLimit = 50
	// postSnippetRunes mirrors the Firebase substring(0, 200) of the stripped
	// post content.
	postSnippetRunes = 200
	// dmSnippetRunes mirrors the Firebase substring(0, 150) of the raw text.
	dmSnippetRunes = 150
)

// bbCodeTagRegex mirrors the JS /\[.*?\]/ strip used before the snippet was
// quoted into the mail: the shortest span from "[" to the next "]", which in
// Go spelling is \[[^\]]*\]. Quotes, rolls and other markup leave the
// highlight-box as plain readable text.
var bbCodeTagRegex = regexp.MustCompile(`\[[^\]]*\]`)

// truncateRunes cuts on RUNE boundaries: a UTF-8 byte cut (or the JS UTF-16
// one) can slice a Cyrillic letter in half, and a half-letter in an email is
// worse than a shorter preview.
func truncateRunes(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

// postEmailSnippet is the topic-reply preview: BBCode stripped, trimmed, up
// to postSnippetRunes. An empty result falls back to the Firebase default so
// the highlight-box never renders as a bare pair of quotation marks.
func postEmailSnippet(content string) string {
	snippet := strings.TrimSpace(bbCodeTagRegex.ReplaceAllString(content, ""))
	if snippet == "" {
		return "New post submitted."
	}
	return truncateRunes(snippet, postSnippetRunes)
}

// dmEmailSnippet is the DM preview: the first dmSnippetRunes of the raw text,
// no BBCode stripping — the Firebase DM path quoted the text as written.
func dmEmailSnippet(text string) string {
	if strings.TrimSpace(text) == "" {
		return "..."
	}
	return truncateRunes(text, dmSnippetRunes)
}

// topicReplyEmailEnabled mirrors the Firebase check
// `settings.email_notifications.topic_replies !== false` (default true).
func topicReplyEmailEnabled(user *core.Record) bool {
	return emailNotificationsPref(user, "topic_replies")
}

// hasUnreadTopicReply reports whether the recipient already has an unread
// topic_reply notification for this topic — the first-unread gate Firebase
// ran before every send. dispatchPostNotifications calls it BEFORE creating
// the current reply's notification, so the reply being dispatched never
// counts itself into its own gate.
func hasUnreadTopicReply(txApp core.App, recipientID, topicID string) bool {
	records := []*core.Record{}
	if err := txApp.RecordQuery(notificationsCollectionName).
		AndWhere(dbx.HashExp{
			"recipient_id": recipientID,
			"type":         "topic_reply",
			"read":         false,
		}).
		OrderBy("created DESC").
		Limit(topicReplyUnreadScanLimit).
		All(&records); err != nil {
		// A failed scan must not suppress the mail the way a "true" would;
		// it queues one, and the dedupe key keeps it singular.
		return false
	}
	for _, row := range records {
		payload, _ := notificationPayload(row)["payload"].(map[string]any)
		if payload != nil && payload["topic_id"] == topicID {
			return true
		}
	}
	return false
}

// topicEmailURL builds the deep link to the reply. The frontend route is
// /topic/:id and the post-anchor query param is `post` — the same shape
// NotificationsPage and TopicPage copy-link already use.
func topicEmailURL(app core.App, topicID, postID string) string {
	base := strings.TrimRight(app.Settings().Meta.AppURL, "/")
	return base + "/topic/" + topicID + "?post=" + postID
}

// Render against the recipient's current access both when queuing and
// immediately before sending. The queued copy may be stale after an edit,
// a role change or a move, and old events without IDs cannot be verified.
func topicReplyMail(app core.App, recipientID, topicID, postID string) (MailPayload, string) {
	if recipientID == "" || topicID == "" || postID == "" {
		return MailPayload{}, "unparseable topic_reply event"
	}
	user, err := app.FindRecordById(usersCollectionName, recipientID)
	if err != nil || user == nil || isUserDeleted(user) || strings.TrimSpace(user.Email()) == "" {
		return MailPayload{}, "recipient gone"
	}
	if !topicReplyEmailEnabled(user) {
		return MailPayload{}, "topic reply mail disabled"
	}
	acc := accessForUser(app, user)
	allowed, topic, err := canViewTopic(app, acc, topicID)
	if err != nil || !allowed || !hiddenTopicGate(app, acc, recipientID, topic) {
		return MailPayload{}, "topic unavailable"
	}
	post, err := app.FindRecordById(postsCollectionName, postID)
	if err != nil || post == nil || post.GetString("topic_id") != topicID ||
		post.GetBool("is_draft") || !postVisibleTo(post, recipientID, acc) {
		return MailPayload{}, "post unavailable"
	}
	tpl, ok := loadEmailTemplates(app)[emailTemplateTopicReply]
	if !ok {
		return MailPayload{}, "topic reply template unavailable"
	}

	topicTitle := topic.GetString("title")
	title := notificationTitle(emailTemplateTopicReply, topicTitle)
	recipientNick := user.GetString("nickname")
	authorNick := postAuthorNickname(app, post.GetString("author_id"), post)
	snippet := postEmailSnippet(sanitizeContentForViewer(app, post, acc, recipientID))
	topicURL := topicEmailURL(app, topicID, postID)
	subject, bodyHTML := renderEmailFromTemplate(tpl, app.Settings().Meta.AppName, title, map[string]string{
		phRecipientName: recipientNick,
		phSenderName:    authorNick,
		phTopicTitle:    topicTitle,
		phSnippet:       snippet,
		phTopicURL:      topicURL,
	})
	return MailPayload{
		RecipientID: recipientID,
		TopicID:     topicID,
		PostID:      postID,
		ToEmail:     strings.TrimSpace(user.Email()),
		Subject:     subject,
		BodyText:    topicReplyEmailText(recipientNick, authorNick, topicTitle, snippet, topicURL),
		BodyHTML:    bodyHTML,
	}, ""
}

func maybeEnqueueTopicReplyEmail(txApp core.App, recipientID, topicID, postID string) {
	payload, reason := topicReplyMail(txApp, recipientID, topicID, postID)
	if reason == "" {
		key := messaging.MakeTopicReplyDedupeKey(postID, recipientID)
		_ = enqueueOutboxEvent(txApp, key, "email:topic_reply", payload)
	}
}

// topicReplyEmailText is the plain-text alternative paired with the HTML
// body, with the same fallbacks as the template so a text-only mail client
// never shows empty gaps.
func topicReplyEmailText(recipientNick, authorNick, topicTitle, snippet, topicURL string) string {
	if recipientNick == "" {
		recipientNick = "Traveler"
	}
	if authorNick == "" {
		authorNick = "Someone"
	}
	if topicTitle == "" {
		topicTitle = "Discussion"
	}
	if snippet == "" {
		snippet = "New post submitted."
	}
	return fmt.Sprintf(
		"Hello %s,\n\n%s has posted a new reply in %q:\n\n%s\n\nView the discussion: %s",
		recipientNick, authorNick, topicTitle, snippet, topicURL,
	)
}
