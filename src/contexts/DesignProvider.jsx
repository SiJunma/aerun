/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider';
import { fetchSingleDesign, resolveActiveDesign, toDesign, toDefaultDesign } from '../api/designs';
import { makeStorageKey } from '../utils/storageScope';
import { isThemeChoiceAllowed, parseForceVersion, shouldForceGuest } from '../utils/designForce';

const DesignContext = createContext();

export const useDesign = () => useContext(DesignContext);

const BUILTIN_THEMES = ['dark', 'light', 'neutral'];

// The bridge from ThemeProvider's guest choice: DesignProvider sits outside
// ThemeProvider and cannot read the theme context, so changeTheme (guest
// branch) dispatches this event after writing localStorage. One name, one
// source of truth — ThemeProvider imports it from here, so a typo on either
// side cannot silently break the bridge.
export const GUEST_THEME_CHANGED_EVENT = 'aerun:guest-theme-changed';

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

  const activeDesign = useMemo(() => {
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

  // Effective values of the active card with the overwrite toggles and the
  // surface-1 fallback applied (see resolveActiveDesign). Every chrome
  // consumer (background, header/footer, title, favicon, placeholders) reads
  // this, never the raw card or settings.* directly.
  const resolvedDesign = useMemo(
    () => resolveActiveDesign(settings, activeDesign),
    [settings, activeDesign]
  );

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

      if (activeDesign.overwriteJs && activeDesign.js) {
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
    return () => { cancelled = true; };
  }, [activeDesign, settingsReady, gateMode]);

  return (
    <DesignContext.Provider value={{ activeDesign, resolvedDesign, previewDesignId: previewId || null }}>
      {children}
    </DesignContext.Provider>
  );
};
