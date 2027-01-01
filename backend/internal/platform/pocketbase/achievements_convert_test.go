package pocketbase

import (
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"
)

// Conversion award <-> achievement with holder transfer and the
// date-window triggers (owner, 2026-12-31): the «2027» event badge
// made automatic must not duplicate for existing holders, a visit
// inside the window triggers it by itself, and registration inside
// the window is claimable.
func TestAchievementConversionAndDateRanges(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]
	setAchievements(t, app, true)
	setSystems(t, app, true, true)
	today := time.Now().UTC().Format("2006-01-02")

	awardID := seedAwardDef(t, app, "2027", false, false)
	if err := app.RunInTransaction(func(txApp core.App) error {
		return grantAward(txApp, fixPlayerID, awardID, "manual", "", "new year")
	}); err != nil {
		t.Fatal(err)
	}

	code, payload := doJSON(t, server.URL, http.MethodPost,
		"/api/aerun/admin/achievements/convert-from-award", root, "convert-2027",
		fmt.Sprintf(`{"award_def_id": %q, "condition_type": "visited_between",
			"condition_from": %q, "condition_to": %q}`, awardID, today, today))
	if code != http.StatusCreated {
		t.Fatalf("convert = %d, want 201; payload %v", code, payload)
	}
	if payload["holders_moved"] != float64(1) {
		t.Fatalf("holders_moved = %v, want 1", payload["holders_moved"])
	}
	def, _ := payload["def"].(map[string]any)
	defID, _ := def["id"].(string)
	if def["enabled"] != false {
		t.Fatalf("converted def enabled = %v, want false until toggled", def["enabled"])
	}
	if row, err := app.FindRecordById(economyAwardDefsCollection, awardID); err == nil && row != nil {
		t.Fatal("award definition survived conversion")
	}
	unlock := findAchievementUnlock(app, fixPlayerID, defID, 0)
	if unlock == nil || unlock.GetString("source") != achievementSourceConverted {
		t.Fatalf("transferred unlock = %v, want source converted", unlock)
	}

	// Enable it; the existing holder claiming again gets no duplicate.
	code, _ = doJSON(t, server.URL, http.MethodPatch,
		"/api/aerun/admin/achievements/defs/"+defID, root, "convert-enable", `{"enabled": true}`)
	if code != http.StatusOK {
		t.Fatalf("enable converted = %d, want 200", code)
	}
	code, payload = doJSON(t, server.URL, http.MethodPost,
		"/api/aerun/me/achievements/check", player, "convert-check", `{}`)
	if code != http.StatusOK {
		t.Fatalf("player check = %d; payload %v", code, payload)
	}
	if unlocked, _ := payload["unlocked"].([]any); len(unlocked) != 0 {
		t.Fatalf("existing holder re-unlocked: %v", unlocked)
	}

	// A visit inside the window triggers it automatically.
	recordVisitDay(app, fixSpectatorID)
	if findAchievementUnlock(app, fixSpectatorID, defID, 0) == nil {
		t.Fatal("visit inside the window did not auto-unlock")
	}

	// Registration window: today includes the fixture accounts, a
	// closed past window does not.
	for _, tc := range []struct {
		name, from, to string
		want           bool
	}{
		{"today", today, today, true},
		{"past", "2020-01-01", "2020-12-31", false},
	} {
		code, payload = doJSON(t, server.URL, http.MethodPost, "/api/aerun/admin/achievements/defs",
			root, "ach-reg-"+tc.name, fmt.Sprintf(`{
				"title": {"en": "Reg %s", "ru": "Рег %s"},
				"condition_type": "registered_between",
				"condition_from": %q, "condition_to": %q,
				"mode": "single", "enabled": true}`, tc.name, tc.name, tc.from, tc.to))
		if code != http.StatusCreated {
			t.Fatalf("create registered_between %s = %d; payload %v", tc.name, code, payload)
		}
		regDef, _ := payload["def"].(map[string]any)
		regID, _ := regDef["id"].(string)
		code, _ = doJSON(t, server.URL, http.MethodPost,
			"/api/aerun/me/achievements/check", spectator, "ach-reg-check-"+tc.name, `{}`)
		if code != http.StatusOK {
			t.Fatalf("spectator check %s = %d", tc.name, code)
		}
		got := findAchievementUnlock(app, fixSpectatorID, regID, 0) != nil
		if got != tc.want {
			t.Fatalf("registered_between %s unlocked = %v, want %v", tc.name, got, tc.want)
		}
	}

	// Reverse: achievement back to award, holders keep one badge.
	code, payload = doJSON(t, server.URL, http.MethodPost,
		"/api/aerun/admin/achievements/convert-to-award", root, "convert-back",
		fmt.Sprintf(`{"def_id": %q}`, defID))
	if code != http.StatusCreated {
		t.Fatalf("convert back = %d, want 201; payload %v", code, payload)
	}
	if payload["holders_moved"] != float64(2) {
		t.Fatalf("holders_moved back = %v, want 2", payload["holders_moved"])
	}
	if row, err := app.FindRecordById(achievementDefsCollection, defID); err == nil && row != nil {
		t.Fatal("achievement definition survived conversion back")
	}
	n, err := app.CountRecords(economyAwardsCollection,
		dbx.HashExp{"user_id": fixPlayerID, "revoked": false})
	if err != nil || n != 1 {
		t.Fatalf("player award grants after conversion back = %d (%v), want 1", n, err)
	}
}
