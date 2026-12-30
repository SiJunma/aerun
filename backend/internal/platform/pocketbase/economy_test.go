package pocketbase

import (
	"net/http"
	"testing"

	"github.com/pocketbase/pocketbase/core"
)

// Phase 1 is closed by tests on its invariants (brief): master toggle
// freezes mutations, manual grant needs a reason, debit below zero only
// by force, earned-total rises only on income, the same idempotency key
// replays instead of double-minting, visibility hides the balance from
// strangers and guests, and a reversal is a compensating row.

type economyWalletResponse struct {
	Enabled   bool `json:"enabled"`
	Balance   int  `json:"balance"`
	Earned    int  `json:"earned_total"`
	Held      int  `json:"held"`
	Available int  `json:"available"`
}

func enableEconomy(t *testing.T, app core.App, starting int) {
	t.Helper()
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_economy", true)
	// The phase tests predate the gamification split and assume the
	// whole gamification group is on (awards/inventory included);
	// the split matrix drives the toggles separately via setSystems.
	fs.Set("enable_rewards", true)
	fs.Set("enable_inventory", true)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}
	row, err := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	if err != nil || row == nil {
		t.Fatalf("economy_settings missing: %v", err)
	}
	if starting > 0 {
		row.Set("starting_balance", starting)
	}
	if err := app.Save(row); err != nil {
		t.Fatalf("save economy_settings: %v", err)
	}
}

func economyBalanceOf(t *testing.T, app core.App, uid string) (int, int) {
	t.Helper()
	u, err := app.FindRecordById(usersCollectionName, uid)
	if err != nil || u == nil {
		t.Fatalf("user %s missing: %v", uid, err)
	}
	return u.GetInt("economy_balance"), u.GetInt("economy_earned_total")
}

func withIdem(token, key string) map[string]string {
	h := authHeaders(token)
	h["Idempotency-Key"] = key
	return h
}

func TestEconomyPhase1Core(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)

	root := tokens["root"]
	player := tokens["player"]

	res := requestJSON(t, server, http.MethodGet, "/api/aerun/me/economy", "", authHeaders(player))
	var off economyWalletResponse
	decodeJSON(t, res, &off)
	if off.Enabled {
		t.Fatal("economy must start disabled")
	}
	resGrantOff := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100,"reason":"test"}`, withIdem(root, "eco-off-1"))
	if resGrantOff.StatusCode != http.StatusForbidden {
		t.Fatalf("grant while disabled = %d, want 403; body %s", resGrantOff.StatusCode, readBody(t, resGrantOff))
	}
	resGrantOff.Body.Close()

	enableEconomy(t, app, 25)

	for i := 0; i < 2; i++ {
		r := requestJSON(t, server, http.MethodGet, "/api/aerun/me/economy", "", authHeaders(player))
		var w economyWalletResponse
		decodeJSON(t, r, &w)
		if !w.Enabled || w.Balance != 25 || w.Earned != 25 {
			t.Fatalf("read %d = %+v, want balance/earned 25", i, w)
		}
	}
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 25 || earned != 25 {
		t.Fatalf("projection after welcome = %d/%d, want 25/25", bal, earned)
	}

	resNoReason := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100}`, withIdem(root, "eco-noreason-1"))
	if resNoReason.StatusCode != http.StatusBadRequest {
		t.Fatalf("grant without reason = %d, want 400; body %s", resNoReason.StatusCode, readBody(t, resNoReason))
	}
	resNoReason.Body.Close()

	resGrant := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100,"reason":"event reward"}`, withIdem(root, "eco-grant-1"))
	if resGrant.StatusCode != http.StatusOK {
		t.Fatalf("grant = %d, body %s", resGrant.StatusCode, readBody(t, resGrant))
	}
	resGrant.Body.Close()
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 125 || earned != 125 {
		t.Fatalf("after grant = %d/%d, want 125/125", bal, earned)
	}

	resReplay := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":100,"reason":"event reward"}`, withIdem(root, "eco-grant-1"))
	if resReplay.StatusCode != http.StatusOK {
		t.Fatalf("replay = %d, body %s", resReplay.StatusCode, readBody(t, resReplay))
	}
	resReplay.Body.Close()
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != 125 || earned != 125 {
		t.Fatalf("after replay = %d/%d, want unchanged 125/125", bal, earned)
	}

	resDebit := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":-500,"reason":"fine"}`, withIdem(root, "eco-debit-1"))
	if resDebit.StatusCode == http.StatusOK {
		t.Fatalf("debit below zero without force must fail, got 200; body %s", readBody(t, resDebit))
	}
	resDebit.Body.Close()
	resForce := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":-500,"reason":"fine","force":true}`, withIdem(root, "eco-force-1"))
	if resForce.StatusCode != http.StatusOK {
		t.Fatalf("force debit = %d, body %s", resForce.StatusCode, readBody(t, resForce))
	}
	resForce.Body.Close()
	if bal, earned := economyBalanceOf(t, app, fixPlayerID); bal != -375 || earned != 125 {
		t.Fatalf("after force = %d/%d, want -375/125", bal, earned)
	}

	resPlayer := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixModeratorID+`","amount":10,"reason":"x"}`, withIdem(player, "eco-player-1"))
	if resPlayer.StatusCode != http.StatusForbidden {
		t.Fatalf("player grant = %d, want 403; body %s", resPlayer.StatusCode, readBody(t, resPlayer))
	}
	resPlayer.Body.Close()

	resGuest := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":10,"reason":"x"}`, withIdem("", "eco-guest-1"))
	if resGuest.StatusCode == http.StatusOK {
		t.Fatalf("guest grant must fail; body %s", readBody(t, resGuest))
	}
	resGuest.Body.Close()
}

func TestEconomyVisibilityAndReverse(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	server := newTestServer(t, app)
	defer server.Close()
	tokens := seedIdentityFixtures(t, app)
	enableEconomy(t, app, 0)

	root, spectator := tokens["root"], tokens["spectator"]

	res := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/grant",
		`{"user_id":"`+fixPlayerID+`","amount":200,"reason":"seed"}`, withIdem(root, "eco-vis-1"))
	if res.StatusCode != http.StatusOK {
		t.Fatalf("seed grant = %d, body %s", res.StatusCode, readBody(t, res))
	}
	var grantResp struct {
		Ledger struct {
			ID string `json:"id"`
		} `json:"ledger"`
	}
	decodeJSON(t, res, &grantResp)
	ledgerID := grantResp.Ledger.ID
	if ledgerID == "" {
		t.Fatal("grant response carries no ledger id")
	}

	guestRes := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID, "", authHeaders(""))
	var guestProfile map[string]any
	decodeJSON(t, guestRes, &guestProfile)
	if _, leaked := guestProfile["economy_balance"]; leaked {
		t.Fatal("guest profile leaked economy_balance under members visibility")
	}
	memberRes := requestJSON(t, server, http.MethodGet, "/api/aerun/users/"+fixPlayerID, "", authHeaders(spectator))
	var memberProfile map[string]any
	decodeJSON(t, memberRes, &memberProfile)
	if v, ok := memberProfile["economy_balance"]; !ok {
		t.Fatal("member profile must carry economy_balance")
	} else if f, isFloat := v.(float64); !isFloat || int(f) != 200 {
		t.Fatalf("member profile economy_balance = %v, want 200", v)
	}

	resRev := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/ledger/"+ledgerID+"/reverse",
		`{"reason":"mistake"}`, withIdem(root, "eco-rev-1"))
	if resRev.StatusCode != http.StatusOK {
		t.Fatalf("reverse = %d, body %s", resRev.StatusCode, readBody(t, resRev))
	}
	resRev.Body.Close()
	if bal, _ := economyBalanceOf(t, app, fixPlayerID); bal != 0 {
		t.Fatalf("after reverse balance = %d, want 0", bal)
	}
	orig, err := app.FindRecordById(economyLedgerCollection, ledgerID)
	if err != nil || orig == nil {
		t.Fatalf("original row missing: %v", err)
	}
	if orig.GetString("status") != economyLedgerStatusReversed {
		t.Fatalf("original status = %s, want reversed", orig.GetString("status"))
	}
	resRev2 := requestJSON(t, server, http.MethodPost, "/api/aerun/admin/economy/ledger/"+ledgerID+"/reverse",
		`{"reason":"again"}`, withIdem(root, "eco-rev-2"))
	if resRev2.StatusCode == http.StatusOK {
		t.Fatalf("double reverse must fail; body %s", readBody(t, resRev2))
	}
	resRev2.Body.Close()

	resJournal := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/ledger?user_id="+fixPlayerID, "", authHeaders(root))
	if resJournal.StatusCode != http.StatusOK {
		t.Fatalf("journal = %d, body %s", resJournal.StatusCode, readBody(t, resJournal))
	}
	var journal struct {
		Items []map[string]any `json:"items"`
		Total int              `json:"total"`
	}
	decodeJSON(t, resJournal, &journal)
	if journal.Total != 2 {
		t.Fatalf("journal total = %d, want 2 (grant + reversal)", journal.Total)
	}

	// The journal filters by nickname fragment, not only by raw id;
	// a fragment matching nobody is an empty journal, not everything.
	player, err := app.FindRecordById(usersCollectionName, fixPlayerID)
	if err != nil || player == nil {
		t.Fatalf("player record missing: %v", err)
	}
	nick := player.GetString("nickname")
	frag := nick
	if len(frag) > 3 {
		frag = frag[:3]
	}
	resNick := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/ledger?nickname="+frag, "", authHeaders(root))
	var byNick struct {
		Total int `json:"total"`
	}
	decodeJSON(t, resNick, &byNick)
	if byNick.Total != 2 {
		t.Fatalf("journal by nickname fragment %q total = %d, want 2", frag, byNick.Total)
	}
	resNone := requestJSON(t, server, http.MethodGet, "/api/aerun/admin/economy/ledger?nickname=zzz-no-such-nick", "", authHeaders(root))
	var byNone struct {
		Total int `json:"total"`
	}
	decodeJSON(t, resNone, &byNone)
	if byNone.Total != 0 {
		t.Fatalf("journal by unknown nickname total = %d, want 0", byNone.Total)
	}
}

// Currency icon simplification (2026-12-30): legacy rows derive mode
// from icon_url/emoji; explicit mode+position round-trip via loader.
func TestCurrencyIconModeDerivation(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()
	row, err := app.FindRecordById(economySettingsCollection, economySettingsRowID)
	if err != nil || row == nil {
		t.Fatalf("economy_settings missing: %v", err)
	}
	row.Set("symbol", "")
	row.Set("icon_emoji", "🪙")
	row.Set("icon_url", "")
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	s := loadEconomySettings(app)
	if s.IconMode != "text" || s.Symbol != "🪙" || s.IconPosition != "before" {
		t.Fatalf("emoji legacy: mode=%q symbol=%q pos=%q", s.IconMode, s.Symbol, s.IconPosition)
	}
	row.Set("icon_url", "/api/files/x/coin.png")
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	if s = loadEconomySettings(app); s.IconMode != "image" {
		t.Fatalf("url legacy: mode=%q", s.IconMode)
	}
	row.Set("icon_mode", "text")
	row.Set("icon_position", "after")
	row.Set("symbol", "CR")
	if err := app.Save(row); err != nil {
		t.Fatal(err)
	}
	s = loadEconomySettings(app)
	if s.IconMode != "text" || s.IconPosition != "after" || s.Symbol != "CR" {
		t.Fatalf("explicit: mode=%q pos=%q symbol=%q", s.IconMode, s.IconPosition, s.Symbol)
	}
	payload := currencyPayload(s)
	if payload["icon_mode"] != "text" || payload["icon_position"] != "after" || payload["icon_text"] != "CR" {
		t.Fatalf("payload: %v", payload)
	}
}
