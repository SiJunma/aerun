package pocketbase

import (
	"encoding/json"

	"github.com/pocketbase/pocketbase/apis"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/subscriptions"
)

// The broker is the reader registry. Each tab registers a private interest on
// its existing SSE connection. Registration is blind (even for unknown ids),
// never grants access, and disappears on unsubscribe or disconnect. Neither
// /status nor a REST-readable collection contains the list of readers.
func topicChannel(id string) string { return "aerun.topic." + id }

func signalUserID(c subscriptions.Client) string {
	r, _ := c.Get(apis.RealtimeClientAuthKey).(*core.Record)
	if r == nil || r.Collection().Name != usersCollectionName || c.IsDiscarded() {
		return ""
	}
	return r.Id
}

// Content is tab-scoped. A persisted row addressed to a user would also
// reach that user's other tabs and leave a history of the topics they read.
// Like PocketBase's record broadcasts, never block the writer on a slow SSE
// consumer and never deliver an event from a transaction that rolled back.
func sendTopicNudge(app core.App, c subscriptions.Client, uid, kind, id string) {
	channel := topicChannel(id)
	data, err := json.Marshal(map[string]string{"topic": kind, "entity_id": id})
	if err != nil {
		return
	}
	send := func(txErr error) error {
		if txErr == nil && c.HasSubscription(channel) && signalUserID(c) == uid {
			go c.Send(subscriptions.Message{Name: channel, Data: data})
		}
		return nil
	}
	if tx := app.TxInfo(); tx != nil {
		tx.OnComplete(send)
	} else {
		_ = send(nil)
	}
}

func publishTopicSignal(app core.App, topic *core.Record) {
	publishTopicChange(app, topic, topicChange{content: realtimeSignalTopicPost, list: true})
}

func publishTopicReactionSignal(app core.App, topic *core.Record) {
	publishTopicChange(app, topic, topicChange{content: realtimeSignalTopicReaction})
}

func publishTopicReputationSignal(app core.App, topic *core.Record) {
	publishTopicChange(app, topic, topicChange{content: realtimeSignalTopicReputation})
}

// Waiting posts affect only their author and moderators. In particular, a
// rejection inside an otherwise public topic must not wake the public index.
func publishQueueChange(app core.App, topic, post *core.Record) {
	publishTopicChange(app, topic, topicChange{content: realtimeSignalTopicQueue, waiting: post, moderation: true})
}

type topicChange struct {
	content    string
	list       bool
	moderation bool
	waiting    *core.Record
}

// Lists are keyed by category, so a removal or a move never exposes a
// destination or a topic id. Only a published opener in a guest-readable
// category can use "*". The closed path writes one row per connected account,
// even if it has several streams. Access is reloaded at publication time.
func publishTopicChange(app core.App, topic *core.Record, change topicChange) {
	if app == nil || topic == nil || topic.Id == "" || topic.GetString("category_id") == "" {
		return
	}
	category, err := app.FindRecordById(categoriesCollectionName, topic.GetString("category_id"))
	if err != nil || category == nil {
		return
	}
	published := topicPubliclyVisible(app, topic)
	if change.waiting != nil && !published {
		// A pending opener is listed only for its author and moderators.
		change.list = true
	}
	settings := loadForumSettings(app)
	publicList := change.list && published && isAdmitted(guestAccess(), settings) && categoryAllowsReader(guestAccess(), category)
	if publicList {
		publishSignal(app, realtimeSignalCategory, category.Id, realtimeSignalAudienceAll)
	}

	channel := topicChannel(topic.Id)
	byUser := make(map[string][]subscriptions.Client)
	var ids []string
	for _, c := range app.SubscriptionsBroker().Clients() {
		reader := change.content != "" && c.HasSubscription(channel)
		lists := ((change.list && !publicList) || change.moderation) && c.HasSubscription(realtimeSignalsCollection+"/*")
		if !reader && !lists {
			continue
		}
		uid := signalUserID(c)
		if uid == "" {
			continue
		}
		if _, ok := byUser[uid]; !ok {
			ids = append(ids, uid)
		}
		byUser[uid] = append(byUser[uid], c)
	}
	if len(ids) == 0 {
		return
	}
	users, err := app.FindRecordsByIds(usersCollectionName, ids)
	if err != nil {
		app.Logger().Warn("realtime audience lookup failed", "error", err)
		return
	}
	// Role permissions are shared only within this publication. An ACL or
	// status change between two events must take effect on the very next one.
	access := make(map[[2]string]AccessContext)
	for _, user := range users {
		if isUserDeleted(user) {
			continue
		}
		key := [2]string{user.GetString("role"), user.GetString("status")}
		acc, ok := access[key]
		if !ok {
			acc = accessForUser(app, user)
			access[key] = acc
		}
		if !isAdmitted(acc, settings) || !categoryAllowsReader(acc, category) ||
			!topicVisibleWithOpener(acc, user.Id, topic, published) {
			continue
		}
		if change.moderation && canModerateContent(acc) {
			publishSignal(app, realtimeSignalModeration, "", user.Id)
		}
		if change.list && !publicList {
			publishSignal(app, realtimeSignalCategory, category.Id, user.Id)
		}
		// Rejection returns an account post to a draft with state "approved".
		// The queue audience remains private even after that state transition.
		if change.content == "" || (change.waiting != nil && !canModerateContent(acc) && change.waiting.GetString("author_id") != user.Id) {
			continue
		}
		for _, c := range byUser[user.Id] {
			if c.HasSubscription(channel) {
				sendTopicNudge(app, c, user.Id, change.content, topic.Id)
			}
		}
	}
}
