// /messages theming contract (Sprint E, 2026-12-11).
//
// DirectMessages + MessagesPage lived on react-bootstrap Card/Button/
// Badge/Image/Form with 33 inline styles, and every bubble/link/action
// colour was a [data-theme=…] rule in index.css — a theme could not
// restyle the messenger without specificity wars. This gate pins the
// migrated shape (same conventions as /notifications):
//
//   - shell: <main id="messages-page">, <section id="dm-container"
//     data-dm-mode>, <header id="dm-inbox-header"> / <header
//     id="dm-chat-header">, <section id="dm-chat-messages">,
//     <section id="dm-conversation-list">;
//   - rows: <article id="dm-conversation-{id}" data-conversation-id
//     data-user-id .is-unread>; bubbles: <article id="dm-message-{id}"
//     data-message-id data-message-sender>;
//   - shared primitives: ui-card, ui-btn--primary/--sm/--link,
//     ui-badge--inline — messages.css carries only page deltas;
//   - mobile fullscreen contract (≤991.98px) pinned in messages.css;
//   - reply field ≥4 rows on desktop; compact unread badge;
//     full-strength delete/edit affordances via --dm-* tokens;
//   - no react-bootstrap, no inline styles, no [data-theme=…] in
//     messages.css, no dead dm-* rules left in index.css.
//
// Run: node scripts/check-messages-page.mjs
import { readFileSync, readdirSync } from 'node:fs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');

const stripComments = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

const page = stripComments(read('../src/pages/MessagesPage.jsx'));
const dmContainer = stripComments(read('../src/components/dm/DirectMessages.jsx'));
// M4 extraction: shell/row/bubble/composer markup now lives across the
// container and DmChatWindow/DmConversationRow/DmMessageBubble/DmComposer.
// `dm` below is their union so every textual invariant keeps its meaning.
const dm = [
  dmContainer,
  stripComments(read('../src/components/dm/DmChatWindow.jsx')),
  stripComments(read('../src/components/dm/DmConversationRow.jsx')),
  stripComments(read('../src/components/dm/DmMessageBubble.jsx')),
  stripComments(read('../src/components/dm/DmComposer.jsx')),
].join('\n');
const css = read('../src/styles/messages.css');
const indexCss = read('../src/index.css');
const themeVars = read('../src/styles/theme-variables.css');

const failures = [];
const check = (ok, message) => {
  if (!ok) failures.push(message);
};

// ── Semantic shell ──────────────────────────────────────────────────────────
check(
  (page.match(/<main id="messages-page" className="messages-page">/g) || []).length === 3,
  'every MessagesPage branch must root in <main id="messages-page">'
);
check(
  !/messages-page-wrapper|from ['"]react-bootstrap['"]/.test(page),
  'MessagesPage must not use the Bootstrap Container or the legacy wrapper div'
);
check(
  /<section\s+id="dm-container"\s+className="dm-container ui-card"\s+data-dm-mode=/.test(dm) &&
    (dm.match(/id="dm-container"/g) || []).length === 2,
  'both views must root in <section id="dm-container" class="dm-container ui-card" data-dm-mode>'
);
check(
  /<header id="dm-inbox-header">/.test(dm) && /<header id="dm-chat-header">/.test(dm),
  'inbox and chat heads must be semantic <header id="dm-*-header">'
);
check(
  /<section id="dm-chat-messages"/.test(dm) && /<section id="dm-conversation-list"/.test(dm),
  'the feed and the conversation list must be <section id="dm-chat-messages"> / <section id="dm-conversation-list">'
);
check(
  /id="dm-chat-composer"/.test(dm),
  'the composer column needs the id="dm-chat-composer" hook'
);

// ── Row + bubble identity ───────────────────────────────────────────────────
check(
  /id=\{`dm-conversation-\$\{conv\.id\}`\}/.test(dm) &&
    /data-conversation-id=\{conv\.id\}/.test(dm) &&
    /data-user-id=\{peerUid/.test(dm),
  'each inbox row needs id="dm-conversation-{id}" + data-conversation-id/data-user-id'
);
check(
  /\$\{unreadCount > 0 \? ' is-unread' : ''\}/.test(dm),
  'unread state must be the universal .is-unread class'
);
check(
  /id=\{msg\.id \? `dm-message-\$\{msg\.id\}` : undefined\}/.test(dm) &&
    /data-message-id=\{msg\.id/.test(dm) &&
    /data-message-sender=\{isMe \? 'me' : 'peer'\}/.test(dm),
  'each bubble needs id="dm-message-{id}" + data-message-id/data-message-sender'
);
check(
  /getElementById\(`dm-message-\$\{firstUnreadIdRef\.current\}`\)/.test(dm),
  'scroll-to-unread must target the new dm-message-{id} hook, not the legacy dm-msg-{id}'
);
// ── Shared primitives + your requested tweaks ───────────────────────────────
check(
  /ui-btn ui-btn--primary dm-chat-send/.test(dm) &&
    !/ui-btn--sm[^"]*dm-chat-send/.test(dm),
  'the send button must be the full-size shared .ui-btn--primary (no Bootstrap sm shrink)'
);
check(
  /rows=\{4\}/.test(dm) && !/rows=\{1\}/.test(dm) &&
    /\.dm-editor-col textarea\.editor-textarea\s*\{[^}]*min-height:\s*6\.5rem/.test(css),
  'the reply field must hold at least 4 lines on desktop (rows={4} + a 6.5rem min-height floor — RichEditor auto-resize alone would collapse it to 38px for short text; the mobile block overrides the floor back to 38px)'
);
check(
  (dm.match(/ui-badge ui-badge--inline dm-conversation__unread-badge/g) || []).length === 1 &&
    (dm.match(/ui-badge ui-badge--inline dm-scroll-bottom__badge/g) || []).length === 1,
  'both unread counters (inbox avatar + scroll-to-bottom) must be the shared .ui-badge--inline primitive'
);
check(
  /\.dm-conversation__unread-badge\.ui-badge--inline\s*\{[^}]*font-size:\s*0\.68rem/.test(css) &&
    /\.dm-scroll-bottom__badge\.ui-badge--inline\s*\{[^}]*font-size:\s*0\.68rem/.test(css),
  'the unread counters must be the compact 0.68rem size — the Bootstrap counter was too big'
);
check(
  /\.dm-trash-btn\s*\{[^}]*color:\s*var\(--dm-trash-color\)/.test(css) &&
    !/\.dm-trash-btn\s*\{[^}]*opacity:/.test(css),
  'the row delete button must be full-strength (no opacity fade) via --dm-trash-color'
);
check(
  /\.dm-trash-btn\s*\{[^}]*border-left:\s*1px solid var\(--border-color\)/.test(css) &&
    /\.dm-conversation\s*\{[^}]*padding:\s*0\.75rem/.test(css) &&
    /\.dm-conversation-list__rows\s*\{[^}]*gap:\s*0\.35rem/.test(css) &&
    /\.dm-conversation__preview\s*\{[^}]*max-width:\s*calc\(100% - 9rem\)/.test(css),
  'inbox rows need air: taller padding + list gap; the delete button is set off by a full-height divider; the preview ends before the timestamp column'
);
check(
  /\.dm-bubble-action\s*\{[^}]*opacity:/.test(css) === false &&
    /\.dm-bubble-action\s*\{[^}]*color:\s*var\(--dm-bubble-me-action\)/.test(css),
  'Edit/Delete in own bubbles must be full-strength via --dm-bubble-me-action (the old opacity 0.5 melted them into the bubble)'
);
check(
  /className="ui-btn ui-btn--link dm-chat-header__delete"/.test(dm) &&
    /className="ui-btn ui-btn--link dm-load-older__btn"/.test(dm),
  'header delete and load-older must reuse the shared .ui-btn--link'
);

// ── No Bootstrap / no inline styles / tokens only ───────────────────────────
check(
  !/from\s+['"]react-bootstrap['"]/.test(dm),
  'DirectMessages must not import react-bootstrap'
);
check(
  !/style=\{\{/.test(dm),
  'DirectMessages must not use inline style={{…}} — styles live in classes'
);
check(
  !/\[data-theme=/.test(css),
  'messages.css must not carry [data-theme=…] selectors — recolours go through --dm-* tokens'
);
for (const token of ['--dm-bubble-me-link', '--dm-bubble-me-action', '--dm-bubble-peer-link', '--dm-unread-bg', '--dm-trash-color']) {
  check(
    new RegExp(`${token.replace(/-/g, '\\-')}:`).test(themeVars),
    `token ${token} must be defined in theme-variables.css`
  );
}
check(
  /\[data-theme='dark'\][\s\S]*?--dm-bubble-me-link:\s*#1d4ed8/.test(themeVars) &&
    /\[data-theme='neutral'\][\s\S]*?--dm-bubble-me-link:\s*#ffffff/.test(themeVars),
  'bubble tokens must carry per-theme values (dark deep blue on the near-white own bubble, neutral white on tan)'
);

// ── Mobile fullscreen contract (preserved verbatim from index.css) ─────────
check(
  /@media \(max-width: 991\.98px\)/.test(css) &&
    /body:has\(#messages-page\) footer\.footer-custom\s*\{[^}]*display:\s*none/.test(css),
  'mobile: the site footer must hide while the messenger is open'
);
check(
  /\.dm-container\s*\{[^}]*height:\s*calc\(100dvh - 56px\)\s*!important/.test(css),
  'mobile: the messenger card must fill the viewport minus the navbar (100dvh − 56px)'
);
check(
  /body:has\(#messages-page\) main > \.ui-container\s*\{[^}]*padding-left:\s*0 !important;[^}]*padding-right:\s*0 !important;[^}]*max-width:\s*none !important/.test(css) &&
    !/main > \.container/.test(css),
  'mobile: the Layout .ui-container gutters and width caps must be zeroed (the old Bootstrap .container selector matched nothing after the migration — the window kept its side padding)'
);
check(
  /\.dm-editor-col textarea\.editor-textarea\s*\{[^}]*min-height:\s*38px/.test(css),
  'mobile: the composer textarea keeps its compact 38px min-height'
);
check(
  /\.dm-editor-col \.editor-toolbar-btn svg\s*\{[^}]*width:\s*12px/.test(css),
  'mobile: the BBCode toolbar must be at its smallest (12px icons) — panel height reduced on narrow screens'
);

// ── Dead rules must not creep back into index.css ───────────────────────────
for (const dead of ['.dm-fullscreen-card', '.dm-messages-col', '.dm-scroll-bottom-btn', '.dm-conversation-info', '.dm-conversation-name', "[data-theme='light'] .dm-bubble-me a", '.dm-bubble-action {']) {
  check(
    !indexCss.includes(dead),
    `dead rule "${dead}" must stay gone from index.css — it lives in messages.css now`
  );
}
// ── Every JSX class is defined somewhere ────────────────────────────────────
const defined = new Set();
for (const file of readdirSync(new URL('../src/styles/', import.meta.url))) {
  if (!file.endsWith('.css')) continue;
  const moduleCss = readFileSync(new URL(`../src/styles/${file}`, import.meta.url), 'utf8');
  for (const m of moduleCss.matchAll(/\.([a-zA-Z][\w-]*)/g)) defined.add(m[1]);
}
for (const m of indexCss.matchAll(/\.([a-zA-Z][\w-]*)/g)) defined.add(m[1]);
const used = new Set();
for (const src of [page, dm]) {
  for (const m of src.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}]*)\})/g)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? '';
    const cleaned = raw.replace(/\$\{[^}]*\}/g, ' ');
    for (const token of cleaned.split(/[\s'"]+/)) {
      if (/^[a-zA-Z][\w-]*$/.test(token)) used.add(token);
    }
  }
}
for (const cls of used) {
  check(
    defined.has(cls),
    `class "${cls}" is used in the messages JSX but has no rule in any style module — a theme cannot see it`
  );
}

if (failures.length > 0) {
  console.error(`messages page regressions (${failures.length}):\n`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('OK  messages: semantic main/section/header shell with dm-mode hooks');
console.log('OK  messages: rows and bubbles carry id + data-* identity and .is-unread state');
console.log('OK  messages: shared ui-card/ui-btn/ui-badge primitives; send button full-size, reply ≥4 rows');
console.log('OK  messages: compact unread counters, full-strength delete/edit via --dm-* tokens');
console.log('OK  messages: no react-bootstrap, no inline styles, no [data-theme=…] in messages.css');
console.log('OK  messages: mobile fullscreen contract + compact BBCode panel preserved');
