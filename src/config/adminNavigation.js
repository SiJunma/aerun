// @ts-check
import { PERMISSIONS } from '../constants/permissions.js';

/**
 * The declarative shape of the admin navigation.
 *
 * WHY THIS FILE IS PLAIN DATA (no React, no JSX).
 *
 * The navigation tree is the ONE place that knows which admin sections exist
 * and who may see them. It is read by the sidebar component (to render) and by
 * the admin page (to decide which section is actually openable), and it is
 * executed by `scripts/check-admin-nav-config.mjs` in plain Node. Keeping it
 * free of React is what lets the check script import it directly instead of
 * asserting on a copy of the rules — the script therefore proves the REAL
 * tree, not a paraphrase of it.
 *
 * WHY `anyOf` AND NOT `permission`.
 *
 * A section is not always guarded by a single right. The users section is
 * reachable by an approver, by a banner, role changer or account remover, and each of
 * those is a different right. A single `permission` key could only ever
 * express one of them, so the tab would have to be hidden from the two
 * admins who hold the other rights — and, worse, the section would stop
 * matching the page that actually renders it. `anyOf` means "ANY of these",
 * which is exactly the OR the old inline tab markup used.
 *
 * The permission keys are the real ones from `src/constants/permissions.js`:
 * there is no `PERMISSIONS.MANAGE_USERS` in this codebase, and a key that
 * does not exist is a key the server will refuse.
 *
 * @typedef {Object} AdminNavChild
 * @property {string} id          Stable identifier, also used as the React key.
 * @property {string} sub         Value of the `?sub=` search parameter.
 * @property {string} title       i18n key of the label.
 * @property {string} [icon]      Name of the lucide-react icon.
 * @property {string[]} [anyOf]   Visible when the viewer holds ANY of these.
 *
 * @typedef {Object} AdminNavItem
 * @property {string} id          Stable identifier, also used as the React key.
 * @property {string} path        Value of the `?tab=` search parameter.
 * @property {string} title       i18n key of the label.
 * @property {string} icon        Name of the lucide-react icon.
 * @property {string[]} [anyOf]   Visible when the viewer holds ANY of these.
 * @property {boolean} [rootOnly] Only root can open this section, regardless of anyOf.
 * @property {AdminNavChild[]} [children]  Third-level tabs, rendered by the
 *   sidebar under this section (`.ui-subnav`) when it is open. A child is
 *   NOT a section of its own: it shares the parent's `?tab=` and only adds
 *   `?sub=`, so the page keeps rendering the parent while the child picks
 *   which part of it shows. Children are filtered by their own `anyOf`,
 *   independently of the parent — a viewer who may manage reactions but
 *   not the forum still sees the Reactions child, and nothing else.
 *   The gamification group (economy / shop / rules / rewards /
 *   achievements) is five second-level sections; economy and rewards
 *   carry a third level of
 *   their own (currency/requests/journal, awards/items). Bookmarks from
 *   both earlier shapes — `?tab=economy&sub=ledger` and the flattened
 *   `?tab=economy-ledger` — resolve through resolveLegacyEconomyTab.
 *
 * @typedef {Object} AdminNavGroup
 * @property {string} id          Stable identifier of the group.
 * @property {string} title       i18n key of the group title.
 * @property {string} icon        Name of the lucide-react icon.
 * @property {AdminNavItem[]} children
 */

/** @type {AdminNavGroup[]} */
export const ADMIN_NAV_GROUPS = [
  {
    id: 'userManagement',
    title: 'admin.nav.userManagement',
    icon: 'Users',
    children: [
      {
        id: 'users',
        path: 'users',
        title: 'admin.tabs.users',
        icon: 'User',
        anyOf: [
          PERMISSIONS.APPROVE_USERS,
          PERMISSIONS.BAN_USERS,
          PERMISSIONS.CHANGE_ROLES,
          PERMISSIONS.DELETE_USERS,
        ],
      },
      {
        id: 'roles',
        path: 'roles',
        title: 'admin.tabs.roles',
        icon: 'Shield',
        anyOf: [PERMISSIONS.MANAGE_ROLES],
      },
      {
        id: 'profile-fields',
        path: 'profile-fields',
        title: 'admin.tabs.profile_fields',
        icon: 'ListPlus',
        anyOf: [PERMISSIONS.MANAGE_PROFILE_FIELDS],
      },
    ],
  },
  {
    id: 'forumContent',
    title: 'admin.nav.forumContent',
    icon: 'Layers',
    children: [
      {
        id: 'categories',
        path: 'categories',
        title: 'admin.tabs.categories',
        icon: 'FolderTree',
        anyOf: [PERMISSIONS.MANAGE_CATEGORIES],
      },
      {
        id: 'premoderation',
        path: 'premoderation',
        title: 'admin.tabs.premoderation',
        icon: 'ShieldCheck',
        anyOf: [PERMISSIONS.MODERATE_CONTENT],
      },
      {
        id: 'smiles',
        path: 'smiles',
        title: 'admin.tabs.smiles_reactions',
        icon: 'Smile',
        anyOf: [PERMISSIONS.MANAGE_FORUM, PERMISSIONS.MANAGE_REACTIONS],
        children: [
          {
            id: 'smiles-reactions',
            sub: 'reactions',
            title: 'admin.reactions.subtab_reactions',
            icon: 'SmilePlus',
            anyOf: [PERMISSIONS.MANAGE_REACTIONS],
          },
          {
            id: 'smiles-stickers',
            sub: 'smiles',
            title: 'admin.reactions.subtab_smiles',
            icon: 'Smile',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
        ],
      },
    ],
  },
  {
    id: 'appearance',
    title: 'admin.nav.appearance',
    icon: 'Palette',
    children: [
      {
        id: 'designs-defaults',
        path: 'designs-defaults',
        title: 'admin.tabs.designs_defaults',
        icon: 'Sliders',
        anyOf: [PERMISSIONS.MANAGE_DESIGNS],
      },
      {
        id: 'designs-custom',
        path: 'designs-custom',
        title: 'admin.tabs.designs_custom',
        icon: 'Palette',
        anyOf: [PERMISSIONS.MANAGE_DESIGNS],
      },
      {
        id: 'designs-builtin',
        path: 'designs-builtin',
        title: 'admin.tabs.designs_builtin',
        icon: 'Layers',
        anyOf: [PERMISSIONS.MANAGE_DESIGNS],
      },
      {
        id: 'designs-assets',
        path: 'designs-assets',
        title: 'admin.tabs.designs_assets',
        icon: 'Image',
        anyOf: [PERMISSIONS.MANAGE_DESIGNS],
      },
    ],
  },
  {
    id: 'systemConfig',
    title: 'admin.nav.systemConfig',
    icon: 'Settings',
    children: [
      {
        id: 'settings',
        path: 'settings',
        title: 'admin.tabs.settings',
        icon: 'Sliders',
        anyOf: [PERMISSIONS.MANAGE_FORUM, PERMISSIONS.MANAGE_MASS_MAILING],
        children: [
          {
            id: 'settings-features',
            sub: 'features',
            title: 'admin.settings.subtab_features',
            icon: 'ToggleLeft',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-tops',
            sub: 'tops',
            title: 'admin.settings.subtab_tops',
            icon: 'Trophy',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-seo',
            sub: 'seo',
            title: 'admin.settings.subtab_seo',
            icon: 'Globe',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-security',
            sub: 'security',
            title: 'admin.settings.subtab_security',
            icon: 'Shield',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-secrets',
            sub: 'secrets',
            title: 'admin.settings.subtab_secrets',
            icon: 'KeyRound',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-email',
            sub: 'email',
            title: 'admin.settings.subtab_email',
            icon: 'Mail',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-mailing',
            sub: 'mailing',
            title: 'admin.settings.subtab_mailing',
            icon: 'Send',
            anyOf: [PERMISSIONS.MANAGE_MASS_MAILING],
          },
          {
            id: 'settings-gate-pages',
            sub: 'gate-pages',
            title: 'admin.settings.subtab_gate_pages',
            icon: 'DoorOpen',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
          {
            id: 'settings-providers',
            sub: 'providers',
            title: 'admin.settings.subtab_providers',
            icon: 'KeyRound',
            anyOf: [PERMISSIONS.MANAGE_FORUM],
          },
        ],
      },
      {
        id: 'push',
        path: 'push',
        title: 'admin.tabs.push',
        icon: 'Bell',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
      },
      {
        id: 'visits',
        path: 'visits',
        title: 'admin.tabs.visits',
        icon: 'BarChart3',
        anyOf: [PERMISSIONS.VIEW_VISITS_DASHBOARD],
      },
      {
        id: 'backups',
        path: 'backups',
        title: 'admin.tabs.backups',
        icon: 'DatabaseBackup',
        rootOnly: true,
        children: [
          {
            id: 'backups-local',
            sub: 'local',
            title: 'admin.backups.subtab_local',
            icon: 'DatabaseBackup',
          },
          {
            id: 'backups-cloud',
            sub: 'cloud',
            title: 'admin.backups.subtab_cloud',
            icon: 'CloudUpload',
          },
        ],
      },
      {
        id: 'audit',
        path: 'audit',
        title: 'admin.tabs.audit',
        icon: 'FileText',
        anyOf: [PERMISSIONS.VIEW_AUDIT_LOG],
      },
    ],
  },
  {
    // Gamification: economy, shop, rules, rewards, inventory and
    // achievements are separate systems under one group. Economy,
    // rewards, inventory and achievements have their own master
    // toggles (forum Settings -> Features); the shop is a sub-setting
    // of the economy and the rules
    // engine is shared. Visible while the toggles are OFF too — the
    // sections are how the systems get configured before enabling. One
    // pair of rights covers the whole group: manage_economy configures,
    // economy_grant issues; the journal, the requests queue and the
    // achievements section (manual unlock/revoke) open to either.
    id: 'gamificationGroup',
    title: 'admin.gamification.nav_group',
    icon: 'Trophy',
    children: [
      {
        id: 'gamification-economy',
        path: 'gamification-economy',
        title: 'admin.gamification.section_economy',
        icon: 'Coins',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT],
        children: [
          {
            id: 'gamification-economy-currency',
            sub: 'currency',
            title: 'admin.economy.subtab_currency',
            icon: 'Banknote',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'gamification-economy-requests',
            sub: 'requests',
            title: 'admin.economy.subtab_requests',
            icon: 'Inbox',
            anyOf: [PERMISSIONS.ECONOMY_GRANT, PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'gamification-economy-ledger',
            sub: 'ledger',
            title: 'admin.economy.subtab_ledger',
            icon: 'ScrollText',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT],
          },
        ],
      },
      {
        id: 'gamification-shop',
        path: 'gamification-shop',
        title: 'admin.gamification.section_shop',
        icon: 'ShoppingBag',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
      },
      {
        id: 'gamification-rules',
        path: 'gamification-rules',
        title: 'admin.gamification.section_rules',
        icon: 'Zap',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
      },
      {
        // Rewards are awards only; the inventory below is its own
        // system with its own toggle and section.
        id: 'gamification-rewards',
        path: 'gamification-rewards',
        title: 'admin.gamification.section_rewards',
        icon: 'Award',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
      },
      {
        id: 'gamification-inventory',
        path: 'gamification-inventory',
        title: 'admin.gamification.section_inventory',
        icon: 'Package',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
      },
      {
        // Achievements: its own toggle and surfaces, works with the
        // economy, rewards and inventory off. Opens to grant as well
        // as manage —
        // manual unlock/revoke is the grant right, configuration
        // inside stays manage-only.
        id: 'gamification-achievements',
        path: 'gamification-achievements',
        title: 'admin.gamification.section_achievements',
        icon: 'Medal',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY, PERMISSIONS.ECONOMY_GRANT],
      },
    ],
  },
];

/**
 * @param {AdminNavItem} item
 * @param {(permission: string) => boolean} hasPerm
 * @param {boolean} [isRoot]
 */
export const canOpenSection = (item, hasPerm, isRoot = false) =>
  item.rootOnly ? isRoot : item.anyOf?.some((key) => hasPerm(key)) === true;

/**
 * @param {(permission: string) => boolean} hasPerm
 * @param {boolean} [isRoot]
 */
export const canOpenAdmin = (hasPerm, isRoot = false) =>
  ADMIN_NAV_GROUPS.some((group) => group.children.some((item) => canOpenSection(item, hasPerm, isRoot)));

/**
 * Drop every section the viewer may not open, and every group that is left
 * without a section.
 *
 * A group whose children are all hidden is hidden too: an empty accordion
 * header that opens onto nothing is noise, and it leaks the existence of a
 * section the viewer is not allowed to reach.
 *
 * @param {AdminNavGroup[]} groups
 * @param {(permission: string) => boolean} hasPerm
 * @returns {AdminNavGroup[]}
 */
export const filterNavByPermissions = (groups, hasPerm, isRoot = false) => {
  if (!Array.isArray(groups) || typeof hasPerm !== 'function') return [];

  return groups
    .map((group) => ({
      ...group,
      children: (group.children || [])
        .filter((child) => {
          return canOpenSection(child, hasPerm, isRoot);
        })
        // A third-level tab is filtered by its own rights, independently of
        // its section: a section the viewer may open can still hide a child
        // they may not, and the section stays — it has other children.
        .map((child) => ({
          ...child,
          children: (child.children || []).filter((sub) => {
            if (!sub.anyOf || sub.anyOf.length === 0) return true;
            return sub.anyOf.some((permission) => hasPerm(permission));
          }),
        })),
    }))
    .filter((group) => group.children.length > 0);
};

/** @type {Partial<Record<string, { tab: string, sub: string | null }>>} */
const LEGACY_ECONOMY_TARGETS = {
  currency: { tab: 'gamification-economy', sub: 'currency' },
  requests: { tab: 'gamification-economy', sub: 'requests' },
  ledger: { tab: 'gamification-economy', sub: 'ledger' },
  shop: { tab: 'gamification-shop', sub: null },
  rules: { tab: 'gamification-rules', sub: null },
  awards: { tab: 'gamification-rewards', sub: null },
  items: { tab: 'gamification-inventory', sub: null },
};

/**
 * Where a legacy economy bookmark lands in the gamification group, or
 * null when the pair names no old economy surface. Both earlier shapes
 * resolve: the original third level (`?tab=economy&sub=ledger`) and the
 * flattened second level (`?tab=economy-ledger`). The result carries
 * BOTH coordinates — section and sub-tab — because the new sections
 * have a third level again, and landing on the section alone would
 * drop the bookmark's intent (a journal link opening on Currency).
 *
 * The target section must be present in `groups` (the permission-
 * filtered tree): a bookmark into a section the viewer may not open
 * resolves to null and the page falls back as for any hidden tab. The
 * sub-tab is returned even when that child is hidden for the viewer
 * (a grant-only holder following a currency link): the page's own
 * sub-tab fallback then picks their first visible child.
 *
 * @param {AdminNavGroup[]} groups
 * @param {string | null} tab
 * @param {string | null} sub
 * @returns {{ tab: string, sub: string | null } | null}
 */
export const resolveLegacyEconomyTab = (groups, tab, sub) => {
  // The rewards section's old third level: awards stayed, items moved
  // to the inventory section — a bookmarked ?sub=items lands there,
  // not on the awards list with the sub silently dropped.
  if (tab === 'gamification-rewards' && (sub === 'items' || sub === 'awards')) {
    const target = sub === 'items'
      ? { tab: 'gamification-inventory', sub: null }
      : { tab: 'gamification-rewards', sub: null };
    const visible = (groups || []).some((group) =>
      (group.children || []).some((child) => child.path === target.tab));
    return visible ? { ...target } : null;
  }
  let legacySub = null;
  if (tab === 'economy') {
    // A bare ?tab=economy (no sub) was the old section itself; it lands
    // on the economy section's first child.
    legacySub = sub || 'currency';
  } else if (typeof tab === 'string' && tab.startsWith('economy-')) {
    legacySub = tab.slice('economy-'.length);
  }
  if (!legacySub) return null;
  const target = LEGACY_ECONOMY_TARGETS[legacySub];
  if (!target) return null;
  const visible = (groups || []).some((group) =>
    (group.children || []).some((child) => child.path === target.tab));
  return visible ? { ...target } : null;
};

/**
 * The id of the group that holds a given section, or null when the section
 * is not in the tree (unknown path, or hidden by the permission filter).
 *
 * @param {AdminNavGroup[]} groups
 * @param {string} path
 * @returns {string | null}
 */
export const findGroupForTab = (groups, path) => {
  for (const group of groups) {
    if ((group.children || []).some((child) => child.path === path)) {
      return group.id;
    }
  }
  return null;
};

/**
 * The navigation item for a section path, or null when the section is not
 * in the tree (unknown path, or hidden by the permission filter).
 *
 * @param {AdminNavGroup[]} groups
 * @param {string} path
 * @returns {AdminNavItem | null}
 */
export const findNavItem = (groups, path) => {
  for (const group of groups || []) {
    for (const child of group.children || []) {
      if (child.path === path) return child;
    }
  }
  return null;
};

/**
 * The third-level tabs of a section (an already filtered tree), in display
 * order — the `sub` values the `?sub=` parameter may take there.
 *
 * @param {AdminNavGroup[]} groups
 * @param {string} path
 * @returns {AdminNavChild[]}
 */
export const collectVisibleSubTabs = (groups, path) => {
  const item = findNavItem(groups, path);
  return item?.children || [];
};

/**
 * Every section path of a (already filtered) tree, in display order.
 *
 * The admin page uses this to answer "can the requested `?tab=` be opened at
 * all?" — a bookmarked or hand-typed `?tab=audit` must not leave the panel
 * blank for someone without the audit right.
 *
 * @param {AdminNavGroup[]} groups
 * @returns {string[]}
 */
export const collectVisibleTabPaths = (groups) =>
  (groups || []).flatMap((group) => (group.children || []).map((child) => child.path));
