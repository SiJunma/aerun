// /notifications theming contract (Sprint D follow-up, 2026-12-11).
//
// The page was migrated off react-bootstrap in Sprint D, but it kept its
// own button/badge/icon-box classes and named its read states
// `.unread-notif`/`.read-notif` instead of the universal `.is-*` states —
// so a theme had to know this page's private vocabulary to restyle it, and
// the shared `.ui-*` primitives (ui.css) were bypassed. This gate pins the
// converged shape so the private vocabulary cannot creep back:
//
//   - semantic shell: <main id="notifications-page">, <header
//     id="notifications-header">, <section id="notifications-list">;
//   - card: <article id="notification-{id}" data-notification-id
//     data-notification-type> with .is-read / .is-unread / .is-deleting;
//   - shared primitives: ui-btn (+ --pill / --outline-*), ui-badge--inline,
//     ui-actions — with notifications.css carrying only contextual deltas;
//   - no react-bootstrap, no inline styles, no legacy class names.
//
// Run: node scripts/check-notifications-page.mjs
import { readFileSync, readdirSync } from 'node:fs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

// Comments quote the old names while explaining why they went, so strip them
// before matching (same approach as check-manage-mode-affordance).
const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const pageFile = stripComments(read('../src/pages/NotificationsPage.jsx'));
const notificationItem = stripComments(read('../src/components/notifications/NotificationItem.jsx'));
const notificationsToolbar = stripComments(read('../src/components/notifications/NotificationsToolbar.jsx'));
const notificationsList = stripComments(read('../src/components/notifications/NotificationsList.jsx'));
// M3 extraction: the same pins now live across page + extracted components.
// `page` below is their union so every textual invariant keeps its meaning;
// component-specific checks read their own file where the markup moved.
const page = [pageFile, notificationItem, notificationsToolbar, notificationsList].join('\n');
const css = read('../src/styles/notifications.css');
const uiCss = read('../src/styles/ui.css');
const themeVars = read('../src/styles/theme-variables.css');
const breadcrumbsCss = read('../src/styles/forum-breadcrumbs.css');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// ── Breadcrumbs: the shared landmark wrapper carries the bottom spacing ─────
// Every page wraps ForumBreadcrumbs in <nav id="topic-breadcrumbs-top">; the
// wrapper owns margin-bottom: 1rem (the component itself is margin: 0 by
// contract). A bare <ForumBreadcrumbs/> here sat flush against the header.
check(
  /<nav id="topic-breadcrumbs-top" className="notifications-breadcrumbs" aria-label="breadcrumb">\s*<ForumBreadcrumbs/.test(page),
  'the crumbs must be wrapped in <nav id="topic-breadcrumbs-top" class="notifications-breadcrumbs"> like every other page'
);
check(
  /<ForumBreadcrumbs(?![^>]*className=)/.test(page),
  'the shared ForumBreadcrumbs component itself takes no spacing class — the wrapper carries it'
);
check(
  /\.notifications-breadcrumbs\s*\{\s*margin-bottom:\s*1rem;/.test(css),
  'the top breadcrumbs wrapper must carry margin-bottom: 1rem (the universal crumbs spacing)'
);
check(
  /\.forum-breadcrumbs\s*\{[^}]*margin:\s*0;/.test(breadcrumbsCss),
  'the shared .forum-breadcrumbs contract stays margin: 0 — spacing belongs to the page wrapper'
);

// ── Sender: avatar + nickname of whoever caused the notification ────────────
// The server resolves n.sender at read time (AuthorRef-shaped projection);
// the card renders it through the shared avatar atom. A card that names
// nobody is the bug this gate exists against.
check(
  /import ForumAuthorAvatar from '..\/common\/ForumAuthorAvatar';/.test(notificationItem),
  'the sender avatar must come from the shared ForumAuthorAvatar component'
);
check(
  /author-meta__identity notification-item__sender/.test(notificationItem),
  'the sender identity must reuse the shared author-meta__identity atom (avatar + nickname as one unit)'
);
check(
  /<ForumAuthorAvatar[\s\S]{0,400}notification-item__sender-avatar/.test(notificationItem),
  'the sender avatar must render inside the notification headline'
);
check(
  /notification-item__head[\s\S]{0,3000}senderIdentity/.test(notificationItem),
  'the headline must lead with the sender identity (WHO → WHAT → WHERE)'
);
check(
  !/notification-item__meta[\s\S]{0,400}notification-item__sender[^-]/.test(page),
  'the sender must not sit in the meta row anymore — it leads the headline'
);
check(
  /payload\?\.author_nickname[\s\S]{0,300}n\.sender\?\.display_name/.test(notificationItem),
  'the sender name must fall back payload name → server sender.display_name'
);

// ── Semantic shell ──────────────────────────────────────────────────────────
check(
  /<main id="notifications-page" className="notifications-page">/.test(page),
  'the page root must be <main id="notifications-page"> — a custom theme hooks the shell by id'
);
check(
  /<header id="notifications-header" className="notifications-header">/.test(notificationsToolbar),
  'the page head must be <header id="notifications-header">'
);
check(
  /<section id="notifications-list" className="notifications-list">/.test(notificationsList),
  'the list must be <section id="notifications-list">'
);
check(
  !/className="notif-page"/.test(page) && !/\.notif-page\s*\{/.test(css),
  'the legacy .notif-page shell class must not come back'
);

// ── Card identity + states ──────────────────────────────────────────────────
check(
  /id=\{`notification-\$\{n\.id\}`\}/.test(notificationItem),
  'each card needs id="notification-{id}" (per-entity hook)'
);
check(
  /data-notification-id=\{n\.id\}/.test(notificationItem),
  'each card needs data-notification-id — JS hooks the entity, not the class'
);
check(
  /data-notification-type=\{n\.type\}/.test(notificationItem),
  'each card needs data-notification-type — per-type theming keys on it'
);
check(
  /\$\{!n\.read \? 'is-unread' : 'is-read'\}/.test(notificationItem),
  'read state must be the universal .is-unread / .is-read, not page-private names'
);
check(
  /isDeleting \? ' is-deleting' : ''/.test(notificationItem),
  'the delete exit animation must be the .is-deleting state class'
);
for (const legacy of ['unread-notif', 'read-notif', 'archiving-exit', 'notification-card']) {
  check(
    !page.includes(legacy) && !css.includes(legacy),
    `legacy card class "${legacy}" must not return (replaced by .notification-item + .is-*)`
  );
}

// ── Shared primitives (ui.css), page file keeps only its deltas ────────────
check(
  /ui-btn ui-btn--outline-primary notifications-header__action-btn/.test(notificationsToolbar),
  'the mark-all-read header button must be the shared outline-primary'
);
check(
  /ui-btn ui-btn--outline-danger notifications-header__action-btn/.test(notificationsToolbar),
  'the delete-all header button must be the shared outline-danger'
);
check(
  !page.includes('ui-btn--pill') && !/\.ui-btn--pill\s*\{/.test(uiCss),
  'there is no pill button shape — every .ui-btn radius is the one universal --btn-radius'
);
check(
  /--btn-radius:\s*6px;/.test(themeVars) &&
    /\.ui-btn\s*\{[^}]*border-radius:\s*var\(--btn-radius/.test(uiCss) &&
    /\.ui-btn--lg\s*\{[^}]*border-radius:\s*var\(--btn-radius/.test(uiCss) &&
    /\.ui-btn--regular\s*\{[^}]*border-radius:\s*var\(--btn-radius/.test(uiCss),
  '.ui-btn base and its size modifiers must all read the one --btn-radius token'
);
check(
  !/notifications-header__action-btn[^{]*\{[^}]*border-radius/.test(css),
  'the notifications header buttons must not set their own radius — it is inherited from .ui-btn'
);
check(
  /ui-btn ui-btn--link notification-item__mark-btn/.test(notificationItem),
  'mark-as-read must reuse the shared .ui-btn--link with a page delta, not a private button'
);
check(
  (page.match(/ui-badge ui-badge--inline/g) || []).length === 2,
  'both badges (header count + card NEW) must be the shared .ui-badge--inline primitive'
);
check(
  /ui-actions notifications-header__actions/.test(notificationsToolbar),
  'the header actions row must reuse the shared .ui-actions row'
);
// (the old .ui-btn--pill universal modifier is gone — see --btn-radius above)
check(
  /\.ui-badge--inline\s*\{/.test(uiCss),
  '.ui-badge--inline must live in ui.css as the universal inline badge modifier'
);
// Class-shaped tokens only: the --notif-btn-primary *token* legitimately
// stays (it drives the neutral outline), the .notif-btn *class* must not.
for (const legacy of ['notif-btn', 'notif-count-badge', 'notif-mark-btn', 'badge-new']) {
  check(
    !new RegExp(`(^|[^\\w-])${legacy}([^\\w-]|$)`).test(page.replace(/--[a-z-]+/g, '')) &&
      !new RegExp(`\\.${legacy}([\\s:{.,]|$)`).test(css),
    `page-private button/badge class "${legacy}" must not return — use the .ui-* primitive + delta`
  );
}

// ── No Bootstrap / no inline styles / no private icon boxes ─────────────────
check(
  !/from\s+['"]react-bootstrap['"]/.test(page),
  'NotificationsPage must not import react-bootstrap'
);
check(
  !/style=\{\{/.test(page),
  'NotificationsPage must not use inline style={{…}} — styles live in classes'
);
check(
  !/\.notif-[a-z-]+/.test(css),
  'notifications.css selectors must be .notifications-*/.notification-item__*, not .notif-*'
);
check(
  !/icon-box|badge-new|message-preview-box/.test(css),
  'legacy global-ish class names (icon-box, badge-new, message-preview-box) must stay gone'
);
check(
  /<footer className="notification-item__footer">/.test(notificationItem),
  'the card footer must be a semantic <footer>, not a div'
);

// ── Action links mark read (owner, 2026-12-30) ─────────────────────────────
// Clicking «Посмотреть…» (or any link on the card) must mark the
// notification read while navigating. Every <Link> in the item carries
// an onClick that reaches onMarkRead/markRead, and every backend type
// has a footer action (post_approved/post_rejected/backup_failed/dm
// used to have none).
const linkCount = (notificationItem.match(/<Link\b/g) || []).length;
const markingClicks = (notificationItem.match(/onClick=\{(?:markRead|\(\) => !n\.read && onMarkRead)/g) || []).length;
check(
  linkCount > 0 && markingClicks >= linkCount,
  `every notification card link must mark read on click (${markingClicks} marking handlers for ${linkCount} links)`
);
for (const type of ['new_registration', 'topic_reply', 'post_quoted', 'post_mentioned', 'post_hide_addressed', 'role_change', 'reputation_change', 'post_reaction', 'scheduled_post_published', 'scheduled_post_failed', 'economy_award', 'achievement_unlocked', 'economy_item_gift', 'economy_grant', 'economy_gift', 'post_approved', 'post_rejected', 'backup_failed', 'dm']) {
  check(
    new RegExp(`n\\.type === '${type}'`).test(notificationItem),
    `notification type ${type} must have a footer action link`
  );
}

// ── Every JSX class is defined in some style module ─────────────────────────
// The page reuses atoms owned by other modules too (author-meta.css for the
// sender identity, ui.css for the primitives), so the defined set is every
// src/styles/*.css — a class with no rule anywhere is invisible to a theme.
const defined = new Set();
for (const file of readdirSync(new URL('../src/styles/', import.meta.url))) {
  if (!file.endsWith('.css')) continue;
  const moduleCss = readFileSync(new URL(`../src/styles/${file}`, import.meta.url), 'utf8');
  for (const m of moduleCss.matchAll(/\.([a-zA-Z][\w-]*)/g)) defined.add(m[1]);
}
const used = new Set();
for (const m of page.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
  const raw = m[1] ?? m[2] ?? '';
  // Drop ${…} template expressions (the state-class ternaries) whole, so
  // their quoted fragments never read as class tokens.
  const cleaned = raw.replace(/\$\{[^}]*\}/g, ' ');
  for (const token of cleaned.split(/\s+/)) {
    if (token) used.add(token);
  }
}
for (const cls of used) {
  check(
    defined.has(cls),
    `class "${cls}" is used in NotificationsPage.jsx but has no rule in any src/styles/*.css — a theme cannot see it`
  );
}

// ── Badge picture: award/achievement cards show the definition's own
// image (resolved server-side at read time), not the generic medal.
check(
  /payload\?\.award_image_url/.test(notificationItem) &&
    /badgeItems\[0\]\?\.image_url/.test(notificationItem) &&
    /notification-item__badge-thumb/.test(notificationItem),
  'award and achievement cards must render the resolved badge picture (award_image_url / items[].image_url), not only the generic type icon'
);
check(
  /\.notification-item__icon--badge\s*\{[^}]*width:\s*56px;[^}]*height:\s*56px;[^}]*background-color:\s*transparent;[^}]*border:\s*none/.test(css) &&
    /\.notification-item__badge-thumb\s*\{[^}]*object-fit:\s*contain/.test(css),
  'the badge slot is a 56px disc-less modifier on the icon base, image contained — no background disc behind the award picture'
);

// The verdict stays at the END of the file: it once sat mid-file and
// every check after it pushed into `failures` after the verdict was
// printed, so those checks could never fail the gate.
if (failures.length > 0) {
  console.error(`notifications page regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  notifications: semantic main/header/section shell with id hooks');
console.log('OK  notifications: cards carry id + data-notification-id/type and .is-* states');
console.log('OK  notifications: header/card buttons and badges reuse the shared .ui-* primitives');
console.log('OK  notifications: no react-bootstrap, no inline styles, no legacy notif-* classes');
console.log('OK  notifications: crumbs wrapped in the shared landmark with 1rem bottom spacing');
console.log('OK  notifications: every button radius is the one universal --btn-radius token');
console.log('OK  notifications: sender avatar + nickname rendered from the server sender projection');
console.log('OK  notifications: headline is WHO→WHAT→WHERE at 14px regular, sender pinned to the first line');
console.log('OK  notifications: award/achievement cards show the resolved badge picture');
check(
  /\.notification-item__summary\s*\{[^}]*display:\s*flex;[^}]*font-size:\s*14px;[^}]*font-weight:\s*400;[^}]*color:\s*var\(--text-color\)/.test(css),
  'the headline (.notification-item__summary) must lay out in flex at 14px regular text colour — it is a sentence, not a caps label'
);
check(
  !/\.notification-item__type\s*\{[^}]*font-size:\s*0\.75rem/.test(css),
  'the old 12px caps eyebrow (.notification-item__type) must not return'
);
check(
  /\.notification-item__sender\s*\{[^}]*align-self:\s*flex-start/.test(css),
  'the sender identity must be pinned with align-self: flex-start so it never rides the line box'
);
check(
  /\.notification-item__time\s*\{[^}]*color:\s*var\(--notif-time-color\)/.test(css) &&
    !/\.notification-item__time\s*\{[^}]*opacity:/.test(css) &&
    /--notif-time-color:\s*color-mix\(in srgb,\s*var\(--secondary-color\)\s+70%,\s*var\(--card-bg\)\)/.test(themeVars),
  'the timestamp must be paler via the derived --notif-time-color token (color-mix of the theme --secondary-color), never a grey literal or opacity fade'
);
check(
  !/\[data-theme=/.test(css),
  'notifications.css must not carry [data-theme=…] selectors — recolours go through tokens in theme-variables.css'
);
check(
  /\.notifications-header__action-btn\.ui-btn--outline-primary\s*\{[^}]*border-color:\s*var\(--notif-btn-primary\)/.test(css) &&
    /\[data-theme='neutral'\][\s\S]*?--notif-btn-primary:\s*#8c7a6b/.test(themeVars),
  'the header outline-primary must bind the --notif-btn-primary tokens in every theme (values per theme in theme-variables.css)'
);
check(
  /\.notification-item__summary\s*\{[^}]*justify-content:\s*flex-start/.test(css) &&
    !/\.notification-item__summary\s*\{[^}]*flex:\s*1\s+1\s+auto/.test(css),
  'the headline must flow left-aligned after the sender (no flex-grow pushing the action right)'
);
check(
  /\.notification-item__head\s*\{[^}]*align-items:\s*flex-start/.test(css),
  'the headline row must align to the top (flex-start), not centre'
);
check(
  !page.includes('answered_in_topic'),
  'the reply verb must not be reused as the topic tail for other types'
);
check(
  /\.notification-item__index-corner\s*\{[^}]*color:\s*var\(--notif-time-color\)/.test(css),
  'the corner index number is decoration — it takes the same paler --notif-time-color tone as the timestamp'
);
check(
  /\.notification-item__sender\s*\{[^}]*flex:\s*0 1 auto/.test(css),
  'the sender identity must not grow inside the flex headline (author-meta owns flex: 1 1 auto for its own rows) — growth at tablet widths crushes the action into a narrow column'
);
check(
  /\.notification-item__new-badge\s*\{[^}]*position:\s*absolute;[^}]*top:\s*0\.75rem;[^}]*right:\s*calc\(0\.75rem \+ 1\.75rem \+ 0\.5rem\)/.test(css) &&
    /notification-item__body[\s\S]{0,600}notification-item__new-badge[\s\S]{0,300}notification-item__delete-btn/.test(page) &&
    !/notification-item__head[\s\S]{0,4000}notification-item__new-badge/.test(page.split('notification-item__body')[1] || ''),
  'the NEW badge must be pinned absolutely in the top-right corner in front of the delete button — never inline in the headline where line wraps carry it away'
);
check(
  /\.ui-btn--outline-danger\s*\{[^}]*border-color:\s*var\(--btn-danger/.test(uiCss) &&
    /--btn-danger:/.test(themeVars) &&
    !/\.ui-btn--outline-danger\s*\{[^}]*#dc3545(?!,\s*#dc3545\))/.test(uiCss.replace(/var\(--btn-danger,\s*#dc3545\)/g, '')),
  'the outline-danger primitive must be tokenised (--btn-danger per theme), not a hardcoded red'
);
check(
  /\[data-theme='dark'\][\s\S]*?--btn-danger:\s*#f87171/.test(themeVars) &&
    /\[data-theme='neutral'\][\s\S]*?--btn-danger:\s*#b91c1c/.test(themeVars),
  'the danger red must be softened per design: muted rose in dark, clay brick in neutral'
);
