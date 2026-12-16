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
 * reachable by an approver, by a banner or by a role changer, and each of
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
 * @typedef {Object} AdminNavItem
 * @property {string} id          Stable identifier, also used as the React key.
 * @property {string} path        Value of the `?tab=` search parameter.
 * @property {string} title       i18n key of the label.
 * @property {string} icon        Name of the lucide-react icon.
 * @property {string[]} [anyOf]   Visible when the viewer holds ANY of these.
 * @property {string} [legacySub] The `?sub=` value this section carried when
 *   it lived one level deeper (see LEGACY_SUB_TAB_REDIRECTS below).
 *
 * TWO LEVELS ONLY (owner, 2026-12-15): a group header and its sections.
 * Sections that used to be a third level (`?tab=economy&sub=ledger`) are
 * ordinary second-level sections now (`?tab=economy-ledger`); flattening
 * them into the group they belonged to is the whole point — a parent row
 * that only opens onto its children adds a click and a nesting indent
 * without adding information. The old bookmarked URLs keep working through
 * LEGACY_SUB_TAB_REDIRECTS.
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
        id: 'smiles-reactions',
        path: 'smiles-reactions',
        title: 'admin.reactions.subtab_reactions',
        icon: 'SmilePlus',
        anyOf: [PERMISSIONS.MANAGE_REACTIONS],
        legacySub: 'reactions',
      },
      {
        id: 'smiles-stickers',
        path: 'smiles-stickers',
        title: 'admin.reactions.subtab_smiles',
        icon: 'Smile',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'smiles',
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
        id: 'settings-features',
        path: 'settings-features',
        title: 'admin.settings.subtab_features',
        icon: 'ToggleLeft',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'features',
      },
      {
        id: 'settings-security',
        path: 'settings-security',
        title: 'admin.settings.subtab_security',
        icon: 'Shield',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'security',
      },
      {
        id: 'settings-secrets',
        path: 'settings-secrets',
        title: 'admin.settings.subtab_secrets',
        icon: 'KeyRound',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'secrets',
      },
      {
        id: 'settings-email',
        path: 'settings-email',
        title: 'admin.settings.subtab_email',
        icon: 'Mail',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'email',
      },
      {
        id: 'settings-gate-pages',
        path: 'settings-gate-pages',
        title: 'admin.settings.subtab_gate_pages',
        icon: 'DoorOpen',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'gate-pages',
      },
      {
        id: 'settings-providers',
        path: 'settings-providers',
        title: 'admin.settings.subtab_providers',
        icon: 'KeyRound',
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        legacySub: 'providers',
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
        // Chief-admin only (PLAN_Admin_Backups.md). Gated on
        // `view_raw_ip` so the section is visible to whoever holds the
        // key. The SERVER is the real prohibition: every backup route
        // refuses non-root callers with 403 (requireRoot in run.go), so
        // visibility here is only the front-end half — an administrator
        // may see the section, but the routes still refuse them.
        id: 'backups-local',
        path: 'backups-local',
        title: 'admin.backups.subtab_local',
        icon: 'DatabaseBackup',
        anyOf: [PERMISSIONS.VIEW_RAW_IP],
        legacySub: 'local',
      },
      {
        id: 'backups-cloud',
        path: 'backups-cloud',
        title: 'admin.backups.subtab_cloud',
        icon: 'CloudUpload',
        anyOf: [PERMISSIONS.VIEW_RAW_IP],
        legacySub: 'cloud',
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
    // Economy (CONCEPT_ECONOMY.md §2): its own group of second-level
    // sections. Visible while the master toggle is OFF too — the sections
    // are how the module gets configured before enabling. Each section
    // carries its own right: config under manage_economy, the journal
    // under view_economy_logs.
    id: 'economyGroup',
    title: 'admin.economy.nav_group',
    icon: 'Coins',
    children: [
      {
        id: 'economy-currency',
        path: 'economy-currency',
        title: 'admin.economy.subtab_currency',
        icon: 'Coins',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'currency',
      },
      {
        id: 'economy-shop',
        path: 'economy-shop',
        title: 'admin.economy.subtab_shop',
        icon: 'ShoppingBag',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'shop',
      },
      {
        id: 'economy-items',
        path: 'economy-items',
        title: 'admin.economy.subtab_items',
        icon: 'Package',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'items',
      },
      {
        id: 'economy-rules',
        path: 'economy-rules',
        title: 'admin.economy.subtab_rules',
        icon: 'Zap',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'rules',
      },
      {
        id: 'economy-awards',
        path: 'economy-awards',
        title: 'admin.economy.subtab_awards',
        icon: 'Award',
        anyOf: [PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'awards',
      },
      {
        id: 'economy-requests',
        path: 'economy-requests',
        title: 'admin.economy.subtab_requests',
        icon: 'Inbox',
        anyOf: [PERMISSIONS.ECONOMY_GRANT, PERMISSIONS.MANAGE_ECONOMY],
        legacySub: 'requests',
      },
      {
        id: 'economy-ledger',
        path: 'economy-ledger',
        title: 'admin.economy.subtab_ledger',
        icon: 'ScrollText',
        anyOf: [PERMISSIONS.VIEW_ECONOMY_LOGS],
        legacySub: 'ledger',
      },
    ],
  },
];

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
export const filterNavByPermissions = (groups, hasPerm) => {
  if (!Array.isArray(groups) || typeof hasPerm !== 'function') return [];

  return groups
    .map((group) => ({
      ...group,
      children: (group.children || []).filter((child) => {
        if (!child.anyOf || child.anyOf.length === 0) return true;
        return child.anyOf.some((permission) => hasPerm(permission));
      }),
    }))
    .filter((group) => group.children.length > 0);
};

/**
 * The `?tab=` value a legacy `?tab=<parent>&sub=<legacySub>` URL resolves
 * to, or null when the pair names no flattened section. The navigation used
 * to be three levels deep; the admin page translates bookmarked links
 * through this map instead of bouncing them to the first visible section.
 *
 * @param {AdminNavGroup[]} groups
 * @param {string | null} tab
 * @param {string | null} sub
 * @returns {string | null}
 */
export const findLegacySubTabPath = (groups, tab, sub) => {
  if (!tab || !sub) return null;
  for (const group of groups || []) {
    for (const child of group.children || []) {
      // The old parent may itself be the sub's own name: the stickers page
      // was `?tab=smiles&sub=smiles`, where the section and its only-backed
      // child shared the word. Require the parent prefix OR the parent IS
      // the old section the sub hung under.
      if (child.legacySub === sub && (child.path.startsWith(`${tab}-`) || child.path === `${tab}-${sub}`)) {
        return child.path;
      }
    }
  }
  return null;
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
