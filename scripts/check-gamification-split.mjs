// Gamification split contract: economy, rewards (awards) and
// inventory (items) are separate systems (separate toggles, admin
// sections and profile surfaces),
// the shop is a sub-setting of the economy, the rules engine is
// shared, and one permission pair (manage + grant) covers the group
// with no view-only journal key.
//
// Executed against the REAL navigation configs (imported, not
// paraphrased) plus static checks over the surfaces that gate on the
// two toggles — the failure mode this pins is a surface quietly
// following the wrong system's switch after the split.
//
// Run: node scripts/check-gamification-split.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_NAV_GROUPS,
  filterNavByPermissions,
  resolveLegacyEconomyTab,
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

// --- The deleted permission and sub-switches stay deleted in src/ ---
const walkSrc = (dir, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkSrc(full, out);
    else if (/\.(js|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
};
for (const file of walkSrc(join(root, 'src'))) {
  const source = readFileSync(file, 'utf8');
  const rel = file.slice(root.length + 1);
  must(!source.includes('view_economy_logs') && !source.includes('VIEW_ECONOMY_LOGS'),
    `${rel} still references the deleted view_economy_logs permission`);
  must(!source.includes('enable_inventory') && !source.includes('enable_awards'),
    `${rel} still references the deleted enable_inventory/enable_awards sub-switches`);
}
must(!('VIEW_ECONOMY_LOGS' in PERMISSIONS), 'PERMISSIONS must not carry VIEW_ECONOMY_LOGS');

// --- Admin navigation: one Gamification group, six sections ---------
const group = ADMIN_NAV_GROUPS.find((g) => g.id === 'gamificationGroup');
must(Boolean(group), 'admin nav must have the gamificationGroup');
must(group?.title === 'admin.gamification.nav_group',
  'gamification group title must be admin.gamification.nav_group');
must(translations.en.admin.gamification.nav_group === 'Gamification',
  'EN gamification group label must be "Gamification"');
must(translations.ru.admin.gamification.nav_group === 'Геймификация',
  'RU gamification group label must be «Геймификация»');
const sections = group?.children || [];
must(sections.map((s) => s.path).join() ===
  'gamification-economy,gamification-shop,gamification-rules,gamification-rewards,gamification-inventory,gamification-achievements',
  `gamification sections must be economy/shop/rules/rewards/inventory/achievements, got ${sections.map((s) => s.path).join()}`);
const byPath = Object.fromEntries(sections.map((s) => [s.path, s]));
must(byPath['gamification-economy']?.children?.map((c) => c.sub).join() === 'currency,requests,ledger',
  'economy section children must be currency,requests,ledger');
must(!byPath['gamification-shop']?.children?.length && !byPath['gamification-rules']?.children?.length
  && !byPath['gamification-rewards']?.children?.length
  && !byPath['gamification-inventory']?.children?.length
  && !byPath['gamification-achievements']?.children?.length,
  'shop, rules, rewards, inventory and achievements sections carry no third level');
const sameSet = (a, b) => [...(a || [])].sort().join() === [...b].sort().join();
must(sameSet(byPath['gamification-economy']?.anyOf, [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT]),
  'economy section must open to manage OR grant');
const ledgerChild = byPath['gamification-economy']?.children?.find((c) => c.sub === 'ledger');
must(sameSet(ledgerChild?.anyOf, [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT]),
  'journal child must open to manage OR grant (no view-only key)');
const currencyChild = byPath['gamification-economy']?.children?.find((c) => c.sub === 'currency');
must(sameSet(currencyChild?.anyOf, [PERMISSIONS.MANAGE_ECONOMY]),
  'currency child must be manage-only');
for (const path of ['gamification-shop', 'gamification-rules', 'gamification-rewards', 'gamification-inventory']) {
  must(sameSet(byPath[path]?.anyOf, [PERMISSIONS.MANAGE_ECONOMY]),
    `${path} must be manage-only`);
}
must(sameSet(byPath['gamification-achievements']?.anyOf,
  [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT]),
  'achievements section must open to manage OR grant (manual unlock/revoke)');
// Grant-only filtering, executed: economy section with requests+ledger.
const grantOnly = filterNavByPermissions(ADMIN_NAV_GROUPS, (p) => p === PERMISSIONS.ECONOMY_GRANT);
const grantEconomy = grantOnly.flatMap((g) => g.children).find((i) => i.path === 'gamification-economy');
must(grantEconomy?.children?.map((c) => c.sub).join() === 'requests,ledger',
  'grant-only viewer must see economy with only requests+ledger');

// --- Legacy bookmarks: all seven old subs, both shapes --------------
const LEGACY = {
  currency: ['gamification-economy', 'currency'],
  requests: ['gamification-economy', 'requests'],
  ledger: ['gamification-economy', 'ledger'],
  shop: ['gamification-shop', null],
  rules: ['gamification-rules', null],
  awards: ['gamification-rewards', null],
  items: ['gamification-inventory', null],
};
for (const [legacySub, [tab, sub]] of Object.entries(LEGACY)) {
  for (const [oldTab, oldSub] of [['economy', legacySub], [`economy-${legacySub}`, null]]) {
    const resolved = resolveLegacyEconomyTab(ADMIN_NAV_GROUPS, oldTab, oldSub);
    must(resolved?.tab === tab && resolved?.sub === sub,
      `legacy ?tab=${oldTab}${oldSub ? `&sub=${oldSub}` : ''} must resolve to ${tab}/${sub}`);
  }
}

// --- Section components: split files, toggle homes ------------------
must(!existsSync(join(root, 'src/components/admin/EconomyTab.jsx')),
  'EconomyTab.jsx must be gone (split into gamification sections)');
for (const file of ['EconomySection.jsx', 'ShopSection.jsx', 'RulesSection.jsx', 'RewardsSection.jsx', 'InventorySection.jsx', 'AchievementsSection.jsx', 'shared.jsx']) {
  must(existsSync(join(root, 'src/components/admin/gamification', file)),
    `gamification/${file} must exist`);
}
const economySection = read('src/components/admin/gamification/EconomySection.jsx');
const rewardsSection = read('src/components/admin/gamification/RewardsSection.jsx');
const shopSection = read('src/components/admin/gamification/ShopSection.jsx');
const rulesSection = read('src/components/admin/gamification/RulesSection.jsx');
// Master toggles live ONLY in forum Settings -> Features (owner,
// 2026-12-27): sub-tabs carry no repeated toggle card; a switched-off
// system is an info icon beside the tab title instead.
for (const [name, src] of [['economy', economySection], ['rewards', rewardsSection],
  ['inventory', read('src/components/admin/gamification/InventorySection.jsx')],
  ['achievements', read('src/components/admin/gamification/AchievementsSection.jsx')]]) {
  must(!src.includes('SystemToggleCard'),
    `${name} section must not repeat the master toggle card`);
  must(src.includes('titleInfo') && src.includes('_disabled_tooltip'),
    `${name} section must mark a switched-off system by the title info icon`);
}
must(rulesSection.includes('enable_automation'),
  'automation switch must live in the Rules section');
must(shopSection.includes('desc_shop'),
  'shop section description must state that the shop requires the economy');
const adminPage = read('src/pages/AdminPage.jsx');
must(adminPage.includes('economy-system-switch') && adminPage.includes('rewards-system-switch')
  && adminPage.includes('inventory-system-switch')
  && adminPage.includes('achievements-system-switch'),
  'forum Settings -> Features carries one toggle per gamification system');
must(adminPage.includes('tab=gamification-economy') && adminPage.includes('tab=gamification-rewards')
  && adminPage.includes('tab=gamification-inventory'),
  'advanced settings must link to the gamification sections');
const featureKeys = adminPage.match(/FEATURE_SETTINGS_KEYS = \[([\s\S]*?)\]/)?.[1] || '';
must(featureKeys.includes('enableEconomy') && featureKeys.includes('enableRewards')
  && featureKeys.includes('enableInventory')
  && featureKeys.includes('enableAchievements'),
  'feature-settings save writes the gamification toggles it renders');

// --- Profile navigation: inventory is its own system ----------------
const ownerItems = OWNER_PROFILE_NAV_GROUPS.flatMap((g) => g.children);
must(ownerItems.find((i) => i.id === 'inventory')?.requiresFeature === 'inventory',
  'profile inventory tab must require the inventory feature');
must(ownerItems.find((i) => i.id === 'balance')?.requiresFeature === 'economy',
  'profile balance tab must require the economy feature');
const inventoryOnlyPaths = collectProfileTabPaths(filterProfileNav(
  OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: false, enableRewards: false, enableInventory: true }));
must(inventoryOnlyPaths.includes('inventory') && !inventoryOnlyPaths.includes('balance'),
  'inventory on + economy/rewards off: inventory tab shows, balance hides');
const rewardsOnlyPaths = collectProfileTabPaths(filterProfileNav(
  OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: false, enableRewards: true, enableInventory: false }));
must(!rewardsOnlyPaths.includes('inventory'),
  'rewards on + inventory off: inventory tab hides');

// --- Surfaces gate on their own system ------------------------------
for (const rel of [
  'src/components/profile/dashboard/tabs/ProfileInventoryCard.jsx',
  'src/components/profile/preview/ProfileEquippedCard.jsx',
]) {
  const source = read(rel);
  must(source.includes('enableInventory'), `${rel} must gate on enableInventory`);
  must(!source.includes('enableEconomy') && !source.includes('enableRewards'),
    `${rel} must not gate on enableEconomy/enableRewards`);
}
{
  const source = read('src/components/profile/preview/ProfileAwardsCard.jsx');
  must(source.includes('enableRewards'), 'ProfileAwardsCard must gate on enableRewards');
  must(!source.includes('enableEconomy') && !source.includes('enableInventory'),
    'ProfileAwardsCard must not gate on enableEconomy/enableInventory');
}
for (const rel of [
  'src/components/profile/preview/ProfileHeaderActions.jsx',
  'src/components/topic/TopicPostCard.jsx',
]) {
  const source = read(rel);
  const awardDoor = source.match(/const canGrantAward =[\s\S]*?;/)?.[0] || '';
  must(awardDoor.includes('enableRewards') && !awardDoor.includes('enableEconomy'),
    `${rel}: award grant door must follow rewards independently of the economy`);
  const currencyDoor = source.match(/const canGrantCurrency =[\s\S]*?;/)?.[0] || '';
  must(currencyDoor.includes('enableEconomy'),
    `${rel}: currency grant door must follow the economy`);
}
must(read('src/components/profile/dashboard/tabs/ProfileEconomyCard.jsx').includes('enableEconomy'),
  'profile economy card must gate on enableEconomy');
must(read('src/components/profile/preview/ProfileStatsCard.jsx').includes('settings?.enableEconomy'),
  'profile stats balance must gate on enableEconomy');
const shopPage = read('src/pages/ShopPage.jsx');
must(shopPage.includes('enableEconomy') && shopPage.includes('enable_shop'),
  'shop page must close when the economy or the shop sub-switch is off');
must(read('src/pages/ProfilePage.jsx').includes('enableRewards: Boolean(settings?.enableRewards)'),
  'ProfilePage must pass enableRewards into the nav context');
must(read('src/pages/ProfilePage.jsx').includes('enableInventory: Boolean(settings?.enableInventory)'),
  'ProfilePage must pass enableInventory into the nav context');

// --- Settings plumbing: the toggles survive every projection --------
must(read('src/api/admin.js').includes('enableRewards: false'),
  'DEFAULT_GLOBAL_SETTINGS must carry enableRewards');
must(read('src/api/admin.js').includes('enableInventory: false'),
  'DEFAULT_GLOBAL_SETTINGS must carry enableInventory');
must(adminPage.includes('enableRewards: data.enableRewards'),
  'AdminPage settings state must map enableRewards from the snapshot');
must(adminPage.includes('enableInventory: data.enableInventory'),
  'AdminPage settings state must map enableInventory from the snapshot');
must(read('src/features/sandbox/stories/blocks.jsx').includes('enableRewards: true'),
  'sandbox economy story must enable rewards');
must(read('src/features/sandbox/stories/blocks.jsx').includes('enableInventory: true'),
  'sandbox economy story must enable the inventory');

if (failures.length > 0) {
  console.error(`gamification split contract (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log('OK  gamification split: separate toggles/sections/surfaces, one permission pair, legacy bookmarks resolve');
