package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// TestRejectedPostsReturnAsDrafts: account rejected rows become their
// author's drafts (is_draft=true, state cleared to 'approved', receipt
// kept), displacing a pre-existing draft in the same slot; guest rejected
// rows stay rejected and invisible; pending/approved rows are untouched.
func TestRejectedPostsReturnAsDrafts(t *testing.T) {
	app, err := tests.NewTestApp(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer app.Cleanup()
	if err := app.RunAllMigrations(); err != nil {
		t.Fatal(err)
	}

	posts, err := app.FindCollectionByNameOrId(postsCollectionTable)
	if err != nil {
		t.Fatal(err)
	}
	seed := func(id, topicID, authorID, state string, draft bool) *core.Record {
		t.Helper()
		rec := core.NewRecord(posts)
		rec.Set("id", id)
		rec.Set("topic_id", topicID)
		rec.Set("content", "post "+id)
		rec.Set("is_draft", draft)
		if authorID != "" {
			rec.Set("author_id", authorID)
		}
		rec.Set("moderation_state", state)
		if state == "rejected" {
			rec.Set("moderation_reason", "fix it")
			at, perr := types.ParseDateTime("2026-12-15 18:27:00.000Z")
			if perr != nil {
				t.Fatalf("parse rejected_at: %v", perr)
			}
			rec.Set("moderated_at", at)
		}
		if err := app.Save(rec); err != nil {
			t.Fatalf("seed %s: %v", id, err)
		}
		return rec
	}

	accountRejected := seed("rejacct00000001", "topic0000000001", "user00000000001", "rejected", false)
	// A pre-existing draft of the same author in the same topic: the
	// returned post wins the slot.
	displaced := seed("drft00000000001", "topic0000000001", "user00000000001", "approved", true)
	guestRejected := seed("rejgst000000001", "topic0000000002", "", "rejected", false)
	pending := seed("pend00000000001", "topic0000000001", "user00000000001", "pending", false)

	if err := applyRejectedPostsReturnAsDrafts(app); err != nil {
		t.Fatalf("apply: %v", err)
	}
	// Idempotent.
	if err := applyRejectedPostsReturnAsDrafts(app); err != nil {
		t.Fatalf("re-apply: %v", err)
	}

	got, err := app.FindRecordById(postsCollectionTable, accountRejected.Id)
	if err != nil || got == nil {
		t.Fatalf("reload rejected account row: %v", err)
	}
	if !got.GetBool("is_draft") {
		t.Fatal("account rejected row did not become the author's draft")
	}
	if got.GetString("moderation_state") != "approved" {
		t.Fatalf("returned draft state = %q, want approved (cleared)", got.GetString("moderation_state"))
	}
	if got.GetString("moderation_reason") != "fix it" {
		t.Fatalf("rejection reason lost in conversion: %q", got.GetString("moderation_reason"))
	}
	if _, err := app.FindRecordById(postsCollectionTable, displaced.Id); err == nil {
		t.Fatal("displaced draft still exists next to the returned post")
	}

	got, err = app.FindRecordById(postsCollectionTable, guestRejected.Id)
	if err != nil || got == nil {
		t.Fatalf("reload guest rejected row: %v", err)
	}
	if got.GetBool("is_draft") || got.GetString("moderation_state") != "rejected" {
		t.Fatalf("guest rejected row changed: draft=%v state=%q", got.GetBool("is_draft"), got.GetString("moderation_state"))
	}

	got, err = app.FindRecordById(postsCollectionTable, pending.Id)
	if err != nil || got == nil {
		t.Fatalf("reload pending row: %v", err)
	}
	if got.GetBool("is_draft") || got.GetString("moderation_state") != "pending" {
		t.Fatalf("pending row changed: draft=%v state=%q", got.GetBool("is_draft"), got.GetString("moderation_state"))
	}
}
