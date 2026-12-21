// Top page gate (PLAN_TOP_PAGE.md).
//
// Invariants pinned statically:
//  1. The page switch gates everything: footer link, endpoint 404.
//  2. The configurator is narrowing: unknown/duplicate ids are refused
//     on write, and a top whose system is off never renders.
//  3. Hidden topics count in aggregate only — the tops backend never
//     selects a topic title.
//  4. The general forum timezone lives in the main admin settings, not
//     in the economy section; backups keep their own timezone.
//  5. Names wrap, never truncate (no ellipsis in tops.css).
//
// Run: node scripts/check-top-page.mjs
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
const tops = 'backend/internal/platform/pocketbase/tops.go';
must(tops, 'func topsHandler(', 'public endpoint exists');
must(tops, 'if !forum.EnableTopPage', 'disabled page refuses');
must(tops, 'func validateTopPageConfig(', 'configurator write validation');
must(tops, 'unknown top id', 'unknown ids refused (narrowing)');
must(tops, 'func topSystemEnabled(', 'system gates');
must(tops, 'CanViewBalance', 'money tops respect balance visibility');
must(tops, 'func effectiveStreak(', 'effective streak from last_active_day');
mustNot(tops, 't.title', 'hidden topic titles never selected');
must('backend/internal/platform/pocketbase/run.go', 'group.GET("/tops", topsHandler)', 'route registered');
must('backend/internal/migrations/1801000000_top_page.go', 'enable_top_page', 'migration adds the switch');
must('backend/internal/migrations/1801000000_top_page.go', 'top_page_config', 'migration adds the config');
must('backend/internal/platform/pocketbase/global_settings.go', '"enableTopPage"', 'switch in the settings snapshot');
must('backend/internal/platform/pocketbase/global_settings.go', '"forumTimezone"', 'timezone in the settings snapshot');

// ── 2. Core streak + timezone consumers ──────────────────────────────────
must('backend/internal/platform/pocketbase/presence.go', 'recordVisitDay(e.App, e.Auth.Id)', 'heartbeat advances the core streak');
must('backend/internal/platform/pocketbase/admin_analytics.go', 'forumLocation()', 'analytics bounds use the forum timezone');
must('backend/internal/platform/pocketbase/visits_retention.go', 'forumLocation()', 'daily visits summary uses the forum timezone');
mustNot('src/components/admin/gamification/EconomySection.jsx', 'eco-timezone', 'timezone UI left the economy section');
mustNot('src/components/admin/gamification/shared.jsx', 'forum_timezone', 'economy form no longer carries the timezone');
must('src/pages/AdminPage.jsx', "id=\"forum-timezone\"", 'timezone select in the main settings');
must('backend/internal/platform/pocketbase/backups_scheduler.go', 'loadAutoBackupLocation', 'backups keep their own timezone');

// ── 3. Client surface ────────────────────────────────────────────────────
must('src/App.jsx', 'path="/tops"', 'page route exists');
must('src/components/layout/ForumStats.jsx', 'settings?.enableTopPage', 'footer link is switch-gated');
must('src/components/layout/ForumStats.jsx', 'to="/tops"', 'footer link targets the page');
must('src/pages/TopsPage.jsx', 'data-top={block.id}', 'custom-design hook per block');
must('src/pages/TopsPage.jsx', 'tops-anchors', 'anchor strip rendered');
must('src/components/admin/TopPageSettings.jsx', 'TOP_CATALOG', 'configurator renders the catalog');
must('src/config/adminNavigation.js', "sub: 'tops'", 'admin subtab registered');
mustNot('src/styles/tops.css', 'text-overflow: ellipsis', 'names wrap, never truncate');
must('src/styles/tops.css', 'overflow-wrap: anywhere', 'long names wrap');
must('src/styles/tops.css', 'scroll-margin-top', 'anchors clear the sticky header');

if (failures.length > 0) {
  console.error(`check-top-page: ${failures.length} failure(s)`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('check-top-page: OK');
