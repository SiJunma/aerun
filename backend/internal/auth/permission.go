package auth

import "slices"

// Permission is a forum capability key. The string values are a wire and
// migration contract with the legacy application
// (src/constants/permissions.js): do not rename them.
type Permission string

// All legacy permission keys, grouped like the legacy constants file.
const (
	PermAdminAccess          Permission = "admin_access"
	PermManageForum          Permission = "manage_forum"
	PermManageDesigns        Permission = "manage_designs"
	PermApproveUsers         Permission = "approve_users"
	PermBanUsers             Permission = "ban_users"
	PermChangeRoles          Permission = "change_roles"
	PermEditOthersNicknames  Permission = "edit_others_nicknames"
	PermEditOthersAvatars    Permission = "edit_others_avatars"
	PermEditOthersStatuses   Permission = "edit_others_statuses"
	PermEditOthersSignatures Permission = "edit_others_signatures"
	PermEditSelfNickname     Permission = "edit_self_nickname"
	PermEditSelfAvatar       Permission = "edit_self_avatar"
	PermEditSelfStatus       Permission = "edit_self_status"
	PermEditSelfSignature    Permission = "edit_self_signature"
	// PermEditSelfProfile and PermEditOthersProfile cover the BIOGRAPHICAL
	// block — bio, location, birthday, occupation, interests, contacts.
	//
	// These are their own keys rather than riding on edit_self_status /
	// edit_others_statuses, which name a different thing: the one-line status
	// under a nickname. Gating a stranger's birthday behind a key called
	// "statuses" is a lie in the permission list, and the next reader trusts it.
	//
	// ONE key for all seven, not seven keys: they are one panel, submitted
	// together, and nobody wants a role that may edit a bio but not a location.
	// A custom role that must not touch them drops this one key.
	//
	// NOT granted to moderators by default, and that is the deliberate call.
	// Moderators edit CONTENT (posts, topics, now nicknames); these are personal
	// FACTS, and the three sibling edit_others_* keys — avatar, status,
	// signature — have all been admin-only since the legacy app. Widening it is
	// one edit in the admin panel; narrowing it after a moderator has read
	// somebody's contacts list is not reversible.
	PermEditSelfProfile   Permission = "edit_self_profile"
	PermEditOthersProfile Permission = "edit_others_profile"
	PermManageRoles       Permission = "manage_roles"
	PermManageCategories  Permission = "manage_categories"
	PermDeleteUsers       Permission = "delete_users"
	PermViewAuditLog      Permission = "view_audit_log"

	PermModerateContent Permission = "moderate_content"
	PermMoveTopics      Permission = "move_topics"
	PermCloseTopics     Permission = "close_topics"
	PermPinTopics       Permission = "pin_topics"

	// Post and topic moderation are split by subject (post vs topic) and by
	// ownership (self vs others), so a role can be given the narrow one.
	//
	// `moderate_content` used to gate all six of these at once, which made
	// "a moderator who edits but never deletes" unrepresentable. The four
	// _self_ keys are redundant with authorship checks for an ordinary account,
	// but they are what makes the pair a complete, separately assignable set:
	// a custom role can be denied `delete_others_posts` and keep the rest.
	//
	// `_self_` keys never grant access to ANOTHER account's row — the
	// authorship comparison stays mandatory at every call site. A key answers
	// "may this account perform this action on a post that is not theirs?",
	// with the _self_ variant existing so the pair can be reasoned about
	// together, not as a bypass.
	PermEditSelfPost       Permission = "edit_self_post"
	PermEditOthersPosts    Permission = "edit_others_posts"
	PermDeleteSelfPost     Permission = "delete_self_post"
	PermDeleteOthersPosts  Permission = "delete_others_posts"
	PermEditSelfTopic      Permission = "edit_self_topic"
	PermEditOthersTopics   Permission = "edit_others_topics"
	PermDeleteSelfTopic    Permission = "delete_self_topic"
	PermDeleteOthersTopics Permission = "delete_others_topics"

	// PermDeleteOwnTopicWithReplies is the MyBB-shaped right: the author may
	// delete their own topic AND every post under it, including replies other
	// people wrote.
	//
	// It is NOT granted to any built-in role. That is the owner's explicit
	// decision: a cascade that erases other members' posts is a power that has
	// to be handed out deliberately, per custom role, rather than inherited from
	// simply being able to create a topic. Without this key, an author who
	// started a thread that people replied to can no longer remove it once
	// replies exist — which is a real change from the legacy forum, so it is a
	// decision recorded here and in the role spec rather than a default.
	//
	// Removing a topic that holds nothing but your own opening post needs NO
	// permission at all: there is nobody else's content to destroy.
	PermDeleteOwnTopicWithReplies Permission = "delete_own_topic_with_replies"

	PermViewForum   Permission = "view_forum"
	PermPostReply   Permission = "post_reply"
	PermCreateTopic Permission = "create_topic"

	// PermCreateScheduledPosts schedules a reply for delayed publication
	// (TODO_Scheduled posts concept). Held by player and above by default;
	// the publish worker re-checks it at publication time, so revoking it
	// also stops already-scheduled posts from going out.
	PermCreateScheduledPosts Permission = "create_scheduled_posts"

	PermUseReputation   Permission = "use_reputation"
	PermUseReactions    Permission = "use_reactions"
	PermManageReactions Permission = "manage_reactions"

	// Reputation entries are split by ACTION (edit vs delete) and by SUBJECT
	// (your own entry on somebody else's profile vs an entry somebody else
	// wrote).
	//
	// One `delete_reputation` key used to cover all four, which was a lie in
	// both directions: a moderator deleting an abusive comment about a third
	// party and a player retracting their own "+1" were the same checkbox, and
	// the only one that existed. Worse, `delete_reputation` was enforced ONLY
	// as a route gate — see reputation.go — so no ownership comparison existed
	// anywhere, and there was no way at all for a player to edit or retract
	// their own entry. Splitting the key is what makes the missing commands
	// expressible.
	//
	// `_self_` is the subject of the ENTRY, not of the profile it sits on:
	// editing "my reputation comment" means editing the comment I wrote on
	// someone else's profile, which is the ordinary case and needs no
	// permission to be confused with editing their reputation total.
	PermEditSelfReputation     Permission = "edit_self_reputation"
	PermDeleteSelfReputation   Permission = "delete_self_reputation"
	PermEditOthersReputation   Permission = "edit_others_reputation"
	PermDeleteOthersReputation Permission = "delete_others_reputation"

	PermUseMasks          Permission = "use_masks"
	PermCreateSelfMask    Permission = "create_self_mask"
	PermDeleteSelfMask    Permission = "delete_self_mask"
	PermCreateOthersMask  Permission = "create_others_mask"
	PermEditOthersMask    Permission = "edit_others_mask"
	PermDeleteOthersMask  Permission = "delete_others_mask"
	PermUseDice           Permission = "use_dice"
	PermViewMasterDice    Permission = "view_master_dice"
	PermUseDirectMessages Permission = "use_direct_messages"
	PermBypassHideTags    Permission = "bypass_hide_tags"
	PermMentionAll        Permission = "mention_all"

	// Analytics & IP Control (PLAN_ADMIN_VISITS_AND_ACTIVITY_DASHBOARD.md §7.1)
	PermViewVisitsDashboard Permission = "view_visits_dashboard"
	PermViewRawIP           Permission = "view_raw_ip"
	PermManageIPBans        Permission = "manage_ip_bans"

	// PermManageProfileFields creates, edits and deactivates custom profile
	// field definitions and opens the admin "Profile fields" section
	// (CONCEPT_CUSTOM_PROFILE_FIELDS.md §3.1). It rides on the permission,
	// not on `manage_forum` as a whole, so a custom role can be handed
	// exactly this surface. By default administrators and the chief admin
	// hold it (see adminDefaultPermissions in role.go); it is NOT one of
	// the reserved-for-root keys.
	PermManageProfileFields Permission = "manage_profile_fields"

	// Gamification keys: ONE pair for the whole gamification group
	// (economy, shop, rules, rewards), split by action, not by system.
	// The config right (`manage_economy`: currency, shop, rules, item
	// and award definitions) and the grant right (`economy_grant`:
	// manual grants of currency/items/awards, request approvals and
	// ledger reversals — for game masters without config access). The
	// ledger journal and its CSV export are readable by EITHER key
	// (RequireAnyPermission on those routes); there is no view-only
	// key. The internal key names keep their economy-era spelling on
	// purpose: renaming them would churn stored role rows for no
	// benefit, while labels/descriptions say "gamification". Held by
	// administrators and the chief admin by default (adminDefaultPermissions
	// derives from AllPermissions); granted to no other system role —
	// the owner hands `economy_grant` to a custom GM role deliberately.
	PermManageEconomy Permission = "manage_economy"
	PermEconomyGrant  Permission = "economy_grant"

	// PermManageMassMailing sends announcement email to a resolved
	// audience (CONCEPT_MASS_MAILING.md §8). Unlike the economy keys it
	// is ceiling-bound: only a role ranked at administrator level or
	// above may hold it, so the role editor can never hand bulk mail to
	// a moderator, a player, or a custom role below admin. Held by
	// administrators and the chief admin by default; removable from
	// the admin role.
	PermManageMassMailing Permission = "manage_mass_mailing"
)

// allPermissions is the sorted registry of every known permission key.
var allPermissions = func() []Permission {
	return []Permission{
		PermAdminAccess,
		PermApproveUsers,
		PermBanUsers,
		PermBypassHideTags,
		PermChangeRoles,
		PermCloseTopics,
		PermCreateOthersMask,
		PermCreateScheduledPosts,
		PermCreateSelfMask,
		PermCreateTopic,
		PermDeleteOthersMask,
		PermDeleteOthersPosts,
		PermDeleteOthersReputation,
		PermDeleteOthersTopics,
		PermDeleteOwnTopicWithReplies,
		PermDeleteSelfMask,
		PermDeleteSelfPost,
		PermDeleteSelfReputation,
		PermDeleteSelfTopic,
		PermDeleteUsers,
		PermEconomyGrant,
		PermEditOthersAvatars,
		PermEditOthersMask,
		PermEditOthersNicknames,
		PermEditOthersPosts,
		PermEditOthersProfile,
		PermEditOthersReputation,
		PermEditOthersSignatures,
		PermEditOthersStatuses,
		PermEditOthersTopics,
		PermEditSelfAvatar,
		PermEditSelfNickname,
		PermEditSelfPost,
		PermEditSelfProfile,
		PermEditSelfReputation,
		PermEditSelfSignature,
		PermEditSelfStatus,
		PermEditSelfTopic,
		PermManageCategories,
		PermManageDesigns,
		PermManageEconomy,
		PermManageForum,
		PermManageIPBans,
		PermManageMassMailing,
		PermManageProfileFields,
		PermManageReactions,
		PermManageRoles,
		PermMentionAll,
		PermModerateContent,
		PermMoveTopics,
		PermPinTopics,
		PermPostReply,
		PermUseDice,
		PermUseDirectMessages,
		PermUseMasks,
		PermUseReactions,
		PermUseReputation,
		PermViewAuditLog,
		PermViewForum,
		PermViewMasterDice,
		PermViewRawIP,
		PermViewVisitsDashboard,
	}
}()

// AllPermissions returns a fresh sorted copy of every known permission key.
func AllPermissions() []Permission {
	return slices.Clone(allPermissions)
}

// Forum limit bounds. The EFFECTIVE post limit and page size are tunable rows
// in the `forum_settings` collection (migration 1767800000) because the admin
// panel is supposed to set them; these constants are the CEILINGS around that
// tuning, not the values themselves.
//
// The distinction matters. Before this, the panel's `maxPostsPerTopic` lived
// only in localStorage while the server enforced forum.MaxPostsPerTopic, so the
// number a reader was shown and the number the server applied were unrelated,
// and the panel's change applied to one browser only. A ceiling is a property
// of the build: no configuration, however entered, can produce a forum with
// unbounded topics, an unpaginatable page, or a limit of zero that would make
// every topic unpostable.
const (
	// HardMaxPostsPerTopic is the largest value a forum may configure for
	// posts per topic. The owner's cap, chosen to keep a runaway topic from
	// degrading the topic page for everyone.
	HardMaxPostsPerTopic = 5000
	// MinMaxPostsPerTopic keeps at least one reply possible: a limit of 1
	// would allow the opening post and nothing else, and 0 would make every
	// topic permanently unpostable.
	MinMaxPostsPerTopic = 2
	// DefaultMaxPostsPerTopic is the seeded value and the fallback when the
	// settings row is missing. 2000 is what the Firestore snapshot carried.
	DefaultMaxPostsPerTopic = 2000

	// HardMaxPostsPerPage bounds the page size. It sits above the largest
	// sensible forum page and below the point where one response stops being
	// cheap to render.
	HardMaxPostsPerPage = 100
	// MinPostsPerPage is 1: a page smaller than a single post would render an
	// empty feed.
	MinPostsPerPage = 1
	// DefaultPostsPerPage matches the legacy default and the UI default.
	DefaultPostsPerPage = 20

	// Topics-per-page is the same idea for LISTS OF TOPICS, and it is a separate
	// setting because the two are tuned for different rows: a topic row carries a
	// category, an author and four timestamps, so the same number of rows is
	// visibly more page than a list of posts.
	//
	// The ceiling is HALF the posts ceiling on purpose. 100 topic rows is a wall of
	// near-identical rows where no reply is in context — the reader cannot tell
	// them apart, so paging is not a limitation there, it is the interface. Posts
	// are the opposite: a long topic is one column of prose you scroll, and
	// shrinking it to 20 would make a 500-post topic tedious to read.
	//
	// Default is 20, matching the legacy feed size the two feeds were built at.
	HardMaxTopicsPerPage = 50
	MinTopicsPerPage     = 1
	DefaultTopicsPerPage = 20

	// HardMaxCharactersPerUser bounds the mask (character) cap for ONE
	// account.
	//
	// The EFFECTIVE value is a row in `forum_settings`
	// (`max_characters_per_user`, migration 1770000013) because the admin
	// panel owns it — the same reason the post limit and the page sizes moved
	// there. These constants are the CEILINGS around that tuning, not the
	// values themselves.
	//
	// The ceiling is 100: a hundred masks is far past any real forum's needs,
	// and the point of the ceiling is that no configuration can make masks
	// unbounded.
	HardMaxCharactersPerUser = 100
	// MinMaxCharactersPerUser keeps one mask possible. A cap of 0 would make
	// masks uncreatable, which is a different product decision (the
	// `enable_characters` switch) than a cap.
	MinMaxCharactersPerUser = 1
	// DefaultMaxCharactersPerUser is the seeded value and the fallback when
	// the settings row is missing. Ten is what the owner asked for: a member
	// with a handful of masks, not a gallery.
	DefaultMaxCharactersPerUser = 10
)

// ClampMaxPostsPerTopic bounds a configured value into the permitted range.
// A zero or negative value means "unset" and yields the default rather than
// the floor, so a settings row that lost its value degrades to normal forum
// behaviour instead of locking every topic.
func ClampMaxPostsPerTopic(configured int) int {
	if configured <= 0 {
		return DefaultMaxPostsPerTopic
	}
	if configured < MinMaxPostsPerTopic {
		return MinMaxPostsPerTopic
	}
	if configured > HardMaxPostsPerTopic {
		return HardMaxPostsPerTopic
	}
	return configured
}

// ClampPostsPerPage bounds a configured page size, with the same "unset means
// default" rule.
func ClampPostsPerPage(configured int) int {
	if configured <= 0 {
		return DefaultPostsPerPage
	}
	if configured < MinPostsPerPage {
		return MinPostsPerPage
	}
	if configured > HardMaxPostsPerPage {
		return HardMaxPostsPerPage
	}
	return configured
}

// ClampTopicsPerPage bounds a configured topic page size, with the same "unset
// means default" rule as ClampPostsPerPage.
func ClampTopicsPerPage(configured int) int {
	if configured <= 0 {
		return DefaultTopicsPerPage
	}
	if configured < MinTopicsPerPage {
		return MinTopicsPerPage
	}
	if configured > HardMaxTopicsPerPage {
		return HardMaxTopicsPerPage
	}
	return configured
}

// ClampMaxCharactersPerUser bounds a configured per-account mask cap, with
// the same "unset means default" rule as ClampPostsPerPage.
//
// A zero or negative value means "unset" and yields the DEFAULT rather than
// the floor, so a settings row that lost its value degrades to a working
// forum instead of to one where masks cannot be created at all.
func ClampMaxCharactersPerUser(configured int) int {
	if configured <= 0 {
		return DefaultMaxCharactersPerUser
	}
	if configured < MinMaxCharactersPerUser {
		return MinMaxCharactersPerUser
	}
	if configured > HardMaxCharactersPerUser {
		return HardMaxCharactersPerUser
	}
	return configured
}

// AllPermissionValues returns every permission key as plain strings (sorted),
// ready for select fields and JSON payloads.
func AllPermissionValues() []string {
	return PermissionValues(allPermissions)
}

// PermissionValues maps permissions to their string values, keeping order.
func PermissionValues(perms []Permission) []string {
	values := make([]string, len(perms))
	for i, perm := range perms {
		values[i] = string(perm)
	}
	return values
}

// Has reports whether the permission list contains the wanted permission.
// An empty list denies everything (deny-by-default).
func Has(perms []Permission, want Permission) bool {
	return slices.Contains(perms, want)
}
