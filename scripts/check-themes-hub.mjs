// Designer hub gate (Theme Sandbox S10/H2).
//
// Pins the hub's contract so it cannot silently rot back into a
// client-filtered clone of the admin:
//   1. /themes route admits any signed-in account (the assignment list
//      on each card is the right, no permission gates it), inside the
//      forum Layout.
//   2. The hub list comes from the authorised fetch (fetchMyDesigns),
//      filtered on the server's assigned_to_me — never the shared
//      actor-blind getDesigns cache, never assigned_user_ids.
//   3. Edit opens the ONE shared DesignCardEditor in designer mode
//      (manage holders get admin mode) — no forked editor markup.
//   4. The editor's designer mode hides the assignment picker and the
//      forum-default try-row; the hub cards offer only
//      Preview / Sandbox / Edit (no create/clone/delete/import).
//   5. The sandbox header returns a designer to /themes.
//   6. Hub + sandbox-return strings exist in EN and RU.
//
// Run: node scripts/check-themes-hub.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const app = read('../src/App.jsx');
const authProvider = read('../src/contexts/AuthProvider.jsx');
const protectedRoute = read('../src/components/common/ProtectedRoute.jsx');
const designWrite = read('../src/api/design-write.js');
const designsApi = read('../src/api/designs.js');
const assignment = read('../src/api/design-assignment.js');
const themesPage = read('../src/pages/ThemesPage.jsx');
const themesList = read('../src/components/themes/ThemesList.jsx');
const themeCard = read('../src/components/themes/ThemeCard.jsx');
const editor = read('../src/components/designs/DesignCardEditor.jsx');
const navbar = read('../src/components/layout/Navbar.jsx');
const authResources = read('../src/api/auth-resources.js');
const meProjection = read('../src/api/me-projection.js');
const sandboxHeader = read('../src/features/sandbox/components/SandboxHeader.jsx');
const dictionary = read('../src/i18n/dictionary.js');

let failures = 0;
const check = (ok, label) => {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
};

// 1. Route + gate.
check(
  app.includes('path="/themes"')
    && !app.includes('EDIT_ASSIGNED_DESIGNS')
    && app.includes('<Route path="/themes" element={<ProtectedRoute><Layout><ThemesPage /></Layout></ProtectedRoute>} />'),
  '/themes admits signed-in accounts inside Layout, no designer permission',
);
// Cold deep-link race (found on the stand, H2): before the /me
// projection answers, a custom role's rights are invisible to the
// client, so a permission gate must WAIT instead of bouncing home.
check(
  authProvider.includes('permissionsReady')
    && authProvider.includes('applyEffectivePermissions')
    && protectedRoute.includes('if (!permissionsReady)'),
  'ProtectedRoute waits for the /me projection on permission gates',
);

// 2. Authorised list, server-stamped filter.
check(
  designsApi.includes('export const fetchMyDesigns')
    && designsApi.includes("d.assignedToMe === true"),
  'fetchMyDesigns filters on the server assigned_to_me flag',
);
check(
  !themesPage.includes('getDesigns(') && !themesPage.includes('assignedUserIds'),
  'ThemesPage never reads the shared cache or a raw assigned uid',
);
check(
  themesPage.includes('fetchMyDesigns()'),
  'ThemesPage loads through the authorised fetch',
);

// 3. One shared editor, mode by rights.
check(
  themesPage.includes("import DesignCardEditor from '../components/designs/DesignCardEditor';")
    && themesPage.includes("canManage ? 'admin' : 'designer'"),
  'hub Edit opens the shared editor in the rights-based mode',
);
check(
  !themesPage.includes('CodeEditorField') && !themesList.includes('CodeEditorField'),
  'hub does not fork the editor markup',
);

// 4. Designer mode affordances + hub card actions.
check(
  editor.includes('!isDefaultTarget && !isDesignerMode')
    && editor.includes('canApplyDetailDesign && !isDesignerMode'),
  'editor hides assignment + forum-default actions in designer mode',
);
// The S9 server refuses a designer PATCH carrying assigned_user_ids
// outright, so the save must drop the field in designer mode — found
// on the stand when the hub save silently failed with the picker
// hidden but the stale form value still riding the payload.
check(
  editor.includes('prepareDesignEdit(savePayload, isDesignerMode, savedFieldsRef)')
    && /if \(isDesignerMode\)\s*\{\s*dropDesignerAssignment\(savePayload\)/.test(designWrite)
    && designWrite.includes('delete savePayload.assignedUserIds'),
  'editor drops assignedUserIds from the save payload in designer mode',
);
// Assigned-designer chips render from the card payload's assigned_users
// (server-enriched nickname/avatar under the manage_designs gate) —
// never by fetching /api/aerun/users/{id} per assigned account on open.
check(
  designsApi.includes('...projectDesignAssignment(raw)')
    && assignment.includes('raw.assigned_users')
    && editor.includes('...assignmentForm(card)')
    && assignment.includes('card.assignedUsers')
    && !assignment.includes('/api/aerun/users/')
    && !editor.includes('/api/aerun/users/'),
  'assigned chips come from assigned_users, no per-account fetch in the editor',
);
for (const action of ['onPreview', 'onSandbox', 'onEdit']) {
  check(themeCard.includes(action), `ThemeCard wires ${action}`);
}
check(
  !themeCard.includes('Trash2') && !themeCard.includes('Copy') && !themeCard.includes('Download') && !themeCard.includes('PlusCircle'),
  'ThemeCard offers no create/clone/delete/export affordances',
);
check(
  themesList.includes('ForumEmptyState'),
  'empty assignment renders ForumEmptyState',
);

// 4b. Discoverability: the hub is linked from the navbar exactly for
// accounts with an assigned card (the /me has_assigned_designs flag) —
// a route nobody links to is a route the hired designer never finds.
check(
  authProvider.includes('has_assigned_designs')
    && navbar.includes('hasAssignedDesigns')
    && navbar.includes('to="/themes"'),
  'navbar links /themes for accounts with assigned designs',
);
// On an open forum the navbar flag arrives ONLY through the /me poll
// projection in auth-resources; if the projection drops the field, the
// link silently never appears (the 2026-12-16 stand report).
check(
  meProjection.includes('has_assigned_designs: me?.has_assigned_designs === true')
    && authResources.includes("import { projectEffectivePermissions } from './me-projection.js';")
    && authResources.split('export const subscribeToEffectivePermissions =')[1]?.split('intervalMs:')[0]
      .replace(/\s+/g, ' ').includes("const me = await sendApi('/api/aerun/me'); return projectEffectivePermissions(me);"),
  '/me poll projection carries has_assigned_designs to the navbar',
);

// 5. Sandbox return link for designers.
check(
  sandboxHeader.includes('canGoThemes')
    && sandboxHeader.includes('to="/themes"')
    && sandboxHeader.includes("t('sandbox.back_to_themes')"),
  'sandbox header returns designers to /themes',
);

// 6. Dictionary keys in both languages.
for (const key of [
  'back_to_themes:',
  'title: "Designs"',
  'empty_title: "No designs assigned yet"',
]) {
  check(dictionary.includes(key), `dictionary (en) has ${key}`);
}
for (const key of [
  'back_to_themes:',
  'title: "Дизайны"',
  'empty_title: "Дизайны ещё не назначены"',
]) {
  check(dictionary.includes(key), `dictionary (ru) has ${key}`);
}

if (failures) {
  console.error(`themes-hub check FAILED (${failures})`);
  process.exit(1);
}
console.log('themes-hub OK - /themes gate, authorised list, shared editor modes, sandbox return');
