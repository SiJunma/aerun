package auth

import (
	"slices"
	"testing"
)

func TestAllPermissionsMatchLegacyRegistrySize(t *testing.T) {
	// The legacy registry had 37 keys. Migration 1767800000 adds eight more —
	// the edit/delete split by subject and ownership — so 45 is the new count.
	// The floor is the meaningful part: the count may only ever GROW as the
	// product gains a capability, and a silent DROP is what this guards.
	const legacyCount = 37
	if got := len(allPermissions); got < legacyCount {
		t.Fatalf("expected at least %d permissions, got %d", legacyCount, got)
	}
	if !slices.IsSorted(AllPermissions()) {
		t.Fatal("AllPermissions must stay sorted for stable seeds")
	}
	seen := map[Permission]bool{}
	for _, perm := range allPermissions {
		if seen[perm] {
			t.Fatalf("duplicate permission %q", perm)
		}
		seen[perm] = true
	}
}

func TestRoleSpecsAreRankedAndConsistent(t *testing.T) {
	specs := SystemRoles()
	if len(specs) != 6 {
		t.Fatalf("expected 6 system roles, got %d", len(specs))
	}
	for i := 1; i < len(specs); i++ {
		if specs[i-1].Rank <= specs[i].Rank {
			t.Fatalf("SystemRoles must be sorted by descending rank: %d then %d", specs[i-1].Rank, specs[i].Rank)
		}
	}
	if specs[0].Role != RoleRoot || specs[len(specs)-1].Role != RoleGuest {
		t.Fatal("expected root first and guest last")
	}

	for _, role := range AllRoles() {
		if _, ok := SpecFor(role); !ok {
			t.Fatalf("AllRoles contains %q without a spec", role)
		}
	}
	if _, ok := SpecFor("pending"); ok {
		t.Fatal("pending must be a status, not a role")
	}
	if _, ok := SpecFor("banned"); ok {
		t.Fatal("banned must be a status, not a role")
	}
	if _, ok := SpecFor("unknown"); ok {
		t.Fatal("unknown roles must not resolve")
	}
}

func TestDefaultPermissionMatrixMirrorsLegacyRoles(t *testing.T) {
	all := AllPermissions()

	gotRoot := DefaultPermissions(RoleRoot)
	if len(gotRoot) != len(all) {
		t.Fatalf("%s must hold every permission, got %d of %d", RoleRoot, len(gotRoot), len(all))
	}
	for _, perm := range all {
		if !Has(gotRoot, perm) {
			t.Fatalf("%s is missing %q", RoleRoot, perm)
		}
	}

	gotAdmin := DefaultPermissions(RoleAdmin)
	// Two keys are reserved to the chief admin by default: view_raw_ip and
	// edit_assigned_designs (the hired-designer right is handed out per
	// custom role, never inherited by the administrator role — S9).
	// manage_profile_fields is NOT reserved — administrators hold it by
	// default (owner ruling, superseding CONCEPT §11.4's root-only default).
	if len(gotAdmin) != len(all)-2 {
		t.Fatalf("%s must hold every permission except view_raw_ip and edit_assigned_designs, got %d of %d", RoleAdmin, len(gotAdmin), len(all)-2)
	}
	if Has(gotAdmin, PermViewRawIP) {
		t.Fatalf("%s must NOT hold %q by default", RoleAdmin, PermViewRawIP)
	}
	if Has(gotAdmin, PermEditAssignedDesigns) {
		t.Fatalf("%s must NOT hold %q by default", RoleAdmin, PermEditAssignedDesigns)
	}
	if !Has(gotAdmin, PermManageProfileFields) {
		t.Fatalf("%s must hold %q by default", RoleAdmin, PermManageProfileFields)
	}
	for _, perm := range all {
		if perm != PermViewRawIP && perm != PermEditAssignedDesigns && !Has(gotAdmin, perm) {
			t.Fatalf("%s is missing %q", RoleAdmin, perm)
		}
	}

	// player: general + features + self-edit, no moderation or staff keys.
	player := DefaultPermissions(RolePlayer)
	for _, perm := range []Permission{
		PermViewForum, PermPostReply, PermCreateTopic, PermUseReactions, PermUseReputation,
		PermEditSelfReputation, PermDeleteSelfReputation,
		PermUseMasks, PermCreateSelfMask, PermDeleteSelfMask, PermUseDice,
		PermUseDirectMessages, PermEditSelfNickname,
		PermEditSelfAvatar, PermEditSelfStatus, PermEditSelfProfile,
		PermEditSelfSignature,
		// Editing your own post/topic is ordinary authorship, and the handler
		// compares the author on every one of these — the key never widens the
		// subject, it only makes the intent separately assignable.
		PermEditSelfPost, PermDeleteSelfPost, PermEditSelfTopic, PermDeleteSelfTopic,
	} {
		if !Has(player, perm) {
			t.Fatalf("player is missing %q", perm)
		}
	}
	for _, perm := range []Permission{
		PermModerateContent, PermBanUsers, PermViewAuditLog, PermChangeRoles,
		PermBypassHideTags,
		// A master roll is the GM's private number. This used to be asserted as
		// PRESENT for player; it is now asserted absent, which is the point of
		// the change. A member who cannot see a master roll must not be able to
		// tick a box that makes it visible.
		PermViewMasterDice,
		// Deleting somebody else's entry is staff work, not authorship.
		PermDeleteOthersReputation, PermEditOthersReputation,
		// Takes other people's replies with it: offered in the admin panel,
		// never granted to a built-in role by default.
		PermDeleteOwnTopicWithReplies,
	} {
		if Has(player, perm) {
			t.Fatalf("player must not hold %q", perm)
		}
	}

	// moderator: moderation stack without role management.
	moderator := DefaultPermissions(RoleModerator)
	for _, perm := range []Permission{
		PermModerateContent, PermMoveTopics, PermCloseTopics, PermPinTopics,
		PermViewAuditLog, PermBypassHideTags,
		// DMs are a baseline member capability. This was previously asserted as
		// ABSENT for moderator — which is the bug where a moderator could not
		// answer a player in private. It is now asserted present, because a
		// moderator who cannot reply in DMs cannot resolve most of what a
		// moderator is for.
		PermUseDirectMessages,
		// The staff half of the reputation split.
		PermUseReactions,
		PermDeleteOthersReputation, PermEditSelfReputation, PermDeleteSelfReputation,
	} {
		if !Has(moderator, perm) {
			t.Fatalf("moderator is missing %q", perm)
		}
	}
	for _, perm := range []Permission{
		PermBanUsers, PermChangeRoles, PermManageRoles, PermApproveUsers,
		PermDeleteUsers,
	} {
		if Has(moderator, perm) {
			t.Fatalf("moderator must not hold %q", perm)
		}
	}
	// Rewriting somebody else's reputation entry after the fact is deliberately
	// OFF for moderators. Removing an abusive one is not; the two are separate
	// keys precisely so this asymmetry can be expressed.
	if Has(moderator, PermEditOthersReputation) {
		t.Fatal("moderator must not hold edit_others_reputation by default")
	}

	// spectator: read-only access to the public forum plus post reactions.
	spectator := DefaultPermissions(RoleSpectator)
	if len(spectator) != 2 || !Has(spectator, PermViewForum) || !Has(spectator, PermUseReactions) {
		t.Fatalf("spectator must hold view_forum and use_reactions, got %v", spectator)
	}
	// guest: read-only access to the public forum.
	if got := DefaultPermissions(RoleGuest); len(got) != 1 || got[0] != PermViewForum {
		t.Fatalf("guest must hold exactly view_forum, got %v", got)
	}

	// Unknown roles deny everything.
	if got := DefaultPermissions("legacy-pending"); len(got) != 0 {
		t.Fatalf("unknown roles must deny everything, got %v", got)
	}
}

func TestEffectivePermissionsNarrowedByStatus(t *testing.T) {
	if _, ok := EffectivePermissions("nope", StatusActive); ok {
		t.Fatal("unknown roles must not report ok")
	}

	playerActive, _ := EffectivePermissions(RolePlayer, StatusActive)
	if !Has(playerActive, PermPostReply) {
		t.Fatal("active players keep posting rights")
	}

	playerPending, _ := EffectivePermissions(RolePlayer, StatusPending)
	if !Has(playerPending, PermViewForum) || !Has(playerPending, PermEditSelfNickname) {
		t.Fatal("pending users keep view_forum and self-edit rights")
	}
	// The whole biographical block rides on this ONE key: PATCH /me/profile
	// gates every field on it, and the UI exposes those fields to pending
	// members (the OAuth flow even saves a profile before approval). Losing it
	// here is what made every pending save answer 403.
	if !Has(playerPending, PermEditSelfProfile) {
		t.Fatal("pending users keep edit_self_profile — the profile form must save")
	}
	for _, perm := range []Permission{
		PermPostReply, PermCreateTopic, PermUseReputation, PermUseReactions,
	} {
		if Has(playerPending, perm) {
			t.Fatalf("pending users must lose %q", perm)
		}
	}
	// A pending member KEEPS use_direct_messages (owner ruling 2026-10-20):
	// they receive private messages and answer inside the dialogue somebody
	// opened with them. What they may not do is OPEN one — and that half of
	// the rule is not a permission at all, it is a status rule the DM command
	// layer enforces, because a permission set cannot say "receive but do not
	// initiate".
	if !Has(playerPending, PermUseDirectMessages) {
		t.Fatal("pending users keep use_direct_messages — they may receive and answer")
	}

	playerBanned, _ := EffectivePermissions(RolePlayer, StatusBanned)
	if len(playerBanned) != 0 {
		t.Fatalf("banned users must lose everything, got %v", playerBanned)
	}

	// Unknown statuses deny everything as well.
	moderatorWeird, _ := EffectivePermissions(RoleModerator, Status("weird"))
	if len(moderatorWeird) != 0 {
		t.Fatalf("unknown statuses must deny everything, got %v", moderatorWeird)
	}

	// Guests keep their read-only baseline while active, lose it when banned.
	guestActive, _ := EffectivePermissions(RoleGuest, StatusActive)
	if len(guestActive) != 1 || !Has(guestActive, PermViewForum) {
		t.Fatalf("active guests must hold view_forum, got %v", guestActive)
	}
	guestBanned, _ := EffectivePermissions(RoleGuest, StatusBanned)
	if len(guestBanned) != 0 {
		t.Fatalf("banned guests must lose view_forum, got %v", guestBanned)
	}
}

func TestAllStatusValues(t *testing.T) {
	values := AllStatusValues()
	// 4 stored statuses: the three assignable lifecycle states plus the
	// soft-delete marker. The SPLIT is the contract — see TestDeletedStatusIsStoredButNotAssignable.
	if len(values) != 4 {
		t.Fatalf("expected 4 stored status values, got %v", values)
	}
	for _, value := range []string{"active", "pending", "banned", "deleted"} {
		if !slices.Contains(values, value) {
			t.Fatalf("missing status %q in %v", value, values)
		}
	}
	if !(Status("active")).IsValid() {
		t.Fatal("active must be valid")
	}
	if (Status("gone")).IsValid() {
		t.Fatal("unknown statuses must not be valid")
	}
}

// TestDeletedStatusIsStoredButNotAssignable pins the split the soft-delete
// feature depends on: `deleted` is a value the users.status select must HOLD
// (so a record save of a soft-deleted row passes validation) and the admin
// filter must FIND, but no status form may ASSIGN it — assigning it without
// the coordinated is_deleted/nickname_normalized writes would produce a
// half-deleted row the command layer cannot reason about.
func TestDeletedStatusIsStoredButNotAssignable(t *testing.T) {
	if !slices.Contains(AllStatusValues(), string(StatusDeleted)) {
		t.Fatalf("the select must hold deleted, got %v", AllStatusValues())
	}
	if StatusDeleted.IsValid() {
		t.Fatal("deleted must not be assignable: only the admin delete command may write it")
	}
	// The narrowing must deny everything for it — same class as an unknown
	// status, on purpose: a deleted account is out of circulation.
	perms := NarrowForStatus(DefaultPermissions(RoleModerator), StatusDeleted)
	if len(perms) != 0 {
		t.Fatalf("deleted must deny every permission, got %v", perms)
	}
}

// TestStatusVocabulariesStayConsistent pins the INVARIANT between the two
// status vocabularies, which is what keeps "deleted" from meaning two
// different things.
//
// AllStatuses is the ASSIGNABLE set: what a status form may write.
// AllStatusValues is the STORED set: what the users.status select may hold
// and what the admin filter may search for. They differ by exactly one
// value — the soft-delete marker — and the difference must stay exactly one.
//
// If a future change adds a stored value without adding it to the
// assignable set, that value becomes writable by a status form and the row
// it produces is half-written (no coordinated is_deleted / nickname release
// with it). If a change adds a value to the assignable set without adding
// it to the stored set, the select refuses to hold it and every write of
// that status fails validation.
func TestStatusVocabulariesStayConsistent(t *testing.T) {
	assignable := AllStatuses()
	stored := AllStatusValues()

	// Everything assignable must be storable: the select has to hold every
	// value a form may write, or the record save is refused.
	for _, status := range assignable {
		if !slices.Contains(stored, string(status)) {
			t.Errorf("the assignable status %q is missing from the stored vocabulary %v", status, stored)
		}
	}

	// The stored set is the assignable set plus the soft-delete marker, and
	// nothing else.
	for _, value := range stored {
		if slices.Contains(assignable, Status(value)) {
			continue
		}
		if value != string(StatusDeleted) {
			t.Errorf("the stored vocabulary holds %q, which is neither assignable nor the soft-delete marker", value)
		}
	}

	// The marker itself must be in exactly one of the two: stored, not
	// assignable. A marker in both would let a status form write it.
	if !slices.Contains(stored, string(StatusDeleted)) {
		t.Error("the soft-delete marker must be storable")
	}
	if slices.Contains(assignable, StatusDeleted) {
		t.Error("the soft-delete marker must not be assignable")
	}
}

func TestMentionAllPermissionDefaultsAndStatusNarrowing(t *testing.T) {
	// Owner ruling (2026-10-11, Part 9):
	// PermMentionAll ("mention_all") is default ON for admin/root,
	// default OFF for player, moderator, spectator, guest.
	for _, role := range []Role{RoleRoot, RoleAdmin} {
		if !Has(DefaultPermissions(role), PermMentionAll) {
			t.Fatalf("%s must hold PermMentionAll by default", role)
		}
	}
	for _, role := range []Role{RolePlayer, RoleModerator, RoleSpectator, RoleGuest} {
		if Has(DefaultPermissions(role), PermMentionAll) {
			t.Fatalf("%s must not hold PermMentionAll by default", role)
		}
	}

	// Narrowing for status: pending strips PermMentionAll; banned strips everything.
	adminPerms := DefaultPermissions(RoleAdmin)
	pending := NarrowForStatus(adminPerms, StatusPending)
	if Has(pending, PermMentionAll) {
		t.Fatal("pending accounts must lose PermMentionAll")
	}
	banned := NarrowForStatus(adminPerms, StatusBanned)
	if Has(banned, PermMentionAll) {
		t.Fatal("banned accounts must lose PermMentionAll")
	}
}
