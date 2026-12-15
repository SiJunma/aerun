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
 * @property {AdminNavChild[]} [children]  Third-level tabs, rendered by the
 *   sidebar under this section (`.ui-subnav`) when it is open. A child is
 *   NOT a section of its own: it shares the parent's `?tab=` and only adds
 *   `?sub=`, so the page keeps rendering the parent while the child picks
 *   which part of it shows. Children are filtered by their own `anyOf`,
 *   independently of the parent — a viewer who may manage reactions but
 *   not the forum still sees the Reactions child, and nothing else.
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
        anyOf: [PERMISSIONS.MANAGE_FORUM],
        children: [
          {
            id: 'settings-features',
            sub: 'features',
            title: 'admin.settings.subtab_features',
            icon: 'ToggleLeft',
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
        // Chief-admin only (PLAN_Admin_Backups.md). Gated on
        // `view_raw_ip` -- the one permission an ordinary administrator
        // does NOT hold by default (adminDefaultPermissions reserves
        // it for root) -- so the section is visible to the chief
        // admin out of the box and to nobody else unless root grants
        // the key. The server is the real prohibition: every backup
        // route refuses non-root callers with 403 (requireRoot in
        // run.go), so visibility here is only the front-end half.
        anyOf: [PERMISSIONS.VIEW_RAW_IP],
        children: [
          {
            id: 'backups-local',
            sub: 'local',
            title: 'admin.backups.subtab_local',
            icon: 'DatabaseBackup',
            anyOf: [PERMISSIONS.VIEW_RAW_IP],
          },
          {
            id: 'backups-cloud',
            sub: 'cloud',
            title: 'admin.backups.subtab_cloud',
            icon: 'CloudUpload',
            anyOf: [PERMISSIONS.VIEW_RAW_IP],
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
    // Economy (CONCEPT_ECONOMY.md §2): a second-level section with the
    // third level inside it. Visible while the master toggle is OFF too —
    // the section is how the module gets configured before enabling.
    // Each child carries its own right: config under manage_economy,
    // the journal under view_economy_logs, and shop/items/rules/awards
    // sections land with their phases.
    id: 'economyGroup',
    title: 'admin.economy.nav_group',
    icon: 'Coins',
    children: [
      {
        id: 'economy',
        path: 'economy',
        title: 'admin.tabs.economy',
        icon: 'Coins',
        anyOf: [
          PERMISSIONS.MANAGE_ECONOMY,
          PERMISSIONS.ECONOMY_GRANT,
          PERMISSIONS.VIEW_ECONOMY_LOGS,
        ],
        children: [
          {
            id: 'economy-currency',
            sub: 'currency',
            title: 'admin.economy.subtab_currency',
            icon: 'Coins',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-shop',
            sub: 'shop',
            title: 'admin.economy.subtab_shop',
            icon: 'ShoppingBag',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-items',
            sub: 'items',
            title: 'admin.economy.subtab_items',
            icon: 'Package',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-rules',
            sub: 'rules',
            title: 'admin.economy.subtab_rules',
            icon: 'Zap',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-awards',
            sub: 'awards',
            title: 'admin.economy.subtab_awards',
            icon: 'Award',
            anyOf: [PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-requests',
            sub: 'requests',
            title: 'admin.economy.subtab_requests',
            icon: 'Inbox',
            anyOf: [PERMISSIONS.ECONOMY_GRANT, PERMISSIONS.MANAGE_ECONOMY],
          },
          {
            id: 'economy-ledger',
            sub: 'ledger',
            title: 'admin.economy.subtab_ledger',
            icon: 'ScrollText',
            anyOf: [PERMISSIONS.VIEW_ECONOMY_LOGS],
          },
        ],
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
      children: (group.children || [])
        .filter((child) => {
          if (!child.anyOf || child.anyOf.length === 0) return true;
          return child.anyOf.some((permission) => hasPerm(permission));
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
