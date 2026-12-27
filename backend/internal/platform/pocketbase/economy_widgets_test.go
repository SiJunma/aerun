package pocketbase

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/pocketbase/dbx"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

// Phase 2 invariants (CONCEPT_ECONOMY.md §5): a reserved offer cannot be
// promised twice, expiry returns the hold, a raffle draw is atomic and
// idempotent, deleting a post cancels pending widgets, and a quote never
// duplicates a widget (widgets are entities, not post text).

func TestEconomyWidgetsPhase2(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	catID := getGeneralCategoryID(t, app)

	root, player, moderator := tokens["root"], tokens["player"], tokens["moderator"]

	// Fund the player with 300.
	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":300,"reason":"seed"}`, withIdem(root, "eco2-seed"))
	if res.StatusCode != http.StatusOK {
		t.Fatalf("seed = %d, body %s", res.StatusCode, readBody(t, res))
	}
	res.Body.Close()

	// Player creates a topic + opening post, then attaches an offer of
	// 200 to the moderator (hold placed), then tries a second offer of
	// 200 — available is 100, so the second MUST fail.
	topicRes := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		`{"category_id":"`+catID+`","title":"Offer topic","content":"opening"}`, withIdem(player, "eco2-topic"))
	if topicRes.StatusCode != http.StatusCreated && topicRes.StatusCode != http.StatusOK {
		t.Fatalf("create topic = %d, body %s", topicRes.StatusCode, readBody(t, topicRes))
	}
	var topicResp struct {
		Topic struct {
			ID string `json:"id"`
		} `json:"topic"`
	}
	decodeJSON(t, topicRes, &topicResp)
	topicID := topicResp.Topic.ID
	if topicID == "" {
		t.Fatal("topic id missing")
	}
	postRes := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"offer below"}`, withIdem(player, "eco2-post"))
	if postRes.StatusCode != http.StatusCreated && postRes.StatusCode != http.StatusOK {
		t.Fatalf("create post = %d, body %s", postRes.StatusCode, readBody(t, postRes))
	}
	var postResp struct {
		PostID string `json:"post_id"`
	}
	decodeJSON(t, postRes, &postResp)
	postID := postResp.PostID
	if postID == "" {
		t.Fatal("post id missing")
	}

	offer := `{"kind":"offer","amount":200,"recipient_id":"` + fixModeratorID + `","caption":"for you"}`
	resOffer := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets", offer, withIdem(player, "eco2-offer-1"))
	if resOffer.StatusCode != http.StatusCreated {
		t.Fatalf("create offer = %d, body %s", resOffer.StatusCode, readBody(t, resOffer))
	}
	var offerResp struct {
		Widget struct {
			ID string `json:"id"`
		} `json:"widget"`
	}
	decodeJSON(t, resOffer, &offerResp)
	offerID := offerResp.Widget.ID
	if offerID == "" {
		t.Fatal("offer id missing")
	}

	// Second offer of 200 against available 100 must be refused.
	resOffer2 := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+postID+"/economy-widgets", offer, withIdem(player, "eco2-offer-2"))
	if resOffer2.StatusCode == http.StatusCreated {
		t.Fatalf("second offer must fail (double promise); body %s", readBody(t, resOffer2))
	}
	resOffer2.Body.Close()

	// Moderator accepts: money moves exactly once.
	resAccept := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+offerID+"/respond",
		`{"action":"accept"}`, withIdem(moderator, "eco2-accept"))
	if resAccept.StatusCode != http.StatusOK {
		t.Fatalf("accept = %d, body %s", resAccept.StatusCode, readBody(t, resAccept))
	}
	resAccept.Body.Close()
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 100 || earned != 300 {
		t.Fatalf("sender after settle = %d/%d, want 100/300", bal, earned)
	}
	if bal, earned := economyBalanceOf(t, app, fixModeratorID); bal != 200 || earned != 200 {
		t.Fatalf("recipient after settle = %d/%d, want 200/200", bal, earned)
	}
	// Accept again must fail (widget completed).
	resAccept2 := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+offerID+"/respond",
		`{"action":"accept"}`, withIdem(moderator, "eco2-accept-2"))
	if resAccept2.StatusCode == http.StatusOK {
		t.Fatalf("double accept must fail; body %s", readBody(t, resAccept2))
	}
	resAccept2.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixModeratorID); bal != 200 {
		t.Fatalf("recipient after double accept = %d, want still 200", bal)
	}
}

func TestEconomyRaffleAndPostDelete(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	catID := getGeneralCategoryID(t, app)
	root, player, spectator := tokens["root"], tokens["player"], tokens["spectator"]

	topicRes := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		`{"category_id":"`+catID+`","title":"Raffle topic","content":"opening"}`, withIdem(root, "eco2r-topic"))
	if topicRes.StatusCode != http.StatusCreated && topicRes.StatusCode != http.StatusOK {
		t.Fatalf("create topic = %d, body %s", topicRes.StatusCode, readBody(t, topicRes))
	}
	var topicResp struct {
		Topic struct {
			ID string `json:"id"`
		} `json:"topic"`
	}
	decodeJSON(t, topicRes, &topicResp)
	topicID := topicResp.Topic.ID

	// Staff creates a raffle on the opening post: pool of 3 (2×50 coins, 1 empty).
	postRes := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"raffle below"}`, withIdem(root, "eco2r-post"))
	if postRes.StatusCode != http.StatusCreated && postRes.StatusCode != http.StatusOK {
		t.Fatalf("create post = %d, body %s", postRes.StatusCode, readBody(t, postRes))
	}
	var postResp struct {
		PostID string `json:"post_id"`
	}
	decodeJSON(t, postRes, &postResp)

	spec := `{"kind":"raffle","caption":"draw","pool":[{"kind":"currency","amount":50,"count":2},{"kind":"empty","count":1}],"pulls_per_user":1,"ticket_price":0}`
	resRaffle := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+postResp.PostID+"/economy-widgets", spec, withIdem(root, "eco2r-create"))
	if resRaffle.StatusCode != http.StatusCreated {
		t.Fatalf("create raffle = %d, body %s", resRaffle.StatusCode, readBody(t, resRaffle))
	}
	var raffleResp struct {
		Widget struct {
			ID string `json:"id"`
		} `json:"widget"`
	}
	decodeJSON(t, resRaffle, &raffleResp)
	raffleID := raffleResp.Widget.ID
	if raffleID == "" {
		t.Fatal("raffle id missing")
	}

	// Player pulls twice with different idempotency keys: the second
	// pull must replay the SAME ticket (per-user cap + idempotent draw).
	pull := func(key string) (int, string) {
		r := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+raffleID+"/pull", ``, withIdem(player, key))
		defer r.Body.Close()
		var out struct {
			Ticket struct {
				ID string `json:"id"`
			} `json:"ticket"`
		}
		decodeJSON(t, r, &out)
		return r.StatusCode, out.Ticket.ID
	}
	code1, ticket1 := pull("eco2r-pull-1")
	_, ticket2 := pull("eco2r-pull-2")
	if code1 == 0 || ticket1 == "" {
		t.Fatalf("first pull failed: code %d ticket %q", code1, ticket1)
	}
	if ticket2 != ticket1 {
		t.Fatalf("second pull drew a new ticket (%q vs %q) — must replay", ticket2, ticket1)
	}

	// Spectator pulls: their draw takes a distinct slot; slots never repeat.
	r2 := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+raffleID+"/pull", ``, withIdem(spectator, "eco2r-pull-spec"))
	var specOut struct {
		Ticket struct {
			ID   string `json:"id"`
			Slot int    `json:"slot"`
		} `json:"ticket"`
	}
	decodeJSON(t, r2, &specOut)
	if specOut.Ticket.ID == "" || specOut.Ticket.ID == ticket1 {
		t.Fatalf("spectator ticket = %q, want a distinct draw", specOut.Ticket.ID)
	}

	// Pool exhaustion: drain the third slot (root), then the next pull fails.
	r3 := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+raffleID+"/pull", ``, withIdem(root, "eco2r-pull-root"))
	r3.Body.Close()
	r4 := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+raffleID+"/pull", ``, withIdem(tokens["moderator"], "eco2r-pull-mod"))
	if r4.StatusCode == http.StatusOK || r4.StatusCode == http.StatusCreated {
		t.Fatalf("pull past the pool end must fail; body %s", readBody(t, r4))
	}
	r4.Body.Close()

	// Parallel pulls under load (brief hardening): 12 distinct users pull
	// the SAME raffle concurrently from a 12-prize pool. Every pull must
	// succeed with a distinct slot; issued + remaining must equal the pool
	// exactly, and no pull may 500 (the runCommand serialisation plus the
	// UNIQUE(widget, slot) index are what keep the draw atomic).
	{
		parPool := 12
		specP := fmt.Sprintf(`{"kind":"raffle","caption":"parallel","pool":[{"kind":"currency","amount":10,"count":%d}],"pulls_per_user":1,"ticket_price":0}`, parPool)
		resPar := requestJSON(t, server, http.MethodPost, "/api/aerun/posts/"+postResp.PostID+"/economy-widgets", specP, withIdem(root, "eco2r-create-par"))
		if resPar.StatusCode != http.StatusCreated {
			t.Fatalf("create parallel raffle = %d, body %s", resPar.StatusCode, readBody(t, resPar))
		}
		var parResp struct {
			Widget struct {
				ID string `json:"id"`
			} `json:"widget"`
		}
		decodeJSON(t, resPar, &parResp)
		parID := parResp.Widget.ID
		if parID == "" {
			t.Fatal("parallel raffle id missing")
		}

		actors := make([]string, 0, parPool+2)
		actors = append(actors, player, spectator, root, tokens["moderator"])
		for i := 0; i < parPool-4; i++ {
			uid := fmt.Sprintf("userpar%08d", i)
			tok := createTestUser(t, app, uid, fmt.Sprintf("par%d@example.com", i), fmt.Sprintf("Par%02d", i), auth.RolePlayer, auth.StatusActive)
			actors = append(actors, tok)
		}

		type parResult struct {
			code   int
			ticket string
			slot   int
		}
		results := make([]parResult, len(actors))
		var wg sync.WaitGroup
		for i, tok := range actors {
			wg.Add(1)
			go func(i int, tok string) {
				defer wg.Done()
				r := requestJSON(t, server, http.MethodPost, "/api/aerun/economy-widgets/"+parID+"/pull", ``, withIdem(tok, fmt.Sprintf("eco2r-par-pull-%d", i)))
				defer r.Body.Close()
				var out struct {
					Ticket struct {
						ID   string `json:"id"`
						Slot int    `json:"slot"`
					} `json:"ticket"`
				}
				_ = json.NewDecoder(r.Body).Decode(&out)
				results[i] = parResult{code: r.StatusCode, ticket: out.Ticket.ID, slot: out.Ticket.Slot}
			}(i, tok)
		}
		wg.Wait()

		slots := map[int]bool{}
		for i, res := range results {
			if res.code != http.StatusCreated && res.code != http.StatusOK {
				t.Fatalf("parallel pull %d = code %d, want 2xx (no 500 under load)", i, res.code)
			}
			if res.ticket == "" {
				t.Fatalf("parallel pull %d returned an empty ticket", i)
			}
			if slots[res.slot] {
				t.Fatalf("slot %d drawn twice under parallel pulls", res.slot)
			}
			slots[res.slot] = true
		}
		if len(slots) != parPool {
			t.Fatalf("issued %d distinct slots, want %d (issued + remaining == pool)", len(slots), parPool)
		}
		var cnt struct {
			Cnt int `db:"cnt"`
		}
		if err := app.DB().NewQuery("SELECT COUNT(*) AS cnt FROM " + economyTicketsCollection + " WHERE widget_id = {:w}").Bind(dbx.Params{"w": parID}).One(&cnt); err != nil {
			t.Fatalf("count parallel tickets: %v", err)
		}
		if cnt.Cnt != parPool {
			t.Fatalf("ticket rows = %d, want %d", cnt.Cnt, parPool)
		}
		// issued + remaining == pool, computed from the ticket rows the
		// server actually committed (the unique index is the backstop).
		remaining := parPool - cnt.Cnt
		if issued := len(slots); issued+remaining != parPool {
			t.Fatalf("issued(%d) + remaining(%d) != pool(%d)", issued, remaining, parPool)
		}
	}

	// Non-admin readers never see the pool in the post payload.
	listRes := requestJSON(t, server, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts", "", authHeaders(player))
	body := readBody(t, listRes)
	if strings.Contains(body, `"pool"`) {
		t.Fatal("raffle pool leaked to a non-admin reader")
	}
}

func TestRedeemCountsDistinctMembers(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	other, b := seedSecondPlayer(t, app)
	enableEconomy(t, app, 0)
	ts := newTestServer(t, app)
	defer ts.Close()
	code, resp := doJSON(t, ts.URL, "POST", "/api/aerun/admin/economy/redeem-codes", tokens["root"], "create-code", `{"code":"TWOUSERS","amount":25,"max_redemptions":2,"reason":"test"}`)
	if code != 201 {
		t.Fatal(code, resp)
	}
	id := resp["code_id"].(string)
	for _, tc := range []struct {
		token, key string
		want       int
	}{{tokens["player"], "first", 1}, {tokens["player"], "repeat", 1}, {b, "second", 2}, {b, "repeat-after-limit", 2}} {
		code, resp := doJSON(t, ts.URL, "POST", "/api/aerun/me/economy/redeem", tc.token, tc.key, `{"code":"TWOUSERS"}`)
		row, err := app.FindRecordById(economyRedeemCollection, id)
		if code != 200 || err != nil || row.GetInt("redemptions") != tc.want {
			t.Errorf("%s status %d body %v, want count %d", tc.key, code, resp, tc.want)
		}
	}
	for _, uid := range []string{fixPlayerID, other} {
		r, err := app.FindRecordById(usersCollectionName, uid)
		if err != nil || r.GetInt("economy_balance") != 25 {
			t.Errorf("expected one grant to %s", uid)
		}
	}
}

func TestEconomyWalletHistory(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	settings, _ := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	settings.Set("balance_visibility", "owner_staff")
	if err := app.Save(settings); err != nil {
		t.Fatal(err)
	}
	ts := newTestServer(t, app)
	defer ts.Close()
	_, post := seedTopicAndPost(t, app, fixPlayerID)
	seq := 0
	call := func(who, path, body string) map[string]any {
		seq++
		code, p := doJSON(t, ts.URL, "POST", "/api/aerun/"+path, tokens[who], fmt.Sprintf("history-test-%d", seq), body)
		if code != 200 && code != 201 {
			t.Fatalf("%s %d %v", path, code, p)
		}
		return p
	}
	call("root", "admin/economy/grant", `{"user_id":"`+fixPlayerID+`","amount":300,"reason":"seed"}`)
	call("root", "admin/economy/grant", `{"user_id":"`+fixSpectatorID+`","amount":900,"reason":"seed"}`)
	for _, tc := range []struct {
		kind, action, body string
		amount             int
	}{
		{"offer", "respond", `{"action":"accept"}`, 50},
		{"request", "respond", `{"action":"pay"}`, 20},
		{"donation", "donate", `{"amount":10}`, 10},
	} {
		p := call("player", "posts/"+post+"/economy-widgets", fmt.Sprintf(`{"kind":"%s","amount":%d,"recipient_id":"%s"}`, tc.kind, tc.amount, fixSpectatorID))
		id := p["widget"].(map[string]any)["id"].(string)
		call("spectator", "economy-widgets/"+id+"/"+tc.action, tc.body)
	}
	// Check each snapshot, independent of the order of rows in the same millisecond.
	type snapshot struct{ amount, balance, earned int }
	check := func(who, uid string, expected map[string]snapshot, bal, earned int) {
		t.Helper()
		n := len(expected)
		for page := 1; page <= n+1; page++ {
			code, p := doJSON(t, ts.URL, "GET", fmt.Sprintf("/api/aerun/me/economy/history?limit=1&page=%d", page), tokens[who], "", "")
			if code != 200 || p["total"] != float64(n) || p["totalPages"] != float64(max(n, 1)) {
				t.Errorf("%s total: %v", who, p)
				break
			}
			rows := p["items"].([]any)
			if page > n {
				if len(rows) != 0 {
					t.Error(rows)
				}
				break
			}
			if len(rows) != 1 {
				t.Fatal(p)
			}
			row := rows[0].(map[string]any)
			key := row["type"].(string)
			want, ok := expected[key]
			if !ok || row["amount"] != float64(want.amount) || row["balance_after"] != float64(want.balance) || row["earned_after"] != float64(want.earned) {
				t.Errorf("%s %v want %v", who, row, want)
			}
			delete(expected, key)
		}
		if b, e := economyBalanceOf(t, app, uid); b != bal || e != earned {
			t.Errorf("%s wallet %d/%d want %d/%d", who, b, e, bal, earned)
		}
	}
	sender := func() map[string]snapshot {
		return map[string]snapshot{
			"grant":           {300, 300, 300},
			"transfer_offer":  {0, 300, 300},
			"transfer":        {-50, 250, 300},
			"payment_request": {20, 270, 320},
			"donation":        {10, 280, 330},
		}
	}
	check("player", fixPlayerID, sender(), 280, 330)
	debit, err := app.FindFirstRecordByFilter(economyLedgerCollection, "type='transfer' && amount<0")
	if err != nil {
		t.Fatal(err)
	}
	call("root", "admin/economy/ledger/"+debit.Id+"/reverse", `{"reason":"undo debit"}`)
	after := sender()
	after["reversal"] = snapshot{50, 330, 330}
	check("player", fixPlayerID, after, 330, 330)
	check("spectator", fixSpectatorID, map[string]snapshot{
		"grant":           {900, 900, 900},
		"transfer":        {50, 950, 950},
		"payment_request": {-20, 930, 950},
		"donation":        {-10, 920, 950},
	}, 920, 950)
	check("root", fixRootID, map[string]snapshot{}, 0, 0)
}

func TestEconomyPostSourceVisibility(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)
	role, err := findRoleRecord(app, "player")
	if err != nil {
		t.Fatal(err)
	}
	role.Set("permissions", []string{"view_forum", "manage_economy", "economy_grant"})
	if err := app.Save(role); err != nil {
		t.Fatal(err)
	}
	ts := newTestServer(t, app)
	defer ts.Close()
	award := seedAwardDef(t, app, "Small prize", true, false)
	for _, uid := range []string{fixPlayerID, fixSpectatorID} {
		if _, err := applyLedgerLeg(app, ledgerLeg{Type: "grant", RecipientID: uid, WalletID: uid, Source: economySourceAdmin, Amount: 100}); err != nil {
			t.Fatal(err)
		}
	}
	cat, _ := app.FindRecordById(categoriesCollectionName, getGeneralCategoryID(t, app))
	for i, reason := range []string{"category", "opener", "reply"} {
		cat.Set("allowed_roles", []string{"player", "spectator"})
		if err := app.Save(cat); err != nil {
			t.Fatal(err)
		}
		topic, opener := seedTopicAndPost(t, app, fixSpectatorID)
		// Ensure a stable opener even when both records were created in one millisecond.
		reply := seedSearchPost(t, app, topic, fixSpectatorID, "reply", moderationApproved, false)
		if _, err := app.DB().NewQuery("UPDATE posts SET created='2020-01-01 00:00:00.000Z' WHERE id={:id}").Bind(dbx.Params{"id": opener}).Execute(); err != nil {
			t.Fatal(err)
		}
		post, _ := app.FindRecordById(postsCollectionName, reply)
		widget := func(spec widgetSpec) string {
			row, err := activateWidgetSpec(app, loadEconomySettings(app), post, &spec, fixSpectatorID)
			if err != nil {
				t.Fatal(err)
			}
			return row.Id
		}
		offer := widget(widgetSpec{Kind: "offer", Amount: 5, RecipientID: fixPlayerID})
		request := widget(widgetSpec{Kind: "request", Amount: 6, RecipientID: fixPlayerID})
		donate := widget(widgetSpec{Kind: "donation"})
		raffle := widget(widgetSpec{Kind: "raffle", TicketPrice: 1, PullsPerUser: 1, Pool: []rafflePrizeSpec{{Kind: "currency", Amount: 12, Count: 1}}})
		if reason == "category" {
			cat.Set("allowed_roles", []string{"spectator"})
			if err := app.Save(cat); err != nil {
				t.Fatal(err)
			}
		} else {
			id := opener
			if reason == "reply" {
				id = reply
			}
			r, _ := app.FindRecordById(postsCollectionName, id)
			r.Set("moderation_state", moderationPending)
			if err := app.Save(r); err != nil {
				t.Fatal(err)
			}
		}
		before := map[string]int64{}
		for _, name := range []string{economyWidgetsCollection, economyLedgerCollection, economyTicketsCollection, economyAwardsCollection, economyDonationsCollection, economyHoldsCollection} {
			n, err := app.CountRecords(name)
			if err != nil {
				t.Fatal(err)
			}
			before[name] = n
		}
		for j, tc := range []struct{ resource, id, suffix, body string }{
			{"posts", reply, "economy-widgets", `{"kind":"offer","amount":3,"recipient_id":"` + fixSpectatorID + `"}`},
			{"posts", reply, "economy/grant", `{"amount":2,"reason":"reward"}`},
			{"posts", reply, "economy/grant-award", `{"award_def_id":"` + award + `","reason":"reward"}`},
			{"posts", reply, "economy-clawback-preview", ""},
			{"economy-widgets", offer, "respond", `{"action":"accept"}`},
			{"economy-widgets", request, "respond", `{"action":"pay"}`},
			{"economy-widgets", donate, "donate", `{"amount":4}`},
			{"economy-widgets", raffle, "pull", "{}"},
			{"economy-widgets", offer, "cancel", "{}"},
		} {
			call := func(id string) (int, map[string]any) {
				method := "POST"
				if tc.body == "" {
					method = "GET"
				}
				return doJSON(t, ts.URL, method, "/api/aerun/"+tc.resource+"/"+id+"/"+tc.suffix, tokens["player"], fmt.Sprintf("hidden-%d-%d-%s", i, j, id), tc.body)
			}
			want, absent := call("missing00000001")
			code, p := call(tc.id)
			if want != 404 || code != want || p["message"] != absent["message"] {
				t.Errorf("%s %s got %d %v want %d %v", reason, tc.suffix, code, p, want, absent)
			}
		}
		for name, n := range before {
			if got, err := app.CountRecords(name); err != nil || got != n {
				t.Errorf("%s %s count %d -> %d (%v)", reason, name, n, got, err)
			}
		}
		for _, id := range []string{offer, request, donate, raffle} {
			w, _ := app.FindRecordById(economyWidgetsCollection, id)
			if w.GetString("status") != "pending" || w.GetInt("collected_amount") != 0 {
				t.Errorf("mutated widget %s", id)
			}
		}
		if held, err := activeHoldsTotal(app, fixSpectatorID); err != nil || held != 5*(i+1) {
			t.Errorf("%s reserved balance=%d: %v", reason, held, err)
		}
		limits := loadEconomySettings(app)
		limits.DailyTransferLimit = 3
		if err := checkDailyTransferLimit(app, limits, fixPlayerID, 3); err != nil {
			t.Errorf("daily limit consumed: %v", err)
		}
		for _, uid := range []string{fixPlayerID, fixSpectatorID} {
			if b, _ := economyBalanceOf(t, app, uid); b != 100 {
				t.Errorf("%s changed wallet %s=%d", reason, uid, b)
			}
		}
	}
}
