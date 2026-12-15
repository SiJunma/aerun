package migrations

// 1799950000_topic_approved_at.go adds topics.approved_at — the moment a
// (renumbered from 1799400000 at the new-features integration — see
// 1799900000_post_premoderation.go)
// premoderated topic became public (PLAN_Post_Premoderation.md §3: «тема
// появляется в публичных списках с датой одобрения как датой публикации для
// сортировки»). The topic lists sort by MAX(last_post_created, approved_at)
// (sortCreatedOf), so a topic that waited in the queue surfaces under its
// APPROVAL date instead of being buried at its original created position.
//
// The column is nullable on purpose: a topic born public never passes
// through the queue, and its approved_at stays NULL — sortCreatedOf then
// falls back to last_post_created, exactly the pre-premoderation ordering.
// A topic born pending gets the stamp in approvePostTx, in the same
// transaction that flips its opener to approved.
//
// Nothing here rewrites existing content: every pre-existing topic reads as
// before (NULL), and its ordering is unchanged.
//
// Future sprints append new timestamped migrations; never edit an applied
// migration, always add a new one.

import (
	"fmt"

	"github.com/pocketbase/pocketbase/core"
	m "github.com/pocketbase/pocketbase/migrations"
)

func init() {
	m.Register(applyTopicApprovedAtField, revertTopicApprovedAtField)
}

func applyTopicApprovedAtField(app core.App) error {
	col, err := app.FindCollectionByNameOrId(topicsCollectionTable)
	if err != nil {
		return fmt.Errorf("%s: %w", topicsCollectionTable, err)
	}
	if col.Fields.GetByName("approved_at") == nil {
		ensureField(col, &core.DateField{Name: "approved_at"})
		if err := app.Save(col); err != nil {
			return fmt.Errorf("topics approved_at: %w", err)
		}
	}
	return nil
}

func revertTopicApprovedAtField(app core.App) error {
	col, err := app.FindCollectionByNameOrId(topicsCollectionTable)
	if err != nil || col == nil {
		return nil
	}
	if col.Fields.GetByName("approved_at") != nil {
		col.Fields.RemoveByName("approved_at")
		if err := app.Save(col); err != nil {
			return fmt.Errorf("%s revert: %w", topicsCollectionTable, err)
		}
	}
	return nil
}
