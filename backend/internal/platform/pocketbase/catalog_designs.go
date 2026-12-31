package pocketbase

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/router"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

const designsCollectionName = "designs"

// designBodyBytes caps a design create/update request body: css and js may
// each be 512 KiB (the column cap) and header_html/custom_footer_html
// 256 KiB each, so the body ceiling must exceed their sum plus JSON
// overhead. It matches the idempotency middleware cap.
const designBodyBytes = 2 * 1024 * 1024

// overwriteFieldNames is the one toggle per value that can fall back to
// surface 1 (PLAN_DESIGNS_TAB_SURFACES.md §3.4), shared by custom and
// default design cards. There is deliberately no toggle for the background:
// it lives only on the card.
var overwriteFieldNames = []string{
	"overwrite_header",
	"overwrite_footer",
	"overwrite_title",
	"overwrite_favicon",
	"overwrite_spinner",
	"overwrite_navbar_logo",
	"overwrite_css",
	"overwrite_js",
	"overwrite_placeholder_no_avatar",
	"overwrite_placeholder_guest",
}

func designRecordPayload(r *core.Record) map[string]any {
	payload := map[string]any{
		"id":                        r.Id,
		"name":                      r.GetString("name"),
		"description":               r.GetString("description"),
		"css":                       r.GetString("css"),
		"js":                        r.GetString("js"),
		"forum_title":               r.GetString("forum_title"),
		"favicon_url":               r.GetString("favicon_url"),
		"spinner_url":               r.GetString("spinner_url"),
		"navbar_logo_url":           r.GetString("navbar_logo_url"),
		"base_theme":                r.GetString("base_theme"),
		"is_active":                 r.GetBool("is_active"),
		"show_in_list":              r.GetBool("show_in_list"),
		"header_html":               r.Get("header_html"),
		"custom_footer_html":        r.Get("custom_footer_html"),
		"bg_default_url":            r.GetString("bg_default_url"),
		"bg_tablet_url":             r.GetString("bg_tablet_url"),
		"bg_mobile_url":             r.GetString("bg_mobile_url"),
		"bg_opacity":                r.GetFloat("bg_opacity"),
		"placeholder_no_avatar_url": r.GetString("placeholder_no_avatar_url"),
		"placeholder_guest_url":     r.GetString("placeholder_guest_url"),
		"created_at":                r.GetDateTime("created_at").String(),
		"updated_at":                r.GetDateTime("updated_at").String(),
	}
	for _, name := range overwriteFieldNames {
		payload[name] = r.GetBool(name)
	}
	return payload
}

// assignedUserIDs reads the card's assigned-user list
// (`designs.assigned_user_ids`, a JSON list of users record ids). The
// list IS the designer right: whoever an administrator put on the card
// may edit it — there is no separate permission to grant.
func assignedUserIDs(r *core.Record) []string {
	ids := decodeRoleIDList(r.Get("assigned_user_ids"))
	out := ids[:0]
	seen := map[string]bool{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, id)
	}
	return out
}

func isAssignedTo(r *core.Record, actorID string) bool {
	if actorID == "" {
		return false
	}
	for _, id := range assignedUserIDs(r) {
		if id == actorID {
			return true
		}
	}
	return false
}

// Drop only this account, keeping the order of the other designers.
// Called inside the same transaction as the ban.
func revokeDesignAssignments(app core.App, userID string) error {
	cards, err := app.FindAllRecords(designsCollectionName)
	if err != nil {
		return internalError("failed to load design assignments", err)
	}
	for _, card := range cards {
		ids := assignedUserIDs(card)
		if i := slices.Index(ids, userID); i >= 0 {
			card.Set("assigned_user_ids", slices.Delete(ids, i, i+1))
			if err := app.Save(card); err != nil {
				return internalError("failed to revoke design assignment", err)
			}
		}
	}
	return nil
}

// hasAssignedDesigns reports whether any card lists the account. It
// rides the caller's own /me payload so the navbar can offer the
// designer hub (/themes) exactly to the accounts that have cards
// there — the hub route alone is undiscoverable, and showing the
// link to everyone would send ordinary members to an empty page.
// The designs table is a handful of cards; a scan is the honest cost.
func hasAssignedDesigns(app core.App, actorID string) bool {
	if actorID == "" {
		return false
	}
	records, err := app.FindAllRecords(designsCollectionName)
	if err != nil {
		return false
	}
	for _, r := range records {
		if isAssignedTo(r, actorID) {
			return true
		}
	}
	return false
}

// designRecordPayloadForActor is the actor-aware twin of designRecordPayload
// (Theme Sandbox S9, plan §2.4): an assigned account learns "this card is
// mine" from `assigned_to_me`, never from a public payload carrying
// somebody else's uid. `assigned_user_ids` itself rides ONLY a
// manage_designs holder's response (the admin editor needs it to render
// the current assignment); guests and ordinary members never see it.
// actorDesignPayload adds the display twin `assigned_users` (nickname +
// avatar per id) under the same gate, so the editor chips render from
// this one response instead of fetching every assigned account.
func designRecordPayloadForActor(r *core.Record, actorID string, canManage bool) map[string]any {
	payload := designRecordPayload(r)
	if actorID != "" {
		payload["assigned_to_me"] = isAssignedTo(r, actorID)
	}
	if canManage {
		ids := assignedUserIDs(r)
		if ids == nil {
			ids = []string{}
		}
		payload["assigned_user_ids"] = ids
	}
	return payload
}

// canMutateCustomDesign reports whether the caller may mutate this custom
// card: outside a ban, a manage_designs holder always; otherwise an account on the
// card's assigned-user list, and only on that card.
func canMutateCustomDesign(e *core.RequestEvent, rec *core.Record) bool {
	acc := AccessFrom(e)
	if acc.Status == auth.StatusBanned {
		return false
	}
	if auth.Has(acc.Permissions, auth.PermManageDesigns) {
		return true
	}
	return e.Auth != nil && isAssignedTo(rec, e.Auth.Id)
}

// requireCanMutateCustomDesign is canMutateCustomDesign as a handler gate:
// guests get 401 (same split as RequirePermission), everyone else 403.
func requireCanMutateCustomDesign(e *core.RequestEvent, rec *core.Record) error {
	if canMutateCustomDesign(e, rec) {
		return nil
	}
	acc := AccessFrom(e)
	if acc.Role == auth.RoleGuest {
		return router.NewUnauthorizedError("authentication is required for this action", nil)
	}
	return router.NewForbiddenError("you are not allowed to edit this design", nil)
}

// assignedUsersPayload resolves the assignment list to display entries
// ({id, nickname, avatar_url}) in assignment order, in ONE batch query.
// An id whose account is gone (or a failed lookup) keeps a placeholder
// entry — nickname = id — so the chip stays visible and removable in
// the editor instead of the assignment vanishing silently.
func assignedUsersPayload(app core.App, ids []string) []map[string]any {
	users := make([]map[string]any, 0, len(ids))
	if len(ids) == 0 {
		return users
	}
	byID := map[string]*core.Record{}
	if records, err := app.FindRecordsByIds(usersCollectionName, ids); err == nil {
		for _, r := range records {
			byID[r.Id] = r
		}
	}
	for _, id := range ids {
		entry := map[string]any{"id": id, "nickname": id, "avatar_url": ""}
		if r := byID[id]; r != nil {
			if nick := r.GetString("nickname"); nick != "" {
				entry["nickname"] = nick
			}
			entry["avatar_url"] = r.GetString("avatar_url")
		}
		users = append(users, entry)
	}
	return users
}

// actorDesignPayload builds the single-GET response for the calling actor.
func actorDesignPayload(e *core.RequestEvent, rec *core.Record) map[string]any {
	acc := AccessFrom(e)
	actorID := ""
	if e.Auth != nil {
		actorID = e.Auth.Id
	}
	canManage := auth.Has(acc.Permissions, auth.PermManageDesigns)
	payload := designRecordPayloadForActor(rec, actorID, canManage)
	if canManage {
		payload["assigned_users"] = assignedUsersPayload(e.App, assignedUserIDs(rec))
	}
	return payload
}

// designSummaryPayload is the lightweight list shape for GET /api/aerun/designs:
// only the fields the theme picker and admin cards need to render a row.
// The heavy fields (css, js, header_html, custom_footer_html, forum_title,
// favicon_url, spinner_url, placeholders, overwrite_* toggles, description, breakpoint
// backgrounds, opacity) stay out of lists — the single GET returns the full
// record. is_active and base_theme stay: the admin cards and the provider
// branch on those tiny scalars. bg_default_url is the raw stored relative
// /api/files/... path; the client resolves it against the backend origin.
func designSummaryPayload(r *core.Record) map[string]any {
	return map[string]any{
		"id":             r.Id,
		"name":           r.GetString("name"),
		"show_in_list":   r.GetBool("show_in_list"),
		"bg_default_url": r.GetString("bg_default_url"),
		"is_active":      r.GetBool("is_active"),
		"base_theme":     r.GetString("base_theme"),
	}
}

// designSummaryPayloadForActor is the actor-aware twin of
// designSummaryPayload (Theme Sandbox S10 designer hub): an authorised
// caller learns "this card is mine" from `assigned_to_me` on each
// summary, exactly like the single GET. The field is ABSENT for
// anonymous callers, so the public payload is byte-identical to before,
// and `assigned_user_ids` never rides a list response (the hub filters
// on the boolean; it never needs anybody's uid).
func designSummaryPayloadForActor(r *core.Record, actorID string) map[string]any {
	payload := designSummaryPayload(r)
	if actorID != "" {
		payload["assigned_to_me"] = isAssignedTo(r, actorID)
	}
	return payload
}

// listDesignsHandler serves GET /api/aerun/designs.
// Public read: mirrors legacy Firestore `designs` collection (`allow read: if true;`).
func listDesignsHandler(e *core.RequestEvent) error {
	col, err := e.App.FindCachedCollectionByNameOrId(designsCollectionName)
	if err != nil {
		return internalError("designs collection unavailable", err)
	}

	records, err := e.App.FindRecordsByFilter(col, "", "-created_at", 0, 0)
	if err != nil {
		return internalError("failed to query designs", err)
	}

	actorID := ""
	if e.Auth != nil {
		actorID = e.Auth.Id
	}
	items := make([]map[string]any, 0, len(records))
	for _, r := range records {
		items = append(items, designSummaryPayloadForActor(r, actorID))
	}

	return e.JSON(http.StatusOK, map[string]any{
		"items":      items,
		"request_id": requestIDFrom(e),
	})
}

func getDesignHandler(e *core.RequestEvent) error {
	id := e.Request.PathValue("id")
	if id == "" {
		return validationError("design id is required")
	}

	rec, err := e.App.FindRecordById(designsCollectionName, id)
	if err != nil || rec == nil {
		return notFoundError("design not found")
	}

	return e.JSON(http.StatusOK, actorDesignPayload(e, rec))
}

type designMutationForm struct {
	Name                         string   `json:"name"`
	Description                  string   `json:"description"`
	CSS                          string   `json:"css"`
	JS                           string   `json:"js"`
	ForumTitle                   string   `json:"forum_title"`
	FaviconURL                   string   `json:"favicon_url"`
	SpinnerURL                   string   `json:"spinner_url"`
	NavbarLogoURL                string   `json:"navbar_logo_url"`
	BaseTheme                    string   `json:"base_theme"`
	IsActive                     *bool    `json:"is_active"`
	ShowInList                   *bool    `json:"show_in_list"`
	HeaderHtml                   any      `json:"header_html"`
	CustomFooterHtml             any      `json:"custom_footer_html"`
	OverwriteHeader              *bool    `json:"overwrite_header"`
	OverwriteFooter              *bool    `json:"overwrite_footer"`
	OverwriteTitle               *bool    `json:"overwrite_title"`
	OverwriteFavicon             *bool    `json:"overwrite_favicon"`
	OverwriteSpinner             *bool    `json:"overwrite_spinner"`
	OverwriteNavbarLogo          *bool    `json:"overwrite_navbar_logo"`
	OverwriteCSS                 *bool    `json:"overwrite_css"`
	OverwriteJS                  *bool    `json:"overwrite_js"`
	OverwritePlaceholderNoAvatar *bool    `json:"overwrite_placeholder_no_avatar"`
	OverwritePlaceholderGuest    *bool    `json:"overwrite_placeholder_guest"`
	BgOpacity                    *float64 `json:"bg_opacity"`
	PlaceholderNoAvatarURL       *string  `json:"placeholder_no_avatar_url"`
	PlaceholderGuestURL          *string  `json:"placeholder_guest_url"`
}

// setOverwriteToggles applies the eight overwrite_* toggles from a parsed
// form onto the record when present.
func setOverwriteToggles(rec *core.Record, toggles map[string]*bool) {
	for _, name := range overwriteFieldNames {
		if v, ok := toggles[name]; ok && v != nil {
			rec.Set(name, *v)
		}
	}
}

// designFormToggles collects the overwrite_* pointers of a create form into
// the map setOverwriteToggles reads.
func (f designMutationForm) toggles() map[string]*bool {
	return map[string]*bool{
		"overwrite_header":                f.OverwriteHeader,
		"overwrite_footer":                f.OverwriteFooter,
		"overwrite_title":                 f.OverwriteTitle,
		"overwrite_favicon":               f.OverwriteFavicon,
		"overwrite_spinner":               f.OverwriteSpinner,
		"overwrite_navbar_logo":           f.OverwriteNavbarLogo,
		"overwrite_css":                   f.OverwriteCSS,
		"overwrite_js":                    f.OverwriteJS,
		"overwrite_placeholder_no_avatar": f.OverwritePlaceholderNoAvatar,
		"overwrite_placeholder_guest":     f.OverwritePlaceholderGuest,
	}
}

// validateBgOpacity refuses an out-of-range card opacity the same way the
// field-level Min/Max would, but as a 400 rather than a 500 from Save.
func validateBgOpacity(v *float64) error {
	if v != nil && (*v < 0 || *v > 1) {
		return validationError("bg_opacity must be between 0 and 1")
	}
	return nil
}

// isBuiltinTheme reports whether value is one of the three built-in themes a
// custom design can be layered on.
func isBuiltinTheme(value string) bool {
	return value == "light" || value == "dark" || value == "neutral"
}

// Both commands read the raw key so an omitted PATCH leaves the current list
// alone, while null and [] explicitly clear it. Even a clear is manager-only.
func applyDesignAssignments(app core.App, acc AccessContext, rec *core.Record, body map[string]any) error {
	raw, present := body["assigned_user_ids"]
	if !present {
		return nil
	}
	if !auth.Has(acc.Permissions, auth.PermManageDesigns) {
		return router.NewForbiddenError("only manage_designs may change the designer assignment", nil)
	}
	list, ok := raw.([]any)
	if raw != nil && !ok {
		return validationError("assigned_user_ids must be a list of user ids")
	}
	ids := make([]string, 0, len(list))
	seen := make(map[string]bool, len(list))
	for _, item := range list {
		id, ok := item.(string)
		if !ok {
			return validationError("assigned_user_ids must be a list of user ids")
		}
		id = strings.TrimSpace(id)
		if id == "" && rec.IsNew() {
			return validationError("assigned_user_ids must not contain blank ids")
		}
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}

	// A new card has no historical references. Check all recipients together
	// in the create transaction, before the first save. Existing cards may
	// retain missing-account chips until the manager removes them.
	if rec.IsNew() && len(ids) > 0 {
		users, err := app.FindRecordsByIds(usersCollectionName, ids)
		if err != nil {
			return internalError("failed to verify assigned_user_ids", err)
		}
		if len(users) != len(ids) {
			return validationError("assigned_user_ids contains an unknown user")
		}
		for _, user := range users {
			if isUserDeleted(user) || user.GetString("status") == string(auth.StatusBanned) {
				return validationError("assigned_user_ids contains a deleted or banned user")
			}
		}
	}
	rec.Set("assigned_user_ids", ids)
	return nil
}

func createDesignHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	raw, err := readBodyLimited(e, designBodyBytes)
	if err != nil {
		return err
	}
	var rawMap map[string]any
	if err := json.Unmarshal(raw, &rawMap); err != nil {
		return validationError("malformed design payload")
	}
	if _, hasLegacyLogo := rawMap["logo_url"]; hasLegacyLogo {
		return validationError("logo_url is no longer supported; use favicon_url")
	}
	if _, hasLegacyWelcome := rawMap["welcome_message"]; hasLegacyWelcome {
		return validationError("welcome_message is no longer supported; use header_html")
	}
	var form designMutationForm
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed design payload")
	}
	if err := validateBgOpacity(form.BgOpacity); err != nil {
		return err
	}

	form.Name = strings.TrimSpace(form.Name)
	if form.Name == "" || len(form.Name) > 128 {
		return validationError("design name is required and must not exceed 128 characters")
	}
	if form.BaseTheme == "" {
		form.BaseTheme = "dark"
	}
	if !isBuiltinTheme(form.BaseTheme) {
		return validationError("base_theme must be one of light, dark, neutral")
	}

	now := time.Now()
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		col, err := txApp.FindCollectionByNameOrId(designsCollectionName)
		if err != nil {
			return 0, nil, internalError("designs collection unavailable", err)
		}

		rec := core.NewRecord(col)
		if err := applyDesignAssignments(txApp, AccessFrom(e), rec, rawMap); err != nil {
			return 0, nil, err
		}
		rec.Set("name", form.Name)
		rec.Set("description", form.Description)
		rec.Set("css", form.CSS)
		rec.Set("js", form.JS)
		rec.Set("forum_title", form.ForumTitle)
		rec.Set("favicon_url", form.FaviconURL)
		rec.Set("spinner_url", form.SpinnerURL)
		rec.Set("navbar_logo_url", form.NavbarLogoURL)
		rec.Set("base_theme", form.BaseTheme)
		if form.IsActive != nil {
			rec.Set("is_active", *form.IsActive)
		}
		if form.ShowInList != nil {
			rec.Set("show_in_list", *form.ShowInList)
		}
		if form.HeaderHtml != nil {
			rec.Set("header_html", form.HeaderHtml)
		}
		if form.CustomFooterHtml != nil {
			rec.Set("custom_footer_html", form.CustomFooterHtml)
		}
		setOverwriteToggles(rec, form.toggles())
		if form.BgOpacity != nil {
			rec.Set("bg_opacity", *form.BgOpacity)
		}
		if form.PlaceholderNoAvatarURL != nil {
			rec.Set("placeholder_no_avatar_url", *form.PlaceholderNoAvatarURL)
		}
		if form.PlaceholderGuestURL != nil {
			rec.Set("placeholder_guest_url", *form.PlaceholderGuestURL)
		}
		rec.Set("created_at", now)
		rec.Set("updated_at", now)

		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to create design", err)
		}

		_ = recordAuditLog(txApp, "design_created", e.Auth.Id, map[string]any{
			"target_id": rec.Id,
			"name":      form.Name,
		})

		return http.StatusCreated, designRecordPayload(rec), nil
	})
	return writeCommandResult(e, outcome, err)
}

func updateDesignHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	id := e.Request.PathValue("id")
	if id == "" {
		return validationError("design id is required")
	}

	raw, err := readBodyLimited(e, designBodyBytes)
	if err != nil {
		return err
	}
	var form map[string]any
	if err := json.Unmarshal(raw, &form); err != nil {
		return validationError("malformed design payload")
	}
	if _, hasLegacyLogo := form["logo_url"]; hasLegacyLogo {
		return validationError("logo_url is no longer supported; use favicon_url")
	}
	if _, hasLegacyWelcome := form["welcome_message"]; hasLegacyWelcome {
		return validationError("welcome_message is no longer supported; use header_html")
	}

	now := time.Now()
	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(designsCollectionName, id)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("design not found")
		}
		if gateErr := requireCanMutateCustomDesign(e, rec); gateErr != nil {
			return 0, nil, gateErr
		}
		if err := applyDesignAssignments(txApp, AccessFrom(e), rec, form); err != nil {
			return 0, nil, err
		}

		if nameRaw, ok := form["name"]; ok {
			if s, ok := nameRaw.(string); ok {
				s = strings.TrimSpace(s)
				if s == "" || len(s) > 128 {
					return 0, nil, validationError("name must be 1-128 characters")
				}
				rec.Set("name", s)
			}
		}
		if descRaw, ok := form["description"]; ok {
			rec.Set("description", descRaw)
		}
		if cssRaw, ok := form["css"]; ok {
			rec.Set("css", cssRaw)
		}
		if jsRaw, ok := form["js"]; ok {
			rec.Set("js", jsRaw)
		}
		if ftRaw, ok := form["forum_title"]; ok {
			rec.Set("forum_title", ftRaw)
		}
		if faviconRaw, ok := form["favicon_url"]; ok {
			rec.Set("favicon_url", faviconRaw)
		}
		if spinnerRaw, ok := form["spinner_url"]; ok {
			rec.Set("spinner_url", spinnerRaw)
		}
		if navbarLogoRaw, ok := form["navbar_logo_url"]; ok {
			rec.Set("navbar_logo_url", navbarLogoRaw)
		}
		if baseRaw, ok := form["base_theme"]; ok {
			if s, ok := baseRaw.(string); ok {
				if !isBuiltinTheme(s) {
					return 0, nil, validationError("base_theme must be one of light, dark, neutral")
				}
				rec.Set("base_theme", s)
			}
		}
		if activeRaw, ok := form["is_active"]; ok {
			rec.Set("is_active", activeRaw)
		}
		if showRaw, ok := form["show_in_list"]; ok {
			rec.Set("show_in_list", showRaw)
		}
		if headerRaw, ok := form["header_html"]; ok {
			rec.Set("header_html", headerRaw)
		}
		if footerRaw, ok := form["custom_footer_html"]; ok {
			rec.Set("custom_footer_html", footerRaw)
		}
		for _, name := range overwriteFieldNames {
			if raw, ok := form[name]; ok {
				rec.Set(name, raw)
			}
		}
		if opacityRaw, ok := form["bg_opacity"]; ok {
			if v, ok := opacityRaw.(float64); ok {
				if v < 0 || v > 1 {
					return 0, nil, validationError("bg_opacity must be between 0 and 1")
				}
				rec.Set("bg_opacity", v)
			}
		}
		if noAvatarRaw, ok := form["placeholder_no_avatar_url"]; ok {
			rec.Set("placeholder_no_avatar_url", noAvatarRaw)
		}
		if guestRaw, ok := form["placeholder_guest_url"]; ok {
			rec.Set("placeholder_guest_url", guestRaw)
		}
		// bg_*_url is upload-only: a non-empty value in a PATCH is
		// ignored, the reference is written only by the background
		// upload endpoint. An explicit empty *_url removes the image
		// (applyCardImageClears).
		applyCardImageClears(rec, form)
		rec.Set("updated_at", now)

		// Record which executable fields actually changed, never their bodies.
		original := rec.Original()
		var codeFields []string
		for _, key := range []string{"js", "header_html", "custom_footer_html"} {
			if rec.GetString(key) != original.GetString(key) {
				codeFields = append(codeFields, key)
			}
		}
		if err := txApp.Save(rec); err != nil {
			return 0, nil, internalError("failed to update design", err)
		}

		if err := recordAuditLog(txApp, "design_updated", e.Auth.Id, map[string]any{
			"target_id":         rec.Id,
			"name":              rec.GetString("name"),
			"assigned_designer": isAssignedTo(rec, e.Auth.Id),
			"code_fields":       strings.Join(codeFields, ", "),
			"is_active":         rec.GetBool("is_active"),
			"show_in_list":      rec.GetBool("show_in_list"),
		}); err != nil {
			return 0, nil, err
		}

		return http.StatusOK, actorDesignPayload(e, rec), nil
	})
	return writeCommandResult(e, outcome, err)
}

func deleteDesignHandler(e *core.RequestEvent) error {
	claim, err := claimFrom(e)
	if err != nil {
		return err
	}

	id := e.Request.PathValue("id")
	if id == "" {
		return validationError("design id is required")
	}

	outcome, err := runCommand(e.App, claim, func(txApp core.App) (int, any, error) {
		rec, err := txApp.FindRecordById(designsCollectionName, id)
		if err != nil || rec == nil {
			return 0, nil, notFoundError("design not found")
		}

		if err := txApp.Delete(rec); err != nil {
			return 0, nil, internalError("failed to delete design", err)
		}

		_ = recordAuditLog(txApp, "design_deleted", e.Auth.Id, map[string]any{
			"target_id": id,
		})

		return http.StatusOK, map[string]any{"ok": true, "target_id": id}, nil
	})
	return writeCommandResult(e, outcome, err)
}
