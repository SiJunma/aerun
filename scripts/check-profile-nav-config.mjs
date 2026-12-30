// Regression test: profile dashboard navigation config (Owner vs Staff).
// Run: node scripts/check-profile-nav-config.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  OWNER_PROFILE_NAV_GROUPS,
  STAFF_PROFILE_NAV_GROUPS,
  LEGACY_PROFILE_TAB_MAP,
  filterProfileNav,
  findGroupForProfileTab,
  collectProfileTabPaths,
  canStaffModerateProfile,
  resolveDashboardTab,
} from '../src/config/profileNavigation.js';
import { PERMISSIONS } from '../src/constants/permissions.js';
import { translations } from '../src/i18n/dictionary.js';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const sidebarSource = read('../src/components/profile/dashboard/ProfileEditSidebar.jsx');
const dashboardSource = read('../src/components/profile/dashboard/ProfileDashboardLayout.jsx');
const accountCardSource = read('../src/components/profile/dashboard/tabs/ProfileAccountCard.jsx');
const additionalFieldsCardSource = read('../src/components/profile/dashboard/tabs/ProfileAdditionalFieldsCard.jsx');
const additionalInfoCardSource = read('../src/components/profile/dashboard/tabs/ProfileAdditionalInfoCard.jsx');

const failures = [];
const fail = (message) => failures.push(message);

// 1. Every permission named in the trees exists in PERMISSIONS
const knownPermissions = new Set(Object.values(PERMISSIONS));
for (const tree of [OWNER_PROFILE_NAV_GROUPS, STAFF_PROFILE_NAV_GROUPS]) {
  for (const group of tree) {
    for (const item of group.children) {
      for (const perm of item.anyOf || []) {
        if (!knownPermissions.has(perm)) fail(`unknown permission "${perm}" in "${item.id}"`);
      }
      for (const grp of item.anyOfGroups || []) {
        for (const perm of grp) {
          if (!knownPermissions.has(perm)) fail(`unknown permission "${perm}" in "${item.id}"`);
        }
      }
      for (const perm of item.deletedOnlyRequires || []) {
        if (!knownPermissions.has(perm)) fail(`unknown permission "${perm}" in "${item.id}"`);
      }
    }
  }
}

// 2. Owner tree tabs & private isolation
const ownerPaths = collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, { enableCharacters: true, enableReputation: true })
);
for (const expected of ['preview', 'account', 'additional-info', 'additional-fields', 'characters', 'preferences', 'notifications', 'security']) {
  if (!ownerPaths.includes(expected)) fail(`owner tree missing "${expected}"`);
}
if (ownerPaths.includes('moderation')) fail('owner tree must not expose staff moderation tab');

// Staff tree never exposes owner-private tabs (preferences, notifications, security)
const staffPaths = collectProfileTabPaths(
  filterProfileNav(STAFF_PROFILE_NAV_GROUPS, () => true, { enableCharacters: true, enableReputation: true })
);
for (const privateTab of ['preferences', 'notifications', 'security', 'reputation']) {
  if (staffPaths.includes(privateTab)) fail(`staff tree must hide private owner tab "${privateTab}"`);
}
for (const expected of ['preview', 'account', 'additional-info', 'additional-fields', 'characters', 'moderation']) {
  if (!staffPaths.includes(expected)) fail(`staff tree missing "${expected}"`);
}

// Additional Fields is its own second-level tab. Staff may reach it only
// with the same right that authorizes foreign custom-field saves, and the
// account card must not render the fields section any more.
const staffWithoutFieldEdit = collectProfileTabPaths(
  filterProfileNav(STAFF_PROFILE_NAV_GROUPS, (p) => p !== PERMISSIONS.EDIT_OTHERS_PROFILE, {
    enableCharacters: true,
    enableReputation: true,
  })
);
if (staffWithoutFieldEdit.includes('additional-fields')) {
  fail('staff additional-fields tab requires EDIT_OTHERS_PROFILE');
}
const staffWithOtherAccountRights = collectProfileTabPaths(
  filterProfileNav(
    STAFF_PROFILE_NAV_GROUPS,
    (p) => p === PERMISSIONS.EDIT_OTHERS_AVATARS,
    { enableCharacters: true, enableReputation: true }
  )
);
if (staffWithOtherAccountRights.includes('additional-fields')) {
  fail('edit_others_avatars must not expose the additional-fields tab');
}
// «Дополнительная информация» is its own tab (owner, 2026-12-29), split
// from account data: staff reach it only with EDIT_OTHERS_PROFILE (the
// right that gated bio/location/contacts inside the old combined tab),
// and the account card no longer renders those fields.
if (staffWithoutFieldEdit.includes('additional-info')) {
  fail('staff additional-info tab requires EDIT_OTHERS_PROFILE');
}
if (staffWithOtherAccountRights.includes('additional-info')) {
  fail('edit_others_avatars must not expose the additional-info tab');
}
if (accountCardSource.includes('profile-location') || accountCardSource.includes('profile-bio')) {
  fail('ProfileAccountCard must not render additional-info fields after the split');
}
if (!additionalInfoCardSource.includes('profile-location') || !additionalInfoCardSource.includes('ADDITIONAL_INFO_TAB_KEYS')) {
  fail('ProfileAdditionalInfoCard must own the additional-info form and its dirty keys');
}
if (!dashboardSource.includes("activeTab === 'additional-info'")) {
  fail('dashboard layout must render the additional-info tab');
}
if (LEGACY_PROFILE_TAB_MAP['additional-info'] !== 'additional-info') {
  fail('?tab=additional-info must resolve to the additional-info tab');
}
if (accountCardSource.includes('customFieldDefs') || accountCardSource.includes('data-profile-field')) {
  fail('ProfileAccountCard must not render custom fields after the move to their own tab');
}
if (!additionalFieldsCardSource.includes('saveCustomFieldsTab') || !additionalFieldsCardSource.includes('data-profile-field')) {
  fail('ProfileAdditionalFieldsCard must own the custom-field form and save');
}
if (!/customFieldDefs\.length === 0\) return null/.test(additionalFieldsCardSource)) {
  fail('ProfileAdditionalFieldsCard must render nothing when there is nothing editable');
}

// Additional Fields is DATA-gated on top of the permission tree: the static
// config above says who MAY open it; ProfilePage renders the item ONLY once
// the projection has settled non-empty, so an account with nothing editable
// never gets the item at all (no render-then-remove flash while the
// projection is in flight) and never an empty tab with a Save that can only
// answer "no changes". The inverse gate (`!customFieldsLoaded || ...`) is
// exactly the flash the owner reported: the item painted on open and
// vanished a tick later whenever no fields were defined.
const profilePageSource = read('../src/pages/ProfilePage.jsx');
if (!profilePageSource.includes("item.path !== 'additional-fields'")) {
  fail("ProfilePage must drop the additional-fields item unless the projection settled non-empty");
}
if (!profilePageSource.includes('formState.customFieldsLoaded && formState.customFieldDefs.length > 0')) {
  fail('ProfilePage must render the additional-fields item only once settled non-empty (customFieldsLoaded && customFieldDefs.length > 0), never while the projection is still in flight');
}
if (profilePageSource.includes('!formState.customFieldsLoaded ||')) {
  fail('ProfilePage must not show the additional-fields item while the projection is in flight (render-then-remove flash)');
}

// Ordinary viewer with no staff perms cannot enter staff edit mode
if (canStaffModerateProfile(() => false, { enableCharacters: true, enableReputation: true })) {
  fail('viewer without staff permissions must not see staff moderation entry');
}

// Each user action stands on its own.
const modWithoutAdmin = collectProfileTabPaths(
  filterProfileNav(STAFF_PROFILE_NAV_GROUPS, (p) => p === PERMISSIONS.CHANGE_ROLES, {
    enableCharacters: true,
    enableReputation: true,
  })
);
if (!modWithoutAdmin.includes('moderation')) {
  fail('change_roles alone must open moderation');
}

// Balance belongs to the economy, Inventory is its own system
// (separate from rewards/awards): each tab follows its own toggle,
// independently. The old combined `economy` tab is gone and its
// bookmarks resolve to the balance.
const bothOn = collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: true, enableRewards: true, enableInventory: true })
);
if (!bothOn.includes('balance') || !bothOn.includes('inventory')) {
  fail('with economy and inventory on, the balance and inventory tabs must show');
}
const economyOnly = collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: true, enableRewards: true, enableInventory: false })
);
if (!economyOnly.includes('balance') || economyOnly.includes('inventory')) {
  fail('economy+rewards on + inventory off: balance shows, inventory hides');
}
const inventoryOnly = collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: false, enableRewards: false, enableInventory: true })
);
if (inventoryOnly.includes('balance') || !inventoryOnly.includes('inventory')) {
  fail('economy+rewards off + inventory on: inventory shows, balance hides');
}
const bothOff = collectProfileTabPaths(
  filterProfileNav(OWNER_PROFILE_NAV_GROUPS, () => true, { enableEconomy: false, enableRewards: false, enableInventory: false })
);
if (bothOff.includes('balance') || bothOff.includes('inventory')) {
  fail('with both systems off, the balance and inventory tabs must be hidden');
}
const economyOn = bothOn;
if (LEGACY_PROFILE_TAB_MAP.economy !== 'balance') {
  fail('legacy ?tab=economy must map to balance');
}
if (resolveDashboardTab('economy', economyOn, { isOwn: true }) !== 'balance') {
  fail('resolveDashboardTab("economy") must resolve to balance while the economy is on');
}

// Every icon named by either tree must resolve in the sidebar ICON_MAP —
// NavIcon renders nothing for an unknown name, so a missing entry is a
// silently icon-less nav row (the economy row shipped exactly that).
const iconMapBlock = sidebarSource.match(/const ICON_MAP = \{([\s\S]*?)\};/)?.[1] ?? '';
const mappedIcons = new Set([...iconMapBlock.matchAll(/^\s*(\w+),/gm)].map((m) => m[1]));
for (const tree of [OWNER_PROFILE_NAV_GROUPS, STAFF_PROFILE_NAV_GROUPS]) {
  for (const group of tree) {
    if (group.icon && !mappedIcons.has(group.icon)) {
      fail(`icon "${group.icon}" (group "${group.id}") is named by the config but missing from ProfileEditSidebar ICON_MAP`);
    }
    for (const item of group.children) {
      if (item.icon && !mappedIcons.has(item.icon)) {
        fail(`icon "${item.icon}" (tab "${item.id}") is named by the config but missing from ProfileEditSidebar ICON_MAP`);
      }
    }
  }
}

// Deleted profile hides account/characters/reputation and requires DELETE_USERS for moderation
const deletedStaff = collectProfileTabPaths(
  filterProfileNav(STAFF_PROFILE_NAV_GROUPS, (p) => p === PERMISSIONS.DELETE_USERS, {
    isDeletedProfile: true,
    isLimitedProfile: true,
    enableCharacters: true,
    enableReputation: true,
  })
);
if (deletedStaff.join() !== 'preview,moderation') {
  fail(`deleted profile for DELETE_USERS holder expected preview,moderation, got ${deletedStaff.join()}`);
}

// Legacy ?tab=settings maps to preferences for owner
if (LEGACY_PROFILE_TAB_MAP.settings !== 'preferences') {
  fail('legacy ?tab=settings must map to preferences');
}
if (resolveDashboardTab('settings', ownerPaths, { isOwn: true }) !== 'preferences') {
  fail('resolveDashboardTab("settings") must resolve to preferences for owner');
}

// 3. Dictionary keys exist in both EN and RU
const labelKeys = [
  ...OWNER_PROFILE_NAV_GROUPS,
  ...STAFF_PROFILE_NAV_GROUPS,
].flatMap((g) => [g.title, ...g.children.map((c) => c.title)]);
for (const key of new Set(labelKeys)) {
  for (const lang of ['en', 'ru']) {
    const value = key.split('.').reduce((acc, part) => (acc ? acc[part] : undefined), translations[lang]);
    if (typeof value !== 'string' || !value.trim()) {
      fail(`missing "${key}" in "${lang}" dictionary`);
    }
  }
}

// 4. Shared .ui-* DOM contract in ProfileEditSidebar & ProfileDashboardLayout
for (const [snippet, msg] of [
  ['id="profile-sidebar"', 'sidebar must carry #profile-sidebar'],
  ['data-tab={item.path}', 'nav items must carry data-tab'],
  ['data-group={group.id}', 'groups must carry data-group'],
  ['ui-sidebar--collapsed', 'collapsed sidebar modifier missing'],
  ['ui-sidebar--expanded', 'expanded sidebar modifier missing'],
  ['ui-nav-item--active', 'active nav item modifier missing'],
  ['ui-offcanvas', 'mobile offcanvas class missing'],
]) {
  if (!sidebarSource.includes(snippet)) fail(`${msg} (ProfileEditSidebar.jsx)`);
}
for (const [snippet, msg] of [
  ['id="profile-dashboard"', 'dashboard root must carry #profile-dashboard'],
  ['ui-dashboard-layout', 'ui-dashboard-layout missing'],
  ['ui-dashboard-content', 'ui-dashboard-content missing'],
  ['ui-dashboard-body', 'ui-dashboard-body missing'],
  ['ui-mobile-toggle-bar', 'ui-mobile-toggle-bar missing'],
  ['data-tab={activeTab}', 'profile-tab wrapper must carry data-tab'],
]) {
  if (!dashboardSource.includes(snippet)) fail(`${msg} (ProfileDashboardLayout.jsx)`);
}

if (findGroupForProfileTab(OWNER_PROFILE_NAV_GROUPS, 'security') !== 'profileSettings') {
  fail('findGroupForProfileTab must resolve security -> profileSettings');
}

if (failures.length > 0) {
  console.error(`profile navigation contract broken (${failures.length}):\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('profile navigation OK - owner/staff trees, permissions, legacy mapping, i18n and DOM contract verified');
