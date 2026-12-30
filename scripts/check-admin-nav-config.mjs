// Regression test: the admin navigation must hide what the viewer may not open.
//
// The admin panel used to render a horizontal tab strip, and every tab was
// guarded by its own inline `hasPermission(...)` call. That arrangement fails
// in two ways, and neither of them throws:
//
//   1. The guards were duplicated. The strip decided which tabs to DRAW and
//      the panel below decided which panel to RENDER, from two separate
//      lists of the same permission keys. Adding a section meant editing
//      both, and forgetting one produced a tab that opened an empty page —
//      or a panel nobody could reach.
//   2. A group of tabs has nowhere to hide a section. With six sections
//      side by side there is no grouping, so the ONLY way to keep a
//      forbidden section out of the strip was to not render its tab, and the
//      viewer was left with a strip that could be shorter than the set of
//      sections the page knew about.
//
// The navigation is now ONE declarative tree (`src/config/adminNavigation.js`)
// that both the sidebar and the page read. This script imports that tree and
// EXECUTES it, so the rules under test are the ones the app runs — not a
// paraphrase of them that can drift.
//
// Asserted here:
//   1. every section of the tree names permissions that really exist, so a
//      typo cannot silently hide a section from everybody;
//   2. the permission filter hides the forbidden sections AND the groups
//      left empty by that hiding (an empty group header leaks the existence
//      of a section the viewer may not open);
//   3. the users section stays reachable for EACH of the three rights that
//      open it, and disappears for a viewer holding none of them;
//   4. the section names in the tree are the ones the page renders, so the
//      navigation cannot offer a section the page does not have;
//   5. every label the tree names exists in the dictionary, in BOTH
//      languages, because a missing key renders the raw key path;
//   6. the themeable DOM contract the sidebar promises is really there
//      (`#admin-sidebar`, `data-tab`, `data-group`, the state classes);
//   7. the backend and frontend agree on every tab and permission.
//
// Run: node scripts/check-admin-nav-config.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_NAV_GROUPS,
  canOpenAdmin,
  filterNavByPermissions,
  findGroupForTab,
  collectVisibleTabPaths,
  resolveLegacyEconomyTab,
} from '../src/config/adminNavigation.js';
import { PERMISSIONS } from '../src/constants/permissions.js';
import { translations } from '../src/i18n/dictionary.js';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const sidebarSource = read('../src/components/admin/AdminSidebar.jsx');
const adminPageSource = read('../src/pages/AdminPage.jsx');

const failures = [];
const fail = (message) => failures.push(message);

const TABS = ['settings', 'push', 'designs-defaults', 'designs-custom', 'designs-builtin', 'designs-assets', 'users', 'roles', 'profile-fields', 'categories', 'premoderation', 'smiles', 'visits', 'backups', 'audit', 'gamification-economy', 'gamification-shop', 'gamification-rules', 'gamification-rewards', 'gamification-inventory', 'gamification-achievements'];
const allPaths = collectVisibleTabPaths(ADMIN_NAV_GROUPS);

// -- 1. Every permission named by the tree really exists ---------------------
//
// A key that is not in PERMISSIONS can never be granted, so the section
// would be hidden from EVERY viewer, including the chief admin. Nothing
// reports that: the section simply never appears.

const knownPermissions = new Set(Object.values(PERMISSIONS));
for (const group of ADMIN_NAV_GROUPS) {
  for (const item of group.children) {
    for (const permission of item.anyOf || []) {
      if (!knownPermissions.has(permission)) {
        fail(
          `the "${item.id}" section names the permission "${permission}", which does not exist ` +
          'in src/constants/permissions.js - nobody could ever open it'
        );
      }
    }
  }
}

// The gamification group is six sections (economy / shop / rules /
// rewards / inventory / achievements); only economy carries a third
// level, the rest do not. Legacy economy bookmarks from BOTH earlier shapes
// (?tab=economy&sub=ledger and ?tab=economy-ledger) must resolve to the
// new section AND sub-tab, or old links land on the wrong panel.
for (const group of ADMIN_NAV_GROUPS) {
  for (const item of group.children) {
    for (const child of item.children || []) {
      for (const permission of child.anyOf || []) {
        if (!knownPermissions.has(permission)) {
          fail(
            `the "${child.id}" sub-tab names the permission "${permission}", which does not exist ` +
            'in src/constants/permissions.js - nobody could ever open it'
          );
        }
      }
    }
  }
}
const LEGACY_ECONOMY = {
  currency: { tab: 'gamification-economy', sub: 'currency' },
  requests: { tab: 'gamification-economy', sub: 'requests' },
  ledger: { tab: 'gamification-economy', sub: 'ledger' },
  shop: { tab: 'gamification-shop', sub: null },
  rules: { tab: 'gamification-rules', sub: null },
  awards: { tab: 'gamification-rewards', sub: null },
  items: { tab: 'gamification-inventory', sub: null },
};
for (const [legacySub, target] of Object.entries(LEGACY_ECONOMY)) {
  for (const [tab, sub] of [['economy', legacySub], [`economy-${legacySub}`, null]]) {
    const resolved = resolveLegacyEconomyTab(ADMIN_NAV_GROUPS, tab, sub);
    if (!resolved || resolved.tab !== target.tab || resolved.sub !== target.sub) {
      fail(`legacy ?tab=${tab}${sub ? `&sub=${sub}` : ''} must resolve to ${target.tab}/${target.sub}, got ${JSON.stringify(resolved)}`);
    }
  }
}
if (resolveLegacyEconomyTab(ADMIN_NAV_GROUPS, 'settings', 'providers') !== null) {
  fail('settings keeps its third level - a settings ?sub= must NOT be translated');
}
if (resolveLegacyEconomyTab(ADMIN_NAV_GROUPS, 'economy', 'nope') !== null) {
  fail('an unknown legacy sub must not resolve to a section');
}
if (resolveLegacyEconomyTab(ADMIN_NAV_GROUPS, 'economy-nope', null) !== null) {
  fail('an unknown flattened legacy tab must not resolve to a section');
}
// A grant-only holder sees the economy section (requests + journal) and
// the achievements section (manual unlock/revoke), nothing else of the
// group; the currency child stays hidden.
const grantOnly = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) => permission === PERMISSIONS.ECONOMY_GRANT
);
const grantEconomy = grantOnly.flatMap((g) => g.children).find((i) => i.path === 'gamification-economy');
if (!grantEconomy || grantEconomy.children?.map((c) => c.sub).join() !== 'requests,ledger') {
  fail('a grant-only viewer must see the economy section with only requests+ledger children');
}
if (collectVisibleTabPaths(grantOnly).some((path) => path.startsWith('gamification-')
  && path !== 'gamification-economy' && path !== 'gamification-achievements')) {
  fail('a grant-only viewer must not see shop/rules/rewards sections');
}
if (!collectVisibleTabPaths(grantOnly).includes('gamification-achievements')) {
  fail('a grant-only viewer must see the achievements section (manual unlock/revoke)');
}

// -- 2. The filter hides forbidden sections AND the groups left empty --------

const everything = filterNavByPermissions(ADMIN_NAV_GROUPS, () => true, true);
if (everything.length !== ADMIN_NAV_GROUPS.length) {
  fail('a viewer holding every permission must see every group');
}
if (collectVisibleTabPaths(everything).length !== TABS.length) {
  fail('a viewer holding every permission must see every section');
}

if (filterNavByPermissions(ADMIN_NAV_GROUPS, () => false).length !== 0) {
  fail('a viewer holding no permission must see no group at all');
}

// A group whose every section is hidden must disappear with them: an empty
// group header is a signpost pointing at a section the viewer may not open.
const onlyCategories = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) => permission === PERMISSIONS.MANAGE_CATEGORIES
);
if (onlyCategories.length !== 1 || onlyCategories[0].id !== 'forumContent') {
  fail('a viewer who may only manage categories must see exactly the forum-content group');
}
if (collectVisibleTabPaths(onlyCategories).join() !== 'categories') {
  fail('a viewer who may only manage categories must see exactly the categories section');
}

// A third-level tab is filtered by its own rights, independently of its
// section: a viewer who may manage reactions but not the forum sees the
// smiles section with only the Reactions child, and vice versa.
const onlyReactions = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) => permission === PERMISSIONS.MANAGE_REACTIONS
);
const smilesOnlyReactions = onlyReactions
  .flatMap((g) => g.children)
  .find((item) => item.path === 'smiles');
if (!smilesOnlyReactions || smilesOnlyReactions.children?.map((c) => c.sub).join() !== 'reactions') {
  fail('a viewer who may only manage reactions must see the smiles section with only the Reactions sub-tab');
}
const onlyForum = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) => permission === PERMISSIONS.MANAGE_FORUM
);
const smilesOnlyForum = onlyForum
  .flatMap((g) => g.children)
  .find((item) => item.path === 'smiles');
if (!smilesOnlyForum || smilesOnlyForum.children?.map((c) => c.sub).join() !== 'smiles') {
  fail('a viewer who may only manage the forum must see the smiles section with only the Stickers sub-tab');
}
const settingsOnlyForum = onlyForum
  .flatMap((g) => g.children)
  .find((item) => item.path === 'settings');
if (!settingsOnlyForum || settingsOnlyForum.children?.length !== 8) {
  fail('a viewer who may manage the forum must see all eight Settings sub-tabs');
}

// -- 3. The users section keeps its three rights, one at a time --------------
//
// Each user action independently opens the section.
for (const permission of [
  PERMISSIONS.APPROVE_USERS,
  PERMISSIONS.BAN_USERS,
  PERMISSIONS.CHANGE_ROLES,
  PERMISSIONS.DELETE_USERS,
]) {
  const visible = filterNavByPermissions(ADMIN_NAV_GROUPS, (p) => p === permission);
  if (!collectVisibleTabPaths(visible).includes('users')) {
    fail(`holding only "${permission}" must still open the users section`);
  }
}

const withoutUserRights = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) =>
    permission !== PERMISSIONS.APPROVE_USERS &&
    permission !== PERMISSIONS.BAN_USERS &&
    permission !== PERMISSIONS.CHANGE_ROLES &&
    permission !== PERMISSIONS.DELETE_USERS
);
if (collectVisibleTabPaths(withoutUserRights).includes('users')) {
  fail('a viewer holding none of the four user rights must not see the users section');
}

// -- 4. The tree and the page agree on the sections -------------------------
//
// The navigation is only worth anything if every section it offers is a
// section the page can actually open. A name in the tree that the page does
// not render is a link to an empty page.

for (const path of TABS) {
  if (!allPaths.includes(path)) {
    fail(`the section "${path}" is missing from the navigation tree`);
  }
}
for (const path of allPaths) {
  if (!TABS.includes(path)) {
    fail(`the navigation tree offers "${path}", which the page does not render`);
  }
  if (!adminPageSource.includes(`activeTab === '${path}'`)) {
    fail(`the page does not render the section "${path}" the navigation offers`);
  }
}

// The group a section belongs to must be findable, or the sidebar cannot
// expand the group that holds the open section.
for (const path of TABS) {
  if (!findGroupForTab(ADMIN_NAV_GROUPS, path)) {
    fail(`the section "${path}" belongs to no group`);
  }
}
if (findGroupForTab(ADMIN_NAV_GROUPS, 'nonexistent') !== null) {
  fail('an unknown section must not be attributed to a group');
}

// -- 5. One source for navigation, route entry and the Go mirror.
const goKeys = new Map([...read('../backend/internal/auth/permission.go')
  .matchAll(/(Perm\w+)\s+Permission\s*=\s*"([^"]+)"/g)].map(([, name, key]) => [name, key]));
const mirror = new Map([...read('../backend/internal/auth/admin_tabs.go')
  .matchAll(/^\s*"([^"]+)":\s*(nil|\{[^}]*\}),/gm)].map(([, path, keys]) => [
    path, keys === 'nil' ? null : [...keys.matchAll(/Perm\w+/g)].map(([id]) => goKeys.get(id)).sort(),
  ]));
const sections = ADMIN_NAV_GROUPS.flatMap((group) => group.children);
if (mirror.size !== sections.length) fail('Go and JS must expose the same set of tabs');
for (const item of sections) {
  const expected = item.rootOnly ? null : [...item.anyOf].sort();
  if (JSON.stringify(mirror.get(item.path)) !== JSON.stringify(expected)) {
    fail('Go permissions differ for ' + item.path);
  }
}
for (const key of [null, ...knownPermissions]) {
  const has = (permission) => key === permission;
  const paths = collectVisibleTabPaths(filterNavByPermissions(ADMIN_NAV_GROUPS, has));
  if (canOpenAdmin(has) !== Boolean(paths.length)) fail('route and sidebar disagree for ' + key);
  if (paths.includes('backups')) fail('backups require root');
  if ((!key || key === PERMISSIONS.VIEW_RAW_IP) && paths.length) fail('unrelated key opened admin');
  if (key === PERMISSIONS.DELETE_USERS && paths.join() !== 'users') fail('delete_users must open only users');
}
if (!canOpenAdmin(() => false, true) || !collectVisibleTabPaths(
  filterNavByPermissions(ADMIN_NAV_GROUPS, () => false, true)
).includes('backups')) fail('root must see backups');
if (!adminPageSource.includes('visibleTabPaths.includes(normalizedTab)') ||
    !read('../src/components/common/ProtectedRoute.jsx').includes('requireAdmin && !canEnterAdmin') ||
    !read('../src/components/layout/Navbar.jsx').includes('canEnterAdmin &&')) fail('use derived panel entry everywhere');

// -- 6. Every label exists, in both languages --------------------------------
//
// A missing key renders the key path itself ("admin.nav.forumContent"), so
// the defect is visible but easy to miss in review - and the other language
// is only noticed by the readers who use it.

const labelPaths = [
  ...ADMIN_NAV_GROUPS.map((group) => group.title),
  ...ADMIN_NAV_GROUPS.flatMap((group) => group.children.map((item) => item.title)),
  ...ADMIN_NAV_GROUPS.flatMap((group) =>
    group.children.flatMap((item) => (item.children || []).map((child) => child.title))
  ),
];
for (const key of labelPaths) {
  for (const language of ['en', 'ru']) {
    const value = key
      .split('.')
      .reduce((node, part) => (node ? node[part] : undefined), translations[language]);
    if (typeof value !== 'string' || value.trim() === '') {
      fail(`the label "${key}" is missing in the "${language}" dictionary`);
    }
  }
}

// -- 7. The themeable DOM contract is really there ----------------------------
//
// A custom design is written against these names (see
// markdowns/TODO_THEMEABLE_SPRINT_PLAN.md). A theme that targets
// `#admin-sidebar [data-tab="users"]` must find the element.

for (const [snippet, what] of [
  ['id="admin-sidebar"', 'the sidebar must carry the id #admin-sidebar'],
  ['data-tab={item.path}', 'a section must be marked with its data-tab'],
  ['data-group={group.id}', 'a group must be marked with its data-group'],
  ['is-active', 'the open section must be marked with the is-active state class'],
  ['is-collapsed', 'a folded group must be marked with the is-collapsed state class'],
  ['ui-sidebar--collapsed', 'collapsed sidebar state class must be present'],
  ['ui-sidebar--expanded', 'expanded sidebar state class must be present'],
  ['ui-sidebar__header', 'sidebar header class must be present'],
  ['ui-sidebar__title', 'sidebar title class must be present'],
  ['ui-sidebar__toggle-btn', 'sidebar toggle button class must be present'],
  ['ui-sidebar__nav', 'sidebar nav class must be present'],
  ['ui-sidebar__group', 'sidebar group class must be present'],
  ['ui-sidebar__group-header', 'sidebar group header class must be present'],
  ['ui-sidebar__group-chevron', 'sidebar group chevron class must be present'],
  ['ui-sidebar__group-items', 'sidebar group items class must be present'],
  ['ui-nav-item', 'nav item class must be present'],
  ['ui-nav-item--active', 'nav item active modifier must be present'],
  ['ui-nav-item__icon', 'nav item icon container class must be present'],
  ['ui-nav-item__label', 'nav item label class must be present'],
  ['ui-subnav', 'third-level nav container class must be present'],
  ['ui-subnav__item', 'third-level nav item class must be present'],
  ['data-subtab={child.sub}', 'a third-level tab must be marked with its data-subtab'],
  ['ui-offcanvas', 'mobile offcanvas class must be present'],
]) {
  if (!sidebarSource.includes(snippet)) {
    fail(`${what} (expected "${snippet}" in AdminSidebar.jsx)`);
  }
}

// Layout hooks on the page
for (const [snippet, what] of [
  ['id="admin-page"', 'the page layout must carry id="admin-page"'],
  ['ui-dashboard-layout', 'ui-dashboard-layout container class must be present'],
  ['ui-dashboard-content', 'ui-dashboard-content column class must be present'],
  ['ui-dashboard-body', 'ui-dashboard-body container class must be present'],
  ['ui-mobile-toggle-bar', 'ui-mobile-toggle-bar class must be present'],
]) {
  if (!adminPageSource.includes(snippet)) {
    fail(`${what} (expected "${snippet}" in AdminPage.jsx)`);
  }
}

// Every icon named by the config must resolve in the sidebar ICON_MAP —
// NavIcon renders nothing for an unknown name, so a missing entry is a
// silently icon-less nav row (the economy group shipped exactly that).
const iconMapBlock = sidebarSource.match(/const ICON_MAP = \{([\s\S]*?)\};/)?.[1] ?? '';
const mappedIcons = new Set([...iconMapBlock.matchAll(/^\s*(\w+),/gm)].map((m) => m[1]));
const walkIcons = (nodes) => {
  for (const node of nodes) {
    if (node.icon && !mappedIcons.has(node.icon)) {
      fail(`icon "${node.icon}" (nav "${node.id}") is named by the config but missing from AdminSidebar ICON_MAP`);
    }
    if (node.children) walkIcons(node.children);
  }
};
walkIcons(ADMIN_NAV_GROUPS);

// Prohibit forbidden bootstrap utilities in AdminSidebar.jsx
for (const utility of ['d-none', 'd-lg-flex', 'd-lg-none', 'fw-bold', 'fs-5', 'p-0']) {
  if (sidebarSource.includes(utility)) {
    fail(`AdminSidebar.jsx must not use bootstrap utility "${utility}" — replace with component CSS`);
  }
}

// The page must not keep the old tab strip: two navigations at once means
// two sets of hooks, and the strip is the one no theme knows about.
if (/<Nav\b/.test(adminPageSource)) {
  fail('the admin page must not render a tab strip any more - the sidebar is the navigation');
}

if (failures.length > 0) {
  console.error(`admin navigation contract broken (${failures.length}):\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `admin navigation OK - ${ADMIN_NAV_GROUPS.length} groups, ${TABS.length} sections, ` +
  'permissions, i18n and the themeable contract verified'
);
