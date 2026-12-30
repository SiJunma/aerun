// @ts-check
import { PERMISSIONS } from '../constants/permissions.js';

/**
 * Declarative navigation trees for the Profile Edit Dashboard (Owner & Staff).
 *
 * Plain JS + JSDoc (no React/JSX) so `scripts/check-profile-nav-config.mjs` can
 * import and execute the exact filtering rules in Node.
 *
 * @typedef {Object} ProfileNavItem
 * @property {string} id
 * @property {string} path
 * @property {string} title
 * @property {string} icon
 * @property {boolean} [hideIfDeleted]
 * @property {boolean} [hideIfLimited]
 * @property {'characters' | 'reputation' | 'economy' | 'rewards' | 'inventory' | 'achievements' | 'blacklist'} [requiresFeature]
 * @property {string[]} [anyOf]
 * @property {string[][]} [anyOfGroups]
 * @property {string[]} [deletedOnlyRequires]
 *
 * @typedef {Object} ProfileNavGroup
 * @property {string} id
 * @property {string} title
 * @property {string} icon
 * @property {ProfileNavItem[]} children
 */

/** @type {ProfileNavGroup[]} */
export const OWNER_PROFILE_NAV_GROUPS = [
  {
    id: 'profileGeneral',
    title: 'profile.nav.groupGeneral',
    icon: 'User',
    children: [
      {
        id: 'preview',
        path: 'preview',
        title: 'profile.nav.preview',
        icon: 'Eye',
      },
      {
        id: 'account',
        path: 'account',
        title: 'profile.nav.account',
        icon: 'User',
        hideIfDeleted: true,
      },
      {
        // «Дополнительная информация» (location/bio/contacts...) is its
        // own tab, split from account data (owner, 2026-12-29). Not to
        // confuse with additional-fields (custom profile fields) below.
        id: 'additional-info',
        path: 'additional-info',
        title: 'profile.nav.additional_info',
        icon: 'Info',
        hideIfDeleted: true,
      },
      {
        id: 'additional-fields',
        path: 'additional-fields',
        title: 'profile.nav.additional_fields',
        icon: 'ClipboardList',
        hideIfDeleted: true,
      },
      {
        id: 'characters',
        path: 'characters',
        title: 'profile.nav.characters',
        icon: 'Users',
        hideIfLimited: true,
        requiresFeature: 'characters',
      },
      {
        id: 'balance',
        path: 'balance',
        title: 'profile.nav.balance',
        icon: 'Coins',
        hideIfDeleted: true,
        requiresFeature: 'economy',
      },
      {
        // Inventory is its own system (collectible items), separate
        // from rewards (awards) and the economy: it shows while the
        // inventory is on even with both off, and hides with it off.
        id: 'inventory',
        path: 'inventory',
        title: 'profile.nav.inventory',
        icon: 'Package',
        hideIfDeleted: true,
        requiresFeature: 'inventory',
      },
      {
        // Achievements are their own system: the tab follows only
        // enableAchievements and shows while the economy, rewards and
        // inventory are off.
        id: 'achievements',
        path: 'achievements',
        title: 'profile.nav.achievements',
        icon: 'Medal',
        hideIfDeleted: true,
        requiresFeature: 'achievements',
      },
    ],
  },
  {
    // Display is a category of its own, not one tab with stacked
    // sections: language/theme plus one tab per filter list. The
    // filter tabs follow the enable_blacklist forum toggle.
    id: 'profileDisplay',
    title: 'profile.nav.groupDisplay',
    icon: 'Palette',
    children: [
      {
        id: 'preferences',
        path: 'preferences',
        title: 'profile.nav.preferences',
        icon: 'Palette',
      },
      {
        id: 'filter-settings',
        path: 'filter-settings',
        title: 'profile.nav.filter_settings',
        icon: 'Shield',
        requiresFeature: 'blacklist',
      },
      {
        id: 'blacklist',
        path: 'blacklist',
        title: 'profile.nav.blacklist',
        icon: 'UserX',
        requiresFeature: 'blacklist',
      },
      {
        id: 'hidden-topics',
        path: 'hidden-topics',
        title: 'profile.nav.hidden_topics',
        icon: 'FileText',
        requiresFeature: 'blacklist',
      },
      {
        id: 'hidden-categories',
        path: 'hidden-categories',
        title: 'profile.nav.hidden_categories',
        icon: 'Folder',
        requiresFeature: 'blacklist',
      },
    ],
  },
  {
    id: 'profileSettings',
    title: 'profile.nav.groupSettings',
    icon: 'Settings',
    children: [
      {
        id: 'notifications',
        path: 'notifications',
        title: 'profile.nav.notifications',
        icon: 'Bell',
      },
      {
        id: 'security',
        path: 'security',
        title: 'profile.nav.security',
        icon: 'ShieldCheck',
        hideIfLimited: true,
      },
    ],
  },
];

/** @type {ProfileNavGroup[]} */
export const STAFF_PROFILE_NAV_GROUPS = [
  {
    // Same shape and same tab names as editing your own profile
    // (owner, 2026-12-27): one "Profile" group, no "Moderation"
    // group and no "Moderate ..." tab labels. Reputation is edited
    // in the profile preview, so it has no dashboard tab here.
    id: 'profileGeneral',
    title: 'profile.nav.groupGeneral',
    icon: 'User',
    children: [
      {
        id: 'preview',
        path: 'preview',
        title: 'profile.nav.preview',
        icon: 'Eye',
      },
      {
        id: 'account',
        path: 'account',
        title: 'profile.nav.account',
        icon: 'User',
        hideIfDeleted: true,
        anyOf: [
          PERMISSIONS.EDIT_OTHERS_NICKNAMES,
          PERMISSIONS.EDIT_OTHERS_AVATARS,
          PERMISSIONS.EDIT_OTHERS_STATUSES,
          PERMISSIONS.EDIT_OTHERS_SIGNATURES,
        ],
      },
      {
        // Bio/location/contacts editing follows EDIT_OTHERS_PROFILE —
        // the same right that gated those fields inside the old
        // combined account tab.
        id: 'additional-info',
        path: 'additional-info',
        title: 'profile.nav.additional_info',
        icon: 'Info',
        hideIfDeleted: true,
        anyOf: [PERMISSIONS.EDIT_OTHERS_PROFILE],
      },
      {
        id: 'additional-fields',
        path: 'additional-fields',
        title: 'profile.nav.additional_fields',
        icon: 'ClipboardList',
        hideIfDeleted: true,
        anyOf: [PERMISSIONS.EDIT_OTHERS_PROFILE],
      },
      {
        id: 'characters',
        path: 'characters',
        title: 'profile.nav.characters',
        icon: 'Users',
        hideIfLimited: true,
        requiresFeature: 'characters',
        anyOf: [
          PERMISSIONS.CREATE_OTHERS_MASK,
          PERMISSIONS.EDIT_OTHERS_MASK,
          PERMISSIONS.DELETE_OTHERS_MASK,
        ],
      },
      {
        id: 'moderation',
        path: 'moderation',
        title: 'profile.nav.moderation',
        icon: 'ShieldAlert',
        anyOf: [
          PERMISSIONS.CHANGE_ROLES,
          PERMISSIONS.BAN_USERS,
          PERMISSIONS.APPROVE_USERS,
          PERMISSIONS.DELETE_USERS,
        ],
        deletedOnlyRequires: [PERMISSIONS.DELETE_USERS],
      },
    ],
  },
];

/**
 * Legacy `?tab=` mapping to new Dashboard tabs (and preview sub-tabs).
 * Preserves bookmarked or notification-linked URLs.
 * @type {Partial<Record<string, string>>}
 */
export const LEGACY_PROFILE_TAB_MAP = {
  overview: 'preview',
  about: 'preview',
  posts: 'preview',
  settings: 'preferences',
  account: 'account',
  'additional-info': 'additional-info',
  'additional-fields': 'additional-fields',
  characters: 'characters',
  reputation: 'preview',
  preferences: 'preferences',
  'filter-settings': 'filter-settings',
  blacklist: 'blacklist',
  'hidden-topics': 'hidden-topics',
  'hidden-categories': 'hidden-categories',
  notifications: 'notifications',
  security: 'security',
  moderation: 'moderation',
  preview: 'preview',
  // The old combined Economy tab split into Balance + Inventory (owner);
  // its bookmarks land on the balance, which held the tab's first card.
  // Public-menu tabs with no dashboard twin land on the embedded
  // preview; inventory/achievements keep their dashboard meaning in
  // edit mode (the embedded preview switches locally, not via URL).
  dashboard: 'preview',
  awards: 'preview',
  topics: 'preview',
  economy: 'balance',
  balance: 'balance',
  inventory: 'inventory',
  achievements: 'achievements',
};

// Public profile menu (owner, 2026-12-29): vertical menu under the
// header. Masks (characters) are NOT here — they are private now,
// edited only in the dashboard. Gamification tabs follow their own
// system toggles; the list is extensible (wall etc. later).
export const PREVIEW_SUBTABS = [
  'dashboard', 'about', 'awards', 'inventory', 'achievements',
  'reputation', 'posts', 'topics',
];

/**
 * Filter a profile navigation tree by permissions, account state, and forum toggles.
 *
 * @param {ProfileNavGroup[]} groups
 * @param {(permission: string) => boolean} hasPerm
 * @param {{ isDeletedProfile?: boolean, isLimitedProfile?: boolean, enableCharacters?: boolean, enableReputation?: boolean, enableEconomy?: boolean, enableRewards?: boolean, enableInventory?: boolean, enableAchievements?: boolean, enableBlacklist?: boolean }} [ctx]
 * @returns {ProfileNavGroup[]}
 */
export const filterProfileNav = (groups, hasPerm, ctx = {}) => {
  if (!Array.isArray(groups) || typeof hasPerm !== 'function') return [];
  const {
    isDeletedProfile = false,
    isLimitedProfile = false,
    enableCharacters = true,
    enableReputation = false,
    enableEconomy = false,
    enableRewards = false,
    enableInventory = false,
    enableAchievements = false,
    enableBlacklist = false,
  } = ctx;

  return groups
    .map((group) => ({
      ...group,
      children: (group.children || []).filter((item) => {
        if (item.hideIfDeleted && isDeletedProfile) return false;
        if (item.hideIfLimited && isLimitedProfile) return false;
        if (item.requiresFeature === 'characters' && enableCharacters === false) return false;
        if (item.requiresFeature === 'reputation' && !enableReputation) return false;
        if (item.requiresFeature === 'economy' && !enableEconomy) return false;
        if (item.requiresFeature === 'rewards' && !enableRewards) return false;
        if (item.requiresFeature === 'inventory' && !enableInventory) return false;
        if (item.requiresFeature === 'achievements' && !enableAchievements) return false;
        if (item.requiresFeature === 'blacklist' && !enableBlacklist) return false;

        if (isDeletedProfile && Array.isArray(item.deletedOnlyRequires) && item.deletedOnlyRequires.length > 0) {
          return item.deletedOnlyRequires.some((perm) => hasPerm(perm));
        }

        if (Array.isArray(item.anyOfGroups) && item.anyOfGroups.length > 0) {
          const ok = item.anyOfGroups.some((grp) => grp.every((perm) => hasPerm(perm)));
          if (!ok) return false;
        }

        if (Array.isArray(item.anyOf) && item.anyOf.length > 0) {
          return item.anyOf.some((perm) => hasPerm(perm));
        }

        return true;
      }),
    }))
    .filter((group) => group.children.length > 0);
};

/**
 * @param {ProfileNavGroup[]} groups
 * @param {string} path
 * @returns {string | null}
 */
export const findGroupForProfileTab = (groups, path) => {
  for (const group of groups || []) {
    if ((group.children || []).some((child) => child.path === path)) {
      return group.id;
    }
  }
  return null;
};

/**
 * @param {ProfileNavGroup[]} groups
 * @returns {string[]}
 */
export const collectProfileTabPaths = (groups) =>
  (groups || []).flatMap((group) => (group.children || []).map((child) => child.path));

/**
 * Returns true when a staff viewer has at least one moderation/edit section
 * beyond read-only `preview`.
 *
 * @param {(permission: string) => boolean} hasPerm
 * @param {{ isDeletedProfile?: boolean, isLimitedProfile?: boolean, enableCharacters?: boolean, enableReputation?: boolean }} [ctx]
 * @returns {boolean}
 */
export const canStaffModerateProfile = (hasPerm, ctx = {}) => {
  const visible = collectProfileTabPaths(filterProfileNav(STAFF_PROFILE_NAV_GROUPS, hasPerm, ctx));
  return visible.some((path) => path !== 'preview');
};

/**
 * Resolve the active dashboard tab from `?tab=` + visible paths.
 *
 * @param {string | null} requestedTab
 * @param {string[]} visiblePaths
 * @param {{ isOwn?: boolean, isPendingProfile?: boolean }} [opts]
 * @returns {string | undefined} A sparse array can have length but no entry at index 0.
 */
export const resolveDashboardTab = (requestedTab, visiblePaths, { isOwn = false, isPendingProfile = false } = {}) => {
  if (!Array.isArray(visiblePaths) || visiblePaths.length === 0) return 'preview';
  if (requestedTab) {
    if (visiblePaths.includes(requestedTab)) return requestedTab;
    const mapped = LEGACY_PROFILE_TAB_MAP[requestedTab];
    if (mapped && visiblePaths.includes(mapped)) return mapped;
  }
  if (isOwn && isPendingProfile && visiblePaths.includes('account')) {
    return 'account';
  }
  if (visiblePaths.includes('preview')) return 'preview';
  return visiblePaths[0];
};
