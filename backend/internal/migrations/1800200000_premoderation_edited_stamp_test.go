package migrations

import (
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
	"github.com/pocketbase/pocketbase/tools/types"
)

// TestPremoderationEditedStampCleanupClearsOnlyPrePublicationStamps:
// posts.edited is NOT NULL in the live schema and PocketBase stores an
// empty DateField as ”. The cleanup must therefore write ”, never NULL
// (the reported startup failure: "NOT NULL constraint failed:
// posts.edited"), and it must touch only approved posts whose stamp
// predates their approval moment — a post edited after approval keeps
// its stamp.
func TestPremoderationEditedStampCleanupClearsOnlyPrePublicationStamps(t *testing.T) {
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
	seed := func(id, state, edited, moderated string) *core.Record {
		t.Helper()
		rec := core.NewRecord(posts)
		rec.Set("id", id)
		rec.Set("topic_id", id[:8])
		rec.Set("content", "post "+id)
		rec.Set("moderation_state", state)
		if edited != "" {
			parsed, err := types.ParseDateTime(edited)
			if err != nil {
				t.Fatalf("parse edited %q: %v", edited, err)
			}
			rec.Set("edited", parsed)
		}
		if moderated != "" {
			parsed, err := types.ParseDateTime(moderated)
			if err != nil {
				t.Fatalf("parse moderated_at %q: %v", moderated, err)
			}
			rec.Set("moderated_at", parsed)
		}
		if err := app.Save(rec); err != nil {
			t.Fatalf("seed %s: %v", id, err)
		}
		return rec
	}

	// The screenshot case: edited while waiting, approved later.
	stale := seed("pstale000000001", "approved", "2026-12-15 18:27:00.000Z", "2026-12-15 18:40:00.000Z")
	// Edited after approval: the stamp is real publication history.
	fresh := seed("pfresh000000001", "approved", "2026-12-15 19:00:00.000Z", "2026-12-15 18:40:00.000Z")
	// Never approved: not this migration's business.
	pending := seed("ppend0000000001", "pending", "2026-12-15 18:27:00.000Z", "")

	if err := applyPremoderationEditedStampCleanup(app); err != nil {
		t.Fatalf("cleanup apply: %v", err)
	}
	// Idempotent: a second run over the cleaned rows is a no-op.
	if err := applyPremoderationEditedStampCleanup(app); err != nil {
		t.Fatalf("cleanup re-apply: %v", err)
	}

	reload := func(rec *core.Record) *core.Record {
		t.Helper()
		got, err := app.FindRecordById(postsCollectionTable, rec.Id)
		if err != nil || got == nil {
			t.Fatalf("reload %s: %v", rec.Id, err)
		}
		return got
	}
	if got := reload(stale).GetDateTime("edited"); !got.IsZero() {
		t.Fatalf("pre-publication stamp survived cleanup: %v", got)
	}
	if got := reload(fresh).GetDateTime("edited"); got.IsZero() {
		t.Fatalf("post-approval stamp was cleared, want kept")
	}
	if got := reload(pending).GetDateTime("edited"); got.IsZero() {
		t.Fatalf("pending post's stamp was touched, want untouched")
	}
}
