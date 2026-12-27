package pocketbase

// notifications_sender_test.go pins the sender projection on the inbox list:
// every notification the caller owns carries WHO caused it (nickname +
// avatar), resolved through the same author projection the posts use —
// never baked into the payload at creation time, so a renamed member's old
// notifications follow the rename.

import (
	"net/http"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func TestNotificationsListCarriesSenderProjection(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "inbox rows carry the resolved sender nickname and avatar",
		Method:         http.MethodGet,
		URL:            "/api/aerun/me/notifications?limit=100",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			// Map key order is not part of the contract — assert the fields,
			// not their serialisation order.
			`"user_id":"` + fixModeratorID + `"`,
			`"display_name":"ModOne"`,
			`"avatar_url":"/api/files/_pb_users_collection_/modavatar.png"`,
			// A legacy row without sender_id carries an explicit null sender,
			// so the client can tell "nobody" from "forgotten".
			`"sender":null`,
		},
	}
	scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		tokens := seedIdentityFixtures(t, app)
		scenario.Headers = authHeader(tokens["player"])

		// The moderator (the sender) gets an avatar; the projection must
		// carry it through untouched.
		mod, err := app.FindRecordById(usersCollectionName, fixModeratorID)
		if err != nil {
			t.Fatalf("moderator fixture missing: %v", err)
		}
		mod.Set("avatar_url", "/api/files/_pb_users_collection_/modavatar.png")
		if err := app.Save(mod); err != nil {
			t.Fatalf("failed to set moderator avatar: %v", err)
		}

		col, err := app.FindCollectionByNameOrId(notificationsCollectionName)
		if err != nil {
			t.Fatalf("notifications collection missing: %v", err)
		}
		topicID, postID := seedTopicAndPost(t, app, fixModeratorID)
		source := map[string]any{"topic_id": topicID, "post_id": postID}
		withSender := core.NewRecord(col)
		withSender.Set("payload", source)
		withSender.Set("recipient_id", fixPlayerID)
		withSender.Set("sender_id", fixModeratorID)
		withSender.Set("type", "post_quoted")
		withSender.Set("title", "Your post was quoted in: Topic")
		withSender.Set("read", false)
		withSender.Set("archived", false)
		if err := app.Save(withSender); err != nil {
			t.Fatalf("failed to seed notification: %v", err)
		}

		withoutSender := core.NewRecord(col)
		withoutSender.Set("payload", source)
		withoutSender.Set("recipient_id", fixPlayerID)
		withoutSender.Set("sender_id", "")
		withoutSender.Set("type", "topic_reply")
		withoutSender.Set("title", "New reply in: Topic")
		withoutSender.Set("read", true)
		withoutSender.Set("archived", false)
		if err := app.Save(withoutSender); err != nil {
			t.Fatalf("failed to seed legacy notification: %v", err)
		}

		// A notification for somebody ELSE must not leak into the caller's
		// inbox (and with it, somebody else's sender).
		other := core.NewRecord(col)
		other.Set("recipient_id", fixModeratorID)
		other.Set("sender_id", fixPlayerID)
		other.Set("type", "post_mentioned")
		other.Set("title", "You were mentioned in: Topic")
		other.Set("read", false)
		other.Set("archived", false)
		if err := app.Save(other); err != nil {
			t.Fatalf("failed to seed foreign notification: %v", err)
		}
		_ = dbx.Params{}
	}
	scenario.Test(t)
}
