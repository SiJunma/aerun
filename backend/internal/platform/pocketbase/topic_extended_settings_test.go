package pocketbase

import (
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/pocketbase/dbx"
	"github.com/pocketbase/pocketbase/core"

	"github.com/SiJunma/aerun/backend/internal/auth"
)

func TestTopicExtendedSettings_PermissionsAndGates(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	// Enable game topics globally.
	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_game_topics", true)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}

	// Create a topic as player.
	topicID, firstPostID := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Extended topic", "opening post text", "")

	// 1. Author CAN update display settings.
	resDisp := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		`{"show_char_count_chips":true,"show_edited_note":false,"forbid_mask_posts":true,"forbid_dice":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-ext-disp-1"})
	if resDisp.StatusCode != http.StatusOK {
		t.Fatalf("author display update = %d, body %s", resDisp.StatusCode, readBody(t, resDisp))
	}
	resDisp.Body.Close()

	// 2. Author CANNOT update special settings while category show_special_settings is false.
	resSpecDenied := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		`{"forbid_delete_posts":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-ext-spec-denied"})
	if resSpecDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author special update when hidden = %d, want 403, body %s", resSpecDenied.StatusCode, readBody(t, resSpecDenied))
	}
	resSpecDenied.Body.Close()

	// 3. Moderator CAN ALWAYS update special settings regardless of category show_special_settings.
	resModSpec := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		fmt.Sprintf(`{"allowed_posters_enabled":true,"allowed_posters":[%q],"reply_min_chars":10,"reply_max_chars":50,"forbid_delete_posts":true,"is_game_topic":true}`, fixModeratorID),
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-ext-mod-spec"})
	if resModSpec.StatusCode != http.StatusOK {
		t.Fatalf("mod special update = %d, body %s", resModSpec.StatusCode, readBody(t, resModSpec))
	}
	var modUpdated struct {
		Topic map[string]any `json:"topic"`
	}
	decodeJSON(t, resModSpec, &modUpdated)
	// Author must remain in allowed_posters even when omitted from PATCH.
	ap, _ := modUpdated.Topic["allowed_posters"].([]any)
	hasAuthor := false
	for _, v := range ap {
		if v == fixPlayerID {
			hasAuthor = true
		}
	}
	if !hasAuthor {
		t.Fatalf("author %s was removed from allowed_posters: %#v", fixPlayerID, ap)
	}

	// 4. Reply min/max chars: author (non-staff) is subject to bounds, moderator is exempt.
	resShort := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"short"}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-ext-short"})
	if resShort.StatusCode != http.StatusBadRequest {
		t.Fatalf("short reply = %d, want 400, body %s", resShort.StatusCode, readBody(t, resShort))
	}
	resShort.Body.Close()

	// Editing opening post is exempt from reply_min_chars/reply_max_chars.
	resEditFirst := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+firstPostID,
		`{"content":"ok"}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-ext-edit-first"})
	if resEditFirst.StatusCode != http.StatusOK {
		t.Fatalf("edit opening post below reply_min_chars = %d, want 200, body %s", resEditFirst.StatusCode, readBody(t, resEditFirst))
	}
	resEditFirst.Body.Close()

	// 5. forbid_dice leaves [dice=20] unrolled as literal text.
	resDice := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"testing dice [dice=20]"}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-ext-forbid-dice"})
	if resDice.StatusCode != http.StatusCreated {
		t.Fatalf("reply in forbid_dice topic = %d, want 201, body %s", resDice.StatusCode, readBody(t, resDice))
	}
	var diceCreated struct {
		Post map[string]any `json:"post"`
	}
	decodeJSON(t, resDice, &diceCreated)
	if diceCreated.Post["content"] != "testing dice [dice=20]" {
		t.Errorf("forbid_dice rolled tag: %v", diceCreated.Post["content"])
	}
	if _, hasRolls := diceCreated.Post["rolls"]; hasRolls {
		t.Errorf("forbid_dice should not store rolls: %#v", diceCreated.Post["rolls"])
	}

	// 6. Moderator bypasses min/max chars and allowed_posters.
	resModReply := requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
		`{"content":"hi"}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-ext-mod-reply"})
	if resModReply.StatusCode != http.StatusCreated {
		t.Fatalf("moderator reply = %d, want 201, body %s", resModReply.StatusCode, readBody(t, resModReply))
	}
	resModReply.Body.Close()

	// 7. Game post count: opening post did NOT count, player's reply (1) and mod's reply (1) DID count.
	playerUser, _ := app.FindRecordById(usersCollectionName, fixPlayerID)
	modUser, _ := app.FindRecordById(usersCollectionName, fixModeratorID)
	if got := playerUser.GetInt("game_post_count"); got != 1 {
		t.Errorf("player game_post_count = %d, want 1", got)
	}
	if got := modUser.GetInt("game_post_count"); got != 1 {
		t.Errorf("moderator game_post_count = %d, want 1", got)
	}

	// 8. Turning is_game_topic OFF recalculates counters retroactively.
	resGameOff := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		`{"is_game_topic":false}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-ext-game-off"})
	if resGameOff.StatusCode != http.StatusOK {
		t.Fatalf("disable is_game_topic = %d, body %s", resGameOff.StatusCode, readBody(t, resGameOff))
	}
	resGameOff.Body.Close()

	playerUser, _ = app.FindRecordById(usersCollectionName, fixPlayerID)
	if got := playerUser.GetInt("game_post_count"); got != 0 {
		t.Errorf("player game_post_count after unmarking = %d, want 0", got)
	}
}

func TestHideServerRedactionAndNotifications(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	// Create topic with an addressed hide for moderator and a threshold hide for 10 posts.
	content := fmt.Sprintf(`hello [hide=@%s nick="Mod"]secret for mod[/hide] and [hide=10]veteran secret[/hide]`, fixModeratorID)
	topicID := createTopic(t, server, tokens["player"], catID, "Hide topic", content, "")

	// Guest reading posts must NOT receive either secret string.
	resGuest := requestJSON(t, server, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts?limit=10", "", nil)
	guestBody := readBody(t, resGuest)
	if strings.Contains(guestBody, "secret for mod") || strings.Contains(guestBody, "veteran secret") {
		t.Fatalf("guest response leaked hidden content: %s", guestBody)
	}
	if !strings.Contains(guestBody, "hide_secured") {
		t.Fatalf("guest response missing hide_secured placeholder: %s", guestBody)
	}

	// Moderator reading posts MUST see the addressed hide AND (via bypass_hide_tags) the threshold hide.
	resMod := requestJSON(t, server, http.MethodGet, "/api/aerun/topics/"+topicID+"/posts?limit=10", "", authHeaders(tokens["moderator"]))
	modBody := readBody(t, resMod)
	if !strings.Contains(modBody, "secret for mod") || !strings.Contains(modBody, "veteran secret") {
		t.Fatalf("moderator did not receive expected hide content: %s", modBody)
	}

	// Moderator must have received 1 post_hide_addressed notification.
	notifs, err := app.FindAllRecords(notificationsCollectionName, dbx.HashExp{
		"recipient_id": fixModeratorID,
		"type":         "post_hide_addressed",
	})
	if err != nil || len(notifs) != 1 {
		t.Fatalf("expected 1 post_hide_addressed notification for moderator, got %d (err=%v)", len(notifs), err)
	}

	// Edit post to add root user; root gets notified once, moderator does NOT get notified again.
	postRec, err := app.FindFirstRecordByFilter(postsCollectionName, "topic_id = {:t}", dbx.Params{"t": topicID})
	if err != nil || postRec == nil {
		t.Fatalf("post missing: %v", err)
	}
	editedContent := fmt.Sprintf(`hello [hide=@%s,@%s nick="Mod, Root"]secret for both[/hide]`, fixModeratorID, fixRootID)
	resEdit := requestJSON(t, server, http.MethodPatch, "/api/aerun/posts/"+postRec.Id,
		fmt.Sprintf(`{"content":%q}`, editedContent),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-hide-edit-1"})
	if resEdit.StatusCode != http.StatusOK {
		t.Fatalf("edit post = %d, body %s", resEdit.StatusCode, readBody(t, resEdit))
	}
	resEdit.Body.Close()

	modNotifs, _ := app.FindAllRecords(notificationsCollectionName, dbx.HashExp{
		"recipient_id": fixModeratorID,
		"type":         "post_hide_addressed",
	})
	rootNotifs, _ := app.FindAllRecords(notificationsCollectionName, dbx.HashExp{
		"recipient_id": fixRootID,
		"type":         "post_hide_addressed",
	})
	if len(modNotifs) != 1 {
		t.Errorf("moderator notification count = %d, want 1", len(modNotifs))
	}
	if len(rootNotifs) != 1 {
		t.Errorf("root notification count = %d, want 1", len(rootNotifs))
	}
}

func TestTopicExtendedSettings_AllowedRoles(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	// Custom role "vip" with the player's permissions: a member who can post
	// in general, so a 403 in the restricted topic proves the topic gate and
	// not a missing global permission.
	rolesCol, err := app.FindCollectionByNameOrId(rolesCollectionName)
	if err != nil {
		t.Fatalf("roles collection missing: %v", err)
	}
	playerPerms := auth.DefaultPermissions(auth.RolePlayer)
	permStrings := make([]string, 0, len(playerPerms))
	for _, p := range playerPerms {
		permStrings = append(permStrings, string(p))
	}
	vip := core.NewRecord(rolesCol)
	vip.Set("role_id", "vip")
	vip.Set("name", "VIP")
	vip.Set("rank", 450)
	vip.Set("color", "primary")
	vip.Set("is_system", false)
	vip.Set("base_role_id", "player")
	vip.Set("max_characters_limit", 0)
	vip.Set("permissions", permStrings)
	if err := app.Save(vip); err != nil {
		t.Fatalf("failed to create vip role: %v", err)
	}

	vipToken := createTestUser(t, app, "uservip00000001", "vip@example.com", "VipOne", auth.Role("vip"), auth.StatusActive)
	plainToken := createTestUser(t, app, "userplayer00002", "player2@example.com", "PlayerTwo", auth.RolePlayer, auth.StatusActive)

	topicID, _ := createTopicWithDiceAndID(t, server, tokens["player"], catID, "Role restricted topic", "opening post text", "")

	reply := func(token, key, content string) *http.Response {
		return requestJSON(t, server, http.MethodPost, "/api/aerun/topics/"+topicID+"/posts",
			fmt.Sprintf(`{"content":%q}`, content),
			map[string]string{"Authorization": token, "Idempotency-Key": key})
	}

	// 1. Moderator restricts the topic to the vip role.
	resRestrict := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		`{"allowed_posters_enabled":true,"allowed_roles":["vip"]}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-roles-restrict"})
	if resRestrict.StatusCode != http.StatusOK {
		t.Fatalf("restrict to vip role = %d, body %s", resRestrict.StatusCode, readBody(t, resRestrict))
	}
	var restricted struct {
		Topic map[string]any `json:"topic"`
	}
	decodeJSON(t, resRestrict, &restricted)
	roles, _ := restricted.Topic["allowed_roles"].([]any)
	if len(roles) != 1 || roles[0] != "vip" {
		t.Fatalf("topic allowed_roles = %#v, want [vip]", restricted.Topic["allowed_roles"])
	}

	// 2. A holder of the allowed role can post.
	resVip := reply(vipToken, "idem-roles-vip-1", "hello from vip")
	if resVip.StatusCode != http.StatusCreated {
		t.Fatalf("vip reply = %d, want 201, body %s", resVip.StatusCode, readBody(t, resVip))
	}
	resVip.Body.Close()

	// 3. A plain player — post-capable in general — cannot.
	resPlain := reply(plainToken, "idem-roles-plain-1", "hello from player two")
	if resPlain.StatusCode != http.StatusForbidden {
		t.Fatalf("plain player reply = %d, want 403, body %s", resPlain.StatusCode, readBody(t, resPlain))
	}
	resPlain.Body.Close()

	// 4. Granting the role later admits the member with no topic change.
	plainUser, _ := app.FindRecordById(usersCollectionName, "userplayer00002")
	if plainUser == nil {
		t.Fatalf("plain player record missing")
	}
	plainUser.Set("role", "vip")
	if err := app.Save(plainUser); err != nil {
		t.Fatalf("failed to grant vip role: %v", err)
	}
	resPlainAfter := reply(plainToken, "idem-roles-plain-2", "hello again, now vip")
	if resPlainAfter.StatusCode != http.StatusCreated {
		t.Fatalf("reply after role grant = %d, want 201, body %s", resPlainAfter.StatusCode, readBody(t, resPlainAfter))
	}
	resPlainAfter.Body.Close()

	// 5. Author and staff still pass.
	resAuthor := reply(tokens["player"], "idem-roles-author-1", "author reply")
	if resAuthor.StatusCode != http.StatusCreated {
		t.Fatalf("author reply = %d, want 201, body %s", resAuthor.StatusCode, readBody(t, resAuthor))
	}
	resAuthor.Body.Close()
	resMod := reply(tokens["moderator"], "idem-roles-mod-1", "moderator reply")
	if resMod.StatusCode != http.StatusCreated {
		t.Fatalf("moderator reply = %d, want 201, body %s", resMod.StatusCode, readBody(t, resMod))
	}
	resMod.Body.Close()

	// 6. An unknown role is a 400, not a silently dropped entry.
	resUnknown := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+topicID,
		`{"allowed_roles":["no-such-role"]}`,
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-roles-unknown"})
	if resUnknown.StatusCode != http.StatusBadRequest {
		t.Fatalf("unknown role update = %d, want 400, body %s", resUnknown.StatusCode, readBody(t, resUnknown))
	}
	resUnknown.Body.Close()
}

func TestTopicCreateWithExtendedSettings(t *testing.T) {
	app := newAerunTestApp(t)
	defer app.Cleanup()

	server := newTestServer(t, app)
	defer server.Close()

	tokens := seedIdentityFixtures(t, app)
	catID := getGeneralCategoryID(t, app)

	fs, err := app.FindRecordById(forumSettingsCollectionName, forumSettingsID)
	if err != nil || fs == nil {
		t.Fatalf("forum_settings missing: %v", err)
	}
	fs.Set("enable_game_topics", true)
	if err := app.Save(fs); err != nil {
		t.Fatalf("save forum_settings: %v", err)
	}

	category, err := app.FindRecordById(categoriesCollectionName, catID)
	if err != nil || category == nil {
		t.Fatalf("category missing: %v", err)
	}

	// 1. Staff actor: display + special settings are honoured at birth,
	// and a dice tag stays literal because forbid_dice was set.
	resStaff := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Born settings","content":"opening [dice=20] text","show_char_count_chips":true,"show_edited_note":false,"show_profile_fields":["discord"," discord "],"forbid_mask_posts":true,"forbid_dice":true,"allowed_posters_enabled":true,"allowed_posters":[%q],"allowed_roles":["player"],"is_game_topic":true,"reply_min_chars":5,"reply_max_chars":50,"forbid_delete_posts":true}`, catID, fixModeratorID),
		map[string]string{"Authorization": tokens["moderator"], "Idempotency-Key": "idem-create-settings-staff"})
	if resStaff.StatusCode != http.StatusCreated {
		t.Fatalf("staff create with settings = %d, body %s", resStaff.StatusCode, readBody(t, resStaff))
	}
	var staffCreated struct {
		Topic     map[string]any `json:"topic"`
		FirstPost map[string]any `json:"first_post"`
	}
	decodeJSON(t, resStaff, &staffCreated)
	if staffCreated.Topic["show_char_count_chips"] != true || staffCreated.Topic["show_edited_note"] != false {
		t.Fatalf("display settings not stored at birth: %#v", staffCreated.Topic)
	}
	if staffCreated.Topic["forbid_mask_posts"] != true || staffCreated.Topic["forbid_dice"] != true {
		t.Fatalf("forbid settings not stored at birth: %#v", staffCreated.Topic)
	}
	if staffCreated.Topic["allowed_posters_enabled"] != true || staffCreated.Topic["is_game_topic"] != true || staffCreated.Topic["forbid_delete_posts"] != true {
		t.Fatalf("special settings not stored at birth: %#v", staffCreated.Topic)
	}
	if staffCreated.Topic["reply_min_chars"] != float64(5) || staffCreated.Topic["reply_max_chars"] != float64(50) {
		t.Fatalf("reply bounds not stored at birth: %#v", staffCreated.Topic)
	}
	profileFields, _ := staffCreated.Topic["show_profile_fields"].([]any)
	if len(profileFields) != 1 || profileFields[0] != "discord" {
		t.Fatalf("show_profile_fields = %#v, want [discord]", staffCreated.Topic["show_profile_fields"])
	}
	if staffCreated.FirstPost["content"] != "opening [dice=20] text" {
		t.Fatalf("forbid_dice at birth rolled the opening post: %v", staffCreated.FirstPost["content"])
	}
	if _, hasRolls := staffCreated.FirstPost["rolls"]; hasRolls {
		t.Fatalf("forbid_dice at birth stored rolls: %#v", staffCreated.FirstPost["rolls"])
	}
	resStaff.Body.Close()

	// 2. Ordinary author: display settings are honoured (edit_self_topic),
	// but special settings are refused while the category hides them.
	resDisplay := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Display at birth","content":"opening text","show_char_count_chips":true}`, catID),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-create-settings-display"})
	if resDisplay.StatusCode != http.StatusCreated {
		t.Fatalf("author display create = %d, body %s", resDisplay.StatusCode, readBody(t, resDisplay))
	}
	var displayCreated struct {
		Topic map[string]any `json:"topic"`
	}
	decodeJSON(t, resDisplay, &displayCreated)
	if displayCreated.Topic["show_char_count_chips"] != true {
		t.Fatalf("display setting not stored at birth: %#v", displayCreated.Topic)
	}
	resDisplay.Body.Close()

	resSpecialDenied := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Special denied at birth","content":"opening text","forbid_delete_posts":true}`, catID),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-create-settings-denied"})
	if resSpecialDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author special create when hidden = %d, want 403, body %s", resSpecialDenied.StatusCode, readBody(t, resSpecialDenied))
	}
	resSpecialDenied.Body.Close()

	// require_post_approval is a SPECIAL setting: while the category
	// hides special settings, a present key — even explicit false — is
	// refused at creation, and an author PATCH flipping it is refused
	// too. (Absent key = default false, no right needed: step 4.)
	resApprovalDenied := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Approval denied at birth","content":"opening text","require_post_approval":true}`, catID),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-create-approval-denied"})
	if resApprovalDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author approval create when special hidden = %d, want 403, body %s", resApprovalDenied.StatusCode, readBody(t, resApprovalDenied))
	}
	resApprovalDenied.Body.Close()

	displayTopicID, _ := displayCreated.Topic["id"].(string)
	if displayTopicID == "" {
		t.Fatalf("display create returned no topic id: %#v", displayCreated.Topic)
	}
	resPatchApprovalDenied := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+displayTopicID,
		`{"require_post_approval":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-patch-approval-denied"})
	if resPatchApprovalDenied.StatusCode != http.StatusForbidden {
		t.Fatalf("author approval PATCH when special hidden = %d, want 403, body %s", resPatchApprovalDenied.StatusCode, readBody(t, resPatchApprovalDenied))
	}
	resPatchApprovalDenied.Body.Close()

	// 3. Category allows special settings: the author may set them.
	category.Set("show_special_settings", true)
	if err := app.Save(category); err != nil {
		t.Fatalf("save category: %v", err)
	}
	resAuthorSpecial := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Special at birth","content":"opening text","forbid_delete_posts":true,"require_post_approval":true}`, catID),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-create-settings-author"})
	if resAuthorSpecial.StatusCode != http.StatusCreated {
		t.Fatalf("author special create when allowed = %d, body %s", resAuthorSpecial.StatusCode, readBody(t, resAuthorSpecial))
	}
	var authorCreated struct {
		Topic map[string]any `json:"topic"`
	}
	decodeJSON(t, resAuthorSpecial, &authorCreated)
	if authorCreated.Topic["forbid_delete_posts"] != true {
		t.Fatalf("special setting not stored at birth: %#v", authorCreated.Topic)
	}
	if authorCreated.Topic["require_post_approval"] != true {
		t.Fatalf("approval trigger not stored at birth: %#v", authorCreated.Topic)
	}
	resAuthorSpecial.Body.Close()

	// And the PATCH flip is honoured once the category shows special
	// settings (the display topic from step 2, same author).
	resPatchApproval := requestJSON(t, server, http.MethodPatch, "/api/aerun/topics/"+displayTopicID,
		`{"require_post_approval":true}`,
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-patch-approval-allowed"})
	if resPatchApproval.StatusCode != http.StatusOK {
		t.Fatalf("author approval PATCH when special shown = %d, body %s", resPatchApproval.StatusCode, readBody(t, resPatchApproval))
	}
	var patchedApproval struct {
		Topic map[string]any `json:"topic"`
	}
	decodeJSON(t, resPatchApproval, &patchedApproval)
	if patchedApproval.Topic["require_post_approval"] != true {
		t.Fatalf("approval PATCH not stored: %#v", patchedApproval.Topic)
	}
	resPatchApproval.Body.Close()

	// 4. No extended keys: the long-standing create defaults are unchanged.
	resDefault := requestJSON(t, server, http.MethodPost, "/api/aerun/topics",
		fmt.Sprintf(`{"category_id":%q,"title":"Defaults at birth","content":"opening text"}`, catID),
		map[string]string{"Authorization": tokens["player"], "Idempotency-Key": "idem-create-settings-defaults"})
	if resDefault.StatusCode != http.StatusCreated {
		t.Fatalf("plain create = %d, body %s", resDefault.StatusCode, readBody(t, resDefault))
	}
	resDefault.Body.Close()
}
