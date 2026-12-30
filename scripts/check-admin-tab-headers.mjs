import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Admin tab header contract (owner decisions, 2026-12-17 + 2026-12-27):
// a tab surface opens with the shared AdminTabHeader — header card
// (title + at most one description), optional actions card, description
// in exactly ONE of the two cards, view switchers in the list card
// header. A tab that is one list with no description (users, roles)
// carries its title as the list title via AdminListHead instead of a
// duplicate header card, and a list's create action sits opposite the
// list title, never alone in an actions card.
//
// Allowlist (genuine non-tab headers, not checked as tab surfaces):
//   - AdminSidebar (navigation chrome, not a tab)
//   - DesignCardEditor inside DesignsTab (opened design card, not a tab;
//     its .designs-header__title section heads stay)
//   - section/stat card titles inside a tab (ui-subtitle card heads,
//     visits KPI cards, push/mailing section cards) — card titles, not
//     tab headers
//   - categories "Category Groups" list label (distinguishes the two
//     lists; not the tab title)
//   - staged save/discard rows (smiles/reactions UnsavedChangesActions)
//     and form submit rows — form actions, not header actions
//
// Run: node scripts/check-admin-tab-headers.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

// The shared component: header card + optional actions card, no view
// switcher, description rendered in one place per card.
const header = read('../src/components/admin/AdminTabHeader.jsx');
check('AdminTabHeader renders header card', header.includes('admin-tab-header'));
check('AdminTabHeader renders actions inside the header card',
  header.includes('actions ?') && header.includes('admin-tab-actions__buttons')
  && !header.includes('ui-card admin-tab-actions'));
check('AdminTabHeader carries no view switcher',
  !header.includes('AdminViewToggle'));

// Every tab surface renders the shared header (minimum render sites:
// AdminPage = features/security/categories/audit (users/roles are
// single lists titled by AdminListHead);
// DesignsTab = defaults/custom/builtin; gamification sections =
// economy 5 (currency/requests/journal + loading/no-permission),
// rewards/inventory/shop/rules/achievements 1 each;
// ReactionsManager = main +
// loading/error; backups local/cloud are separate files).
const surfaces = [
  ['../src/pages/AdminPage.jsx', 4],
  ['../src/components/admin/DesignsTab.jsx', 1],
  ['../src/components/admin/AssetsTab.jsx', 1],
  ['../src/components/admin/ProfileFieldsTab.jsx', 1],
  ['../src/components/admin/PremoderationTab.jsx', 1],
  ['../src/components/admin/SmilesTab.jsx', 1],
  ['../src/components/admin/ReactionsManager.jsx', 1],
  ['../src/components/admin/PushSettingsTab.jsx', 1],
  ['../src/components/admin/VisitsTab.jsx', 1],
  ['../src/components/admin/AdminSecretsSettings.jsx', 1],
  ['../src/components/admin/EmailTemplatesSettings.jsx', 1],
  ['../src/components/admin/GatePagesSettings.jsx', 1],
  ['../src/components/admin/AdminAuthProvidersSettings.jsx', 1],
  ['../src/components/admin/MassMailingTab.jsx', 1],
  ['../src/components/admin/BackupsTab.jsx', 1],
  ['../src/components/admin/BackupCloudTab.jsx', 1],
  ['../src/components/admin/gamification/EconomySection.jsx', 5],
  ['../src/components/admin/gamification/ShopSection.jsx', 1],
  ['../src/components/admin/gamification/RulesSection.jsx', 1],
  ['../src/components/admin/gamification/RewardsSection.jsx', 1],
  ['../src/components/admin/gamification/InventorySection.jsx', 1],
  ['../src/components/admin/gamification/AchievementsSection.jsx', 1],
];
for (const [file, min] of surfaces) {
  const src = read(file);
  const count = (src.match(/<AdminTabHeader/g) || []).length;
  check(`${file} renders AdminTabHeader >= ${min} (found ${count})`, count >= min);
  check(`${file} imports AdminTabHeader`, src.includes('AdminTabHeader'));
  // No usage passes BOTH description and actionsDescription (the
  // description lives in exactly one card). Usage blocks are the text
  // between <AdminTabHeader and its closing /> or >.
  for (const block of src.match(/<AdminTabHeader[\s\S]*?(?:\/>|>)/g) || []) {
    check(`${file} usage does not duplicate description`,
      !(block.includes('description=') && block.includes('actionsDescription=')));
    check(`${file} usage carries no view switcher`,
      !block.includes('AdminViewToggle'));
  }
}

// Dead ad-hoc header classes must not return.
const banned = [
  'smiles-admin-tab-header',
  'profile-fields-intro',
  'backups-header',
  'admin-settings__head',
  'economy-admin__title',
  'gate-pages-settings__header',
  'auth-providers__header',
];
for (const [file] of surfaces) {
  const src = read(file);
  for (const cls of banned) {
    check(`${file} has no ad-hoc header class ${cls}`, !src.includes(cls));
  }
}

if (failures > 0) {
  console.error(`check-admin-tab-headers: ${failures} failure(s)`);
  process.exit(1);
}
const adminPage = read('../src/pages/AdminPage.jsx');
check('AdminPage lists carry AdminListHead titles',
  (adminPage.match(/<AdminListHead/g) || []).length >= 4);
check('view toggle is the compact strip', adminPage.includes('ui-tabs-wrap--sm'));

console.log('admin-tab-headers OK - tab headers shared, single lists titled by AdminListHead, switchers in list heads');
