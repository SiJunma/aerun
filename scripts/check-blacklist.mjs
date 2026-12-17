// Blacklist & content filters gate (CONCEPT_Blacklist.md).
//
// Invariants pinned statically:
//  1. Toggle gating: every UI entry point (profile menu item, navbar
//     link, management page, hide actions, post/quote collapse) is
//     behind the enable_blacklist forum toggle, and every server
//     endpoint/filter consults blacklistEnabled / requireBlacklistAuth.
//     Toggle off must mean: no button, no page, no collapse, no DM or
//     notification blocking, endpoints refuse — and user data is kept.
//  2. The opening post is NEVER collapsed: the collapse condition in
//     TopicPostCard excludes the first/pinned post, which gets an
//     informational badge instead.
//  3. Menu placement: the blacklist action lives in the profile header
//     ellipsis menu (data-profile-blacklist), not as a labelled button.
//  4. Staff immunity + self-block refusal exist on the server.
//
// Run: node scripts/check-blacklist.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const failures = [];
const read = (rel) => {
  const full = join(root, rel);
  if (!existsSync(full)) {
    failures.push(`${rel} missing`);
    return '';
  }
  return readFileSync(full, 'utf8');
};
const must = (rel, needle, why) => {
  if (!read(rel).includes(needle)) failures.push(`${rel}: missing ${JSON.stringify(needle)} — ${why}`);
};
const mustNot = (rel, needle, why) => {
  if (read(rel).includes(needle)) failures.push(`${rel}: forbidden ${JSON.stringify(needle)} — ${why}`);
};

// ── 1. Server contract ───────────────────────────────────────────────────
const core = 'backend/internal/platform/pocketbase/blacklist.go';
must(core, 'func blacklistEnabled(', 'the toggle check is the single server definition');
must(core, 'func requireBlacklistAuth(', 'endpoints refuse when the toggle is off');
must(core, 'blacklist and content filters are disabled on this forum', 'toggle-off refusal message');
must(core, 'cannot blacklist yourself', 'self-block refusal');
must(core, 'administrators and moderators cannot be blacklisted', 'staff immunity');
must(core, 'func dmBlockedByBlacklist(', 'DM blocking consults the toggle');
must(core, 'func notificationMutedByBlacklist(', 'notification muting consults the toggle');
must(core, 'func loadUserFilters(', 'feed filtering consults the toggle');

const run = 'backend/internal/platform/pocketbase/run.go';
for (const route of [
  '"/me/blacklist"',
  '"/me/blacklist/prefs"',
  '"/me/blacklist/{target_type}/{target_id}"',
  '"/me/blacklist/{id}"',
]) {
  must(run, route, 'blacklist routes are registered');
}
must('backend/internal/platform/pocketbase/dms.go', 'dmBlockedByBlacklist(', 'DM create/send is checked');
must('backend/internal/platform/pocketbase/post_notifications.go', 'notificationMutedByBlacklist(', 'notification dispatch is filtered');
must('backend/internal/platform/pocketbase/forum_topics.go', 'loadUserFilters(', 'topic feeds are filtered server-side');
must('backend/internal/platform/pocketbase/notifications.go', 'loadUserFilters(', 'unread counting excludes hidden content');
must('backend/internal/migrations/1800600000_blacklist.go', 'user_blocks', 'migration creates the collection');
must('backend/internal/migrations/1800600000_blacklist.go', 'enable_blacklist', 'migration adds the forum toggle');
must('backend/internal/platform/pocketbase/global_settings.go', 'enableBlacklist', 'toggle is in the settings snapshot');
must('backend/internal/platform/pocketbase/global_settings.go', 'record.Set("enable_blacklist"', 'toggle is writable from admin settings');

// ── 2. Client state is toggle-gated ──────────────────────────────────────
const provider = 'src/contexts/BlacklistProvider.jsx';
must(provider, 'settings?.enableBlacklist === true', 'client state activates only with the toggle on');
must(provider, 'isUserBlocked', 'blocked predicate exists');
must('src/main.jsx', 'BlacklistProvider', 'provider is mounted');
must('src/api/blacklist.js', '/api/aerun/me/blacklist', 'api module targets the endpoints');

// ── 3. UI entry points exist only with the toggle on ─────────────────────
must('src/components/layout/Navbar.jsx', "settings?.enableBlacklist === true", 'navbar link is toggle-gated');
must('src/components/layout/Navbar.jsx', 'to="/blacklist"', 'navbar link targets the management page');
must('src/App.jsx', 'path="/blacklist"', 'management route exists');
must('src/pages/BlacklistPage.jsx', 'blacklist.disabled_note', 'page refuses content when the toggle is off');
must('src/pages/AdminPage.jsx', 'enableBlacklist', 'admin settings expose the toggle');
must('src/pages/AdminPage.jsx', "t('admin.settings.enable_blacklist')", 'admin toggle is labelled from the dictionary');

// ── 4. Profile menu placement ────────────────────────────────────────────
const profile = 'src/components/profile/preview/ProfileHeaderActions.jsx';
must(profile, 'data-profile-blacklist', 'blacklist action is in the ellipsis menu');
must(profile, 'blacklist?.enabled', 'profile item is toggle-gated');
must(profile, 'blacklist.staff_immune', 'staff targets explain the immunity');
mustNot(profile, 'blacklist.block_btn\')}\n          </button>\n        )}\n      {showEditBtn', 'no second labelled button in the header');

// ── 5. Post collapse: OP never collapses ─────────────────────────────────
const card = 'src/components/topic/TopicPostCard.jsx';
must(card, 'const collapseBlocked = authorBlocked && !isOpeningPost', 'opening post is excluded from collapse');
must(card, 'data-blacklist-collapsed', 'collapsed stub keeps the article seat');
must(card, 'data-blacklist-op-badge', 'opening post gets the informational badge');
must(card, 'blacklist?.enabled', 'collapse is toggle-gated');

// ── 6. Quote collapse + hide actions ─────────────────────────────────────
must('src/components/common/BBCode.jsx', 'BlacklistQuote', 'quotes of blocked authors collapse');
must('src/components/common/BBCode.jsx', 'blacklist.isNameBlocked(authorName)', 'quote match is by author name');
must('src/components/common/TopicRow.jsx', 'data-blacklist-hide-topic', 'topic row hide action');
must('src/components/common/TopicRow.jsx', 'data-blacklist-hidden-topic', 'hidden topic stub row');
must('src/components/topic/TopicHeader.jsx', 'data-blacklist-hide-topic', 'topic page hide action');
must('src/pages/CategoryPage.jsx', 'data-blacklist-hide-category', 'category page hide action');
must('src/pages/MainPage.jsx', 'data-blacklist-hidden-categories', 'index hidden-categories line');
must('src/pages/MainPage.jsx', 'blacklist.isCategoryHidden', 'index filters hidden categories');

if (failures.length > 0) {
  console.error(`blacklist gate: ${failures.length} failure(s)`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('OK  blacklist: toggle gating, OP badge, menu placement and server contract pinned');
