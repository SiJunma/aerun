import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Admin tab routing contract: the URL is the tab state at every level.
//   ?tab=<section>            level-2 section
//   ?tab=<section>&sub=<sub>  level-3 child (settings/smiles/backups/
//                             gamification-economy/gamification-rewards)
//   &design=<id|key>          open design card, scoped to designs-* tabs
// A user-initiated switch PUSHES history (Back/Forward walks tabs, reload
// restores); normalization (legacy bookmarks, unknown/hidden values,
// permission fallback) REPLACES. Unrelated params survive a switch; the
// scoped params (sub, design) are dropped when leaving their surface.
// All writes go through useAdminTabRoute — a raw useSearchParams in an
// admin component is how the old replace-only, param-nuking setters
// crept in, so it is banned here.
//
// Deliberately NOT route state (allowlist, presentation/form state only):
//   - table/list view toggle (AdminPage useAdminView, localStorage)
//   - sidebar group accordion + collapse (AdminSidebar collapsedGroups)
//   - filters, pagination, search strings, form modes, open spoiler
//     cards, modal/selection state in every admin tab component
// A new tab-like switcher that selects WHICH panel shows must write the
// URL through the hook instead of useState.
//
// Run: node scripts/check-admin-tab-routes.mjs
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const hook = read('../src/hooks/useAdminTabRoute.js');
const adminPage = read('../src/pages/AdminPage.jsx').replaceAll('\r\n', '\n');
const designsTab = read('../src/components/admin/DesignsTab.jsx');
const themesPage = read('../src/pages/ThemesPage.jsx');
const sandboxPage = read('../src/features/sandbox/SandboxPage.jsx');

let failures = 0;
const check = (label, ok) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

// The shared hook: push by default, replace only on request, preserves
// unrelated params, no-ops an unchanged update (no duplicate entries).
check('hook pushes by default, replaces only when asked',
  hook.includes('{ replace: options.replace === true }'));
check('hook preserves unrelated params', hook.includes('new URLSearchParams(searchParams)'));
check('hook no-ops unchanged updates', hook.includes('if (!changed) return;'));

// AdminPage: section/sub switches push and drop scoped params; the
// canonicalization effect replaces, including the permission fallback.
check('AdminPage uses the shared hook', adminPage.includes('useAdminTabRoute()'));
check('section switch drops scoped sub/design',
  adminPage.includes('{ tab: k, sub: null, design: null }'));
check('re-clicking the open section is a no-op',
  adminPage.includes('if (k === activeTab) return;'));
check('sub switch pushes with tab pinned',
  adminPage.includes('{ tab: activeTab, sub, design: null }'));
check('normalization replaces', adminPage.includes(
  "design: activeTab.startsWith('designs-') ? searchParams.get('design') : null,\n      },\n      { replace: true }"));
check('permission fallback uses the same normalization and first visible section',
  adminPage.includes('visibleTabPaths.includes(normalizedTab)') &&
  adminPage.includes("visibleTabPaths[0] ?? ''") &&
  adminPage.includes('tab: activeTab,') && adminPage.includes('sub: activeSubTab,'));
// The permission fallback now feeds the same canonicalization effect.
check('no other replace writes in AdminPage',
  adminPage.split('{ replace: true }').length - 1 === 1);
check('no replace writes in DesignsTab',
  !designsTab.includes('{ replace: true }'));
check('legacy bookmarks still resolve',
  adminPage.includes("requestedTab === 'designs'") && adminPage.includes('resolveLegacyEconomyTab'));
check('legacy economy resolution carries the sub-tab into canonicalization',
  adminPage.includes('legacyEconomyTab.sub') && adminPage.includes('effectiveRequestedSub'));

// DesignsTab: the open card is a history step both ways.
check('DesignsTab uses the shared hook', designsTab.includes('useAdminTabRoute()'));
check('design open/close writes the param without replace',
  designsTab.includes('navigateAdminParams({ design: identity || null })'));
check('Back without ?design= closes the card',
  designsTab.includes('if (!designParam && showDetail && editingTarget)'));

// Design surfaces reachable from admin: the designer hub editor
// (?theme=<id>) and the theme sandbox story (?story=, ?vars=) follow
// the same contract — open/select pushes, Back closes/returns.
check('themes hub editor open/close pushes (no replace)',
  !themesPage.includes('{ replace: true }')
  && themesPage.includes("next.set('theme', design.id)")
  && themesPage.includes("next.delete('theme')"));
check('themes hub Back without ?theme= closes the editor',
  themesPage.includes('if (!themeParam) {'));
check('sandbox story is derived from ?story=',
  sandboxPage.includes("STORIES.some((story) => story.id === searchParams.get('story'))"));
check('sandbox variables panel rides ?vars=',
  sandboxPage.includes("parseBooleanParam(searchParams.get('vars'))"));

// No admin surface writes search params outside the hook.
const adminDir = fileURLToPath(new URL('../src/components/admin/', import.meta.url));
const adminFiles = readdirSync(adminDir, { recursive: true })
  .filter((file) => file.endsWith('.jsx') || file.endsWith('.js'));
for (const file of adminFiles) {
  const source = readFileSync(`${adminDir}${file}`, 'utf8');
  check(`${file} has no raw useSearchParams`, !source.includes('useSearchParams'));
}
check('AdminPage has no raw useSearchParams', !adminPage.includes('useSearchParams'));

if (failures) {
  console.error(`admin-tab-routes check FAILED (${failures})`);
  process.exit(1);
}
console.log('admin-tab-routes OK - tab/sub/design in the URL, switches push, normalization replaces');
