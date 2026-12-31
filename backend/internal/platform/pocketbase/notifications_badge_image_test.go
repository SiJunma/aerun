package pocketbase

// notifications_badge_image_test.go pins the badge picture on award and
// achievement notifications (owner, 2026-12-31): the card shows the
// definition's own image instead of the generic medal. The picture is
// resolved at READ time from the definition id in the stored payload,
// so a row written before the field existed — the «2027 год» notice
// that prompted this — gains its picture without a backfill.

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tests"
)

func TestNotificationsListResolvesBadgeImages(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "award and achievement rows carry the resolved badge picture",
		Method:         http.MethodGet,
		URL:            "/api/aerun/me/notifications?limit=100",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			// Leveled award at level 2: the rung's own image wins over
			// the definition's.
			`"award_image_url":"/api/files/awards/year2027-level2.png"`,
			`"award_icon":"🎆"`,
			// Achievement items gain the definition's image_url.
			`"image_url":"/api/files/achievements/poster.png"`,
		},
	}
	scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		tokens := seedIdentityFixtures(t, app)
		scenario.Headers = authHeader(tokens["player"])

		awardDefID := seedAwardDef(t, app, "2027 год", false, false)
		def, err := app.FindRecordById(economyAwardDefsCollection, awardDefID)
		if err != nil || def == nil {
			t.Fatalf("award def: %v", err)
		}
		def.Set("image_url", "/api/files/awards/year2027.png")
		def.Set("icon", "🎉")
		def.Set("leveled", true)
		def.Set("levels", []map[string]any{
			{"level": 1, "title": map[string]any{"ru": "2027 год", "en": "Year 2027"}},
			{"level": 2, "title": map[string]any{"ru": "2027 год II", "en": "Year 2027 II"},
				"image_url": "/api/files/awards/year2027-level2.png", "icon": "🎆"},
		})
		if err := app.Save(def); err != nil {
			t.Fatalf("save award def: %v", err)
		}

		achievementDefID := seedAchievementDef(t, app, "Poster", "posts_count", 10,
			func(row *core.Record) {
				row.Set("image_url", "/api/files/achievements/poster.png")
			})

		col, err := app.FindCollectionByNameOrId(notificationsCollectionName)
		if err != nil {
			t.Fatalf("notifications collection missing: %v", err)
		}
		// Legacy-shaped payloads: definition id and level only, no
		// picture baked in at creation time.
		awardNotice := core.NewRecord(col)
		awardNotice.Set("payload", map[string]any{
			"award_def_id": awardDefID,
			"award_title":  map[string]any{"ru": "2027 год II", "en": "Year 2027 II"},
			"level":        2,
			"reason":       "",
		})
		awardNotice.Set("recipient_id", fixPlayerID)
		awardNotice.Set("sender_id", fixRootID)
		awardNotice.Set("type", "economy_award")
		awardNotice.Set("title", "Economy: you received an award")
		awardNotice.Set("read", false)
		awardNotice.Set("archived", false)
		if err := app.Save(awardNotice); err != nil {
			t.Fatalf("seed award notification: %v", err)
		}

		achievementNotice := core.NewRecord(col)
		achievementNotice.Set("payload", map[string]any{
			"items": []map[string]any{
				{"def_id": achievementDefID, "level": 1,
					"title": map[string]any{"ru": "Poster", "en": "Poster"}, "icon": "🏅"},
			},
			"count": 1,
		})
		achievementNotice.Set("recipient_id", fixPlayerID)
		achievementNotice.Set("sender_id", "")
		achievementNotice.Set("type", "achievement_unlocked")
		achievementNotice.Set("title", "Achievement unlocked")
		achievementNotice.Set("read", false)
		achievementNotice.Set("archived", false)
		if err := app.Save(achievementNotice); err != nil {
			t.Fatalf("seed achievement notification: %v", err)
		}
	}
	scenario.Test(t)
}

// A provider registration creates the account under a generated
// nickname and applies the chosen one afterwards, so the stored
// new_registration payload names the random draw. The list resolves
// the newcomer's current nickname at read time (owner, 2026-12-31).
func TestNotificationsListResolvesRegistrationNickname(t *testing.T) {
	scenario := tests.ApiScenario{
		Name:           "registration notice names the chosen nickname, not the generated one",
		Method:         http.MethodGet,
		URL:            "/api/aerun/me/notifications?limit=100",
		TestAppFactory: newAerunTestApp,
		ExpectedStatus: http.StatusOK,
		ExpectedContent: []string{
			`"nickname":"PlayerOne"`,
		},
		NotExpectedContent: []string{
			`WiseLlama12`,
		},
	}
	scenario.BeforeTestFunc = func(t testing.TB, app *tests.TestApp, e *core.ServeEvent) {
		tokens := seedIdentityFixtures(t, app)
		scenario.Headers = authHeader(tokens["root"])

		col, err := app.FindCollectionByNameOrId(notificationsCollectionName)
		if err != nil {
			t.Fatalf("notifications collection missing: %v", err)
		}
		notice := core.NewRecord(col)
		notice.Set("payload", map[string]any{
			"uid":           fixPlayerID,
			"nickname":      "WiseLlama12",
			"email":         "player@example.com",
			"admin_message": nil,
		})
		notice.Set("recipient_id", fixRootID)
		notice.Set("sender_id", fixPlayerID)
		notice.Set("type", "new_registration")
		notice.Set("title", "New registration")
		notice.Set("read", false)
		notice.Set("archived", false)
		if err := app.Save(notice); err != nil {
			t.Fatalf("seed registration notification: %v", err)
		}
	}
	scenario.Test(t)
}
