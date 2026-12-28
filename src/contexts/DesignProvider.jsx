/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { fetchSingleDesign, resolveActiveDesign, toDesign, toDefaultDesign } from '../api/designs';
import { makeStorageKey } from '../utils/storageScope';
import { isThemeChoiceAllowed, parseForceVersion, shouldForceGuest } from '../utils/designForce';
import { useCodePreview, previewValueFor, clearCodePreview } from '../utils/codePreview';

export const DesignContext = createContext();

export const useDesign = () => useContext(DesignContext);

const BUILTIN_THEMES = ['dark', 'light', 'neutral'];

// The bridge from ThemeProvider's guest choice: DesignProvider sits outside
// ThemeProvider and cannot read the theme context, so changeTheme (guest
// branch) dispatches this event after writing localStorage. One name, one
// source of truth — ThemeProvider imports it from here, so a typo on either
// side cannot silently break the bridge.
export const GUEST_THEME_CHANGED_EVENT = 'aerun:guest-theme-changed';

// adoptGuestTheme persists the just-ended member session's theme as the guest
// choice (sign-out changes nothing — see planGuestThemeAdoption in
// designForce.js for why this write must be synchronous and pre-clear) and
// announces it on the bridge event so this provider re-resolves its target
// from the adopted value. It lives HERE, next to the event, because both
// ends of the bridge need the identical write: AuthProvider's logout() (the
// synchronous, pre-clear path) and ThemeProvider's adoption effect (the
// backstop for sign-outs logout() never sees). The storage keys are the
// guest-scoped ones every other reader uses; a missing/unavailable storage
// degrades to the event alone — the palette render-sync in ThemeProvider
// already paints the adopted theme, and DesignProvider re-reads storage on
// the event and falls back to its usual resolution if the write failed.
//
// Returns the adopted theme (or null when there was nothing to adopt).
export const adoptGuestTheme = (adopted, forceVersion) => {
  if (!adopted) return null;
  try {
    if (localStorage.getItem(makeStorageKey('guest_theme', 'guest')) !== adopted) {
      localStorage.setItem(makeStorageKey('guest_theme', 'guest'), adopted);
      // Stamp the adoption with the current force version: a choice made
      // during the session counts as "after the force", the same stamp a
      // guest pick gets in ThemeProvider.changeTheme. Without it an active
      // force would rewrite the adopted theme straight back to the default
      // on the next DesignProvider pass — the theme WOULD change at logout.
      localStorage.setItem(
        makeStorageKey('guest_theme_force_version', 'guest'),
        String(parseForceVersion(forceVersion)),
      );
    }
  } catch {
    // localStorage может быть недоступен — событие всё равно разлетится ниже.
  }
  window.dispatchEvent(new CustomEvent(GUEST_THEME_CHANGED_EVENT, { detail: { theme: adopted } }));
  return adopted;
};

// Sprint 6: AuthProvider sits outside this provider and holds its global
// preloader. It cannot inspect resolvedDesign, so this event is the one
// readiness signal: dispatched only after the active design is settled,
// its CSS/JS nodes are injected or removed, and document.fonts.ready has
// settled. The initial null state must also dispatch (below) — “no custom
// design” is a completed resolution, not a pending one.
export const DESIGN_READY_EVENT = 'aerun:design-ready';

// A card is usable as the SELECTED theme only while it is listed (default)
// or active (custom). As the forum-default FALLBACK a hidden/deactivated
// card still counts — a theme removed from the list stays usable as the
// fallback, it just can no longer be (re-)selected.
const isSelectableCard = (card) => {
  if (!card) return false;
  return card.isDefaultDesign ? Boolean(card.showInList) : Boolean(card.isActive);
};

export const DesignProvider = ({ children }) => {
  const { settings, profile, gateMode } = useAuth();
  // The one full card fetched on demand (preview, or a target the embedded
  // card cannot answer), together with the target it was resolved for.
  // No full lists live here anymore: the list endpoints return summaries
  // only, and a summary is not a full record — resolving the active design
  // from one would inject empty css/js/header. See fetchSingleDesign.
  const [single, setSingle] = useState({ for: null, card: null });

  // Preview id: read from the URL on mount, then kept in state across
  // in-app navigation — plain <Link>s and setSearchParams drop the tail,
  // and re-reading window.location.search on every render would end the
  // preview mid-walk. Only a full reload without the param clears it
  // (fresh mount → null), which is also the way out of preview: delete
  // the tail, reload. The keeper in App.jsx restores the tail itself.
  const location = useLocation();
  const [previewId, setPreviewId] = useState(
    () => new URLSearchParams(window.location.search).get('preview_design')
  );
  // Adjusted during render, not in an effect (the same pattern ThemeProvider
  // uses for its theme sync): a location change that carries the param
  // updates the state before the commit, with no cascading render.
  const idInUrl = new URLSearchParams(location.search).get('preview_design');
  if (idInUrl && idInUrl !== previewId) {
    setPreviewId(idInUrl);
  }

  // The installed/assigned card the server resolved for this visitor and
  // embedded in the settings snapshot (GET /api/aerun/settings, `activeDesign`).
  // It travels on the settings fetch the app already makes on boot, so the
  // chrome applies it the moment the settings arrive — no waiting for any
  // design fetch. Mapped with the same toDesign/toDefaultDesign the
  // single-record endpoints use, so a card from the snapshot is identical
  // in shape to one from a GET (including file URLs, which stay exactly as
  // stored — relative /api/files/... — and are resolved client-side against
  // pbUrl by the chrome consumers, never here).
  const embeddedDesign = useMemo(() => {
    const raw = settings?.activeDesign;
    if (!raw) return null;
    return raw.kind === 'default' ? toDefaultDesign(raw) : toDesign(raw);
  }, [settings?.activeDesign]);

  const embeddedIdentity = embeddedDesign
    ? (embeddedDesign.isDefaultDesign ? embeddedDesign.key : embeddedDesign.id)
    : null;

  // The settings snapshot the app boots with is a hardcoded literal without
  // defaultDesignId/activeDesign; both keys appear only once the fetch
  // settles (success, or the DEFAULT_GLOBAL_SETTINGS fallback on failure),
  // so their presence is the "settings arrived" signal. Before that, deciding
  // anything about the active design would fire the fetch this change exists
  // to avoid — so the provider waits, with activeDesign null meanwhile,
  // exactly as it used to wait for the lists.
  const settingsReady = Boolean(settings) && ('defaultDesignId' in settings || 'activeDesign' in settings);

  // The guest choice lives in localStorage, which no React state observes:
  // without this, targetId below would keep the value it read at boot (or
  // when profile/settings changed) and a guest theme pick would never
  // re-resolve. ThemeProvider dispatches GUEST_THEME_CHANGED_EVENT from
  // changeTheme (guest branch) after writing localStorage; the listener
  // re-reads the stored choice into state, and the provider fetches that
  // ONE card with a single-record GET, exactly as for a member theme change.
  const readGuestTheme = () => {
    try {
      return localStorage.getItem(makeStorageKey('guest_theme', 'guest'));
    } catch {
      // localStorage недоступен — игнорируем гостевой выбор.
      return null;
    }
  };
  const [guestTheme, setGuestTheme] = useState(readGuestTheme);
  useEffect(() => {
    const onGuestThemeChanged = () => setGuestTheme(readGuestTheme());
    window.addEventListener(GUEST_THEME_CHANGED_EVENT, onGuestThemeChanged);
    return () => window.removeEventListener(GUEST_THEME_CHANGED_EVENT, onGuestThemeChanged);
  }, []);

  // Guest force + restricted-mode rewrites (brief §2/§5), once the settings
  // snapshot is in. Both REWRITE localStorage — a real overwrite, not an
  // in-memory override, so there is no going back — and dispatch the bridge
  // event so the target re-resolves. Preview (?preview_design=) wins over
  // both: it never touches storage, and this effect skips while it is on.
  // New guests (no stored theme) need nothing: the default applies already.
  useEffect(() => {
    if (!settingsReady || profile || previewId) return;
    // Behind the wall nothing rewrites the guest theme either: the gate
    // has no defaultDesignId to force from, and a rewrite keyed on the
    // bootstrap-without-snapshot would fight the stored choice for
    // nothing (Sprint 2: guest theme writes stay out of gate mode).
    if (gateMode === true) return;
    const defaultId = settings?.defaultDesignId;
    if (!defaultId || !guestTheme) return;
    const rewriteGuestTheme = (version) => {
      try {
        localStorage.setItem(makeStorageKey('guest_theme', 'guest'), defaultId);
        if (version !== null) {
          localStorage.setItem(makeStorageKey('guest_theme_force_version', 'guest'), String(version));
        }
      } catch {
        // localStorage недоступен — нечего переписывать.
      }
      window.dispatchEvent(new CustomEvent(GUEST_THEME_CHANGED_EVENT));
    };
    // A force enable rewrites a stored theme older than the force version.
    const storedVersion = (() => {
      try {
        return parseForceVersion(localStorage.getItem(makeStorageKey('guest_theme_force_version', 'guest')));
      } catch {
        return 0;
      }
    })();
    if (shouldForceGuest(storedVersion, settings.designForceEnabled, settings.designForceVersion)) {
      rewriteGuestTheme(parseForceVersion(settings.designForceVersion));
      return;
    }
    // No-choice mode: theme choice is off for everyone, so ANY stored
    // guest theme (built-in or custom) is rewritten to the admin default.
    // The default itself (guestTheme === defaultId) is admin-set, not a
    // user choice, and stays where it is.
    if (!isThemeChoiceAllowed(settings) && guestTheme !== defaultId) {
      rewriteGuestTheme(null);
    }
  }, [settingsReady, profile, previewId, settings, guestTheme, gateMode]);

  // Target id, as before: member theme > guest local choice > forum default.
  const targetId = useMemo(() => {
    // Gate mode: the bootstrap card IS the target. Reading the member's
    // saved theme or the guest's local choice here would name a design
    // the gate must not fetch — and the server resolved the bootstrap
    // card already (visitor theme, else default, else built-in).
    if (gateMode === true) {
      return embeddedIdentity;
    }
    // No-choice mode (theme-choice master toggle OFF): no saved theme —
    // member's or guest's, built-in or custom — is honoured; everyone
    // resolves to the admin-set forum default below. Mirrors the server
    // snapshot resolve (active_design.go) so client and server cannot
    // disagree about which card is active.
    if (!previewId && !isThemeChoiceAllowed(settings)) {
      return settings?.defaultDesignId || null;
    }
    if (profile?.settings?.theme) {
      // Авторизованный: серверная настройка — источник истины.
      return profile.settings.theme;
    }
    if (!profile) {
      // Гость: локальный выбор из localStorage (скопленный по гостю),
      // в state — см. readGuestTheme/onGuestThemeChanged выше.
      if (guestTheme) {
        return guestTheme;
      }
    }
    if (settings?.defaultDesignId) {
      return settings.defaultDesignId;
    }
    return null;
  }, [profile, settings, guestTheme, gateMode, embeddedIdentity, previewId]);

  // The single target that needs one GET, or null when the embedded card
  // already answers it: a preview (explicit, needs any card by id), a
  // target that changed after boot (theme switch, guest choice differing
  // from the snapshot), or no embedded card at all (settings fetch failed,
  // or an older server without the field) — then the forum default itself
  // is fetched once. The theme picker (ProfilePage) and the admin tab read
  // the SUMMARY lists through their own subscriptions; the module-level
  // cache in api/designs makes that one fetch, and neither list is ever
  // used to resolve the active design.
  const fetchTarget = useMemo(() => {
    // Behind the wall the ONLY design source is the card embedded in the
    // /gate bootstrap (settings.activeDesign): a single-design GET is a
    // forum read the gate refuses, and preview is a forum feature.
    if (gateMode === true) return null;
    if (previewId) return previewId;
    if (!settingsReady) return null;
    if (targetId && targetId !== embeddedIdentity) return targetId;
    if (!embeddedDesign) return targetId || settings?.defaultDesignId || null;
    return null;
  }, [previewId, settingsReady, targetId, embeddedIdentity, embeddedDesign, settings?.defaultDesignId, gateMode]);

  const defaultDesignId = settings?.defaultDesignId || null;

  useEffect(() => {
    if (!fetchTarget) return;
    let alive = true;
    // No synchronous reset here: while the new GET is in flight the memo
    // below refuses the stale card outright (single.for !== target), so
    // nothing stale can apply — the loading state is the null activeDesign.
    (async () => {
      try {
        if (previewId && fetchTarget === previewId) {
          // Preview is explicit: any card by id, custom or default, active or not.
          const card = await fetchSingleDesign(previewId);
          if (alive) setSingle({ for: fetchTarget, card });
          return;
        }
        const card = await fetchSingleDesign(fetchTarget);
        if (!alive) return;
        if (isSelectableCard(card)) {
          setSingle({ for: fetchTarget, card });
          return;
        }
        // Targeted card is hidden/removed or deactivated — fall back to the
        // forum default; if that is unavailable too, let the built-in theme apply.
        if (defaultDesignId && fetchTarget !== defaultDesignId) {
          const fallback = await fetchSingleDesign(defaultDesignId);
          if (alive) setSingle({ for: fetchTarget, card: fallback });
          return;
        }
        // The hidden card IS the forum default: it stays usable as the
        // fallback even though it can no longer be (re-)selected.
        if (alive) setSingle({ for: fetchTarget, card });
      } catch (err) {
        console.error('[DesignProvider]', err);
        if (alive) setSingle({ for: fetchTarget, card: null });
      }
    })();
    return () => { alive = false; };
  }, [fetchTarget, previewId, defaultDesignId]);

  // The last card that actually applied, kept in STATE (not a ref — the hook
  // rules forbid touching refs during render, and this memo runs there).
  // While a target change is still resolving (its single-record GET in
  // flight, or — on the sign-out edge — the adopted guest theme not yet
  // re-read), the memo below would answer null, and the injection effect
  // reads null as SETTLED: it strips the custom CSS/JS nodes and drops the
  // theme engine marker, flashing the member's design out before the guest
  // design lands. Holding the previous card until the new target settles
  // keeps the chrome untouched across the transition. Cold boot is
  // unaffected (nothing has applied yet), and a target that legitimately
  // resolves to "no card" (the built-in fallback) still settles: it carries
  // no pending fetch, so nothing is held.
  const [lastAppliedCard, setLastAppliedCard] = useState(null);

  const resolvedDesignCard = useMemo(() => {
    // Gate mode: only the bootstrap card, nothing else (no preview, no
    // single fetch). null until it lands — the gate shell waits on this.
    if (gateMode === true) {
      return embeddedDesign;
    }
    if (previewId) {
      // Preview is explicit: the single fetch above, and only it, answers.
      return single.for === previewId ? single.card : null;
    }

    if (targetId) {
      // The embedded card answers this target directly — no fetch needed.
      if (embeddedDesign && embeddedIdentity === targetId) return embeddedDesign;
      // Target changed after boot (or no embedded card): the single fetch
      // for this target, fallback-resolved inside the effect. A stale
      // `single` (fetched for another target) never applies.
      if (single.for === targetId) return single.card;
      return null;
    }

    // No explicit target: the embedded card IS what the server resolved for
    // this visitor (their theme, else the forum default, else the built-in
    // dark card) — apply it without any fetch.
    if (embeddedDesign) return embeddedDesign;
    if (single.for === defaultDesignId) return single.card;
    return null;
  }, [previewId, targetId, embeddedDesign, embeddedIdentity, single, defaultDesignId, gateMode]);

  // A fetch is outstanding when there is a target the resolved card does not
  // answer yet: a preview id, or a targetId neither the embedded card nor
  // the settled single fetch covers. In gate mode there is never a fetch.
  const resolutionPending = gateMode !== true && Boolean(
    (previewId && single.for !== previewId)
    || (targetId && !(embeddedDesign && embeddedIdentity === targetId) && single.for !== targetId),
  );

  // Record (during render, the same adjust-state pattern as the preview id
  // above) whichever card is currently applying, so the hold below has
  // something to keep painting. Identity-guarded: a re-render that resolves
  // to the same card records nothing and schedules nothing.
  if (resolvedDesignCard && resolvedDesignCard !== lastAppliedCard) {
    setLastAppliedCard(resolvedDesignCard);
  }

  const activeDesign = resolvedDesignCard || (resolutionPending ? lastAppliedCard : null);

  // Живое превью админского кода («Применить» в редакторе): публикуется в
  // codePreview-стор и применяется поверх сохранённого, без перезагрузки, во
  // всех вкладках. Превью карточки валидно только для той карточки, что
  // редактируется (owner = её identity); превью поверхности 1 — без owner и
  // применяется, только когда значение берётся с поверхности 1.
  const previewCss = useCodePreview('design:css');
  const previewJs = useCodePreview('design:js');
  const previewCardHeader = useCodePreview('design:header');
  const previewCardFooter = useCodePreview('design:footer');
  const previewSettingsHeader = useCodePreview('settings:header');
  const previewSettingsFooter = useCodePreview('settings:footer');

  const activeIdentity = activeDesign
    ? (activeDesign.isDefaultDesign ? activeDesign.key : activeDesign.id)
    : null;

  // Effective values of the active card with the overwrite toggles and the
  // surface-1 fallback applied (see resolveActiveDesign). Every chrome
  // consumer (background, header/footer, title, favicon, placeholders) reads
  // this, never the raw card or settings.* directly. Live previews override
  // the header/footer picked here: card preview only when the card's own
  // overwrite is on (same rule as injection below), settings preview only
  // when the value comes from surface 1.
  const resolvedDesign = useMemo(() => {
    const base = resolveActiveDesign(settings, activeDesign);
    let { headerHtml, footerHtml } = base;
    const cardHeader = previewValueFor(previewCardHeader, activeIdentity);
    if (cardHeader != null && activeDesign?.overwriteHeader) headerHtml = cardHeader;
    else {
      const settingsHeaderPreview = previewValueFor(previewSettingsHeader, null);
      if (settingsHeaderPreview != null && !(activeDesign?.overwriteHeader)) headerHtml = settingsHeaderPreview;
    }
    const cardFooter = previewValueFor(previewCardFooter, activeIdentity);
    if (cardFooter != null && activeDesign?.overwriteFooter) footerHtml = cardFooter;
    else {
      const settingsFooterPreview = previewValueFor(previewSettingsFooter, null);
      if (settingsFooterPreview != null && !(activeDesign?.overwriteFooter)) footerHtml = settingsFooterPreview;
    }
    return { ...base, headerHtml, footerHtml };
  }, [settings, activeDesign, activeIdentity, previewCardHeader, previewCardFooter, previewSettingsHeader, previewSettingsFooter]);

  // A preview whose text the saved code has caught up with is spent:
  // saving the design (the editor's normal Apply → Save flow) makes the
  // preview redundant, and leaving it in localStorage would let it
  // resurrect over a LATER save. Clear each target whose preview now
  // equals the saved value; a preview that still differs stays live.
  // (Saving text that was never Applied leaves the preview in place by
  // design — it is still the admin's working copy — until logout clears
  // all previews; see AuthProvider.)
  useEffect(() => {
    const spent = [
      ['design:css', previewValueFor(previewCss, activeIdentity), activeDesign?.css],
      ['design:js', previewValueFor(previewJs, activeIdentity), activeDesign?.js],
      ['design:header', previewValueFor(previewCardHeader, activeIdentity), activeDesign?.headerHtml],
      ['design:footer', previewValueFor(previewCardFooter, activeIdentity), activeDesign?.customFooterHtml],
      ['settings:header', previewValueFor(previewSettingsHeader, null),
        typeof settings?.headerHtml === 'string' ? settings.headerHtml : null],
      ['settings:footer', previewValueFor(previewSettingsFooter, null), settings?.customFooterHtml],
    ];
    for (const [target, preview, saved] of spent) {
      if (preview != null && saved != null && preview === saved) clearCodePreview(target);
    }
  }, [previewCss, previewJs, previewCardHeader, previewCardFooter,
    previewSettingsHeader, previewSettingsFooter, activeDesign, activeIdentity, settings]);

  useEffect(() => {
    // Sprint 6 hole 1: a null activeDesign BEFORE the settings snapshot
    // lands (initial literal has no defaultDesignId/activeDesign keys, so
    // settingsReady is false) is a PENDING resolution, not a settled one.
    // Announcing it here released the preloader before the bootstrap card
    // arrived, and the wrapper unmounted before injecting it. Behind the
    // wall (gateMode === true) null IS settled — the bootstrap decided and
    // carried no card — but while gateMode is still null (bootstrap in
    // flight) nothing may announce either.
    if (!settingsReady && gateMode !== true) return undefined;
    if (gateMode === null) return undefined;

    let cancelled = false;

    const announceReady = async () => {
      // Fonts are the late-arriving half of a custom design: CSS text can
      // be in the DOM while its @font-face files are still loading. Wait
      // for the browser's own fonts promise before telling AuthProvider
      // the first paint is stable. A rejected fonts promise is still a
      // settled state — the built-in fallback fonts take over.
      try {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready;
        }
      } catch {
        // Fonts failed; readiness must not hang on them.
      }
      if (!cancelled && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(DESIGN_READY_EVENT));
      }
    };

    if (activeDesign) {
      // Custom design active → mark the page as themeable so semantic
      // DOM hooks (always rendered) become the theme API.
      document.body.setAttribute('data-theme-engine', 'themeable');
      // 1. Inject CSS — only the card's own code, and only when its
      // overwrite toggle is on; OFF means "no own code, pure built-in theme".
      let styleEl = document.getElementById('custom-design-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'custom-design-style';
        document.head.appendChild(styleEl);
      }
      styleEl.innerHTML = activeDesign.overwriteCss ? (activeDesign.css || '') : '';

      // 2. Inject JS — same toggle rule as CSS.
      // We must recreate the script element to force the browser to execute it
      let oldScriptEl = document.getElementById('custom-design-script');
      if (oldScriptEl) oldScriptEl.remove();

      // Живое превью поверх сохранённого кода. Пересоздание <script> на
      // каждое изменение превью — как и для сохранённого JS выше.
      const liveCss = previewValueFor(previewCss, activeIdentity);
      if (liveCss != null && activeDesign.overwriteCss) styleEl.innerHTML = liveCss;
      const liveJs = previewValueFor(previewJs, activeIdentity);
      // Expose forum-scoped keys only while a design runs its own JS.
      if (activeDesign.overwriteJs && (liveJs ?? activeDesign.js)) {
        window.makeStorageKey = makeStorageKey;
      }
      if (liveJs != null && activeDesign.overwriteJs) {
        const liveScriptEl = document.createElement('script');
        liveScriptEl.id = 'custom-design-script';
        liveScriptEl.innerHTML = liveJs;
        document.body.appendChild(liveScriptEl);
      }

      if (liveJs == null && activeDesign.overwriteJs && activeDesign.js) {
        const scriptEl = document.createElement('script');
        scriptEl.id = 'custom-design-script';
        scriptEl.innerHTML = activeDesign.js;
        document.body.appendChild(scriptEl);
      }
    } else {
      document.body.removeAttribute('data-theme-engine');
      // Cleanup. A null design HERE is settled (the gate above held the
      // announce back until settingsReady / a decided gate): built-in
      // theme, a failed design fetch, or no bootstrap card behind the
      // wall. Announce after the cleanup so AuthProvider releases the
      // preloader either way — with the CSS already out of the DOM.
      document.getElementById('custom-design-style')?.remove();
      document.getElementById('custom-design-script')?.remove();
    }

    void announceReady();
    return () => {
      cancelled = true;
      document.getElementById('custom-design-script')?.dispatchEvent(new Event('aerun:design-dispose'));
      if (window.makeStorageKey === makeStorageKey) delete window.makeStorageKey;
    };
  }, [activeDesign, settingsReady, gateMode, previewCss, previewJs, activeIdentity]);

  return (
    <DesignContext.Provider value={{ activeDesign, resolvedDesign, previewDesignId: previewId || null }}>
      {children}
    </DesignContext.Provider>
  );
};
