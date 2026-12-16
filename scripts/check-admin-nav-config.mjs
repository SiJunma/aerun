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
//   7. every section the navigation offers is one the page lets the viewer
//      OPEN: the access switch and the redirect fallback list in AdminPage
//      must name it, or the section bounces straight back to the previous
//      tab — the sidebar shows it, the page renders it, and still nobody
//      can get in (this is how the visits tab and then the assets tab
//      broke: the tree, the render branch and the TABS list below were all
//      updated, and the two guard lists were not).
//
// Run: node scripts/check-admin-nav-config.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  ADMIN_NAV_GROUPS,
  filterNavByPermissions,
  findGroupForTab,
  collectVisibleTabPaths,
  findLegacySubTabPath,
} from '../src/config/adminNavigation.js';
import { PERMISSIONS } from '../src/constants/permissions.js';
import { translations } from '../src/i18n/dictionary.js';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const sidebarSource = read('../src/components/admin/AdminSidebar.jsx');
const adminPageSource = read('../src/pages/AdminPage.jsx');

const failures = [];
const fail = (message) => failures.push(message);

const TABS = ['settings-features', 'settings-security', 'settings-secrets', 'settings-email', 'settings-gate-pages', 'settings-providers', 'push', 'designs-defaults', 'designs-custom', 'designs-builtin', 'designs-assets', 'users', 'roles', 'profile-fields', 'categories', 'premoderation', 'smiles-reactions', 'smiles-stickers', 'visits', 'backups-local', 'backups-cloud', 'audit', 'economy-currency', 'economy-shop', 'economy-items', 'economy-rules', 'economy-awards', 'economy-requests', 'economy-ledger'];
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

// Two levels only (owner, 2026-12-15): no section may carry children — the
// flattened sub-pages are ordinary sections of their parent group, and a
// third level sneaking back in would be dead in the sidebar (which renders
// groups and sections only). A legacySub must also resolve under exactly
// one parent prefix, or the `?tab=<parent>&sub=<sub>` redirect is ambiguous.
for (const group of ADMIN_NAV_GROUPS) {
  for (const item of group.children) {
    if (item.children && item.children.length > 0) {
      fail(`the "${item.id}" section carries third-level children - the admin navigation is two levels only`);
    }
  }
}
const legacySubs = ADMIN_NAV_GROUPS.flatMap((g) => g.children).filter((i) => i.legacySub);
for (const item of legacySubs) {
  // Every `-` boundary is a candidate parent: usually the legacySub is the
  // path's suffix (`economy-ledger` → parent `economy`), but the stickers
  // page was `?tab=smiles&sub=smiles` → `smiles-stickers`, where the parent
  // and the sub share the word and the sub is NOT the suffix.
  const candidates = [];
  for (let i = item.path.indexOf('-'); i !== -1; i = item.path.indexOf('-', i + 1)) {
    candidates.push(item.path.slice(0, i));
  }
  if (!candidates.some((parent) => findLegacySubTabPath(ADMIN_NAV_GROUPS, parent, item.legacySub) === item.path)) {
    fail(`the "${item.id}" section's legacySub "${item.legacySub}" does not resolve from its parent prefix`);
  }
}
if (findLegacySubTabPath(ADMIN_NAV_GROUPS, 'economy', 'ledger') !== 'economy-ledger') {
  fail('a legacy ?tab=economy&sub=ledger must resolve to economy-ledger');
}
if (findLegacySubTabPath(ADMIN_NAV_GROUPS, 'settings', 'providers') !== 'settings-providers') {
  fail('a legacy ?tab=settings&sub=providers must resolve to settings-providers');
}
if (findLegacySubTabPath(ADMIN_NAV_GROUPS, 'economy', 'nope') !== null) {
  fail('an unknown legacy sub must not resolve to a section');
}

// -- 2. The filter hides forbidden sections AND the groups left empty --------

const everything = filterNavByPermissions(ADMIN_NAV_GROUPS, () => true);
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

// The flattened sections keep their own rights, independently: a viewer
// who may manage reactions but not the forum sees only the Reactions
// section, and vice versa. (They used to be children of one 'smiles'
// section; now each is a section of its own.)
const onlyReactionsPaths = collectVisibleTabPaths(
  filterNavByPermissions(ADMIN_NAV_GROUPS, (permission) => permission === PERMISSIONS.MANAGE_REACTIONS)
);
if (!onlyReactionsPaths.includes('smiles-reactions') || onlyReactionsPaths.includes('smiles-stickers')) {
  fail('a viewer who may only manage reactions must see smiles-reactions and not smiles-stickers');
}
const onlyForum = filterNavByPermissions(
  ADMIN_NAV_GROUPS,
  (permission) => permission === PERMISSIONS.MANAGE_FORUM
);
const onlyForumPaths = collectVisibleTabPaths(onlyForum);
if (!onlyForumPaths.includes('smiles-stickers') || onlyForumPaths.includes('smiles-reactions')) {
  fail('a viewer who may only manage the forum must see smiles-stickers and not smiles-reactions');
}
const settingsOnlyForum = onlyForumPaths.filter((p) => p.startsWith('settings-'));
if (settingsOnlyForum.length !== 6) {
  fail('a viewer who may manage the forum must see all six Settings sections');
}

// -- 3. The users section keeps its three rights, one at a time --------------
//
// The users section is the one place where a single right is not enough: an
// approver, a banner and a role changer each reach it through a different
// permission. Dropping any of the three would lock that kind of staff member
// out of the very list they have to work in.

for (const permission of [
  PERMISSIONS.APPROVE_USERS,
  PERMISSIONS.BAN_USERS,
  PERMISSIONS.CHANGE_ROLES,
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
    permission !== PERMISSIONS.CHANGE_ROLES
);
if (collectVisibleTabPaths(withoutUserRights).includes('users')) {
  fail('a viewer holding none of the three user rights must not see the users section');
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
  // Some sections render through a prefix branch (`activeTab.startsWith(
  // 'settings-')` / `'economy-'`) instead of their own literal branch —
  // those sections share the page component and differ only by the value
  // handed to it, so the prefix branch is their render proof.
  const prefix = path.includes('-') ? path.slice(0, path.lastIndexOf('-') + 1) : '';
  const renderedByPrefix = prefix && TABS.filter((p) => p.startsWith(prefix)).length > 1
    && adminPageSource.includes(`activeTab.startsWith('${prefix}')`);
  if (!renderedByPrefix && !adminPageSource.includes(`activeTab === '${path}'`)) {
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

// -- 5. Every section is one the page lets the viewer open -----------------
//
// The navigation tree decides which sections the sidebar DRAWS; two more
// lists in AdminPage decide which sections the viewer may OPEN. The first
// is the access switch (`canAccessTab`): a section with no case falls into
// `default: return false`, so the redirect below fires the moment the tab
// is clicked and the viewer lands back on the previous tab. The second is
// the redirect's own fallback list: a section missing from it can never be
// landed on, even when the viewer holds the right permission.

for (const path of TABS) {
  if (!adminPageSource.includes(`case '${path}':`)) {
    fail(`canAccessTab has no case for the section "${path}" - clicking it bounces back to the previous tab`);
  }
}
const fallbackMatch = adminPageSource.match(/const tabs = \[([^\]]+)\]/);
if (!fallbackMatch) {
  fail('the redirect fallback list (const tabs = [...]) is missing from AdminPage.jsx');
} else {
  const fallbackTabs = [...fallbackMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  for (const path of TABS) {
    if (!fallbackTabs.includes(path)) {
      fail(`the redirect fallback list has no "${path}" - the section can never be landed on`);
    }
  }
  for (const path of fallbackTabs) {
    if (!TABS.includes(path)) {
      fail(`the redirect fallback list names "${path}", which the navigation does not offer`);
    }
  }
}

// -- 6. Every label exists, in both languages --------------------------------
//
// A missing key renders the key path itself ("admin.nav.forumContent"), so
// the defect is visible but easy to miss in review - and the other language
// is only noticed by the readers who use it.

const labelPaths = [
  ...ADMIN_NAV_GROUPS.map((group) => group.title),
  ...ADMIN_NAV_GROUPS.flatMap((group) => group.children.map((item) => item.title)),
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
  `admin navigation OK - ${ADMIN_NAV_GROUPS.length} groups, ${TABS.length} sections (two levels), ` +
  'permissions, i18n and the themeable contract verified'
);
