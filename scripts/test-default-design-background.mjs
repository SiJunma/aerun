// The background-switch path, executed end to end at the JS level.
//
// ROOT CAUSE (found 2026-11-26): the backgrounds were uploaded to the
// "Snow Mountains" default design (key 'light'), the light theme WAS active,
// and the backend served the files fine — but the browser requested them
// from the Vite dev origin (http://localhost:5173/api/files/...) while
// PocketBase serves them at http://127.0.0.1:8090/api/files/... The Network
// 304s with Type text/html were the Vite dev server answering HTML instead
// of the image. vite.config.js has no /api proxy; resolveAvatarUrl() already
// prefixes relative /api/files paths with pbUrl, and avatars, placeholders
// and the favicon all use it — but ForumBackground used the resolved
// background URLs RAW. In production (single origin) relative URLs work;
// in local dev (split origins) they break. The fix lives in
// resolveActiveDesign: every URL it returns is resolved against pbUrl, so
// ForumBackground can use them raw from any frontend origin.
//
// These are behavioural tests against the real resolver, not a regex gate:
// they execute toDefaultDesign + resolveActiveDesign on payloads shaped
// exactly like GET /api/aerun/default-designs/{key} returns them (see
// TestDefaultDesignLightBackgroundResolves on the Go side, which proves the
// server stores and returns the same fields). The last case is a source
// gate tying the resolver's output to its consumers, so a render site that
// stops reading resolvedDesign.background cannot drift silently.
//
// The background-opacity setting is gone (custom CSS covers it now): the
// resolver returns no opacity, and the mapped card carries no bgOpacity —
// the bg_opacity column still exists server-side as dead data, but the
// frontend neither reads nor writes it.
//
// Run: node --test --experimental-test-module-mocks scripts/test-default-design-background.mjs
import assert from 'node:assert/strict';
import { assignmentForm } from '../src/api/design-assignment.js';
import { describe, it, mock } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BUILTIN_THEME_KEYS,
  builtinThemeDictKey,
  builtinThemeLabel,
  defaultDesignCard,
  visibleBuiltinThemeKeys,
} from '../src/utils/defaultDesignPicker.js';

// The dev backend origin: pbUrl defaults to http://127.0.0.1:8090 when
// VITE_POCKETBASE_URL is unset, which is exactly the local-stand split
// (Vite serves the page at :5173, PocketBase serves files at :8090).
// designs.js imports sendApi from ./pocketbase.js and resolveAvatarUrl from
// ./avatars.js, which imports { pb, pbUrl, sendApi } from ./pocketbase.js —
// the mock must provide all three names (plus ApiError: the ZIP transfer
// helpers in designs.js import it since 4f4b2ffd). pocketbase.js itself reads
// import.meta.env (Vite-only) and constructs a PocketBase client at module
// scope, neither of which works in plain node; the resolver under test is
// pure, so the transport is stubbed and nothing under test ever calls it
// for real. The stub records every path it is asked for, so the
// single-fetch tests below can prove no list endpoint was hit, and serves
// the single-record fixtures by exact path.
const sendApiCalls = [];
const singleRecords = {
  '/api/aerun/designs/custom-1': {
    id: 'custom-1',
    name: 'My Design',
    show_in_list: true,
    is_active: true,
    base_theme: 'dark',
    bg_default_url: '/api/files/designs/custom-1/bg.png',
    css: '.x { color: red; }',
    js: 'console.log(1)',
    header_html: '<div class="banner-content">Hi</div>',
    custom_footer_html: '<footer>F</footer>',
    forum_title: 'My Forum',
    favicon_url: '/api/files/designs/custom-1/icon.png',
    assigned_user_ids: ['userdesigner001'],
    assigned_users: [
      { id: 'userdesigner001', nickname: 'DesignerOne', avatar_url: 'https://example.com/designer.png' },
    ],
    overwrite_css: true,
    overwrite_header: true,
    overwrite_footer: false,
    overwrite_title: false,
    overwrite_favicon: false,
    overwrite_js: false,
    overwrite_placeholder_no_avatar: false,
    overwrite_placeholder_guest: false,
  },
  '/api/aerun/default-designs/light': {
    id: 'default-light-id',
    key: 'light',
    name: 'Светлая',
    show_in_list: true,
    bg_default_url: '/api/files/default_designs/default-light-id/bg.png',
    css: '.light { color: black; }',
    header_html: '<div>Light header</div>',
    overwrite_header: true,
    overwrite_footer: false,
    overwrite_title: false,
    overwrite_favicon: false,
    overwrite_css: true,
    overwrite_js: false,
    overwrite_placeholder_no_avatar: false,
    overwrite_placeholder_guest: false,
  },
  // The dark "Space" default design, addressed by RECORD id — this is what
  // a preview link carries (/?preview_design=z4v2iq1ptaknsk): DesignsTab's
  // handlePreview passes design.id / card.id, not the builtin key.
  '/api/aerun/default-designs/z4v2iq1ptaknsk': {
    id: 'z4v2iq1ptaknsk',
    key: 'dark',
    name: 'Space',
    show_in_list: true,
    bg_default_url: '/api/files/default_designs/z4v2iq1ptaknsk/bg.png',
    css: '.space { color: white; }',
    header_html: '<div>Space header</div>',
    overwrite_header: true,
    overwrite_footer: false,
    overwrite_title: false,
    overwrite_favicon: false,
    overwrite_css: true,
    overwrite_js: false,
    overwrite_placeholder_no_avatar: false,
    overwrite_placeholder_guest: false,
  },
};
// Same contract as the real ApiError (pocketbase.js): message + status/code/
// retryable/requestId/data, name pinned. designs.js throws it from the raw
// fetch helpers (ZIP transfer); nothing under test here throws it for real,
// but the module link must resolve.
class FakeApiError extends Error {
  constructor(message, { status = 0, code = 'unknown', retryable = false, requestId = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.requestId = requestId;
    this.data = data;
  }
}

mock.module('../src/api/pocketbase.js', {
  namedExports: {
    pb: { files: { getURL: () => '' } },
    pbUrl: 'http://127.0.0.1:8090',
    ApiError: FakeApiError,
    sendApi: async (path) => {
      sendApiCalls.push(path);
      const record = singleRecords[path];
      // An unknown path is a 404: the real sendApi throws on !res.ok, and
      // getDesign/getDefaultDesign answer null from that. Returning {} here
      // would be wrong — {} is truthy, so getDesign would map it to a
      // non-null empty design and the custom-then-default fallback in
      // fetchSingleDesign would never run.
      if (!record) throw new Error(`404: ${path}`);
      return { ...record };
    },
  },
});

const {
  toDesign,
  toDefaultDesign,
  resolveActiveDesign,
  fetchSingleDesign,
  fetchMyDesigns,
  loadDesignForEdit,
  writeDesignCache,
  designCacheKey,
  reconcileDesignCacheFlags,
  updateDesign,
} = await import('../src/api/designs.js');

// sessionStorage stand-in: the helpers take { storage }, so the node test
// injects this instead of the browser store.
const makeFakeStorage = () => {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: (key) => { store.delete(key); },
    keys: () => [...store.keys()],
  };
};

// A custom-design LIST SUMMARY, exactly as GET /api/aerun/designs returns
// it now: no css/js/header/footer/title/favicon/placeholder/overwrite
// fields arrive in lists anymore.
const customSummaryRaw = () => ({
  id: 'custom-1',
  name: 'My Design',
  show_in_list: true,
  bg_default_url: '/api/files/designs/custom-1/bg.png',
  is_active: true,
  base_theme: 'dark',
});

// A default-design LIST SUMMARY, exactly as GET /api/aerun/default-designs
// returns it now.
const defaultSummaryRaw = () => ({
  id: 'default-light-id',
  key: 'light',
  name: 'Светлая',
  show_in_list: true,
  bg_default_url: '/api/files/default_designs/default-light-id/bg.png',
});

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

// A 'light' card exactly as GET /api/aerun/default-designs/light returns it
// after the three background uploads.
const lightCardRaw = () => ({
  id: 'default-light-id',
  key: 'light',
  name: 'Светлая',
  show_in_list: true,
  bg_default_url: '/api/files/default_designs/default-light-id/bg.png',
  bg_tablet_url: '/api/files/default_designs/default-light-id/bg-tablet.png',
  bg_mobile_url: '/api/files/default_designs/default-light-id/bg-mobile.png',
  bg_opacity: 0.6,
  overwrite_header: false,
  overwrite_footer: false,
  overwrite_title: false,
  overwrite_favicon: false,
  overwrite_css: false,
  overwrite_js: false,
  overwrite_placeholder_no_avatar: false,
  overwrite_placeholder_guest: false,
});

// The 'dark' card as seeded: no background uploaded to it.
const darkCardRaw = () => ({
  id: 'default-dark-id',
  key: 'dark',
  name: 'Тёмная',
  show_in_list: true,
  bg_default_url: '',
  bg_tablet_url: '',
  bg_mobile_url: '',
  bg_opacity: 0.5,
  overwrite_header: false,
  overwrite_footer: false,
  overwrite_title: false,
  overwrite_favicon: false,
  overwrite_css: false,
  overwrite_js: false,
  overwrite_placeholder_no_avatar: false,
  overwrite_placeholder_guest: false,
});

describe('default-design background resolution', () => {
  it('maps the raw light card to a default design with its bg URLs', () => {
    const card = toDefaultDesign(lightCardRaw());

    assert.equal(card.key, 'light');
    assert.equal(card.isDefaultDesign, true);
    assert.equal(card.bgDefaultUrl, '/api/files/default_designs/default-light-id/bg.png');
    assert.equal(card.bgTabletUrl, '/api/files/default_designs/default-light-id/bg-tablet.png');
    assert.equal(card.bgMobileUrl, '/api/files/default_designs/default-light-id/bg-mobile.png');
    assert.equal(card.baseTheme, undefined, 'a default design has no base theme');
    assert.equal(card.isActive, undefined, 'a default design has no activation');
    // The card keeps host-agnostic paths (storage stays portable); the
    // backend origin is prefixed only by the resolver, at render time.
    // bg_opacity is dead data the frontend no longer maps.
    assert.equal(card.bgOpacity, undefined, 'the frontend no longer reads bg_opacity');
  });

  it('resolves the light card background to backend-origin URLs an <img> can load', () => {
    const card = toDefaultDesign(lightCardRaw());
    const resolved = resolveActiveDesign({}, card);

    // The regression: a bare /api/files path resolves against the FRONTEND
    // origin (:5173 in dev) and the Vite server answers HTML. Every URL
    // here must carry the backend origin (:8090).
    assert.deepEqual(resolved.background, {
      default: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg.png',
      tablet: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg-tablet.png',
      mobile: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg-mobile.png',
    });
    assert.equal('opacity' in resolved, false, 'the resolver returns no opacity anymore');
  });

  it('passes absolute background URLs through unchanged', () => {
    const raw = lightCardRaw();
    raw.bg_default_url = 'https://images.unsplash.com/photo-123?w=2000';
    delete raw.bg_tablet_url;
    delete raw.bg_mobile_url;
    const card = toDefaultDesign(raw);
    const resolved = resolveActiveDesign({}, card);

    assert.deepEqual(resolved.background, {
      default: 'https://images.unsplash.com/photo-123?w=2000',
      tablet: 'https://images.unsplash.com/photo-123?w=2000',
      mobile: 'https://images.unsplash.com/photo-123?w=2000',
    });
  });

  it('falls back to the default image for missing breakpoint variants', () => {
    const raw = lightCardRaw();
    delete raw.bg_tablet_url;
    delete raw.bg_mobile_url;
    const card = toDefaultDesign(raw);
    const resolved = resolveActiveDesign({}, card);

    assert.deepEqual(resolved.background, {
      default: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg.png',
      tablet: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg.png',
      mobile: 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/bg.png',
    });
  });

  it('resolves the dark card to NO background', () => {
    const card = toDefaultDesign(darkCardRaw());
    const resolved = resolveActiveDesign({}, card);

    // The uploads live on the 'light' card; with theme 'dark' the active
    // card is 'dark', it carries no background, and ForumBackground renders
    // no <picture> at all.
    assert.equal(resolved.background, null);
    assert.equal('opacity' in resolved, false, 'the resolver returns no opacity anymore');
  });

  it('resolves favicon and placeholder URLs against the backend origin too', () => {
    const raw = lightCardRaw();
    raw.favicon_url = '/api/files/default_designs/default-light-id/icon.svg';
    raw.overwrite_favicon = true;
    raw.placeholder_no_avatar_url = '/api/files/default_designs/default-light-id/no-avatar.png';
    raw.overwrite_placeholder_no_avatar = true;
    const card = toDefaultDesign(raw);
    const resolved = resolveActiveDesign({}, card);

    assert.equal(resolved.faviconUrl, 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/icon.svg');
    assert.equal(resolved.placeholderNoAvatar, 'http://127.0.0.1:8090/api/files/default_designs/default-light-id/no-avatar.png');
  });

  it('the render path consumes resolvedDesign.background, not the theme name', () => {
    const forumBackground = read('../src/components/layout/ForumBackground.jsx');
    assert.match(forumBackground, /resolvedDesign\?\.background/, 'ForumBackground must read the resolved background');
    assert.match(forumBackground, /if \(!background \|\| !background\.default\) return null/, 'no background on the card means no <picture>');
    assert.match(forumBackground, /<img src=\{background\.default\}/, 'the <img> renders the resolved default URL');
    assert.doesNotMatch(forumBackground, /resolveAvatarUrl/, 'the single resolution mechanism lives in resolveActiveDesign, not in the render site');
    assert.doesNotMatch(forumBackground, /resolvedDesign\.opacity/, 'no per-card opacity reaches the render site');
    assert.doesNotMatch(forumBackground, /style=\{\{[^}]*opacity/, 'no inline opacity style on the background image');

    const designs = read('../src/api/designs.js');
    assert.match(
      designs,
      /import \{ resolveAvatarUrl \} from '\.\/avatars\.js'/,
      'the resolver uses the one shared helper, not a second mechanism',
    );
    assert.match(
      designs,
      /default: resolveAvatarUrl\(activeCard\.bgDefaultUrl\)/,
      'the resolver prefixes the default background URL',
    );

    const designProvider = read('../src/contexts/DesignProvider.jsx');
    assert.match(
      designProvider,
      /fetchSingleDesign\(/,
      'the provider resolves the active design with single-record GETs',
    );
    assert.doesNotMatch(
      designProvider,
      /getDesigns\(/,
      'the provider never fetches the full custom list to resolve the active design',
    );
    assert.doesNotMatch(
      designProvider,
      /getDefaultDesigns\(/,
      'the provider never fetches the full default list to resolve the active design',
    );
    assert.match(
      designProvider,
      /resolveActiveDesign\(settings, activeDesign\)/,
      'the provider resolves the active card through resolveActiveDesign',
    );
  });
});

describe('list summaries stay valid mapper inputs', () => {
  it('maps a custom summary: list fields kept, full-only fields defaulted', () => {
    const card = toDesign(customSummaryRaw());

    assert.equal(card.id, 'custom-1');
    assert.equal(card.name, 'My Design');
    assert.equal(card.showInList, true);
    assert.equal(card.isActive, true);
    assert.equal(card.baseTheme, 'dark');
    assert.equal(card.bgDefaultUrl, '/api/files/designs/custom-1/bg.png');
    // No full fields arrive in a summary — the mapper must not invent
    // them, and must not crash a consumer that reads them.
    assert.equal(card.css, '');
    assert.equal(card.js, '');
    assert.equal(card.headerHtml, '');
    assert.equal(card.customFooterHtml, '');
    assert.equal(card.forumTitle, '');
    assert.equal(card.faviconUrl, '');
    assert.equal(card.overwriteCss, false);
    assert.equal(card.overwriteHeader, false);
  });

  it('maps a default summary: key/name/flags/bg kept, full-only fields defaulted', () => {
    const card = toDefaultDesign(defaultSummaryRaw());

    assert.equal(card.id, 'default-light-id');
    assert.equal(card.key, 'light');
    assert.equal(card.name, 'Светлая');
    assert.equal(card.showInList, true);
    assert.equal(card.isDefaultDesign, true);
    assert.equal(card.bgDefaultUrl, '/api/files/default_designs/default-light-id/bg.png');
    assert.equal(card.css, '');
    assert.equal(card.headerHtml, '');
    assert.equal(card.baseTheme, undefined, 'a default design has no base theme');
    assert.equal(card.isActive, undefined, 'a default design has no activation');
  });
});

describe('on-demand single-theme fetch (fetchSingleDesign)', () => {
  it('fetches one builtin theme by key, never a list', async () => {
    sendApiCalls.length = 0;
    const card = await fetchSingleDesign('light');

    assert.deepEqual(sendApiCalls, ['/api/aerun/default-designs/light']);
    assert.equal(card.key, 'light');
    assert.equal(card.isDefaultDesign, true);
    // A single-record GET is FULL: the css/header the summary omits arrive.
    assert.equal(card.css, '.light { color: black; }');
    assert.equal(card.headerHtml, '<div>Light header</div>');
  });

  it('fetches one custom theme by id, never a list', async () => {
    sendApiCalls.length = 0;
    const card = await fetchSingleDesign('custom-1');

    assert.deepEqual(sendApiCalls, ['/api/aerun/designs/custom-1']);
    assert.equal(card.id, 'custom-1');
    assert.equal(card.css, '.x { color: red; }');
    assert.equal(card.js, 'console.log(1)');
    assert.equal(card.headerHtml, '<div class="banner-content">Hi</div>');
    assert.equal(card.overwriteCss, true);
  });

  it('resolves a default design by record id, never a list', async () => {
    // REGRESSION (found 2026-11-26): opening /?preview_design=
    // z4v2iq1ptaknsk (preview of the dark "Space" default design) showed
    // the forum in the light theme. handlePreview passes the RECORD id,
    // but fetchSingleDesign only treated the three builtin KEYS as default
    // designs — anything else went to the custom endpoint, 404d, and the
    // provider fell back to the forum default. The fix: a non-key id is
    // tried as a custom record first, then as a default record by id.
    sendApiCalls.length = 0;
    const card = await fetchSingleDesign('z4v2iq1ptaknsk');

    // Custom-first, so the custom endpoint is probed once (404) and the
    // default endpoint then resolves the record. The card itself comes
    // from the default endpoint — never from a list, never as a custom
    // design — and no list endpoint is hit at any point.
    assert.deepEqual(sendApiCalls, [
      '/api/aerun/designs/z4v2iq1ptaknsk',
      '/api/aerun/default-designs/z4v2iq1ptaknsk',
    ]);
    assert.equal(card.id, 'z4v2iq1ptaknsk');
    assert.equal(card.key, 'dark');
    assert.equal(card.name, 'Space');
    assert.equal(card.isDefaultDesign, true);
    // A single-record GET is FULL: the css/header the summary omits arrive.
    assert.equal(card.css, '.space { color: white; }');
    assert.equal(card.headerHtml, '<div>Space header</div>');
  });

  it('returns null for an unknown id after trying both single-record endpoints', async () => {
    sendApiCalls.length = 0;
    assert.equal(await fetchSingleDesign('no-such-design'), null);
    assert.deepEqual(sendApiCalls, [
      '/api/aerun/designs/no-such-design',
      '/api/aerun/default-designs/no-such-design',
    ]);
  });

  it('fetches nothing for an empty target', async () => {
    sendApiCalls.length = 0;
    assert.equal(await fetchSingleDesign(null), null);
    assert.equal(await fetchSingleDesign(''), null);
    assert.deepEqual(sendApiCalls, []);
  });
});

describe('edit-modal session cache (loadDesignForEdit)', () => {
  it('fetches the full record once, then reuses the cached copy', async () => {
    const storage = makeFakeStorage();
    sendApiCalls.length = 0;

    const first = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(first.fromCache, false);
    assert.equal(first.design.css, '.x { color: red; }');
    assert.deepEqual(sendApiCalls, ['/api/aerun/designs/custom-1']);
    assert.deepEqual(storage.keys(), ['aerun_design_cache:custom:custom-1']);

    sendApiCalls.length = 0;
    const second = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(second.fromCache, true);
    assert.equal(second.design.css, '.x { color: red; }');
    assert.equal(second.design.headerHtml, '<div class="banner-content">Hi</div>');
    assert.deepEqual(sendApiCalls, [], 'a cached open must not refetch');
  });

  it('refreshes the editor after another tab saved new code', async () => {
    const storage = makeFakeStorage();
    writeDesignCache('custom', 'custom-1', { css: 'old' }, { storage });
    const result = await loadDesignForEdit('custom', 'custom-1', { storage, fresh: true });
    assert.equal(result.fromCache, false);
    assert.equal(result.design.css, '.x { color: red; }');
    const cached = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(cached.design.css, result.design.css);
  });

  it('namespaces custom and default designs apart', async () => {
    const storage = makeFakeStorage();
    sendApiCalls.length = 0;

    assert.equal(designCacheKey('custom', 'custom-1'), 'aerun_design_cache:custom:custom-1');
    assert.equal(designCacheKey('default', 'light'), 'aerun_design_cache:default:light');

    await loadDesignForEdit('custom', 'custom-1', { storage });
    const viaDefault = await loadDesignForEdit('default', 'light', { storage });
    assert.equal(viaDefault.fromCache, false, 'the default namespace must not hit the custom entry');
    assert.equal(viaDefault.design.key, 'light');
    assert.deepEqual(
      storage.keys().sort(),
      ['aerun_design_cache:custom:custom-1', 'aerun_design_cache:default:light'],
    );
    assert.deepEqual(sendApiCalls, ['/api/aerun/designs/custom-1', '/api/aerun/default-designs/light']);
  });

  it('a successful save overwrites the cached copy', async () => {
    const storage = makeFakeStorage();
    // Plain node has no sessionStorage, so the API layer's own cache write
    // (inside updateDesign, which takes no storage option) would no-op.
    // Install the fake as the global store for this test, and have the
    // reopened modal read through the DEFAULT store — proving the save
    // write and the modal read share one store, exactly as in the browser.
    const prevSessionStorage = globalThis.sessionStorage;
    globalThis.sessionStorage = storage;
    try {
      // Seed a stale pre-edit snapshot, as if the modal was opened before.
      writeDesignCache('custom', 'custom-1', { ...toDesign(singleRecords['/api/aerun/designs/custom-1']), css: '.stale {}' }, { storage });
      const stale = await loadDesignForEdit('custom', 'custom-1', { storage });
      assert.equal(stale.design.css, '.stale {}');

      // The save round-trips through updateDesign; the stub answers the PATCH
      // with the stored full record, and the API layer must overwrite the
      // session copy with what the server returned.
      const updated = await updateDesign('custom-1', { css: '.x { color: red; }' });
      assert.equal(updated.css, '.x { color: red; }');

      sendApiCalls.length = 0;
      const reopened = await loadDesignForEdit('custom', 'custom-1');
      assert.equal(reopened.fromCache, true);
      assert.equal(reopened.design.css, '.x { color: red; }', 'the next open shows what was saved, not the stale snapshot');
      assert.deepEqual(sendApiCalls, [], 'the overwritten cache must not refetch');
    } finally {
      if (prevSessionStorage === undefined) delete globalThis.sessionStorage;
      else globalThis.sessionStorage = prevSessionStorage;
    }
  });

  // REGRESSION (reported with the "Premium Lab" card): the card said Active
  // (fresh list summary) while the edit surface kept "Show in user selection
  // list" disabled ("will be available after the design is activated"). The
  // card's toggleActivate goes through updateDesign, which writes the session
  // copy ONLY when the server answers with a full record; a stale cached copy
  // (isActive:false) then fed formFromCard, and the showInList gate read the
  // form. The summary handed in at open must reconcile the cached flags.
  it('reconciles a stale cached isActive from the fresh summary at open', async () => {
    const storage = makeFakeStorage();
    // Cached pre-activation snapshot: inactive, hidden.
    writeDesignCache('custom', 'custom-1', {
      ...toDesign(singleRecords['/api/aerun/designs/custom-1']),
      isActive: false,
      showInList: false,
    }, { storage });

    // The card the admin just activated: the fresh list summary.
    const summary = toDesign({ ...customSummaryRaw(), is_active: true, show_in_list: false });

    sendApiCalls.length = 0;
    const reopened = await loadDesignForEdit('custom', 'custom-1', { storage, summary });
    assert.equal(reopened.fromCache, true);
    assert.equal(reopened.design.isActive, true, 'the summary wins: the design IS active');
    assert.equal(reopened.design.showInList, false, 'a flag the summary agrees on stays untouched');
    assert.equal(reopened.design.css, '.x { color: red; }', 'the cached body survives the reconcile');
    assert.deepEqual(sendApiCalls, [], 'reconciling a cache hit must not refetch');

    // The corrected copy is written back: a bare reopen (no summary) now
    // reads the reconciled flags instead of resurrecting the stale ones.
    const bare = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(bare.design.isActive, true, 'the write-back makes the reconcile stick');
  });

  // REGRESSION (stand, 2026-12-16): the card payload gained assigned_users
  // (nickname/avatar per assignee), but a session cache written before that
  // still held assignedUserIds with no display entries — the editor chips
  // kept showing the raw uid after pull + backend/Vite restart, because
  // sessionStorage survives both. A shape-stale copy must refetch once.
  it('refetches a cached copy whose assignment has no display entries', async () => {
    const storage = makeFakeStorage();
    writeDesignCache('custom', 'custom-1', {
      ...toDesign(singleRecords['/api/aerun/designs/custom-1']),
      assignedUsers: [],
    }, { storage });

    sendApiCalls.length = 0;
    const reopened = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(reopened.fromCache, false, 'the pre-assigned_users cache copy must not be handed out');
    assert.deepEqual(sendApiCalls, ['/api/aerun/designs/custom-1']);
    assert.equal(reopened.design.assignedUsers[0].nickname, 'DesignerOne');

    // The refetched copy overwrote the cache: the next open is a hit.
    sendApiCalls.length = 0;
    const again = await loadDesignForEdit('custom', 'custom-1', { storage });
    assert.equal(again.fromCache, true);
    assert.equal(again.design.assignedUsers[0].nickname, 'DesignerOne');
    assert.deepEqual(sendApiCalls, [], 'the healed cache must not refetch');
  });

  it('reconcileDesignCacheFlags returns null when the flags already agree', () => {
    const cached = { ...toDesign(singleRecords['/api/aerun/designs/custom-1']) };
    assert.equal(reconcileDesignCacheFlags(cached, null), null);
    assert.equal(reconcileDesignCacheFlags(null, { isActive: true }), null);
    assert.equal(
      reconcileDesignCacheFlags(cached, toDesign(customSummaryRaw())),
      null,
      'no disagreement -> no write-back on open',
    );
    // A default design's summary carries no isActive (toDefaultDesign deletes
    // it): only showInList may be reconciled there.
    const defCached = toDefaultDesign(singleRecords['/api/aerun/default-designs/light']);
    const defSummary = toDefaultDesign({ id: 'default-light-id', key: 'light', name: 'Светлая', show_in_list: false });
    const reconciled = reconcileDesignCacheFlags(defCached, defSummary);
    assert.equal(reconciled.showInList, false);
    assert.equal('isActive' in reconciled, false, 'a default design never gains an isActive flag');
  });
});

describe('revision gates: banner placeholder and summary-driven UI', () => {
  it('the banner carries no styles of its own; Layout still renders the placeholder', () => {
    const indexCss = read('../src/index.css');
    const layoutCss = read('../src/styles/layout.css');
    const themeCss = read('../src/styles/theme-variables.css');
    const layoutJsx = read('../src/components/layout/Layout.jsx');

    assert.doesNotMatch(indexCss, /\.forum-banner\s*\{/, 'no .forum-banner rule in index.css');
    assert.doesNotMatch(indexCss, /--forum-banner-/, 'no --forum-banner-* aliases in index.css');
    assert.doesNotMatch(layoutCss, /\.forum-banner\s*\{/, 'no .forum-banner rule in layout.css');
    assert.doesNotMatch(themeCss, /--forum-banner-/, 'no --forum-banner-* aliases in theme-variables.css');
    assert.match(layoutJsx, /id="forum-banner"/, 'Layout still renders #forum-banner');
    assert.match(layoutJsx, /<RawHtml id="forum-banner" className="forum-banner" html=\{resolvedDesign\?\.headerHtml\} \/>/, 'the header HTML still renders inside the placeholder');
  });

  it('the admin cards render their background from the summary, and the modal loads full records', () => {
    const designsTab = read('../src/components/admin/DesignsTab.jsx');
    const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
    assert.match(cardEditor, /loadDesignForEdit\(/, 'the modal loads its full record through the cached single-fetch helper');
    assert.match(
      designsTab,
      /resolveAvatarUrl\(design\.bgDefaultUrl\)/,
      'custom cards show the summary background as the cover, resolved against the backend origin',
    );
    assert.match(
      designsTab,
      /resolveAvatarUrl\(card\.bgDefaultUrl\)/,
      'default cards show the summary background as the cover, resolved against the backend origin',
    );
    assert.match(designsTab, /designs-card__cover/, 'the cover has its own card element');
    assert.doesNotMatch(
      cardEditor,
      /setForm\(formFromCard\(target\.card\)\)/,
      'the modal form must never be built from the summary card',
    );
  });

  // REGRESSION (reported with the profile picker showing an empty theme
  // select): "Allow users to choose a custom design" OFF used to only drop
  // the custom group from the profile picker — the built-ins Snow
  // Mountains / Space / Fields stayed, and a member whose current (forced
  // default) design is custom got a BLANK select, because CustomSelect
  // renders '' for a value absent from its options. The toggle is a master
  // switch now: OFF hides both pickers entirely and the resolver ignores
  // the saved theme, so everyone sees the admin-set default.
  it('the theme pickers disappear while theme choice is off', () => {
    const prefs = read('../src/components/profile/dashboard/tabs/ProfilePreferencesCard.jsx');
    assert.match(prefs, /isThemeChoiceAllowed\(settings\)/, 'the profile picker reads the master toggle');
    assert.match(prefs, /\{themeChoiceAllowed && \([\s\S]*?id="profile-theme"/, 'the theme select is not rendered while choice is off');
    assert.doesNotMatch(prefs, /settings\?\.allowUserCustomDesign && customDesigns/, 'the custom group is no longer gated separately — the whole picker is');

    const navbar = read('../src/components/layout/Navbar.jsx');
    assert.match(navbar, /\{themeChoiceAllowed && \(\s*<div ref=\{guestThemeRef\}/, 'the desktop guest picker is hidden while choice is off');
    assert.match(navbar, /!user && themeChoiceAllowed && \(/, 'the mobile guest picker is hidden while choice is off');

    const designProvider = read('../src/contexts/DesignProvider.jsx');
    assert.match(designProvider, /!isThemeChoiceAllowed\(settings\) && guestTheme !== defaultId/, 'guests: any stored theme rewrites to the default while choice is off');
    assert.doesNotMatch(designProvider, /isCustomId\(guestTheme\)/, 'guests: built-in choices are rewritten too, not only custom ids');

    const themeProvider = read('../src/contexts/ThemeProvider.jsx');
    assert.doesNotMatch(themeProvider, /isBuiltinThemeId\(memberTheme\)/, 'members: a saved built-in theme is rewritten too while choice is off');
  });

  // REGRESSION (reported 2026-12-27): an active but UNLISTED design set
  // as the admin's own theme from its card left the profile theme select
  // blank — the picker only renders active + listed designs, so the
  // applied value had no option. The apply actions now offer to add the
  // design to the selection list in the same confirmation, and both
  // pickers render the currently applied design even when it is unlisted.
  it('applying an unlisted design offers listing it, and pickers show the current theme', () => {
    const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
    assert.match(cardEditor, /const editingShowInList = Boolean\(/, 'the saved listing flag is read off the live card');
    assert.match(cardEditor, /unlisted_my_theme_message/, 'set-as-my-theme confirms listing first');
    assert.match(cardEditor, /unlisted_default_message/, 'set-as-forum-default confirms listing first');
    assert.match(cardEditor, /unlisted_default_force_message/, 'the force warning rides the same confirmation');
    assert.match(
      cardEditor,
      /if \(listFirst\) await listEditingDesign\(\);\s*\n\s*await updateMySettings/,
      'listing is persisted before the personal theme is set',
    );
    assert.match(
      cardEditor,
      /updateDesign\(editingTarget\.id, \{ showInList: true \}\)/,
      'a custom design is listed with a minimal patch, not a full form save',
    );
    assert.match(
      cardEditor,
      /updateDefaultDesign\(editingTarget\.key, \{ showInList: true \}\)/,
      'a default design is listed the same way',
    );

    const prefs = read('../src/components/profile/dashboard/tabs/ProfilePreferencesCard.jsx');
    assert.match(prefs, /currentCustomDesign/, 'the profile picker keeps the applied unlisted design as an option');
    assert.match(prefs, /profile\.theme_not_listed/, 'the unlisted current option is labelled');
    assert.match(
      prefs,
      /builtinThemeVisible\(key\) \|\| key === currentTheme/,
      'a hidden built-in stays visible while it is the current theme',
    );

    const navbar = read('../src/components/layout/Navbar.jsx');
    assert.match(navbar, /appliedCustomUnlisted/, 'the guest picker keeps the applied unlisted design as a row');
    assert.match(navbar, /guestCustomDesigns/, 'the guest custom group renders the applied row too');
  });

  it('the edit gates read activation from the live card, not the cached form', () => {
    // H1: these gates moved into the shared DesignCardEditor; the tab
    // hands the editor the LIVE summary (re-fetched list) as a prop.
    const designsTab = read('../src/components/admin/DesignsTab.jsx');
    const cardEditor = read('../src/components/designs/DesignCardEditor.jsx');
    assert.match(
      designsTab,
      /summary=\{editingTarget \? \(editingTarget\.kind === 'default'/,
      'the tab hands the editor the live summary card',
    );
    assert.match(
      cardEditor,
      /loadDesignForEdit\([^)]*summary:\s*target\.card \|\| summary/,
      'opening the detail hands the fresh summary to the cache reconcile',
    );
    assert.match(
      cardEditor,
      /const editingIsActive = editingTarget\?\.kind === 'custom'\s*\n\s*\? Boolean\(designs\.find\(\(d\) => d\.id === editingTarget\.id\)\?\.isActive\)/,
      'activation comes from the live list card the admin sees',
    );
    assert.doesNotMatch(
      cardEditor,
      /showInListDisabled\s*=.*form\.isActive/,
      'the showInList gate must not read the form copy (stale cache)',
    );
    assert.match(
      cardEditor,
      /isActive: editingIsActive,/,
      'the save re-sends the live activation instead of the cached form value',
    );
  });

  it('the theme picker renders from summaries and never fetches lists to apply a theme', () => {
    const profilePage = read('../src/components/profile/hooks/useProfileData.js');
    assert.match(profilePage, /subscribeToDesigns\(setDesigns\)/, 'the picker still lists from the (summary) subscription');
    assert.doesNotMatch(profilePage, /getDesign\(|getDefaultDesign\(/, 'the picker never single-fetches a list to render');
    const designProvider = read('../src/contexts/DesignProvider.jsx');
    assert.match(
      designProvider,
      /fetchSingleDesign\(fetchTarget\)|fetchSingleDesign\(previewId\)/,
      'the provider applies a changed theme with single-record GETs',
    );
  });
});

describe('guest theme picker mapping (default-design cards)', () => {
  // Cards exactly as GET /api/aerun/default-designs returns them, mapped
  // with toDefaultDesign — the picker renders summaries, never full records.
  // REGRESSION (found 2026-11-27): the Navbar guest dropdown hardcoded the
  // three generic dictionary labels, so it showed the OLD names instead of
  // the card names (Space / Snow Mountains / Fields on the local stand).
  const cards = () => [
    toDefaultDesign({ id: 'default-dark-id', key: 'dark', name: 'Space', show_in_list: true }),
    toDefaultDesign({ id: 'default-light-id', key: 'light', name: 'Snow Mountains', show_in_list: true }),
    toDefaultDesign({ id: 'default-neutral-id', key: 'neutral', name: 'Fields', show_in_list: false }),
  ];
  const t = (key) => ({
    'profile.theme_light': 'Light',
    'profile.theme_dark': 'Dark',
    'profile.theme_neutral': 'Neutral',
  }[key] || key);

  it('labels a card by its card name, not the dictionary label', () => {
    assert.equal(builtinThemeLabel(cards(), t, 'dark'), 'Space');
    assert.equal(builtinThemeLabel(cards(), t, 'light'), 'Snow Mountains');
  });

  it('excludes a hidden card once the cards have loaded', () => {
    assert.deepEqual(visibleBuiltinThemeKeys(cards()), ['light', 'dark']);
  });

  it('falls back to all three dictionary labels while the cards are loading', () => {
    assert.deepEqual(visibleBuiltinThemeKeys([]), ['light', 'dark', 'neutral']);
    assert.deepEqual(BUILTIN_THEME_KEYS, ['light', 'dark', 'neutral']);
    assert.equal(builtinThemeLabel([], t, 'dark'), 'Dark');
    assert.equal(builtinThemeLabel([], t, 'light'), 'Light');
    assert.equal(builtinThemeLabel([], t, 'neutral'), 'Neutral');
  });

  it('keeps a key with no card at all visible under its dictionary label', () => {
    const onlyDark = [toDefaultDesign({ id: 'default-dark-id', key: 'dark', name: 'Space', show_in_list: true })];
    assert.deepEqual(visibleBuiltinThemeKeys(onlyDark), ['light', 'dark', 'neutral']);
    assert.equal(builtinThemeLabel(onlyDark, t, 'light'), 'Light');
  });

  it('maps a key to its dictionary key and finds the card by key', () => {
    assert.equal(builtinThemeDictKey('light'), 'profile.theme_light');
    assert.equal(builtinThemeDictKey('dark'), 'profile.theme_dark');
    assert.equal(builtinThemeDictKey('neutral'), 'profile.theme_neutral');
    assert.equal(defaultDesignCard(cards(), 'dark')?.name, 'Space');
    assert.equal(defaultDesignCard(cards(), 'no-such-key'), undefined);
  });

  it('the guest picker subscribes to the card list and renders from it', () => {
    const navbar = read('../src/components/layout/Navbar.jsx');
    assert.match(navbar, /subscribeToDefaultDesigns\(setDefaultDesigns\)/, 'one cached fetch of the default-design summaries');
    assert.match(navbar, /visibleBuiltinThemeKeys\(defaultDesigns\)/, 'the rendered keys come from the cards, hidden excluded');
    assert.match(navbar, /builtinThemeLabel\(defaultDesigns, t, key\)/, 'the rendered label is the card name, dictionary fallback while loading');
    assert.match(navbar, /changeGuestTheme\(key\)/, 'selecting a card stores its key as the guest theme');
    assert.doesNotMatch(navbar, /profile\.theme_light|profile\.theme_dark|profile\.theme_neutral/, 'no hardcoded generic labels left in the guest dropdown');
    // Both variants render the same items: the persistent (desktop) and
    // the collapse (mobile) dropdowns share one renderer.
    const occurrences = (navbar.match(/\{renderGuestThemeItems\(\)\}/g) || []).length;
    assert.equal(occurrences, 2, 'the renderer is used in exactly both dropdown variants');
  });

  it('the guest picker also lists active + listed custom designs', () => {
    // REGRESSION (reported): an active, listed custom design never appeared
    // in the guest dropdown — the Navbar only ever subscribed to the
    // default-design list and rendered the three built-in keys, while the
    // member picker next door listed the custom group. GET /api/aerun/designs
    // is a public read, so guests were always able to see the cards.
    const navbar = read('../src/components/layout/Navbar.jsx');
    assert.match(navbar, /subscribeToDesigns\(setCustomDesigns\)/, 'the guest picker subscribes to the custom-design summaries');
    assert.match(navbar, /customDesigns\.filter\(\(d\) => d\.isActive && d\.showInList\)/, 'the custom group uses the same active+listed filter as the member picker');
    assert.match(navbar, /profile\.custom_designs/, 'the custom group carries the member picker group label');
    assert.match(navbar, /changeGuestTheme\(d\.id\)/, 'selecting a custom card stores its id as the guest theme');
    assert.match(navbar, /appliedCustomId === d\.id/, 'the checkmark can land on a custom card');
  });

  it('the checkmark follows the applied card, not the theme state', () => {
    const navbar = read('../src/components/layout/Navbar.jsx');
    assert.match(navbar, /activeDesign\?\.isDefaultDesign \? activeDesign\.key : null/, 'the applied key is the resolved card key');
    assert.match(navbar, /appliedThemeKey === key/, 'the checkmark compares against the applied card');
    assert.doesNotMatch(navbar, /theme === '(light|dark|neutral)'/, 'no checkmark reads the theme state anymore');
  });
});

describe('guest theme change reaches DesignProvider', () => {
  it('changeTheme dispatches the bridge event and DesignProvider re-resolves on it', () => {
    // REGRESSION (found 2026-11-27): picking a theme as a guest did
    // nothing — changeTheme wrote localStorage, but DesignProvider's
    // target memo ([profile, settings] deps) never re-ran, so the page
    // kept the forum-default card. DesignProvider sits OUTSIDE
    // ThemeProvider (main.jsx), so the bridge is an explicit window event.
    const themeProvider = read('../src/contexts/ThemeProvider.jsx');
    const designProvider = read('../src/contexts/DesignProvider.jsx');
    // One name, one source of truth: DesignProvider owns the constant,
    // ThemeProvider imports it — a typo on either side would break the
    // bridge silently, so the gate pins both sides to the same identifier.
    assert.match(designProvider, /export const GUEST_THEME_CHANGED_EVENT = 'aerun:guest-theme-changed'/, 'the event name lives in DesignProvider');
    assert.match(themeProvider, /import \{[^}]*GUEST_THEME_CHANGED_EVENT[^}]*\} from '\.\/DesignProvider'/, 'ThemeProvider imports the event name, not a string copy');
    assert.match(themeProvider, /dispatchEvent\(new CustomEvent\(GUEST_THEME_CHANGED_EVENT/, 'changeTheme dispatches the event after writing the guest choice');
    assert.match(designProvider, /addEventListener\(GUEST_THEME_CHANGED_EVENT/, 'DesignProvider subscribes to the event');
    assert.match(designProvider, /removeEventListener\(GUEST_THEME_CHANGED_EVENT/, 'DesignProvider unsubscribes on unmount');
    // The state bump is what makes the target memo re-read localStorage:
    // without it in the deps the guest choice would sit unread until
    // profile/settings changed.
    assert.match(designProvider, /setGuestTheme\(readGuestTheme\(\)\)/, 'the listener re-reads the stored choice into state');
    assert.match(designProvider, /\}, \[profile, settings, guestTheme, gateMode, embeddedIdentity, previewId\]\)/, 'the target memo depends on the guest choice state (and gateMode/embeddedIdentity: behind the wall the bootstrap card is the target — Sprint 2; previewId: a preview must bypass no-choice mode)');
    assert.doesNotMatch(designProvider, /getDefaultDesigns\(/, 'the re-resolve still uses no list fetch');
  });
});

describe('design assignment contract', () => {
  const list = JSON.parse(read('../backend/internal/platform/pocketbase/testdata/contracts/design-list.json'));
  const detail = JSON.parse(read('../backend/internal/platform/pocketbase/testdata/contracts/design-detail.json'));
  const path = '/api/aerun/designs';
  const cardPath = `${path}/${detail.manager.id}`;

  it('projects /designs without exposing foreign assignments', async (t) => {
    t.after(() => { delete singleRecords[path]; });
    for (const [role, response] of Object.entries(list)) {
      singleRecords[path] = response;
      sendApiCalls.length = 0;
      const mine = await fetchMyDesigns();
      assert.deepEqual(sendApiCalls, [path]);
      assert.deepEqual(mine.map((card) => card.id), role === 'assigned' ? [detail.manager.id] : []);
      for (const item of response.items) {
        const card = toDesign(item);
        assert.equal(card.assignedToMe, role === 'assigned');
        assert.deepEqual(card.assignedUserIds, []);
        assert.deepEqual(card.assignedUsers, []);
      }
    }
  });

  it('projects /designs/{id} in assignment order and heals old cache entries once', async (t) => {
    t.after(() => { delete singleRecords[cardPath]; });
    for (const role of ['guest', 'member', 'assigned', 'empty', 'manager']) {
      singleRecords[cardPath] = detail[role];
      const storage = makeFakeStorage();
      sendApiCalls.length = 0;
      const { design } = await loadDesignForEdit('custom', detail.manager.id, { storage });
      assert.deepEqual(sendApiCalls, [cardPath]);
      assert.equal(design.assignedToMe, role === 'assigned');
      assert.deepEqual(design.assignedUserIds, role === 'manager' ? detail.manager.assigned_user_ids : []);
      assert.deepEqual(design.assignedUsers, role === 'manager' ? detail.manager.assigned_users : []);
      assert.deepEqual(assignmentForm(design), {
        assignedUserIds: design.assignedUserIds,
        assignedUsers: design.assignedUsers,
      });
    }
    const ids = detail.manager.assigned_user_ids;
    assert.deepEqual(assignmentForm({ assignedUserIds: ids }), {
      assignedUserIds: ids,
      assignedUsers: ids.map((id) => ({ id, nickname: id, avatar_url: '' })),
    });
    const users = detail.manager.assigned_users;
    assert.deepEqual(users.map((u) => u.id), ids);
    assert.deepEqual(users[1], { id: ids[1], nickname: ids[1], avatar_url: '' });
    for (const stale of [{}, { assignedUsers: [...users].reverse() }]) {
      const storage = makeFakeStorage();
      const id = detail.manager.id;
      writeDesignCache('custom', id, { id, assignedUserIds: ids, ...stale }, { storage });
      sendApiCalls.length = 0;
      for (const hit of [false, true]) {
        const result = await loadDesignForEdit('custom', id, { storage });
        assert.equal(result.fromCache, hit);
        assert.deepEqual(result.design.assignedUsers, users);
      }
      assert.deepEqual(sendApiCalls, [cardPath]);
    }
  });
});

it('design serialization keeps every writable field independent of assignments', async () => {
  const { toDesignPayload, toDefaultDesignPayload } = await import('../src/api/design-write.js');
  const fields = {
    name: 'Ink', description: 'Description', css: 'a{}', js: 'void 0', forum_title: 'Forum',
    favicon_url: '/icon', spinner_url: '/spinner', navbar_logo_url: '/logo',
    base_theme: 'dark', is_active: false, show_in_list: true,
    header_html: '<header/>', custom_footer_html: '<footer/>',
    bg_default_url: '/desktop', bg_tablet_url: '/tablet', bg_mobile_url: '/phone',
    placeholder_no_avatar_url: '', placeholder_guest_url: '/guest.png',
    overwrite_header: true, overwrite_footer: false, overwrite_title: true,
    overwrite_favicon: false, overwrite_spinner: true, overwrite_navbar_logo: false,
    overwrite_css: true, overwrite_js: false,
    overwrite_placeholder_no_avatar: true, overwrite_placeholder_guest: false,
  };
  const defaults = { ...fields };
  delete defaults.base_theme;
  delete defaults.is_active;
  const camel = Object.fromEntries(Object.entries(fields).map(([key, value]) =>
    [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), value]));
  for (const input of [fields, camel]) {
    assert.deepEqual(toDesignPayload(input), fields);
    assert.deepEqual(toDefaultDesignPayload(input), defaults);
    for (const key of ['assignedUserIds', 'assigned_user_ids']) {
      for (const ids of [[], ['designer']]) {
        const draft = { ...input, [key]: ids };
        assert.deepEqual(toDesignPayload(draft), { ...fields, assigned_user_ids: ids });
        assert.deepEqual(toDefaultDesignPayload(draft), defaults);
      }
    }
  }
  const mixed = { placeholder_guest_url: '/old', placeholderGuestUrl: '' };
  assert.deepEqual(toDesignPayload(mixed), { placeholder_guest_url: '' });
  assert.deepEqual(toDesignPayload({ ...mixed, assignedUserIds: [] }),
    { placeholder_guest_url: '', assigned_user_ids: [] });
});

it('design write bodies exclude assignment for designer and default cards', async t => {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false, envFile: false, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  t.after(() => server.close());
  const { prepareDesignEdit, toDefaultDesignPayload, postDesign, patchDesign } =
    await server.ssrLoadModule('/src/api/design-write.js');
  const load = name => JSON.parse(read('../backend/internal/platform/pocketbase/testdata/contracts/design-' + name + '.json'));
  const { create, refused } = load('create');
  const assigned = { body: load('create-assigned'), saved: { name: 'Assigned at creation' } };
  const { manager, designer, forbidden, clear } = load('update');
  const keys = new Set();
  let expected;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const post = expected === create || expected === assigned || expected === refused;
    assert.equal(new URL(url).pathname, '/api/aerun/designs' + (post ? '' : '/card'));
    assert.equal(options.method, post ? 'POST' : 'PATCH');
    assert.deepEqual(JSON.parse(options.body), expected.body);
    const key = options.headers['Idempotency-Key'];
    assert.match(key, /^idem_/);
    assert.ok(!keys.has(key));
    keys.add(key);
    return Response.json(expected.saved ? { id: 'card', ...expected.saved } : { message: 'denied' },
      { status: expected.status ?? (post ? 201 : 200) });
  });
  const draft = {
    assignedUserIds: manager.body.assigned_user_ids, assignedUsers: [{ id: 'preview' }],
    css: 'a{}', overwriteCss: true, showInList: false, placeholderNoAvatarUrl: '',
  };
  assert.deepEqual(toDefaultDesignPayload({ ...draft, isActive: true, baseTheme: 'dark' }), designer.body);
  const admin = { ...draft };
  prepareDesignEdit(admin, false, { current: { css: draft.css } });
  assert.deepEqual(admin.assignedUserIds, manager.body.assigned_user_ids);
  assert.ok(!Object.hasOwn(admin, 'css'));
  prepareDesignEdit(draft, true, { current: {} });
  assert.ok(!Object.hasOwn(draft, 'assignedUserIds'));
  for (const [sample, send] of [
    [create, () => postDesign({ name: 'Ink', baseTheme: 'dark', showInList: false })],
    [assigned, () => postDesign({
      name: 'Assigned at creation', assignedUserIds: ['fixdesigner0001', 'userplayer00001'],
      placeholder_guest_url: '/guest.png',
    })],
    [refused, () => postDesign(refused.body)],
    [manager, () => patchDesign('card', { assignedUserIds: manager.body.assigned_user_ids })],
    [designer, () => patchDesign('card', draft)],
    [forbidden, () => patchDesign('card', forbidden.body)],
    [clear, () => patchDesign('card', { assignedUserIds: [] })],
  ]) {
    expected = sample;
    if (sample.status) await assert.rejects(send(), { status: sample.status });
    else assert.deepEqual(await send(), { id: 'card', ...sample.saved });
  }
  assert.equal(keys.size, 7);
});
