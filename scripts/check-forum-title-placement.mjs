// Regression test: the forum NAME must not live in the top navbar.
//
// The name used to be rendered as brand text in the navbar (Navbar.jsx
// `.forum-brand`). A long title then squeezed the nav links and the user
// actions (maintenance chip, bell, avatar) off narrow screens — there is
// nowhere for it to shrink to in a 52px sticky bar. The name moved to two
// places that wrap/ellipsise instead:
//
//   1. Breadcrumbs: the FIRST crumb of ForumBreadcrumbs is the forum name
//      linking home — replacing the generic dictionary "Home" label
//      (`nav.home`). One shared component, so every page with crumbs
//      (category, topic top/bottom, lists, members, profile, drafts...)
//      gets it from the same place.
//   2. Home page <h1>: Layout renders <h1 id="forum-home-title"> right after
//      the custom header banner (#forum-banner) and before the index
//      content, inside the same .ui-container as the category list.
//
// The navbar DOES carry a home LINK where the brand text used to be: the
// uploaded navbar logo when one is set (settings.navbarLogoUrl, capped at
// 135x40 in layout.css), otherwise a house icon. It links home from
// anywhere; it is not the forum name.
//
// Asserts:
//   1. Navbar renders no `.forum-brand` / `.forum-name` TEXT (and no
//      settings/design title read at all — the name is not its business),
//      but DOES render the `.forum-home-link` (logo or house icon);
//   1b. the navbar logo is read through useForumLogo (resolvedDesign.
//      navbarLogoUrl — card overwrite > surface-1 settings > ''), the
//      resolve chain lives in resolveActiveDesign, and the image is capped
//      at 135x40 in layout.css;
//   2. ForumBreadcrumbs' first crumb is the forum name via useForumTitle,
//      linking to "/", with NO `nav.home` label anywhere in the component;
//   3. useForumTitle is the single reader (resolvedDesign.forumTitle >
//      settings.forumName > 'Aerun Forum') and both Layout and
//      ForumBreadcrumbs actually call it;
//   4. Layout renders the home <h1> AFTER the #forum-banner RawHtml, gated
//      on the home route, inside the non-fullwidth main content;
//   5. the narrow-screen guards exist (breadcrumb first crumb ellipsises,
//      home title styles live in forum-index.css).
//
// Run: node scripts/check-forum-title-placement.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');

const failures = [];

// ── 1. Navbar carries no brand text ─────────────────────────────────────────
const navbar = read('components/layout/Navbar.jsx');
if (/forum-brand|forum-name/.test(navbar)) {
  failures.push('Navbar.jsx renders the forum name as brand text (.forum-brand/.forum-name) — a long title squeezes the 52px bar on narrow screens; the name lives in the breadcrumbs / home <h1> now');
}
if (/resolvedDesign\?\.forumTitle|settings\?\.forumName/.test(navbar)) {
  failures.push('Navbar.jsx still reads the forum title (resolvedDesign.forumTitle / settings.forumName) — the name is not the navbar\'s business any more');
}

// ── 1b. Home link: uploaded logo (capped 135x40) or house icon ──────────────
if (!/className="forum-home-link"/.test(navbar)) {
  failures.push('Navbar.jsx does not render the .forum-home-link — quick jump home from topics/profile is gone');
}
if (!/useForumLogo\(\)/.test(navbar)) {
  failures.push('Navbar.jsx does not read the navbar logo through useForumLogo()');
}
if (!/<img[^>]*className="forum-home-logo"/.test(navbar)) {
  failures.push('Navbar.jsx does not render the uploaded logo as <img className="forum-home-logo">');
}
if (!/<House[^>]*className="forum-home-icon"/.test(navbar)) {
  failures.push('Navbar.jsx no longer falls back to the House icon (.forum-home-icon) when no logo is set');
}
const logoHook = read('hooks/useForumLogo.js');
if (!logoHook.includes('resolvedDesign?.navbarLogoUrl')) {
  failures.push('useForumLogo.js does not read resolvedDesign.navbarLogoUrl — the effective logo (card overwrite > surface-1) must come through resolveActiveDesign, like the favicon/spinner');
}
const designsApi = read('api/designs.js');
if (!/navbarLogoUrl: resolveAvatarUrl\(pick\(activeCard\?\.navbarLogoUrl, activeCard\?\.overwriteNavbarLogo, settings\?\.navbarLogoUrl/.test(designsApi)) {
  failures.push('resolveActiveDesign does not resolve navbarLogoUrl through the overwrite chain (card > settings)');
}
if (!designsApi.includes('OVERWRITE_FIELDS') || !read('api/design-write.js').includes("'overwriteNavbarLogo'")) {
  failures.push('api/designs.js does not carry the overwriteNavbarLogo toggle');
}
const designsTab = read('components/designs/DesignCardEditor.jsx');
if (!designsTab.includes('overwrite_navbar_logo') || !designsTab.includes('handleNavbarLogoUpload')) {
  failures.push('DesignsTab.jsx has no per-card navbar logo overwrite field (OverwriteField + handleNavbarLogoUpload)');
}
const layoutCss = read('styles/layout.css');
if (!/\.forum-home-logo\s*\{[^}]*max-width:\s*135px[^}]*max-height:\s*40px/.test(layoutCss)) {
  failures.push('layout.css does not cap .forum-home-logo at 135x40 — an oversized logo would squeeze the 52px navbar exactly like the text title did');
}

// ── 2. Breadcrumbs: first crumb = forum name, no "Home" label ──────────────
const crumbs = read('components/common/ForumBreadcrumbs.jsx');
if (/nav\.home/.test(crumbs)) {
  failures.push('ForumBreadcrumbs still labels its first crumb with t(\'nav.home\') — the first crumb is the forum name now');
}
if (!/useForumTitle\(\)/.test(crumbs)) {
  failures.push('ForumBreadcrumbs does not read the forum name through useForumTitle()');
}
if (!/<TooltipTrigger content=\{forumTitle\}>[\s\S]*?<Link to="\/">\{forumTitle\}<\/Link>[\s\S]*?<\/TooltipTrigger>/.test(crumbs)) {
  failures.push('ForumBreadcrumbs\' first crumb is not <TooltipTrigger content={forumTitle}><Link to="/">{forumTitle}</Link></TooltipTrigger> — the name must link home, with the full name in the custom tooltip for the ellipsised case (native title is banned by the tooltip gate)');
}

// ── 3. One reader, used by both surfaces ────────────────────────────────────
const hook = read('hooks/useForumTitle.js');
for (const needle of [
  'resolvedDesign?.forumTitle',
  'resolveField(settings?.forumName, lang)',
  "'Aerun Forum'",
]) {
  if (!hook.includes(needle)) {
    failures.push(`useForumTitle.js lost its "${needle}"dd fallback — the precedence is active-card title > settings.forumName > 'Aerun Forum'`);
  }
}
const layout = read('components/layout/Layout.jsx');
if (!/useForumTitle\(\)/.test(layout)) {
  failures.push('Layout.jsx does not read the forum name through useForumTitle() — footer copyright / home <h1> would drift from the breadcrumbs');
}

// ── 4. Home <h1> sits after the custom header banner ────────────────────────
const bannerIdx = layout.indexOf('id="forum-banner"');
const h1Idx = layout.indexOf('id="forum-home-title"');
if (bannerIdx === -1) failures.push('Layout.jsx no longer renders the custom header banner (#forum-banner)');
if (h1Idx === -1) {
  failures.push('Layout.jsx does not render the home heading (<h1 id="forum-home-title">) — on "/" the forum name must be the page heading after the banner');
} else if (bannerIdx !== -1 && h1Idx < bannerIdx) {
  failures.push('Layout.jsx renders the home <h1> BEFORE the custom header banner (#forum-banner) — the heading belongs after the banner, before the index content');
}
if (h1Idx !== -1 && !/<h1 id="forum-home-title" className="forum-home-title">\{forumTitle\}<\/h1>/.test(layout)) {
  failures.push('Layout.jsx home heading is not <h1 id="forum-home-title" className="forum-home-title">{forumTitle}</h1>');
}

// ── 5. Narrow-screen guards ─────────────────────────────────────────────────
const crumbsCss = read('styles/forum-breadcrumbs.css');
if (!/\.breadcrumb-item--forum a\s*\{[^}]*text-overflow:\s*ellipsis/.test(crumbsCss)) {
  failures.push('forum-breadcrumbs.css no longer ellipsises the forum-name crumb — a long name would overflow the trail on narrow screens');
}
const indexCss = read('styles/forum-index.css');
if (!/\.forum-home-title\s*\{/.test(indexCss)) {
  failures.push('forum-index.css does not style .forum-home-title — the home <h1> must keep the page-header look of the other surfaces');
}

if (failures.length > 0) {
  console.error(`forum title placement regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('forum title placement OK — name in breadcrumbs + home <h1>, navbar brand text gone');
