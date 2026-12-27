package pocketbase

import (
	"net/http"
	"reflect"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Phase 5 invariants (CONCEPT_ECONOMY.md §8): a post enqueues an event
// in its own transaction and the worker pays idempotently; caps and
// once-per hold; a retroactive run mints exactly once per account;
// deleting the earning post claws the grant back with a compensating
// leg; editing the rule bumps its version without touching history.

func seedRule(t *testing.T, app core.App, trigger string, conditions, rewards map[string]any, capTotal int) string {
	t.Helper()
	col, err := app.FindCollectionByNameOrId(economyRulesCollection)
	if err != nil {
		t.Fatalf("rules collection: %v", err)
	}
	row := core.NewRecord(col)
	row.Set("title", map[string]any{"en": "Rule", "ru": "Правило"})
	row.Set("trigger", trigger)
	row.Set("conditions", conditions)
	row.Set("rewards", rewards)
	row.Set("cap_total_per_user", capTotal)
	row.Set("enabled", true)
	row.Set("version", 1)
	if err := app.Save(row); err != nil {
		t.Fatalf("save rule: %v", err)
	}
	return row.Id
}

func seedCategoryForEconomy(t *testing.T, app core.App) string {
	t.Helper()
	row, err := app.FindFirstRecordByData(categoriesCollectionName, "slug", "general")
	if err != nil || row == nil {
		col, cerr := app.FindCollectionByNameOrId(categoriesCollectionName)
		if cerr != nil {
			t.Fatalf("categories collection: %v", cerr)
		}
		row = core.NewRecord(col)
		row.Set("name", "General")
		row.Set("slug", "general")
		if err := app.Save(row); err != nil {
			t.Fatalf("save category: %v", err)
		}
	}
	return row.Id
}

func processEvents(t *testing.T, app core.App) {
	t.Helper()
	if _, err := processPendingEconomyEvents(app, 50); err != nil {
		t.Fatalf("process events: %v", err)
	}
}

func TestRuleAvailability(t *testing.T) {
	f := ruleForm{Title: map[string]any{"en": "Test"}, Enabled: true}
	for _, trigger := range []string{"topic_replies", "post_count_milestone", "game_post_milestone", "account_age", "daily_visit", "streak_milestone", "post_in_topic", "first_post_of"} {
		f.Trigger = trigger
		if validateRuleForm(&f) == nil {
			t.Errorf("accepted unavailable trigger %s", trigger)
		}
	}
	for _, f.Trigger = range []string{"post_created", "topic_created"} {
		f.Moderated = false
		if err := validateRuleForm(&f); err != nil {
			t.Error(err)
		}
		f.Moderated = true
		if validateRuleForm(&f) == nil {
			t.Errorf("accepted moderated %s", f.Trigger)
		}
	}
}

func TestEconomyAutomationPhase5(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, player := tokens["root"], tokens["player"]
	ruleID := seedRule(t, app, "post_created",
		map[string]any{"min_signs": 10},
		map[string]any{"currency_fixed": 40}, 2)

	catID := seedCategoryForEconomy(t, app)

	post := func(content, key string) string {
		res := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
			`{"category_id":"`+catID+`","title":"T `+key+`","content":"`+content+`"}`, withIdem(player, key))
		if res.StatusCode != http.StatusCreated {
			t.Fatalf("create topic = %d, body %s", res.StatusCode, readBody(t, res))
		}
		var out struct {
			PostID string `json:"post_id"`
		}
		decodeJSON(t, res, &out)
		return out.PostID
	}

	// A short post earns nothing (min_signs gate).
	post("hi", "eco5-short")
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("balance after short post = %d, want 0", bal)
	}

	// Two long posts pay 40 each; the third hits the per-user cap.
	for i := 0; i < 3; i++ {
		post("a quite long enough post body here", "eco5-long-"+string(rune('a'+i)))
		processEvents(t, app)
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 80 || earned != 80 {
		t.Fatalf("balance after capped posts = %d/%d, want 80/80", bal, earned)
	}
	// Re-processing the outbox mints nothing twice.
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after reprocess = %d, want 80", bal)
	}

	// Retroactive run is idempotent: preview counts, run pays zero new
	// (the player already hit the cap through live events).
	resPrev := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/rules/"+ruleID+"/retro-preview", "", authHeaders(root))
	if resPrev.StatusCode != http.StatusOK {
		t.Fatalf("retro preview = %d, body %s", resPrev.StatusCode, readBody(t, resPrev))
	}
	resPrev.Body.Close()
	resRetro := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/rules/"+ruleID+"/retroactive",
		`{}`, withIdem(root, "eco5-retro-1"))
	if resRetro.StatusCode != http.StatusOK {
		t.Fatalf("retro run = %d, body %s", resRetro.StatusCode, readBody(t, resRetro))
	}
	resRetro.Body.Close()
	resRetro2 := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/rules/"+ruleID+"/retroactive",
		`{}`, withIdem(root, "eco5-retro-2"))
	if resRetro2.StatusCode != http.StatusOK {
		t.Fatalf("retro run 2 = %d, body %s", resRetro2.StatusCode, readBody(t, resRetro2))
	}
	resRetro2.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after retro x2 = %d, want still 80", bal)
	}

	// Rule edit bumps the version; past grants keep theirs.
	resUpd := requestJSON(t, server, http.MethodPatch, "/api/aerun/admin/economy/rules/"+ruleID,
		`{"version":1,"title":{"en":"Rule v2","ru":"Правило v2"},"trigger":"post_created","rewards":{"currency_fixed":55},"enabled":true,"cap_total_per_user":3}`, withIdem(root, "eco5-rule-edit"))
	if resUpd.StatusCode != http.StatusOK {
		t.Fatalf("update rule = %d, body %s", resUpd.StatusCode, readBody(t, resUpd))
	}
	var upd struct {
		Rule struct {
			Version int `json:"version"`
		} `json:"rule"`
	}
	decodeJSON(t, resUpd, &upd)
	if upd.Rule.Version != 2 {
		t.Fatalf("rule version = %d, want 2", upd.Rule.Version)
	}
	grants, err := app.FindAllRecords(economyRuleGrantsCollection)
	if err != nil || len(grants) != 2 {
		t.Fatalf("grants = %d, want 2: %v", len(grants), err)
	}
	for _, g := range grants {
		if g.GetInt("rule_version") != 1 {
			t.Fatalf("past grant version rewritten to %d", g.GetInt("rule_version"))
		}
	}

	// Clawback: a reply that earned, deleted by its author, takes the
	// grant back automatically (§13 п.16). Replies (non-opening posts)
	// are deletable; balance must move 80 -> 40.
	topicID := grants[0].GetString("topic_id")
	resReply := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"another long enough reply for the clawback"}`, withIdem(player, "eco5-reply-claw"))
	if resReply.StatusCode != http.StatusCreated {
		t.Fatalf("clawback reply = %d, body %s", resReply.StatusCode, readBody(t, resReply))
	}
	var replyOut struct {
		PostID string `json:"post_id"`
	}
	decodeJSON(t, resReply, &replyOut)
	earningPost := replyOut.PostID
	// The reply earned again (cap is now 3 after the rule edit to v2
	// with cap_total 3): processing pays 55.
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 135 {
		t.Fatalf("balance after clawback reply = %d, want 135 (80 + 55)", bal)
	}
	resDel := requestJSON(t, server, http.MethodDelete, "/api/aerun/posts/"+earningPost, "", withIdem(player, "eco5-del-post"))
	if resDel.StatusCode != http.StatusOK {
		t.Fatalf("delete earning post = %d, body %s", resDel.StatusCode, readBody(t, resDel))
	}
	resDel.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 80 {
		t.Fatalf("balance after clawback = %d, want 80 (55 taken back)", bal)
	}
	// The clawback preview now enumerates nothing active.
	resPrev2 := requestJSON(t, server, http.MethodGet, "/api/aerun/posts/"+earningPost+"/economy-clawback-preview", "", authHeaders(root))
	var pv struct {
		Grants []map[string]any `json:"grants"`
	}
	decodeJSON(t, resPrev2, &pv)
	active := 0
	for _, g := range pv.Grants {
		_ = g
		active++
	}
	if active != 0 {
		t.Fatalf("clawback preview still lists %d active grants", active)
	}
	_ = root
}

func payoutSQL(t *testing.T, app core.App, sql string) {
	t.Helper()
	if _, err := app.DB().NewQuery(sql).Execute(); err != nil {
		t.Fatal(err)
	}
}

func checkPayoutRows(t *testing.T, app core.App, marker string, want int) {
	t.Helper()
	for _, table := range []string{marker, economyLedgerCollection, economyItemsCollection, economyAwardsCollection} {
		n, err := app.CountRecords(table)
		if err != nil || int(n) != want {
			t.Errorf("%s: got %d want %d (%v)", table, n, want, err)
		}
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != want*37 || earned != bal {
		t.Errorf("wallet %d/%d, want %d", bal, earned, want*37)
	}
}

func TestRulePayoutRollback(t *testing.T) {
	for _, table := range []string{economyRuleGrantsCollection, economyLedgerCollection, economyItemsCollection, economyAwardsCollection} {
		t.Run(table, func(t *testing.T) {
			app := newAerunTestApp(t)
			defer app.Cleanup()
			seedIdentityFixtures(t, app)
			enableEconomy(t, app, 0)
			item := seedItemDef(t, app, "Charm", false, true, false, "")
			award := seedAwardDef(t, app, "Star", true, false)
			seedRule(t, app, "post_created", nil, map[string]any{"currency_fixed": 37, "item_defs": []string{item}, "award_def_id": award}, 0)
			enqueueEconomyEvent(app, economyEvent{Type: "post_created", UserID: fixPlayerID})
			func() {
				payoutSQL(t, app, "CREATE TRIGGER fail_leg BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'injected failure'); END")
				defer payoutSQL(t, app, "DROP TRIGGER fail_leg")
				processEvents(t, app)
				checkPayoutRows(t, app, economyRuleGrantsCollection, 0)
				row, err := app.FindFirstRecordByData(economyEventsCollection, "user_id", fixPlayerID)
				if err != nil || row.GetString("status") != "pending" || row.GetInt("attempts") != 1 || row.GetString("last_error") == "" {
					t.Errorf("missing attempt %d after rollback: %v", 1, err)
				}
			}()
			processEvents(t, app)
			processEvents(t, app)
			checkPayoutRows(t, app, economyRuleGrantsCollection, 1)
		})
	}
}

func TestAutoAchievementRollback(t *testing.T) {
	for _, table := range []string{economyItemsCollection, economyAwardsCollection, economyLedgerCollection} {
		t.Run(table, func(t *testing.T) {
			app := newAerunTestApp(t)
			defer app.Cleanup()
			seedIdentityFixtures(t, app)
			enableEconomy(t, app, 0)
			setAchievements(t, app, true)
			item := seedItemDef(t, app, "Charm", false, true, false, "")
			award := seedAwardDef(t, app, "Star", true, false)
			seedAchievementDef(t, app, "Welcome", "registered", 1, func(r *core.Record) {
				r.Set("payload_currency", 37)
				r.Set("payload_item_def_id", item)
				r.Set("payload_award_def_id", award)
			})
			func() {
				payoutSQL(t, app, "CREATE TRIGGER fail_leg BEFORE INSERT ON "+table+" BEGIN SELECT RAISE(ABORT,'injected failure'); END")
				defer payoutSQL(t, app, "DROP TRIGGER fail_leg")
				maybeRegisteredAchievements(app, fixPlayerID)
				checkPayoutRows(t, app, achievementUnlocksCollection, 0)
			}()
			maybeRegisteredAchievements(app, fixPlayerID)
			maybeRegisteredAchievements(app, fixPlayerID)
			checkPayoutRows(t, app, achievementUnlocksCollection, 1)
		})
	}
}

func TestRetroActualPayment(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	rule := seedRule(t, app, "post_created", map[string]any{"min_signs": 10}, map[string]any{"currency_fixed": 37}, 0)
	for uid, signs := range map[string]int{fixPlayerID: 30, fixModeratorID: 5} {
		m := loadOrCreateMetrics(app, uid)
		m.Set("posts_count", 1)
		m.Set("total_signs", signs)
		if err := app.Save(m); err != nil {
			t.Fatal(err)
		}
	}
	path := "/api/aerun/admin/economy/rules/" + rule
	for i, want := range []float64{1, 0} {
		st, preview := doJSON(t, server.URL, "GET", path+"/retro-preview", tokens["root"], "", "")
		if st != 200 || preview["users"] != want || preview["emission"] != 37*want {
			t.Errorf("preview %d: %v", st, preview)
		}
		st, result := doJSON(t, server.URL, "POST", path+"/retroactive", tokens["root"], "retro-real-"+string(rune('a'+i)), "{}")
		if st != 200 || result["paid"] != want || result["emission"] != 37*want {
			t.Errorf("execution %d: %v", st, result)
		}
		if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 37 {
			t.Errorf("balance %d", bal)
		}
	}
	logs, err := app.FindRecordsByFilter(auditLogsCollectionName, "action_type='economy_rule_retroactive'", "", 0, 0)
	if err != nil || len(logs) != 2 {
		t.Fatalf("audit %d %v", len(logs), err)
	}
	counts := map[any]int{}
	for _, log := range logs {
		d := parseRecordDetails(log).(map[string]any)
		counts[d["paid"]]++
		if d["emission"] != 37*d["paid"].(float64) {
			t.Errorf("audit %v", d)
		}
	}
	if counts[float64(1)] != 1 || counts[float64(0)] != 1 {
		t.Errorf("audit %v", counts)
	}
	grants, err := app.FindAllRecords(economyRuleGrantsCollection)
	if err != nil || len(grants) != 1 || grants[0].GetString("event_id") != "" || grants[0].GetString("ledger_id") == "" {
		t.Fatalf("retro grants %d: %v", len(grants), err)
	}
}

func TestEventSnapshotAndDisabledQueue(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	item := seedItemDef(t, app, "Charm", false, true, false, "")
	id := seedRule(t, app, "post_created", nil, map[string]any{"currency_fixed": 17, "item_defs": []string{item}}, 0)
	queue := func() { enqueueEconomyEvent(app, economyEvent{Type: "post_created", UserID: fixPlayerID}) }
	setSystems(t, app, true, false)
	queue()
	setSystems(t, app, true, true)
	processEvents(t, app)
	if n, _ := app.CountRecords(economyItemsCollection); n != 0 {
		t.Error("late item leg")
	}
	setSystems(t, app, false, true)
	queue()
	setSystems(t, app, true, true)
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 17 {
		t.Errorf("late currency leg: %d", bal)
	}
	queue()
	setSystems(t, app, false, false)
	processEvents(t, app)
	if _, err := app.FindFirstRecordByData(economyEventsCollection, "status", "skipped"); err != nil {
		t.Error("no terminal skip")
	}
	setSystems(t, app, true, true)
	queue()
	r, _ := app.FindRecordById(economyRulesCollection, id)
	r.Set("version", 2)
	r.Set("rewards", map[string]any{"currency_fixed": 99})
	if err := app.Save(r); err != nil {
		t.Fatal(err)
	}
	seedRule(t, app, "post_created", nil, map[string]any{"currency_fixed": 100}, 0)
	processEvents(t, app)
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 17 {
		t.Errorf("retroactive rule edits or reactivation: %d", bal)
	}
}

func TestEligibleBestAndTopicOrdinal(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	cat := getGeneralCategoryID(t, app)
	for _, amount := range []int{3, 4} {
		seedRule(t, app, "post_created", nil, map[string]any{"currency_fixed": amount}, 0)
	}
	best := seedRule(t, app, "post_created", map[string]any{"categories_exclude": []string{cat}}, map[string]any{"currency_fixed": 80}, 0)
	even := seedRule(t, app, "topic_created", nil, map[string]any{"currency_fixed": 11}, 0)
	payoutSQL(t, app, "UPDATE economy_rules SET mode='best' WHERE id='"+best+"'")
	payoutSQL(t, app, "UPDATE economy_rules SET frequency_every=2 WHERE id='"+even+"'")
	for i, want := range []int{7, 25, 32} {
		if i == 2 {
			enablePremoderation(t, app)
			setCategoryApproval(t, app, cat, true)
		}
		if i == 1 {
			payoutSQL(t, app, "UPDATE economy_rules SET conditions='{}',frequency_every=5 WHERE id='"+best+"'")
		}
		key := "ordinal-topic-" + string(rune('a'+i))
		st, body := doJSON(t, server.URL, "POST", "/api/aerun/topics", tokens["player"], key, `{"category_id":"`+cat+`","title":"`+key+`","content":"opening post"}`)
		if st != 201 {
			t.Fatalf("%d %v", st, body)
		}
		if i == 2 {
			code, res := doJSON(t, server.URL, "POST", "/api/aerun/posts/"+firstPostIDOf(t, body)+"/approve", tokens["moderator"], "approve-ordinal", "{}")
			if code != 200 {
				t.Fatalf("approve: %d %v", code, res)
			}
		}
		event, err := app.FindFirstRecordByFilter(economyEventsCollection, "type='topic_created' && topic_id='"+body["topic_id"].(string)+"'")
		if err != nil || intPayload(eventFromRow(event).Payload, "topics_count") != i+1 {
			t.Errorf("wrong topic number %d: %v", i+1, err)
		}
		processEvents(t, app)
		if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != want {
			t.Errorf("topic %d: %d want %d", i+1, bal, want)
		}
	}
}

func TestDeleteEconomyPost(t *testing.T) {
	for _, scope := range []string{"reply", "topic"} {
		for _, timing := range []string{"before", "after"} {
			t.Run(scope+"_"+timing, func(t *testing.T) {
				app := newAerunTestApp(t)
				defer app.Cleanup()
				tokens := seedIdentityFixtures(t, app)
				server := newTestServer(t, app)
				defer server.Close()
				enableEconomy(t, app, 0)
				cat := getGeneralCategoryID(t, app)
				award := seedAwardDef(t, app, "Medal", true, false)
				items := []string{seedItemDef(t, app, "Shield", false, true, false, ""), seedItemDef(t, app, "Coin", true, true, false, "")}
				seedRule(t, app, "post_created", nil, map[string]any{"currency_fixed": 9, "item_defs": items, "award_def_id": award}, 0)
				st, body := doJSON(t, server.URL, "POST", "/api/aerun/topics", tokens["player"], "deleco-topic", `{"category_id":"`+cat+`","title":"Clawback","content":"opening post"}`)
				if st != 201 {
					t.Fatalf("%d %v", st, body)
				}
				path := "/api/aerun/topics/" + body["topic_id"].(string)
				st, reply := doJSON(t, server.URL, "POST", path+"/posts", tokens["player"], "deleco-reply", `{"content":"another post"}`)
				if st != 201 {
					t.Fatalf("%d %v", st, reply)
				}
				want := 0
				if scope == "reply" {
					path = "/api/aerun/posts/" + reply["post_id"].(string)
					want = 1
				}
				if timing == "after" {
					processEvents(t, app)
					if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 18 {
						t.Fatalf("missing payments: %d", bal)
					}
					payoutSQL(t, app, "CREATE TRIGGER fail_revoke BEFORE UPDATE ON economy_awards BEGIN SELECT RAISE(ABORT,'revoke failed'); END")
					st, _ = doJSON(t, server.URL, "DELETE", path, tokens["root"], "deleco-fail", "")
					payoutSQL(t, app, "DROP TRIGGER fail_revoke")
					if st == 200 {
						t.Error("ignored revoke failure")
					}
					if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 18 {
						t.Errorf("partial clawback: %d", bal)
					}
				}
				st, body = doJSON(t, server.URL, "DELETE", path, tokens["root"], "deleco-delete", "")
				if st != 200 {
					t.Fatalf("delete: %d %v", st, body)
				}
				processEvents(t, app)
				if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 9*want {
					t.Errorf("wallet %d", bal)
				}
				if owned := ownedItems(t, app, fixPlayerID); len(owned) != want*2 {
					t.Errorf("items %d", len(owned))
				} else {
					for _, it := range owned {
						if it.GetInt("quantity") != 1 {
							t.Error("wrong stack quantity")
						}
					}
				}
				if rows := activeAwards(t, app, fixPlayerID, award); len(rows) != want || (want == 1 && rows[0].GetInt("level") != 1) {
					t.Errorf("wrong awards %v", rows)
				}
				if rows, err := app.FindRecordsByFilter(economyRuleGrantsCollection, "status='active'", "", 0, 0); err != nil || len(rows) != want {
					t.Errorf("active grants %d %v", len(rows), err)
				}
			})
		}
	}
}

func TestRulePatchPreservesModelAndVersion(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	server := newTestServer(t, app)
	defer server.Close()
	enableEconomy(t, app, 0)
	item := seedItemDef(t, app, "Shield", false, true, false, "")
	award := seedAwardDef(t, app, "Winner", true, false)
	id := seedRule(t, app, "post_created", map[string]any{"categories_include": []string{"general"}, "min_signs": 20, "threshold": 11, "allowed_roles": []string{"player"}, "topic_id": "sample"}, map[string]any{"item_defs": []string{item}, "award_def_id": award, "currency_fixed": 9}, 4)
	path := "/api/aerun/admin/economy/rules"
	get := func() map[string]any {
		st, body := doJSON(t, server.URL, "GET", path, tokens["root"], "", "")
		if st != 200 {
			t.Fatalf("read rules: %d %v", st, body)
		}
		return body["items"].([]any)[0].(map[string]any)
	}
	before := get()
	patch := func(key, body string, want int) {
		st, res := doJSON(t, server.URL, "PATCH", path+"/"+id, tokens["root"], key, body)
		if st != want {
			t.Errorf("%s: %d want %d %v", key, st, want, res)
		}
	}
	patch("edit-title", `{"version":1,"title":{"en":"Renamed"}}`, 200)
	after := get()
	before["title"].(map[string]any)["en"] = "Renamed"
	before["version"] = float64(2)
	if !reflect.DeepEqual(before, after) {
		t.Errorf("title-only patch lost data: %v", after)
	}
	patch("edit-stale", `{"version":1,"title":{"en":"Stale"},"trigger":"post_created"}`, 409)
	patch("edit-missing", `{"title":{"en":"No version"},"trigger":"post_created"}`, 400)
	patch("edit-threshold", `{"version":2,"conditions":{"min_signs":0},"rewards":{"currency_fixed":15}}`, 200)
	before["version"] = float64(3)
	before["conditions"].(map[string]any)["min_signs"] = float64(0)
	before["rewards"].(map[string]any)["currency_fixed"] = float64(15)
	if got := get(); !reflect.DeepEqual(before, got) {
		t.Errorf("nested patch lost data: %v", got)
	}
}

func TestRetroSkipsOwnedAward(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	award := seedAwardDef(t, app, "Medal", false, false)
	if err := grantAward(app, fixPlayerID, award, "admin", fixModeratorID, ""); err != nil {
		t.Fatal(err)
	}
	id := seedRule(t, app, "post_created", nil, map[string]any{"award_def_id": award}, 0)
	rule, _ := app.FindRecordById(economyRulesCollection, id)
	m := loadOrCreateMetrics(app, fixPlayerID)
	m.Set("posts_count", 1)
	if err := app.Save(m); err != nil {
		t.Fatal(err)
	}
	for _, execute := range []bool{false, true} {
		n, amount, err := retroPayments(app, loadEconomySettings(app), rule, execute)
		if err != nil || n != 0 || amount != 0 {
			t.Errorf("execute=%v planned an already owned award: %d %d %v", execute, n, amount, err)
		}
	}
}
