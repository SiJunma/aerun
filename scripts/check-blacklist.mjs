// Blacklist & content filters gate (CONCEPT_Blacklist.md).
//
// Invariants pinned statically:
//  1. Toggle gating: every UI entry point (profile menu item,
//     management sections, hide actions, post/quote collapse) is
//     behind the enable_blacklist forum toggle, and every server
//     endpoint/filter consults blacklistEnabled / requireBlacklistAuth.
//     Toggle off must mean: no button, no page, no collapse, no DM or
//     notification blocking, endpoints refuse — and user data is kept.
//  2. The opening post is NEVER collapsed: the collapse condition in
//     TopicPostCard excludes the first/pinned post, which gets an
//     informational badge instead.
//  3. Management placement: filters are managed only in profile
//     Display (multi-select pickers + grouped category switches);
//     forum pages carry no hide/show buttons at all.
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
mustNot('src/components/layout/Navbar.jsx', 'to="/blacklist"', 'no standalone blacklist page link');
must('src/App.jsx', 'path="/blacklist"', 'old route stays as a redirect');
must('src/App.jsx', 'Navigate to="/profile/me?mode=edit&tab=blacklist"', 'old route redirects into profile Display');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', "settings?.enableBlacklist === true", 'filter sections render only with the toggle on');
must('src/components/profile/dashboard/ProfileDashboardLayout.jsx', 'ProfileDisplayFiltersCard', 'filter sections live in the Display tab');
mustNot('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'role="tab"', 'no second level of tabs in Display');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'profile-dirty-badge', 'filter settings carry the unsaved marker');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'ui-radio__input', 'hidden-topics mode is a radio group, not switches');
mustNot('src/components/topic/TopicHeader.jsx', 'data-blacklist-hide-topic', 'no hide-topic button inside the topic');
mustNot('src/pages/MainPage.jsx', 'data-blacklist-hide-category', 'no hide button in the category description on the index');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'UserMultiSelect', 'users are picked with the multi-select');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'TopicMultiSelect', 'topics are picked with the multi-select');
must('src/components/common/TopicMultiSelect.jsx', "in: 'title'", 'topic picker searches titles');
must('src/components/common/TopicMultiSelect.jsx', 'prefixQuery', 'topic picker searches by word prefix, not whole words');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'blacklist-category-group', 'categories render as the full grouped list');
must('src/components/profile/dashboard/tabs/ProfileDisplayFiltersCard.jsx', 'setGroupVisible', 'a whole group toggles at once');
mustNot('src/components/layout/Navbar.jsx', 'nav.display', 'no Display item in the navbar menu');
must('src/pages/AdminPage.jsx', 'enableBlacklist', 'admin settings expose the toggle');
must('src/pages/AdminPage.jsx', "t('admin.settings.enable_blacklist')", 'admin toggle is labelled from the dictionary');

// ── 4. No filter buttons on forum pages ──────────────────────────────────
const profile = 'src/components/profile/preview/ProfileHeaderActions.jsx';
mustNot(profile, 'data-profile-blacklist', 'no blacklist action in the profile header menu');

// ── 5. Post collapse: OP never collapses ─────────────────────────────────
const card = 'src/components/topic/TopicPostCard.jsx';
must(card, 'const collapseBlocked = authorBlocked && !isOpeningPost', 'opening post is excluded from collapse');
must(card, 'data-blacklist-collapsed', 'collapsed stub keeps the article seat');
must(card, 'data-blacklist-op-badge', 'opening post gets the informational badge');
must(card, 'blacklist?.enabled', 'collapse is toggle-gated');

// ── 6. Quote collapse + hide actions ─────────────────────────────────────
must('src/components/common/BBCode.jsx', 'BlacklistQuote', 'quotes of blocked authors collapse');
must('src/components/common/BBCode.jsx', 'blacklist.isNameBlocked(authorName)', 'quote match is by author name');
mustNot('src/components/common/TopicRow.jsx', 'data-blacklist-hide-topic', 'no hide button on topic rows');
mustNot('src/components/common/TopicRow.jsx', 'data-blacklist-unhide-topic', 'no unhide button on topic rows');
must('src/components/common/TopicRow.jsx', 'data-blacklist-hidden-topic', 'hidden topic stub row');
mustNot('src/pages/CategoryPage.jsx', 'data-blacklist-hide-category', 'no hide button on the category page');
mustNot('src/pages/MainPage.jsx', 'data-blacklist-hidden-categories', 'no hidden-categories reveal line on the index');
must('src/pages/TopicPage.jsx', 'HiddenFilterBanner kind="topic"', 'hidden topic page carries the yellow plate');
must('src/pages/CategoryPage.jsx', 'HiddenFilterBanner kind="category"', 'hidden category page carries the yellow plate');
must('src/components/common/HiddenFilterBanner.jsx', 'ui-notice--warning', 'the plate is the warning notice');
must('src/components/common/HiddenFilterBanner.jsx', 'blacklist.show_back_btn', 'the plate can show it again');
must('src/components/common/HiddenFilterBanner.jsx', "tab=${kind === 'topic' ? 'hidden-topics' : 'hidden-categories'}", 'the plate links to the matching Display tab');
must('src/config/profileNavigation.js', "id: 'profileDisplay'", 'Display is a sidebar category with its own tabs');
must('src/config/profileNavigation.js', "requiresFeature: 'blacklist'", 'filter tabs follow the forum toggle');
must('src/pages/MainPage.jsx', 'blacklist.isCategoryHidden', 'index filters hidden categories');

if (failures.length > 0) {
  console.error(`blacklist gate: ${failures.length} failure(s)`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('OK  blacklist: toggle gating, Display sections, OP badge, menu placement and server contract pinned');

// Execute the real JSON command through sendApi, intercept only the network.
const { default: assert } = await import('node:assert/strict');
const { createServer } = await import('vite');
const server = await createServer({
  configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const original = globalThis.fetch;
try {
  const samples = JSON.parse(read('backend/internal/platform/pocketbase/testdata/contracts/blacklist-add.json'));
  const { addToBlacklist } = await server.ssrLoadModule('/src/api/blacklist.js');
  const keys = new Set();
  for (const sample of Object.values(samples)) {
    const { body, status, item } = sample;
    assert.equal(body.target_type, 'user');
    const reply = item ? { item: { ...item, id: 'block', created: 'date' }, request_id: 'add' } : { message: 'denied' };
    globalThis.fetch = async (url, options) => {
      assert.equal(new URL(url).pathname, '/api/aerun/me/blacklist');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), body);
      const key = options.headers['Idempotency-Key'];
      assert.match(key, /^idem_/);
      assert.ok(!keys.has(key));
      keys.add(key);
      return Response.json(reply, { status: status ?? (sample === samples.add ? 201 : 200) });
    };
    const send = () => addToBlacklist({ targetType: 'user', targetId: body.target_id, reason: body.reason || undefined });
    if (status) await assert.rejects(send(), { status });
    else assert.deepEqual(await send(), reply);
  }
  assert.equal(keys.size, Object.keys(samples).length);
} finally {
  globalThis.fetch = original;
  await server.close();
}
