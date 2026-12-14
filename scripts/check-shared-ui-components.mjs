// check-shared-ui-components.mjs — the shared UI base + modifier layer principle, enforced.
//
// Shared primitives live once in src/styles/ui.css (imported from src/main.jsx).
// Contexts (admin, modals, profile, common controls) use the neutral .ui-*
// base classes and layer only their visual delta on top when needed — never
// copying base rules into per-tab files, and never using a contextual class
// (e.g. .admin-btn) without its .ui-* base class.
//
// Asserted here:
//   1. no react-bootstrap import in a covered file (AdminSidebar is exempt:
//      its Offcanvas / OverlayTrigger / Tooltip wait for the Sprint H
//      migration);
//   2. no inline style={{...}} in a covered file;
//   3. no Bootstrap utility class in a covered file's className values;
//   4. no duplicated CSS rule body across the covered CSS files (a body
//      counts when it has at least two declarations and at least one
//      non-colour declaration — a pure colour set is a token application,
//      not a copied component);
//   5. none of the removed per-tab copies of a shared class is back
//      (denylist), and no standalone .ui-* base rule is declared in tab CSS;
//   6. every ui-* class a covered file uses is defined in src/styles/ui.css
//      (pure DOM hooks in PURE_HOOK_CLASSES excepted);
//   7. src/styles/ui.css is imported once from src/main.jsx, AdminPage wraps
//      every tab in <div className="admin-tab" data-tab={activeTab}>, and
//      deleted legacy stylesheets (admin.css, AdminSidebar.css) stay gone;
//   8. layer discipline across all of src/;
//   9. admin badge base, ban-until clear, backups layering/grid, and
//      switch/permission-chip/status colours as theme tokens.
//      - no contextual primitive class (e.g. admin-btn, admin-card, ...)
//        appears in JSX without its matching ui-* base class in the same
//        className attribute;
//      - no standalone contextual selector (e.g. .admin-btn { ... }) appears
//        in CSS without its .ui-* base class attached to the same element.
//
// Run: node scripts/check-shared-ui-components.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const walkSrc = (dir, extRe, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSrc(full, extRe, out);
    else if (extRe.test(entry.name)) out.push(full);
  }
  return out;
};

// The themed surfaces. The older Bootstrap-based surfaces (AdminPage inline
// sections, AdminSecretsSettings, EmailTemplatesSettings) are exempt until
// their theming-branch migration.
const JSX_FILES = [
  '../src/components/admin/DesignsTab.jsx',
  '../src/components/designs/DesignCardEditor.jsx',
  '../src/components/admin/AssetsTab.jsx',
  '../src/components/admin/SmilesTab.jsx',
  '../src/components/admin/SmilesReactionsTab.jsx',
  '../src/components/admin/ReactionsManager.jsx',
  '../src/components/admin/VisitsTab.jsx',
  '../src/components/admin/FaviconUploader.jsx',
  '../src/components/admin/AdminAuthProvidersSettings.jsx',
  '../src/components/admin/PushSettingsTab.jsx',
  '../src/components/admin/CodeEditor.jsx',
  '../src/components/admin/CodeEditorField.jsx',
  '../src/components/admin/RecentVisitsTable.jsx',
  '../src/components/admin/SuspiciousActivitySection.jsx',
  '../src/components/admin/TopTopicsTable.jsx',
  '../src/components/admin/RankedBarList.jsx',
  '../src/components/admin/DailyVisitsChart.jsx',
  '../src/components/admin/HourlyDistributionChart.jsx',
  '../src/components/admin/WeeklyDistributionChart.jsx',
  '../src/components/admin/UserRecentIPsPanel.jsx',
  '../src/components/common/UnsavedChangesButton.jsx',
  // Shared page atoms rendered on the topic-list pages (NewRepliesPage
  // included): native markup only, the look lives in src/styles/ui.css.
  '../src/components/common/ForumEmptyState.jsx',
  '../src/components/common/ForumTabs.jsx',
  '../src/components/common/ProfileHeroUploader.jsx',
  // DraftsPage (Sprint D remainder, 2026-12-10): native markup only,
  // the look lives in src/styles/drafts.css.
  '../src/pages/DraftsPage.jsx',
  // MembersPage (Sprint C, 2026-12-10): shared .ui-* primitives carry the
  // base look (form controls, card, tabs, avatar, empty state); the page
  // file owns only its layout delta in src/styles/members.css.
  '../src/pages/MembersPage.jsx',
  '../src/components/modals/AdminIPModal.jsx',
  '../src/components/modals/BanIPModal.jsx',
  // Sidebar: covered by checks 2-3, exempt from check 1 (Offcanvas/Tooltip).
  '../src/components/admin/AdminSidebar.jsx',
  // Profile (Stage 1 reorg + Stage 2 theming)
  '../src/pages/ProfilePage.jsx',
  '../src/components/profile/ProfileSkeleton.jsx',
  '../src/components/profile/SecurityTab.jsx',
  '../src/components/profile/preview/ProfilePreviewLayout.jsx',
  '../src/components/profile/preview/ProfileUserCard.jsx',
  '../src/components/profile/preview/ProfileHeaderActions.jsx',
  '../src/components/profile/preview/tabs/ProfileAboutTab.jsx',
  '../src/components/profile/preview/tabs/ProfileCharactersTab.jsx',
  '../src/components/profile/preview/tabs/ProfileReputationTab.jsx',
  '../src/components/profile/preview/tabs/ProfilePostsTab.jsx',
  '../src/components/profile/dashboard/ProfileDashboardLayout.jsx',
  '../src/components/profile/dashboard/ProfileEditSidebar.jsx',
  '../src/components/profile/dashboard/ProfileDashboardHeader.jsx',
  '../src/components/profile/dashboard/tabs/ProfilePreviewTabContent.jsx',
  '../src/components/profile/dashboard/tabs/ProfileAccountCard.jsx',
  '../src/components/profile/dashboard/tabs/ProfileAdditionalFieldsCard.jsx',
  '../src/components/profile/dashboard/tabs/ProfileCharactersManager.jsx',
  '../src/components/profile/dashboard/tabs/ProfilePreferencesCard.jsx',
  '../src/components/profile/dashboard/tabs/ProfileNotificationsCard.jsx',
  '../src/components/profile/dashboard/tabs/ProfileSecurityCard.jsx',
  '../src/components/profile/dashboard/tabs/ProfileModerationCard.jsx',
  '../src/components/profile/modals/CharacterEditModal.jsx',
  '../src/components/profile/modals/ReputationVoteModal.jsx',
];
const REACT_BOOTSTRAP_EXEMPT = new Set(['../src/components/admin/AdminSidebar.jsx']);

const CSS_FILES = [
  '../src/styles/ui.css',
  '../src/components/admin/DesignsTab.css',
  '../src/components/admin/AssetsTab.css',
  '../src/components/admin/SmilesTab.css',
  '../src/components/admin/ReactionsManager.css',
  '../src/components/admin/VisitsTab.css',
  '../src/components/admin/FaviconUploader.css',
  '../src/components/admin/AdminAuthProvidersSettings.css',
  '../src/styles/profile.css',
  '../src/styles/members.css',
];
const MAIN_JSX = '../src/main.jsx';
const ADMIN_PAGE = '../src/pages/AdminPage.jsx';
const ADMIN_SECRETS = '../src/components/admin/AdminSecretsSettings.jsx';

const failures = [];
const fail = (message) => failures.push(message);

// ── 1-3. JSX hygiene ──────────────────────────────────────────────────────

const BOOTSTRAP_UTILITIES = new Set([
  'd-flex', 'd-inline-flex', 'd-block', 'd-inline-block', 'd-none', 'd-grid',
  'flex-row', 'flex-column', 'flex-wrap', 'flex-nowrap',
  'align-items-start', 'align-items-center', 'align-items-end',
  'justify-content-start', 'justify-content-center', 'justify-content-between', 'justify-content-end',
  'text-muted', 'text-center', 'text-start', 'text-end', 'text-danger', 'text-warning',
  'text-success', 'text-primary', 'text-secondary', 'text-nowrap', 'text-truncate', 'text-uppercase',
  'fw-bold', 'fw-normal', 'fw-light', 'small', 'lead',
  'w-100', 'w-50', 'h-100', 'rounded', 'rounded-circle', 'shadow', 'shadow-sm',
  'border', 'border-0', 'bg-light', 'bg-dark', 'bg-white', 'bg-transparent',
  'float-start', 'float-end', 'position-relative', 'position-absolute',
  'overflow-hidden', 'overflow-auto', 'sticky-top', 'fixed-top', 'visually-hidden',
  'list-unstyled', 'container', 'row', 'col',
  'nav', 'nav-tabs', 'nav-item', 'nav-link', 'active',
  'btn', 'btn-primary', 'btn-secondary', 'btn-danger', 'btn-sm',
  'form-control', 'form-label', 'form-check', 'form-select', 'form-text',
  'alert', 'card', 'modal', 'table',
]);
const BOOTSTRAP_UTILITY_RE = /^(m|p)[btesxy]?-\d+$|^gap-\d+$|^col-\d+$|^fs-\d+$|^opacity-\d+$/;

const classNameValues = (source) => {
  const values = [];
  const re = /className=(?:"([^"]*)"|\{`([^`]*)`\}|\{'([^']*)'\})/g;
  let m;
  while ((m = re.exec(source)) !== null) {
    const raw = m[1] ?? m[2] ?? m[3] ?? '';
    // Replace ${...} expressions with spaces, preserving static string literals inside ternaries.
    const staticText = raw.replace(/\$\{([^}]*)\}/g, (_, expr) => {
      const literals = [...expr.matchAll(/['"]([^'"]*)['"]/g)].map((lm) => lm[1]);
      return ` ${literals.join(' ')} `;
    });
    values.push(staticText);
  }
  return values;
};

const uiCss = read(CSS_FILES[0]);

for (const file of JSX_FILES) {
  const source = read(file);
  if (!REACT_BOOTSTRAP_EXEMPT.has(file) && /from\s*'react-bootstrap'/.test(source)) {
    fail(`${file}: imports from react-bootstrap — themed surfaces use the shared classes in src/styles/ui.css`);
  }
  if (/style=\{\{/.test(source)) {
    fail(`${file}: inline style={{...}} — put the rule in a CSS file`);
  }
  for (const value of classNameValues(source)) {
    for (const token of value.split(/\s+/).filter(Boolean)) {
      if (BOOTSTRAP_UTILITIES.has(token) || BOOTSTRAP_UTILITY_RE.test(token)) {
        fail(`${file}: Bootstrap utility class "${token}" in className — use a shared .ui-* class or a per-tab class`);
      }
    }
  }
}

// ── 4-5. CSS duplication and the denylist ─────────────────────────────────

const COLOR_PROPS = new Set([
  'background', 'background-color', 'border-color', 'color', 'box-shadow',
]);

// Depth-tracking scan: skips @keyframes, recurses into @media.
const parseCss = (text) => {
  const rules = [];
  const scan = (chunk) => {
    let i = 0;
    while (i < chunk.length) {
      const open = chunk.indexOf('{', i);
      if (open === -1) break;
      const selector = chunk.slice(i, open).trim();
      let depth = 0;
      let j = open;
      while (j < chunk.length) {
        if (chunk[j] === '{') depth += 1;
        else if (chunk[j] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      const body = chunk.slice(open + 1, j);
      if (selector.startsWith('@keyframes')) {
        // Skip: identical keyframe bodies are not copied components.
      } else if (selector.startsWith('@media')) {
        scan(body);
      } else if (selector && !selector.startsWith('@')) {
        rules.push({ selector, body });
      }
      i = j + 1;
    }
  };
  scan(text.replace(/\/\*[\s\S]*?\*\//g, ''));
  return rules;
};

const normalizeBody = (body) =>
  body.split(';').map((d) => d.trim()).filter(Boolean).sort().join('; ');

const isColourOnly = (body) => {
  const decls = body.split(';').map((d) => d.trim()).filter(Boolean);
  return decls.length > 0 && decls.every((d) => COLOR_PROPS.has(d.split(':')[0].trim()));
};

const seenBodies = new Map();
for (const file of CSS_FILES) {
  for (const { selector, body } of parseCss(read(file))) {
    const normalized = normalizeBody(body);
    const declCount = normalized.split(';').filter(Boolean).length;
    if (declCount < 2 || normalized.length <= 40 || isColourOnly(normalized)) continue;
    const prev = seenBodies.get(normalized);
    if (prev && prev.file !== file) {
      fail(`${file}: rule "${selector}" duplicates ${prev.file} "${prev.selector}" — the rule lives once, in src/styles/ui.css`);
    } else if (!prev) {
      seenBodies.set(normalized, { file, selector });
    }
  }
}

// Per-tab copies of a shared class that were removed and must not come back.
const DENYLIST = [
  '.designs-btn', '.designs-switch', '.designs-form__loading',
  '.designs-surface__title', '.designs-surface__desc',
  '.designs-bg-field__row', '.designs-bg-field__actions',
  '.designs-code-field__feedback', '.designs-switch--inline',
  '.visits-text-muted', '.visits-header-actions', '.visits-period-selector',
  '.visits-date-controls', '.visits-refresh-btn',
  '.visits-ranked-item', '.visits-ranked-name',
  '.favicon-uploader__btn', '.favicon-uploader__help', '.favicon-uploader__error',
  '.favicon-uploader__actions',
  '.push-',
];
const DENYLIST_EXCEPTIONS = new Set(['.designs-form__row']);
for (const file of CSS_FILES.slice(1)) {
  for (const { selector } of parseCss(read(file))) {
    for (const part of selector.split(',')) {
      const base = part.trim().split(/[\s:>+~]/)[0];
      if (DENYLIST_EXCEPTIONS.has(base)) continue;
      if (base.startsWith('.ui-')) {
        fail(`${file}: standalone "${base}" lives in src/styles/ui.css, not here (scope under a surface container if overriding)`);
      }
      for (const denied of DENYLIST) {
        if (base === denied || base.startsWith(denied)) {
          fail(`${file}: "${base}" is a removed per-tab copy of a shared class — use the .ui-* class instead`);
        }
      }
      // .designs-form__* except the kept two-column row.
      if (base.startsWith('.designs-form__') && base !== '.designs-form__row') {
        fail(`${file}: "${base}" is a removed per-tab copy of .ui-form__* — use the shared class instead`);
      }
    }
  }
}

// ── 6. Shared .ui-* classes must be defined in src/styles/ui.css ──────────

const PURE_HOOK_CLASSES = new Set(['ui-nav-item__label', 'ui-form__check']); // ui-form__check lives in shared-surfaces.css
const UI_JSX_FILES = [...JSX_FILES, ADMIN_PAGE, ADMIN_SECRETS];

for (const file of UI_JSX_FILES) {
  const source = read(file);
  for (const value of classNameValues(source)) {
    for (const token of value.split(/\s+/).filter(Boolean)) {
      if (!token.startsWith('ui-')) continue;
      if (PURE_HOOK_CLASSES.has(token)) continue;
      if (!uiCss.includes(`.${token}`)) {
        fail(`${file}: class "${token}" is used but not defined in src/styles/ui.css`);
      }
    }
  }
}

// ── 7. One import, one scope wrapper, no legacy base stylesheets ──────────

const mainJsx = read(MAIN_JSX);
if (!mainJsx.includes("import './styles/ui.css'")) {
  fail(`${MAIN_JSX}: ./styles/ui.css is not imported — shared UI classes must load once from main.jsx`);
}

const adminPage = read(ADMIN_PAGE);
if (adminPage.includes('admin.css')) {
  fail(`${ADMIN_PAGE}: must not import removed admin.css — shared classes live in src/styles/ui.css`);
}
if (!adminPage.includes('data-tab={activeTab}')) {
  fail(`${ADMIN_PAGE}: tabs are not wrapped in <div className="admin-tab" data-tab={activeTab}> — per-tab targeting needs that hook`);
}

if (existsSync(path.join(ROOT, 'src/components/admin/admin.css'))) {
  fail('src/components/admin/admin.css still exists — base rules belong in src/styles/ui.css');
}
if (existsSync(path.join(ROOT, 'src/components/admin/AdminSidebar.css'))) {
  fail('src/components/admin/AdminSidebar.css still exists — base sidebar rules belong in src/styles/ui.css');
}

// ── 8. Layer discipline across all of src/ ────────────────────────────────

// Shared primitive stems (matching exact base, __element, --modifier, or legacy -spacing/-header/-body/-footer).
const SHARED_STEM_RE = /^(?:admin|profile)-(btn|switch|form|actions|card|muted|title|subtitle|notice|stack|truncate|sidebar|nav-item|offcanvas|dashboard-layout|dashboard-content|dashboard-body|mobile-toggle-bar|mobile-toggle-icon|mobile-toggle-current)(?:(__[a-z0-9-]+)|(--[a-z0-9-]+)|(-(spacing|header|body|footer)))?$/;

const requiredBaseForContextual = (token) => {
  const match = SHARED_STEM_RE.exec(token);
  if (!match) return null;
  const [, stem, element, , legacySub] = match;
  if (element) return `ui-${stem}${element}`;
  if (legacySub) return `ui-${stem}${legacySub}`;
  return `ui-${stem}`;
};

for (const absFile of walkSrc(path.join(ROOT, 'src'), /\.(jsx|js)$/)) {
  const rel = path.relative(ROOT, absFile).replace(/\\/g, '/');
  const source = readFileSync(absFile, 'utf8');
  for (const value of classNameValues(source)) {
    const tokens = value.split(/\s+/).filter(Boolean);
    const tokenSet = new Set(tokens);
    for (const token of tokens) {
      const requiredBase = requiredBaseForContextual(token);
      if (requiredBase && !tokenSet.has(requiredBase)) {
        fail(`${rel}: contextual class "${token}" used without its base class "${requiredBase}" in className`);
      }
    }
  }
}

for (const absFile of walkSrc(path.join(ROOT, 'src'), /\.css$/)) {
  const rel = path.relative(ROOT, absFile).replace(/\\/g, '/');
  const css = readFileSync(absFile, 'utf8');
  for (const { selector } of parseCss(css)) {
    for (const part of selector.split(',')) {
      const segments = part.trim().split(/[\s>+~]+/).filter(Boolean);
      for (const seg of segments) {
        const classes = [...seg.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
        const classSet = new Set(classes);
        for (const cls of classes) {
          const requiredBase = requiredBaseForContextual(cls);
          if (requiredBase && !classSet.has(requiredBase)) {
            fail(`${rel}: standalone contextual selector ".${cls}" in "${part.trim()}" must attach its base ".${requiredBase}" (e.g. .${requiredBase}.${cls}) or scope ".${requiredBase}" under a context hook`);
          }
        }
      }
    }
  }
}

// ── 9. Admin badge / ban-until / backups / token pins ────────────────────────
//
// The admin status badge is a delta over .ui-badge.ui-badge--inline, never
// a standalone primitive; the ban-until date field must be clearable
// (empty date = permanent ban); the backups tab layers ui bases and the
// shared admin-grid; switch/permission-chip/status colours live in
// theme tokens, not hex in component CSS.

for (const value of classNameValues(adminPage)) {
  const tokens = value.split(/\s+/).filter(Boolean);
  if (tokens.includes('admin-badge') && !(tokens.includes('ui-badge') && tokens.includes('ui-badge--inline'))) {
    fail(`src/pages/AdminPage.jsx: "admin-badge" used without its base "ui-badge ui-badge--inline" in className "${value}"`);
  }
}
const adminSettingsCss = read('../src/styles/admin-settings.css');
for (const { selector } of parseCss(adminSettingsCss)) {
  for (const part of selector.split(',')) {
    const classes = [...part.matchAll(/\.([A-Za-z0-9_-]+)/g)].map((m) => m[1]);
    if (classes.includes('admin-badge') && !classes.includes('ui-badge')) {
      fail(`src/styles/admin-settings.css: standalone ".admin-badge" selector "${part.trim()}" — attach the ".ui-badge" base`);
    }
  }
}
if (/\.admin-badge--(success|warning|danger|secondary)\s*\{/.test(adminSettingsCss)) {
  fail('src/styles/admin-settings.css: admin-badge status paint is back — the ui-badge--* variants in ui.css carry it');
}
if (/admin-email__actions \.ui-btn--outline-warning/.test(adminSettingsCss)) {
  fail('src/styles/admin-settings.css: email Reset outline-warning repaint is back — the button carries ui-btn--outline-secondary');
}
const emailTemplates = read('../src/components/admin/EmailTemplatesSettings.jsx');
if (!/ui-btn--outline-secondary ui-btn--sm"[^>]*onClick=\{\(\) => setShowResetConfirm\(true\)\}/.test(emailTemplates)
  && !emailTemplates.includes('ui-btn ui-btn--outline-secondary ui-btn--sm')) {
  fail('src/components/admin/EmailTemplatesSettings.jsx: Reset must carry ui-btn--outline-secondary');
}
if (emailTemplates.includes('ui-btn--outline-warning')) {
  fail('src/components/admin/EmailTemplatesSettings.jsx: ui-btn--outline-warning is back on a neutral action');
}

// Ban-until: clearing the date clears the composed value (permanent ban);
// an empty time with a date defaults visibly to 00:00. The old fallback to
// the previous composed value must not return.
if (!/field === 'date' && !value/.test(adminPage) || !/banUntilRef\.current = ''/.test(adminPage)) {
  fail('src/pages/AdminPage.jsx: ban-until date clear must reset banUntilRef to "" (permanent ban)');
}
if (/banUntil\.slice/.test(adminPage)) {
  fail('src/pages/AdminPage.jsx: ban-until is composed from the previous value again — a set date becomes impossible to clear');
}
if (!/rawTime \|\| '00:00'/.test(adminPage)) {
  fail('src/pages/AdminPage.jsx: ban-until empty time with a date must default to 00:00');
}

// Backups tab: ui bases on header/KPI, shared admin-grid catalog, token
// colours only.
const backupsTab = read('../src/components/admin/BackupsTab.jsx');
const backupsCss = read('../src/components/admin/BackupsTab.css');
for (const [needle, label] of [
  ['ui-title backups-header__title', 'header title carries ui-title'],
  ['ui-muted backups-header__desc', 'header description carries ui-muted'],
  ['ui-card backups-kpi-card', 'KPI cards carry ui-card'],
  ['admin-grid admin-grid--backups', 'catalog is the shared admin-grid'],
  ['ui-badge--warning-soft', 'compatibility warning badge is the ui soft variant'],
  ['ui-badge--danger-soft', 'compatibility danger badge is the ui soft variant'],
]) {
  if (!backupsTab.includes(needle)) fail(`src/components/admin/BackupsTab.jsx: ${label} ("${needle}" missing)`);
}
if (/<table|backups-table|backups-badge--/.test(backupsTab) || /\.backups-table|\.backups-badge--/.test(backupsCss)) {
  fail('BackupsTab: the standalone table/badge paint is back — admin-grid + ui-badge variants carry it');
}
if (/#[0-9a-fA-F]{3,8}\b/.test(backupsCss.replace(/\/\*[\s\S]*?\*\//g, ''))) {
  fail('src/components/admin/BackupsTab.css: hex colour — colours come from theme tokens');
}
if (!/\.admin-grid--backups \.admin-grid__head/.test(adminSettingsCss)) {
  fail('src/styles/admin-settings.css: .admin-grid--backups template missing');
}

// Switch / permission-chip / status-badge colours are theme tokens,
// defined in every theme block, consumed by ui.css without hex.
const themeVars = read('../src/styles/theme-variables.css');
const themeBlocks = {
  body: themeVars.slice(0, themeVars.indexOf("\n[data-theme='dark'] {")),
  dark: themeVars.slice(themeVars.indexOf("\n[data-theme='dark'] {"), themeVars.indexOf("\n[data-theme='light'] {")),
  light: themeVars.slice(themeVars.indexOf("\n[data-theme='light'] {"), themeVars.indexOf("\n[data-theme='neutral'] {")),
  neutral: themeVars.slice(themeVars.indexOf("\n[data-theme='neutral'] {")),
};
for (const token of [
  '--switch-off-bg', '--switch-off-knob', '--switch-off-hover-bg',
  '--perm-chip-bg', '--perm-chip-text', '--perm-chip-border',
  '--ui-badge-success-bg', '--ui-badge-warning-bg', '--ui-badge-danger-bg',
  '--ui-badge-info-bg', '--ui-badge-secondary-bg',
  '--ui-badge-warning-soft-text', '--ui-badge-danger-soft-text',
]) {
  for (const [theme, block] of Object.entries(themeBlocks)) {
    if (!block.includes(`${token}:`)) {
      fail(`src/styles/theme-variables.css: ${token} is not defined in the ${theme} block`);
    }
  }
  if (!uiCss.includes(`var(${token})`) && token !== '--status-warning-text') {
    // --ui-badge-*-bg tokens are consumed by the ui-badge variants;
    // soft-text tokens likewise. A token nobody reads is dead paint.
    if (!backupsCss.includes(`var(${token})`)) {
      fail(`src/styles/ui.css: ${token} is defined but never consumed`);
    }
  }
}
if (/\[data-theme='dark'\] \.ui-switch__input/.test(uiCss) || /\[data-theme='dark'\] \.role-badge\.badge-perm/.test(uiCss)) {
  fail('src/styles/ui.css: dark-only switch/permission-chip paint is back — the --switch-off-*/--perm-chip-* tokens carry it');
}

if (failures.length > 0) {
  console.error(`check-shared-ui-components: ${failures.length} problem(s):\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('check-shared-ui-components: ok');
