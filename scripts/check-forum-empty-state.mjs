// Regression test: the "nothing here yet" state was reinvented on every page.
//
// NotificationsPage was the only page that styled its empty state (glass card,
// line icon, title, supporting line) — and it kept those rules in a page-local
// <style> element, so nothing else could reuse them. Every other page fell back
// to a bare `<div className="p-5 text-center text-muted">` with one muted
// sentence. That is not a rendering bug: it compiles, lints, builds, and the API
// genuinely returns an empty list. The pages simply looked broken — and on the
// topic lists the sentence sat directly on the background photo, where muted
// grey is close to invisible.
//
// Asserts, on the parsed AST of the list pages:
//   1. each one imports the shared <ForumEmptyState> and renders it on its
//      empty branch;
//   2. none of them keeps an inline `p-5 text-center text-muted` placeholder;
//   3. the empty state copy comes from the dictionary (no hardcoded fallback
//      standing in for a key that was never added);
//   4. src/styles/ui.css owns the shared panel styles (.ui-empty-state), so the
//      page-local <style> block cannot drift away from them again.
//
// Run: node scripts/check-forum-empty-state.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from '@babel/parser';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');

// Pages that render a list and therefore need a shared empty state.
const PAGES = [
  'components/notifications/NotificationsList.jsx',
  'pages/NewRepliesPage.jsx',
  'pages/ActiveTopicsPage.jsx',
  'pages/SubscriptionsPage.jsx',
  'pages/MainPage.jsx',
  'components/profile/preview/tabs/ProfilePostsTab.jsx',
  'components/profile/preview/tabs/ProfileCharactersTab.jsx',
  'components/profile/preview/tabs/ProfileReputationTab.jsx',
  'components/profile/dashboard/tabs/ProfileCharactersManager.jsx',
  'pages/DraftsPage.jsx',
];

const dictionary = fs.readFileSync(path.join(SRC, 'i18n', 'dictionary.js'), 'utf8');
const css = fs.readFileSync(path.join(SRC, 'styles', 'ui.css'), 'utf8');

const failures = [];

/** Depth-first walk yielding [node, ancestors]. */
function* walk(node, ancestors = []) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) yield* walk(child, ancestors);
    return;
  }
  if (typeof node.type === 'string') yield [node, ancestors];
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
    yield* walk(node[key], [...ancestors, node]);
  }
}

// ── shared panel styles live in src/styles/ui.css ────────────────────────────
for (const rule of ['.ui-empty-state', '.ui-empty-state__icon']) {
  if (!css.includes(`${rule} {`)) {
    failures.push(`src/styles/ui.css does not define ${rule} — the shared empty-state panel is unstyled`);
  }
}
// The panel is a native element now: reintroducing react-bootstrap Card (or
// the old Bootstrap utility spacing) is a theming regression.
const emptyStateJsx = fs.readFileSync(path.join(SRC, 'components', 'common', 'ForumEmptyState.jsx'), 'utf8');
if (/from\s*'react-bootstrap'/.test(emptyStateJsx)) {
  failures.push('ForumEmptyState imports react-bootstrap again — the shared panel is a native .ui-empty-state element');
}
for (const utility of ['mb-4', 'mb-2', 'mb-0', 'mt-4', 'd-flex', 'justify-content-center', 'small']) {
  if (new RegExp(`className="[^"]*\\b${utility}\\b`).test(emptyStateJsx)) {
    failures.push(`ForumEmptyState still uses the Bootstrap utility "${utility}" — the spacing lives in ui.css now`);
  }
}

// ── per page ──────────────────────────────────────────────────────────────────
for (const rel of PAGES) {
  const file = path.join(SRC, rel);
  const code = fs.readFileSync(file, 'utf8');
  const ast = parse(code, { sourceType: 'module', plugins: ['jsx', 'importMeta'] });

  const importsEmptyState = /import\s+ForumEmptyState\s+from/.test(code);
  if (!importsEmptyState) {
    failures.push(`${rel} does not import ForumEmptyState`);
  }

  // The shared panel must actually be rendered, not merely imported.
  const rendersEmptyState = /<ForumEmptyState[\s>]/.test(code);
  if (!rendersEmptyState) {
    failures.push(`${rel} imports ForumEmptyState but never renders it`);
  }

  // The ad-hoc placeholder this test exists to delete. Only the EMPTY branch
  // counts: the loading branch legitimately reuses this markup to hold a
  // spinner, and that is not an empty state.
  for (const [n] of walk(ast.program)) {
    if (n.type !== 'JSXElement') continue;
    const cls = n.openingElement?.attributes
      ?.find((a) => a.type === 'JSXAttribute' && a.name?.name === 'className')
      ?.value?.value;
    if (typeof cls !== 'string') continue;
    if (!cls.includes('p-5') || !cls.includes('text-muted')) continue;

    // The loading branch legitimately reuses this markup to hold a spinner,
    // either the old Bootstrap `spinner-border` div or the shared
    // <ForumSpinner> component that replaced it.
    const hasSpinner = [...walk(n)].some(
      ([c]) => (c.type === 'JSXAttribute' && String(c.value?.value ?? '').includes('spinner-border'))
        || (c.type === 'JSXElement' && c.openingElement?.name?.name === 'ForumSpinner')
    );
    if (!hasSpinner) {
      failures.push(
        `${rel} still renders an inline "p-5 text-center text-muted" empty branch — ` +
        'use <ForumEmptyState> so every empty list looks the same'
      );
      break;
    }
  }

  // A hardcoded fallback means the dictionary key is missing or drifted: the
  // `t(key, 'text')` overload only shows that literal when the key is absent.
  for (const m of code.matchAll(/t\(\s*'([a-z_]+\.[a-z_]+)'[^)]*?,\s*'([^']+)'/g)) {
    const key = m[1];
    const literal = m[2];
    if (!dictionary.includes(`${key.split('.').pop()}:`)) {
      failures.push(`${rel}: t('${key}', '${literal}') — no such dictionary key, so the literal is what renders`);
    }
  }
}

// ── page loading is the ONE block spinner ─────────────────────────────────────
// A whole page/section loading used to be a hand-rolled pair — a tiny
// <ForumSpinner size="sm|md"> next to a raw {t('common.loading')} — so the
// glyph rendered 16-32px, sometimes with the label beside it, sometimes
// without one (the DM inbox), while buttons legitimately keep the small
// inline glyph. The block variant owns the page shape now: centred column,
// 56px glyph, label below. Pin both directions: the list pages render the
// block variant, and nobody reintroduces the row class or a bare size="md"
// page spinner.
for (const rel of [
  'pages/ActiveTopicsPage.jsx',
  'pages/NewRepliesPage.jsx',
  'components/notifications/NotificationsList.jsx',
  'pages/SubscriptionsPage.jsx',
  'pages/TopicPage.jsx',
]) {
  const code = fs.readFileSync(path.join(SRC, rel), 'utf8');
  if (!/<ForumSpinner variant="block"/.test(code)) {
    failures.push(`${rel} does not render the block spinner for its loading branch — use <ForumSpinner variant="block" labelKey="common.loading" />`);
  }
  if (/forum-view-loading/.test(code)) {
    failures.push(`${rel} still uses the .forum-view-loading row class — page loading is the block spinner now`);
  }
  if (/<ForumSpinner[^>]*size="md"/.test(code)) {
    failures.push(`${rel} renders a bare size="md" spinner — page loading is the 56px block variant now`);
  }
}

// The DM inbox/chat loading branches were the reported case: a 16px glyph
// alone in the middle of the page, no label at all.
const dm = [fs.readFileSync(path.join(SRC, 'components/dm/DirectMessages.jsx'), 'utf8'), fs.readFileSync(path.join(SRC, 'components/dm/DmChatWindow.jsx'), 'utf8')].join('\n'); // M4: chat loading moved to DmChatWindow
if ((dm.match(/<ForumSpinner variant="block"/g) || []).length < 2) {
  failures.push('DirectMessages must render the block spinner for both the chat and the inbox loading branches');
}

// The spinner must never REQUIRE a provider: the boot preloader mounts it
// inside AuthProvider, ABOVE I18nProvider (main.jsx nests I18nProvider
// below AuthProvider) — the throwing useI18n crashed the splash screen.
// The block label resolves through the optional hook / dictionary walk.
const spinnerJsx = fs.readFileSync(path.join(SRC, 'components/common/ForumSpinner.jsx'), 'utf8');
if (/useI18n\(\)/.test(spinnerJsx)) {
  failures.push('ForumSpinner must not call the throwing useI18n() — it renders in the preloader above I18nProvider; use useI18nOptional');
}
if (!/useI18nOptional\(\)/.test(spinnerJsx)) {
  failures.push('ForumSpinner must resolve its block label through useI18nOptional (provider-free fallback)');
}
const preloader = fs.readFileSync(path.join(SRC, 'components/common/LoadingPreloader.jsx'), 'utf8');
if (!/<ForumSpinner variant="block"/.test(preloader)) {
  failures.push('LoadingPreloader must render the block spinner (it is the boot screen)');
}

// The first sweep missed three whole-area loadings that render outside the
// .forum-view-empty wrapper: the Drafts card and the two admin table rows.
// Pin them too — a page/section/table loading branch is the block variant,
// never a bare sm glyph with a hand-written label beside it. (Inline
// button spinners are fine and intentionally not pinned here.)
for (const [rel, needle] of [
  ['pages/DraftsPage.jsx', /<ForumSpinner variant="block"/],
  ['pages/AdminPage.jsx', /<ForumSpinner variant="block"/],
]) {
  const code = fs.readFileSync(path.join(SRC, rel), 'utf8');
  if (!needle.test(code)) {
    failures.push(`${rel} does not render the block spinner for its loading branch`);
  }
  if (/forum-spinner--gap-end/.test(code)) {
    failures.push(`${rel} still pairs a bare spinner with hand-written text (forum-spinner--gap-end) — use the block variant`);
  }
}

// Top breadcrumbs carry their bottom spacing ONLY via the shared landmark
// id (topic-view.css: #topic-breadcrumbs-top). The create-topic form rendered
// bare <ForumBreadcrumbs> with no wrapper, so the crumbs sat flush against
// the form card. Pin the wrapper on that page too.
const topicForm = fs.readFileSync(path.join(SRC, 'pages/TopicFormPage.jsx'), 'utf8');
if (!/<nav id="topic-breadcrumbs-top"[^>]*>\s*<ForumBreadcrumbs/.test(topicForm)) {
  failures.push('TopicFormPage must wrap its breadcrumbs in <nav id="topic-breadcrumbs-top"> — the id carries the bottom spacing');
}

// Sign-out must not change the theme at all: the just-ended member
// session's theme is the guest theme (session continuity). serverTheme
// falling to null used to re-derive the palette from the stored guest
// choice ('light' from before a force), flashing the old built-in over
// the member's design until DesignProvider's rewrite landed. The
// derivation goes through the shared predicate (memberTheme first) in
// both the render sync and the palette effect, the adopted theme is
// persisted as the guest choice on the member → guest edge, and the
// palette state follows DesignProvider's guest rewrites via the bridge.
const themeProvider = fs.readFileSync(path.join(SRC, 'contexts/ThemeProvider.jsx'), 'utf8');
if (!/guestThemeForPalette\(justEndedMemberTheme\)/.test(themeProvider) || /setTheme\(serverTheme \|\| readGuestTheme\(\)/.test(themeProvider)) {
  failures.push('ThemeProvider must derive the post-sign-out guest theme via guestThemeForPalette(justEndedMemberTheme) — session continuity, not the raw stored choice');
}
if (!/paletteTheme/.test(themeProvider)) {
  failures.push('ThemeProvider palette effect must paint paletteTheme (force/no-choice aware), not the raw theme state');
}
if (!/wasSignedInRef/.test(themeProvider) || !/setLastMemberTheme\(justEndedMemberTheme\)/.test(themeProvider) || !/const justEndedMemberTheme = lastMemberTheme;/.test(themeProvider)) {
  failures.push('ThemeProvider must adopt the just-ended session theme as the guest choice on the member → guest edge — from a mirror state written in the render sync (prevThemeSource state is already reset by effect time; reading it was the dead-effect desync)');
}
const designProviderForPin = fs.readFileSync(path.join(SRC, 'contexts/DesignProvider.jsx'), 'utf8');
if (!/localStorage\.setItem\(makeStorageKey\('guest_theme', 'guest'\), adopted\)/.test(designProviderForPin)) {
  failures.push('adoptGuestTheme (DesignProvider) must persist the adopted theme as the guest choice — the write both logout() and the ThemeProvider backstop share');
}
const authProviderForPin = fs.readFileSync(path.join(SRC, 'contexts/AuthProvider.jsx'), 'utf8');
const logoutBodyForPin = authProviderForPin.slice(
  authProviderForPin.indexOf('const logout = useCallback'),
  authProviderForPin.indexOf('const updateSettings'),
);
if (!/planGuestThemeAdoption/.test(logoutBodyForPin) || !/adoptGuestTheme\(adopted/.test(logoutBodyForPin)
  || logoutBodyForPin.indexOf('planGuestThemeAdoption') > logoutBodyForPin.indexOf('pb.authStore.clear()')) {
  failures.push('logout() must adopt the guest theme (planGuestThemeAdoption + adoptGuestTheme) BEFORE pb.authStore.clear() — after the clear the theme is gone and the desync returns');
}
if (!/addEventListener\(GUEST_THEME_CHANGED_EVENT/.test(themeProvider)) {
  failures.push('ThemeProvider must follow DesignProvider guest rewrites (force/no-choice) via GUEST_THEME_CHANGED_EVENT');
}

// The block geometry itself lives in ForumSpinner.css — one place, so a
// page cannot quietly re-shrink the glyph with a local override.
const spinnerCss = fs.readFileSync(path.join(SRC, 'components/common/ForumSpinner.css'), 'utf8');
if (!/\.forum-spinner-block__glyph \.forum-spinner\s*\{[^}]*width:\s*56px/.test(spinnerCss)) {
  failures.push('ForumSpinner.css no longer pins the block glyph at 56px — the universal loading size drifted');
}

// ── notifications page no longer owns the panel styles ────────────────────────
const notifications = fs.readFileSync(path.join(SRC, 'pages', 'NotificationsPage.jsx'), 'utf8');
if (/\.empty-state-card\s*\{/.test(notifications) || /\.ui-empty-state[^{]*\{/.test(notifications)) {
  failures.push(
    'NotificationsPage re-declares the empty-state panel in a local <style> — ' +
    'the copy there silently diverged from ui.css'
  );
}

if (failures.length > 0) {
  console.error(`forum empty-state regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log(`forum empty state OK — ${PAGES.length} pages use the shared component`);
