// Achievements contract: a separate gamification system with its own
// toggle (enableAchievements), admin section and profile surfaces,
// working while the economy and rewards are off. The badge is the
// native reward; item/award/currency payloads are optional legs.
// No automatic retroactive grant — the profile check button claims
// what is already earned, idempotently.
//
// Executed against the REAL navigation configs (imported, not
// paraphrased) plus static checks over the API client and surfaces —
// the failure modes this pins are a surface quietly following another
// system's switch, the grant form opening to the wrong right, and a
// condition type shipping without its label or target field.
//
// Run: node scripts/check-achievements.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_NAV_GROUPS,
  filterNavByPermissions,
} from '../src/config/adminNavigation.js';
import {
  OWNER_PROFILE_NAV_GROUPS,
  filterProfileNav,
  collectProfileTabPaths,
} from '../src/config/profileNavigation.js';
import { PERMISSIONS } from '../src/constants/permissions.js';
import { translations } from '../src/i18n/dictionary.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const failures = [];
const must = (cond, message) => { if (!cond) failures.push(message); };

// --- Admin navigation: gamification section, manage OR grant --------
const group = ADMIN_NAV_GROUPS.find((g) => g.id === 'gamificationGroup');
const section = group?.children.find((s) => s.path === 'gamification-achievements');
must(Boolean(section), 'gamification group must carry the achievements section');
must(section?.title === 'admin.gamification.section_achievements',
  'achievements section title must be admin.gamification.section_achievements');
must(translations.ru.admin.gamification.section_achievements === 'Достижения',
  'RU achievements section label must be «Достижения»');
const sameSet = (a, b) => [...(a || [])].sort().join() === [...b].sort().join();
must(sameSet(section?.anyOf, [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT]),
  'achievements section must open to manage OR grant (manual unlock is the grant right)');
must(!section?.children?.length, 'achievements section carries no third level');
const grantOnlyPaths = filterNavByPermissions(
  ADMIN_NAV_GROUPS, (p) => p === PERMISSIONS.ECONOMY_GRANT)
  .flatMap((g) => g.children).map((i) => i.path);
must(grantOnlyPaths.includes('gamification-achievements'),
  'grant-only viewer must reach the achievements section for manual unlock/revoke');
must(!grantOnlyPaths.includes('gamification-rewards')
  && !grantOnlyPaths.includes('gamification-inventory')
  && !grantOnlyPaths.includes('gamification-shop')
  && !grantOnlyPaths.includes('gamification-rules'),
  'grant-only viewer must not see shop/rules/rewards/inventory sections');

// --- Profile navigation: own feature flag, independent matrix --------
const ownerItems = OWNER_PROFILE_NAV_GROUPS.flatMap((g) => g.children);
must(ownerItems.find((i) => i.id === 'achievements')?.requiresFeature === 'achievements',
  'profile achievements tab must require the achievements feature');
const pathsWith = (ctx) => collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, ctx));
must(pathsWith({ enableAchievements: true, enableEconomy: false, enableRewards: false })
  .includes('achievements'),
  'achievements on + economy/rewards off: achievements tab shows');
must(!pathsWith({ enableAchievements: false, enableEconomy: true, enableRewards: true })
  .includes('achievements'),
  'achievements off + economy/rewards on: achievements tab hides');

// --- API client: contract endpoints, idempotency on mutations --------
const api = read('src/api/achievements.js');
for (const endpoint of [
  '/api/aerun/me/achievements',
  '/api/aerun/me/achievements/check',
  '/api/aerun/users/${userId}/achievements',
  '/api/aerun/admin/achievements/defs',
  '/api/aerun/admin/achievements/defs/${id}',
  '/api/aerun/admin/achievements/categories',
  '/api/aerun/admin/achievements/categories/${id}',
  '/api/aerun/admin/achievements/defs/${id}/holders',
  '/api/aerun/achievements/${id}/holders',
  '/api/aerun/admin/achievements/grant',
  '/api/aerun/admin/achievements/revoke',
]) {
  must(api.includes(endpoint), `achievements api must call ${endpoint}`);
}
must((api.match(/withKey\(/g) || []).length >= 10,
  'every achievements mutation must carry an idempotency key (withKey)');

// --- Admin section: toggle home, conditions, modes, grant gating -----
must(existsSync(join(root, 'src/components/admin/gamification/AchievementsSection.jsx')),
  'gamification/AchievementsSection.jsx must exist');
const adminSection = read('src/components/admin/gamification/AchievementsSection.jsx');
const achievementForm = read('src/components/admin/gamification/achievementForm.js');
must(adminSection.includes("useSystemToggle('enableAchievements')"),
  'achievements toggle must live in the Achievements section header');
const CONDITIONS = [
  'registered', 'posts', 'game_posts', 'topics', 'account_age_days',
  'streak_days', 'post_in_topic', 'post_in_category', 'reputation',
  'currency_earned', 'first_purchase', 'registered_between', 'visited_between',
];
for (const type of CONDITIONS) {
  must(achievementForm.includes(`'${type}'`),
    `admin section must offer the ${type} condition`);
  must(Boolean(translations.en.admin.achievements[`condition_${type}`])
    && Boolean(translations.ru.admin.achievements[`condition_${type}`]),
    `condition_${type} label must exist in EN and RU`);
}
must(achievementForm.includes("TARGET_CONDITIONS = ['post_in_topic', 'post_in_category']"),
  'target field must exist exactly for post_in_topic/post_in_category');
must(achievementForm.includes("mode: 'single'"),
  'admin form must carry the single mode');
must(adminSection.includes("f.mode === 'levels'") && adminSection.includes('level_add'),
  'admin form must switch to dynamic level rows in levels mode');
for (const field of [
  'payload_item_def_id', 'payload_award_def_id', 'payload_currency',
  'condition_type', 'condition_target', 'category_id', 'secret',
  'enabled', 'sort_order', 'levels', 'short_text',
]) {
  must(achievementForm.includes(field), `def payload must carry ${field}`);
}
// Admin parity with awards (owner, 2026-12-31): card toggle, holders,
// delete, no mass grant, no dead color field, draft autosave.
must(adminSection.includes('toggleAchievementDef'),
  'admin list must toggle enabled sparsely from the card');
must(adminSection.includes('fetchAchievementHolders')
  && adminSection.includes('deleteAchievementDef'),
  'admin list must carry holders and delete');
must(adminSection.includes('TopicMultiSelect'),
  'post_in_topic target must be picked by title search, not a raw id');
must(!achievementForm.includes('color:'),
  'dead color field must not be sent by the form');
must(adminSection.includes('aerun.achievementDraft.'),
  'admin form must autosave drafts like awards');
must(adminSection.includes('canManage') && adminSection.includes('canGrant'),
  'admin section must split configuration (manage) from grant/revoke (grant)');
must(!adminSection.includes('react-bootstrap') && !adminSection.includes('style={{'),
  'admin section must not use Bootstrap or inline styles');
const adminPage = read('src/pages/AdminPage.jsx');
must(adminPage.includes("activeTab === 'gamification-achievements'"),
  'AdminPage must render the achievements section');
must(adminPage.includes('enableAchievements: data.enableAchievements'),
  'AdminPage settings state must map enableAchievements from the snapshot');
const featureKeys = adminPage.match(/FEATURE_SETTINGS_KEYS = \[([\s\S]*?)\]/)?.[1] || '';
must(featureKeys.includes('enableAchievements'),
  'feature-settings save writes the achievements toggle it renders');

// --- Profile surfaces gate on enableAchievements only -----------------
for (const rel of [
  'src/components/profile/dashboard/tabs/ProfileAchievementsCard.jsx',
  'src/components/profile/preview/ProfileAchievementBadgesCard.jsx',
]) {
  const source = read(rel);
  must(source.includes('enableAchievements'), `${rel} must gate on enableAchievements`);
  must(!source.includes('enableEconomy') && !source.includes('enableRewards'),
    `${rel} must not gate on enableEconomy/enableRewards`);
  must(!source.includes('react-bootstrap') && !source.includes('style={{'),
    `${rel} must not use Bootstrap or inline styles`);
}
const ownCard = read('src/components/profile/dashboard/tabs/ProfileAchievementsCard.jsx');
must(ownCard.includes('checkMyAchievements') && ownCard.includes('achievements.check_btn'),
  'own profile card must carry the check-conditions button');
must(ownCard.includes('progress_target') && ownCard.includes('current_level'),
  'own profile card must show progress to the next threshold and the level');
// Owner inner tabs (2026-12-31): «Мои достижения» earned, «Каталог»
// not-yet-earned goals with the check button; secret locked badges
// never reach the client, so the catalog cannot leak them.
must(ownCard.includes("id: 'mine'") && ownCard.includes("id: 'catalog'"),
  'owner surface must carry mine/catalog inner tabs');
must(ownCard.includes('achievements.my_title') && ownCard.includes('achievements.catalog_title'),
  'owner inner tabs must be labelled mine/catalog');
const publicCard = read('src/components/profile/preview/ProfileAchievementBadgesCard.jsx');
must(publicCard.includes('fetchUserAchievements'),
  'public showcase must read the earned-badges endpoint');
must(!publicCard.includes('progress_target') && !publicCard.includes('progress_current')
  && !publicCard.includes('checkMyAchievements'),
  'public showcase must not show progress or the check button');
must(read('src/pages/ProfilePage.jsx')
  .includes('enableAchievements: Boolean(settings?.enableAchievements)'),
  'ProfilePage must pass enableAchievements into the nav context');
must(read('src/components/profile/dashboard/ProfileDashboardLayout.jsx')
  .includes("activeTab === 'achievements'"),
  'dashboard must render the achievements tab');
must(read('src/components/profile/preview/ProfilePreviewLayout.jsx')
  .includes('ProfileAchievementBadgesCard'),
  'public preview must render the achievement badges card');

// --- Settings plumbing: enableAchievements survives every projection --
must(read('src/api/admin.js').includes('enableAchievements: false'),
  'DEFAULT_GLOBAL_SETTINGS must carry enableAchievements');
must(read('src/contexts/AuthProvider.jsx').includes('enableAchievements: false'),
  'AuthProvider initial settings must carry enableAchievements');
must(read('src/features/sandbox/stories/blocks.jsx').includes('enableAchievements: true'),
  'sandbox gamification story must enable achievements');
must(read('src/features/sandbox/fixtures/settings.js').includes('enableAchievements: true'),
  'sandbox open settings fixture must enable achievements');

// --- Wired into npm test ----------------------------------------------
const pkg = JSON.parse(read('package.json'));
must(pkg.scripts['test:achievements'] === 'node scripts/check-achievements.mjs',
  'package.json must define test:achievements');
must(pkg.scripts.test.includes('test:achievements'),
  'npm test must run the achievements gate');

if (failures.length > 0) {
  console.error(`achievements contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  achievements: own toggle/section/surfaces, manage configures, grant unlocks, check button claims');
