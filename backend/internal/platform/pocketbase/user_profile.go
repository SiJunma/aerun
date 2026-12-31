// PublicProfile reads a single account for a profile page. The browser used to
// read it straight off the `users` collection (`pb.collection('users').getOne`),
// which meant a signed-out visitor received the WHOLE auth record — including
// `settings`, where every member's private preferences live (sound volume, which
// notification types are muted, whether DM and topic-reply mail is wanted,
// theme, language) and the PocketBase scaffolding around them
// (`collectionId`, `emailVisibility`, `nickname_normalized`).
//
// This is the same split `/admin/users` already makes for staff, and the same
// pattern `/users/{id}/posts` and `/users/{id}/characters` already follow: the
// command layer assembles a whitelist, so the browser stops reading a table.
//
// Visibility matches those two routes and migration 1768100000: the account must
// exist, and its status is irrelevant — a ban restricts what an account may DO,
// not what others may see of it.
//
//	GET /api/aerun/users/{id}
package pocketbase

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
	"github.com/SiJunma/aerun/backend/internal/economy"
)

// getUserProfileHandler serves GET /api/aerun/users/{id}.
func getUserProfileHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("user identifier is required")
	}

	record, err := e.App.FindRecordById(usersCollectionName, id)
	if err != nil || record == nil {
		return notFoundError("user not found")
	}

	settings, err := decodeSettings(record)
	if err != nil {
		e.App.Logger().Warn("users.settings could not be decoded; serving empty settings",
			"error", err, "userId", record.Id)
		settings = map[string]any{}
	}

	// THE PUBLIC PART OF `settings` is a whitelist of exactly three keys.
	//
	// `signature` belongs here because it is already PUBLIC: forum_authors.go
	// stamps it onto every post in the author DTO (`author.signature`) for every reader, so
	// hiding it from a profile page would make the forum contradict itself. It
	// lives inside `settings` only for legacy reasons (see migration
	// 1766900000), which is no reason to ship the rest of the object with it.
	//
	// The two reputation-visibility flags have to be readable by everyone too:
	// ProfilePage evaluates `viewedProfile.settings.rep_show_history === false`
	// to decide whether to hide ANOTHER member's history and vote comments. If
	// the flag were owner-only, turning it off would silently do nothing.
	//
	// Everything else — theme, language, sound volume, which notification types
	// are muted, whether DM and topic-reply mail is wanted — is a private
	// preference of the owner and goes to the owner only.
	publicSettings := map[string]any{
		"signature":         settings["signature"],
		"rep_show_history":  settings["rep_show_history"],
		"rep_show_comments": settings["rep_show_comments"],
	}
	if e.Auth != nil && e.Auth.Id == record.Id {
		publicSettings = settings
	}

	// The EFFECTIVE mask limit for THIS account: the role's own number when
	// the role states one, the forum-wide setting otherwise.
	//
	// It is here because the profile's mask counter has to show the number
	// that will actually be enforced. The forum-wide setting alone would be
	// wrong for every role that states its own limit — and a counter that
	// names the wrong limit is worse than no counter.
	//
	// The key is added ONLY when the limit resolved: a zero would read as
	// "no masks at all" rather than "no answer", and the counter is better
	// absent than wrong.
	payload := map[string]any{
		"id":             record.Id,
		"nickname":       record.GetString("nickname"),
		"role":           profileRole(record),
		"custom_role_id": record.GetString("custom_role_id"),
		"status":         record.GetString("status"),
		"deleted":        isUserDeleted(record),
		"verified":       record.GetBool("verified"),
		"avatar":         record.GetString("avatar"),
		"avatar_url":     record.GetString("avatar_url"),
		// The profile hero, in the same file-first split as the avatar (the
		// `hero` file name lets the client build the /api/files URL itself,
		// `hero_url` carries the stored or by-URL reference). Unlike the
		// personal block below it is NOT login-gated: a banner is a public
		// face picture, and a signed-out visitor's profile header still
		// paints it.
		"hero":            record.GetString("hero"),
		"hero_url":        record.GetString("hero_url"),
		"status_line":     record.GetString("status_line"),
		"posts_count":     record.GetInt("posts_count"),
		"game_post_count": record.GetInt("game_post_count"),
		"topics_count":    record.GetInt("topics_count"),
		"reputation":      record.GetInt("reputation"),
		// `created_at` IS the account's registration, reduced to a UTC calendar
		// day: "2026-04-17", never "2026-04-17 22:45:57.744Z".
		//
		// It is here for exactly ONE consumer — the unread floor. TopicRow,
		// MainPage, TopicPage and NewRepliesPage all compute
		// max(lastVisit, registration) so a brand-new account is not shown a wall
		// of unread topics that predate it, and all four read `profile.created_at`,
		// which this payload carried no value for at all. A day is enough to
		// ORDER an account against other rows, which is all that comparison uses.
		//
		// `created` itself stays ABSENT, and that is the half that matters. At
		// PocketBase's full precision it was a fingerprint rather than a date: a
		// millisecond-exact signup time seats a member inside a signup burst,
		// inside a timezone, and relative to the legacy Firebase migration, and
		// this route answers SIGNED-OUT visitors. A calendar day carries none of
		// that and still orders correctly.
		//
		// `last_seen` rides along (through lastSeenOrCreated, the same source the
		// member board and the staff DTO serve): the profile header paints the
		// member's last visit on its banner card, and this route already answers
		// signed-out visitors, so the durable last-visit clock is public here
		// exactly as it is on /api/aerun/users. Unlike the signup instant it
		// fingerprints nothing: a last-click time is the one timestamp this
		// payload exists to show.
		"created_at": registrationDay(record),
		"last_seen":  lastSeenOrCreated(record),
		"settings":   publicSettings,
		"request_id": requestIDFrom(e),
	}
	// Personal profile fields (bio, location, birthday, occupation,
	// interests, contacts) are added ONLY for logged-in callers. A guest
	// receives the response without these keys at all — clean and empty.
	addLoggedIn(e, payload, "bio", record.GetString("bio"))
	addLoggedIn(e, payload, "location", record.GetString("location"))
	addLoggedIn(e, payload, "birthday", record.GetString("birthday"))
	addLoggedIn(e, payload, "occupation", record.GetString("occupation"))
	addLoggedIn(e, payload, "interests", record.GetString("interests"))
	addLoggedIn(e, payload, "contacts", record.GetString("contacts"))

	if limit, err := characterLimitFor(e.App, record.Id); err == nil && limit > 0 {
		payload["character_limit"] = limit
	}

	// Custom profile fields (§4.2): active show_in_profile definitions this
	// reader may see, with their stored values. Unlike the bio block above
	// the key is NOT login-gated — a field's own `visibility` decides, and
	// `all` means guests included. A deleted account carries none (§3.2).
	// The key is always present (possibly empty) so the client card can
	// stay a pure render of the payload.
	payload["custom_fields"] = visibleProfileDTOForUser(e, record)

	// Economy tile (§3): the wallet projection rides the profile like
	// the other counters — but ONLY when this reader may see it. A hidden
	// balance omits the keys entirely (§11); the currency descriptor
	// rides along so the tile renders names/icons without a second read.
	eco := loadEconomySettings(e.App)
	if eco.Enabled {
		callerID := ""
		if e.Auth != nil {
			callerID = e.Auth.Id
		}
		reader := economyReaderOf(AccessFrom(e), callerID, record.Id)
		if economy.CanViewBalance(eco.BalanceVisibility, reader) {
			payload["economy_balance"] = record.GetInt("economy_balance")
			payload["economy_earned_total"] = record.GetInt("economy_earned_total")
		}
		payload["economy_currency"] = currencyPayload(eco)
	}
	// Equipped inventory (phase 4) belongs to the INVENTORY system:
	// the profile shows the equipped set while the inventory is on,
	// economy/rewards or not — the show-in-posts opt-in gates POSTS
	// only (§7).
	if eco.InventoryEnabled && !isUserDeleted(record) {
		if worn := equippedItemsOf(e.App, record.Id); len(worn) > 0 {
			payload["equipped_items"] = worn
		}
	}
	return e.JSON(http.StatusOK, payload)
}

// visibleProfileDTOForUser resolves the profile page's custom_fields for
// one account and the request's reader: active, show_in_profile, visible
// to the reader, non-empty. Deleted accounts get an empty list.
func visibleProfileDTOForUser(e *core.RequestEvent, record *core.Record) []map[string]any {
	if record == nil || isUserDeleted(record) {
		return []map[string]any{}
	}
	defs := loadProfileFieldDefinitions(e.App)
	if len(defs) == 0 {
		return []map[string]any{}
	}
	values := profileFieldValuesForUser(e.App, record.Id, defs)
	reader := readerFromAuth(e.Auth)
	return visibleProfileFieldDTOs(defs, values, reader)
}

// profileRole reports the role a profile response carries. A soft-deleted
// account reads as "Deleted" regardless of the stored role value: the baked
// role is staff history, not a badge the forum should keep painting.
func profileRole(record *core.Record) string {
	if isUserDeleted(record) {
		return "Deleted"
	}
	return record.GetString("role")
}

// getPeerCardHandler serves GET /api/aerun/peers/{id}.
//
// THE MINIMUM A CONVERSATION NEEDS, and nothing else.
//
// The DM thread used to answer two questions about the person on the other side
// — what to call them, and may I still write to them — by reading the FULL
// profile DTO, twice, for the same account. That route is a profile PAGE: it
// carries bio, birthday, occupation, interests, contacts, three counters, the
// registration day and a `settings` object. A chat header renders a nickname and
// an avatar. The composer renders one boolean.
//
// So every thread open pulled a member's private preferences — sound volume,
// muted notification types, mail preferences, theme, language — into a component
// that displays none of them. The DTO already narrows `settings` to three keys
// for anyone but the owner, so this was never a stranger's settings on purpose.
// But this is not a profile page at all, and asking it a question it does not
// need is exactly how a payload grows a field nobody chose to send.
//
// Visibility matches getUserProfileHandler: the account must exist, and a ban
// restricts what an account may DO, not what others may see of it. `status`
// rides along precisely so the composer can disable itself.
func getPeerCardHandler(e *core.RequestEvent) error {
	id := strings.TrimSpace(e.Request.PathValue("id"))
	if id == "" {
		return validationError("peer identifier is required")
	}

	record, err := e.App.FindRecordById(usersCollectionName, id)
	if err != nil || record == nil {
		return notFoundError("user not found")
	}

	return e.JSON(http.StatusOK, map[string]any{
		"id":         record.Id,
		"nickname":   record.GetString("nickname"),
		"avatar":     record.GetString("avatar"),
		"avatar_url": record.GetString("avatar_url"),
		"status":     record.GetString("status"),
		"deleted":    isUserDeleted(record),
		"request_id": requestIDFrom(e),
	})
}

// registrationDay reduces an account's creation instant to a UTC calendar day.
//
// MIDNIGHT UTC IS DELIBERATE, and the direction is the point. Every consumer
// takes max(lastVisit, registration), so a COARSER registration value can only
// move that floor EARLIER — which over-counts unread on the signup day and
// hides nothing. Rounding the day UP to its end, or serving the true instant
// with milliseconds, would swallow every topic posted on the day the account was
// created.
//
// An empty string, not "0001-01-01": a zero timestamp formatted as a date parses
// as a real instant about two thousand years ago, which would read as "registered
// at the beginning of time" rather than "unknown".
func registrationDay(record *core.Record) string {
	created := record.GetDateTime("created").Time()
	if created.IsZero() {
		return ""
	}
	return created.UTC().Format(time.DateOnly)
}

// loggedInOnlyField returns the record's field value when the caller is
// addLoggedIn adds key to payload only when the caller is authenticated.
// Guests never receive the key at all — not even as an empty string — so
// the response stays clean.
func addLoggedIn(e *core.RequestEvent, payload map[string]any, key string, value any) {
	if e.Auth != nil {
		payload[key] = value
	}
}

// GET /api/aerun/users — the public member board, the LIST counterpart of the
// profile DTO above.
//
// It existed before as `pb.collection('users').getFullList({ sort: 'nickname' })`,
// which serialised the whole auth record for every account and sent it to
// SIGNED-OUT visitors. Naming `fields` closed the immediate leak but kept the
// browser reading a table directly, which means the whitelist would have to be
// maintained in two languages forever — and PocketBase's `fields` cannot narrow
// a JSON column, so `settings` could only have been dropped by dropping the
// whole object. Assembling it here is the only place that can actually express
// "these keys and not those".
//
// The response envelope is deliberately IDENTICAL to /api/aerun/admin/users
// (items/totalPages/page/perPage/totalItems), so both boards are paginated by
// one client pattern: one request renders one page. That is not cosmetic: two
// envelopes mean two paginators, and two paginators drift.
//
// `search` and the `sort`/`order` pair narrow and order BEFORE the page is
// cut — exactly as the staff list does — so a client that sorted or filtered
// locally would need the WHOLE board, which is the walk this page used to do
// (one request per page of rows, totalPages hops, entirely to re-render a
// whole small board in one go). Sorting by the rendered role label is
// deliberately not offered: the label lives in the roles registry, which this
// public route must not join; `role` orders by the stored role id instead.
//
// `role` narrows by the STORED role id (the same column the sort orders by),
// again before the page is cut, so the envelope counts the filtered board.
// `roleCounts` rides along either way: per-role totals over the SEARCH-
// narrowed set (the role filter itself excluded), which is what makes the
// filter pills answer "how many of each" without the client walking pages.
// The counts ride the same envelope — a second endpoint for five integers
// would be a second contract to keep in step.
//
// NOT IN THE WHITELIST, unlike the staff DTO:
//   - `settings`, in any part. The members table reads none of it, and on the
//     profile DTO the only public keys are the signature and the two reputation
//     visibility flags — none of which this screen renders either.
//   - `email`, for the reason given in admin_users.go. Neither does the table.
//
// `status` and `verified` ARE here, because MembersPage paints both and they
// were already public through the SDK read this replaces.
func listUsersHandler(e *core.RequestEvent) error {
	query := e.Request.URL.Query()
	page, perPage := parseMembersPagination(query.Get("page"), query.Get("perPage"))

	// The members board lists living members. A soft-deleted account keeps its
	// row for its profile page and its posts, but the board is a directory of
	// people you can meet — a baked nickname with no one behind it does not
	// belong there.
	searchWhere := []dbx.Expression{notDeletedUsersExpr()}
	if search := strings.TrimSpace(query.Get("search")); search != "" {
		// Bound, never interpolated — see the staff list (admin_users.go) and the
		// mention picker below. The filter applies BEFORE the page is cut, so
		// totalItems/totalPages count the narrowed set.
		searchWhere = append(searchWhere, dbx.Like("nickname", search))
	}

	// The pill counts are per-role totals over the SEARCH-narrowed set, with
	// the role filter itself left out — a count that followed the selected
	// pill would collapse every other pill to its own value and the strip
	// would stop answering the question it exists for ("where are the
	// admins?"). One GROUP BY over the same WHERE the envelope counts with;
	// pocketbase aggGroup is the same shape the guests bucket already uses.
	roleCounts, err := memberRoleCounts(e.App, searchWhere)
	if err != nil {
		return internalError("failed to count members by role", err)
	}

	where := append([]dbx.Expression{}, searchWhere...)
	if role := strings.TrimSpace(query.Get("role")); role != "" {
		// Exact stored id, bound — a pill value is a role id from the
		// registry, never a label, so this stays inside the same "no join"
		// rule the sort above keeps.
		//
		// The one exception is `admin`: the chief admin (`root`) renders as
		// an ordinary administrator everywhere (the badge folds root→admin),
		// so the pill has no root entry and ?role=admin must cover BOTH
		// stored ids — otherwise the chief admin would vanish from the very
		// filter that is supposed to show the administrators.
		if role == string(auth.RoleAdmin) {
			where = append(where, dbx.In("role", string(auth.RoleAdmin), string(auth.RoleRoot)))
		} else {
			where = append(where, dbx.HashExp{"role": role})
		}
	}

	// One allow-list, so an unknown sort can never reach OrderBy. Anything
	// unrecognised falls back to the board's default: most recently active
	// first. Every order ends in `id ASC` — a stable tiebreak is what keeps a
	// page boundary from reordering rows that compare equal.
	order := memberListOrder(query.Get("sort"), query.Get("order"))

	listQuery := e.App.RecordQuery(usersCollectionName)
	for _, expr := range where {
		listQuery.AndWhere(expr)
	}
	listQuery.OrderBy(order...).
		Limit(int64(perPage)).
		Offset(int64((page - 1) * perPage))
	records := make([]*core.Record, 0, perPage)
	if err := listQuery.All(&records); err != nil {
		return internalError("failed to query accounts", err)
	}

	total, err := e.App.CountRecords(usersCollectionName, where...)
	if err != nil {
		return internalError("failed to count accounts", err)
	}

	// Economy in the members board (§3): only when the surface toggle is
	// on AND this reader may see balances — the key is omitted per row
	// otherwise, never zeroed (§11).
	ecoSettings := loadEconomySettings(e.App)
	showEconomy := ecoSettings.Enabled && ecoSettings.ShowInMembers
	callerID := ""
	if e.Auth != nil {
		callerID = e.Auth.Id
	}
	acc := AccessFrom(e)

	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		if isUserDeleted(record) {
			continue
		}
		item := map[string]any{
			"id":              record.Id,
			"nickname":        record.GetString("nickname"),
			"avatar_url":      record.GetString("avatar_url"),
			"role":            record.GetString("role"),
			"status":          record.GetString("status"),
			"status_line":     record.GetString("status_line"),
			"verified":        record.GetBool("verified"),
			"posts_count":     record.GetInt("posts_count"),
			"game_post_count": record.GetInt("game_post_count"),
			"topics_count":    record.GetInt("topics_count"),
			"reputation":      record.GetInt("reputation"),
			"created":         record.GetDateTime("created"),
			"last_seen":       lastSeenOrCreated(record),
		}
		if showEconomy {
			reader := economyReaderOf(acc, callerID, record.Id)
			if economy.CanViewBalance(ecoSettings.BalanceVisibility, reader) {
				item["economy_balance"] = record.GetInt("economy_balance")
			}
		}
		items = append(items, item)
	}

	totalItems := int(total)
	return e.JSON(http.StatusOK, map[string]any{
		"page":       page,
		"perPage":    perPage,
		"totalItems": totalItems,
		"totalPages": (totalItems + perPage - 1) / perPage,
		"roleCounts": roleCounts,
		"items":      items,
		"request_id": requestIDFrom(e),
	})
}

// membersListPerPage is the public board's page size — 36, the owner's ruling
// (2026-12-10): the card layout renders four cards per row on a desktop
// viewport, and at the staff list's 30 the last row of every page was left
// with two cards and a two-card gap. 36 is a whole number of four-card rows,
// so no page ends ragged. It is both the default and the ceiling: a caller
// asking for more gets 36, never the whole board in one response — the same
// clamp-the-request-does-not-honour contract parseAdminPagination applies to
// the staff table, with a page size chosen for the card grid instead of the
// table. The staff board keeps its own 30 (adminListDefaultPerPage): the two
// envelopes are identical by design, but their page sizes answer to different
// layouts and must not drag each other along.
const membersListPerPage = 36

// parseMembersPagination normalises the public board's page/perPage query
// parameters: invalid or non-positive values fall back to the defaults, and
// perPage is capped at membersListPerPage so no caller can pull the whole
// board in a single response, however it spells the request.
func parseMembersPagination(pageRaw, perPageRaw string) (int, int) {
	page, err := strconv.Atoi(pageRaw)
	if err != nil || page < 1 {
		page = 1
	}
	perPage, err := strconv.Atoi(perPageRaw)
	if err != nil || perPage < 1 {
		perPage = membersListPerPage
	}
	if perPage > membersListPerPage {
		perPage = membersListPerPage
	}
	return page, perPage
}

// memberRoleCounts totals living accounts per stored role id over the given
// WHERE (the board's not-deleted + search narrowing). It rides the list
// envelope so the filter pills can answer "how many of each" in the same
// request that renders the page — counting client-side would need the whole
// board, which is the walk this route exists to remove. Roles with no living
// account simply do not appear; the client renders a pill only for a role it
// holds a count for.
func memberRoleCounts(app core.App, where []dbx.Expression) (map[string]int, error) {
	counts := map[string]int{}
	var rows []struct {
		Role  string `db:"role"`
		Total int    `db:"total"`
	}
	query := app.RecordQuery(usersCollectionName)
	for _, expr := range where {
		query.AndWhere(expr)
	}
	query.
		Select("role", "COUNT(id) AS total").
		GroupBy("role")
	if err := query.All(&rows); err != nil {
		return nil, err
	}
	for _, row := range rows {
		counts[row.Role] = row.Total
	}
	return counts, nil
}

// memberListOrder maps the board's ?sort=&order= pair onto a fixed OrderBy.
// The keys are the ones MembersPage's control and headers send; anything else
// — an unknown field, an unknown direction — falls back to the default order
// rather than erroring, because the board must render for a caller that spells
// the pair differently. `last_seen` orders the DURABLE column (the value the
// DTO serves through lastSeenOrCreated), not the live presence cache, which
// only exists on the client.
func memberListOrder(sortRaw, orderRaw string) []string {
	dir := "DESC"
	if strings.EqualFold(strings.TrimSpace(orderRaw), "asc") {
		dir = "ASC"
	}
	var column string
	switch strings.TrimSpace(sortRaw) {
	case "nickname":
		column = "nickname"
	case "role":
		column = "role"
	case "post_count":
		column = "posts_count"
	case "topics_count":
		column = "topics_count"
	case "reputation":
		column = "reputation"
	case "created_at":
		column = "created"
	default: // "last_seen" and anything unrecognised
		column = userLastSeenField
	}
	return []string{column + " " + dir, "id ASC"}
}

// ── Nickname availability and member search ──────────────────────────────────
//
// Both of these used to be `pb.collection('users').getList(…)` calls from the
// browser, which is the same mistake as the profile read, twice more:
//
//   - the availability pre-check fetched a WHOLE auth record and answered a
//     yes/no question with it, so typing a nickname during registration handed
//     the registering guest a stranger's `settings` and email;
//   - the mention picker fetched five WHOLE auth records per keystroke, so a
//     search box leaked the private preferences of up to five accounts.
//
// The answers are booleans and tiny identity lists. Neither needs an auth
// record, and the UNIQUE index on nickname_normalized stays the real
// enforcement — this only moves the pre-check onto the same normaliser the
// server uses, so the form can no longer disagree with the database.

// GET /api/aerun/nicknames/check?nickname=…&exclude=…
func checkNicknameHandler(e *core.RequestEvent) error {
	query := e.Request.URL.Query()
	raw := strings.TrimSpace(query.Get("nickname"))
	if raw == "" {
		return validationError("nickname is required")
	}

	// Normalised SERVER-SIDE, by the same function that fills the indexed
	// column. The client used to normalise in JavaScript, which is how "Ａ"
	// and "a" could disagree between the form and the database.
	key := auth.NormalizeNickname(raw)

	var found []*core.Record
	if err := e.App.RecordQuery(usersCollectionName).
		AndWhere(dbx.HashExp{"nickname_normalized": key}).
		AndWhere(notDeletedUsersExpr()).
		Limit(1).
		All(&found); err != nil {
		return internalError("failed to check nickname", err)
	}

	available := len(found) == 0
	// Renaming to the name you already hold is not a conflict, which is the
	// case the profile form hits on every save that does not change the name.
	exclude := strings.TrimSpace(query.Get("exclude"))
	if !available && exclude != "" && found[0].Id == exclude {
		available = true
	}

	return e.JSON(http.StatusOK, map[string]any{
		"available":  available,
		"request_id": requestIDFrom(e),
	})
}

// GET /api/aerun/users/search?q=…
//
// The mention picker's backing read. A SUBSTRING match on nickname, capped at
// five rows, carrying three columns. The cap matters as much as the whitelist:
// this is an unauthenticated-friendly endpoint, so an unbounded one would turn
// the member board into a directory dump.
func searchUsersHandler(e *core.RequestEvent) error {
	raw := strings.TrimSpace(e.Request.URL.Query().Get("q"))
	if len([]rune(raw)) < 2 {
		return e.JSON(http.StatusOK, map[string]any{
			"items":      []map[string]any{},
			"request_id": requestIDFrom(e),
		})
	}

	limit := 5
	records := make([]*core.Record, 0, limit)
	// The needle is BOUND, never interpolated: a nickname may contain `"`, `%`
	// and `_`, and a LIKE built by concatenation is both an injection point and a
	// way to match every account. `dbx.Like` renders `%?%` with the value bound.
	//
	// Soft-deleted accounts are excluded: their baked nickname must not be
	// offered by the mention picker as a living member.
	if err := e.App.RecordQuery(usersCollectionName).
		AndWhere(dbx.Like("nickname", raw)).
		AndWhere(notDeletedUsersExpr()).
		OrderBy("nickname ASC", "id ASC").
		Limit(int64(limit)).
		All(&records); err != nil {
		return internalError("failed to search accounts", err)
	}

	items := make([]map[string]any, 0, len(records))
	for _, record := range records {
		if isUserDeleted(record) {
			continue
		}
		items = append(items, map[string]any{
			"id":         record.Id,
			"nickname":   record.GetString("nickname"),
			"avatar_url": record.GetString("avatar_url"),
		})
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"request_id": requestIDFrom(e),
	})
}
