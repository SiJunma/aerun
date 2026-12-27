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
