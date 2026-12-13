/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from './AuthProvider';
import { useDesign, GUEST_THEME_CHANGED_EVENT, adoptGuestTheme } from './DesignProvider';
import { resolveDesignBaseTheme } from '../api/designs';
import { makeStorageKey } from '../utils/storageScope';
import { isThemeChoiceAllowed, parseForceVersion, planGuestThemeAdoption, resolveGuestThemeAfterSignOut } from '../utils/designForce';

export const ThemeContext = createContext();

const BUILTIN_THEMES = ['dark', 'light', 'neutral'];

export const useTheme = () => useContext(ThemeContext);

export const ThemeProvider = ({ children }) => {
  const { profile, settings, updateSettings } = useAuth();
  const { activeDesign, previewDesignId } = useDesign();

  const getFallbackTheme = useCallback(() => {
    if (settings?.defaultDesignId && ['light', 'dark', 'neutral'].includes(settings.defaultDesignId)) {
      return settings.defaultDesignId;
    }
    return 'dark';
  }, [settings]);

  const readGuestTheme = useCallback(() => {
    return localStorage.getItem(makeStorageKey('guest_theme', 'guest'));
  }, []);

  const readGuestForceVersion = useCallback(() => {
    try {
      return parseForceVersion(localStorage.getItem(makeStorageKey('guest_theme_force_version', 'guest')));
    } catch {
      return 0;
    }
  }, []);

  // The guest theme the palette may paint right after sign-out (or on a
  // cold guest boot). Session continuity first: the just-ended member
  // session's theme (`memberTheme`) is what the just-signed-out guest
  // keeps looking at — signing out changes nothing. Only without one
  // does the stored guest choice apply, and even then a force / no-choice
  // restriction that superseded it wins over resurrecting it.
  const guestThemeForPalette = useCallback((memberTheme) => resolveGuestThemeAfterSignOut({
    memberTheme: memberTheme || null,
    storedGuestTheme: readGuestTheme(),
    defaultDesignId: settings?.defaultDesignId,
    allowUserCustomDesign: settings?.allowUserCustomDesign,
    designForceEnabled: settings?.designForceEnabled,
    designForceVersion: settings?.designForceVersion,
    storedForceVersion: readGuestForceVersion(),
  }), [settings, readGuestTheme, readGuestForceVersion]);

  const serverTheme = profile?.settings?.theme || null;

  const initialTheme = useCallback(() => {
    if (serverTheme) return serverTheme;
    return guestThemeForPalette(null);
  }, [serverTheme, guestThemeForPalette]);

  const [theme, setTheme] = useState(initialTheme);

  // Миграция гостевой темы в аккаунт: пользователь вошёл, на сервере тема не задана,
  // а в localStorage есть гостевой выбор — отправить на сервер (один раз при входе).
  useEffect(() => {
    if (profile && !serverTheme) {
      const guest = readGuestTheme();
      if (guest) {
        updateSettings({ theme: guest }).catch(() => {
          // Не критично: сервер недоступен, локальный выбор остаётся в localStorage.
        });
      }
    }
  }, [profile, serverTheme, updateSettings, readGuestTheme]);

  // No-choice mode (theme-choice master toggle OFF): a member whose stored
  // theme differs from the admin default — built-in or custom alike — gets
  // it rewritten to the forum default on load. One-shot — after the write
  // the condition is false. The default itself is admin-set, not a user
  // choice, and stays.
  useEffect(() => {
    if (!profile) return;
    if (isThemeChoiceAllowed(settings)) return;
    const memberTheme = profile.settings?.theme;
    if (!memberTheme) return;
    const defaultId = settings?.defaultDesignId || 'dark';
    if (memberTheme === defaultId) return;
    updateSettings({ theme: defaultId }).catch(() => {
      // Не критично: сервер недоступен, резолв всё равно покажет дефолт.
    });
  }, [profile, settings, updateSettings]);

  // Реакция на изменение серверной настройки темы (сохранение в профиле и т.п.).
  // On the member → guest edge the previous server theme is passed as
  // `memberTheme`: the palette derivation prefers it (session continuity),
  // so the design does not change just because identity cleared — the
  // adoption effect below then persists it as the guest choice.
  const [prevThemeSource, setPrevThemeSource] = useState(serverTheme);
  // A state mirror of the theme the last member session ended with. The sync
  // below resets prevThemeSource to null DURING the render that clears the
  // profile, so a post-commit effect reading THAT state finds null and the
  // adoption below could never fire — the reported desync. This mirror is a
  // separate state slot written in the same adjustment, so it still holds
  // the just-ended theme when the effect runs (a ref would do too, but the
  // hook rules forbid touching refs during render).
  const [lastMemberTheme, setLastMemberTheme] = useState(serverTheme);
  if (serverTheme !== prevThemeSource) {
    const justEndedMemberTheme = prevThemeSource;
    if (justEndedMemberTheme) setLastMemberTheme(justEndedMemberTheme);
    setPrevThemeSource(serverTheme);
    setTheme(serverTheme || guestThemeForPalette(justEndedMemberTheme));
  }

  // Sign-out adoption BACKSTOP. The primary path is synchronous in
  // AuthProvider.logout() (adoption before pb.authStore.clear(), so
  // DesignProvider never sees a stale guest target); this effect covers the
  // sign-outs logout() never sees — a dead session cleared at boot, a
  // sign-out in another tab arriving via the storage sync. It adopts the
  // just-ended session's theme (from the mirror state above, NOT from
  // prevThemeSource, which this same render already reset to null), stamped
  // with the current force version, and DesignProvider re-resolves from the
  // event;
  // its force/no-choice rewrite then applies to the adopted choice like any
  // other guest choice. Only on the member → guest edge, and only when the
  // adopted value differs from what is already stored.
  const wasSignedInRef = useRef(false);
  useEffect(() => {
    if (profile) {
      wasSignedInRef.current = true;
      return;
    }
    if (!wasSignedInRef.current) return;
    wasSignedInRef.current = false;
    const justEndedMemberTheme = lastMemberTheme;
    if (!justEndedMemberTheme) return;
    const { adopted, changed } = planGuestThemeAdoption({
      memberTheme: justEndedMemberTheme,
      storedGuestTheme: readGuestTheme(),
      defaultDesignId: settings?.defaultDesignId,
      allowUserCustomDesign: settings?.allowUserCustomDesign,
      designForceEnabled: settings?.designForceEnabled,
      designForceVersion: settings?.designForceVersion,
      storedForceVersion: readGuestForceVersion(),
    });
    // Stamp + write + event live in adoptGuestTheme (DesignProvider) — the
    // same helper logout() calls, so both paths persist identically.
    if (adopted && changed) {
      adoptGuestTheme(adopted, settings?.designForceVersion);
    }
  }, [profile, settings, readGuestTheme, readGuestForceVersion, lastMemberTheme]);

  // Keep the palette state in step with DesignProvider's guest rewrites
  // (force / no-choice): it rewrites guest_theme in localStorage and
  // dispatches the bridge event; without this listener the `theme` state
  // kept painting the pre-rewrite choice until reload.
  useEffect(() => {
    const onGuestThemeChanged = () => {
      if (profile) return;
      const stored = readGuestTheme();
      if (stored) setTheme(stored);
    };
    window.addEventListener(GUEST_THEME_CHANGED_EVENT, onGuestThemeChanged);
    return () => window.removeEventListener(GUEST_THEME_CHANGED_EVENT, onGuestThemeChanged);
  }, [profile, readGuestTheme]);

  // A guest without an explicit theme choice must open with the forum's default
  // design, not with the hardcoded dark fallback. `settings.defaultDesignId`
  // arrives asynchronously (via getGlobalSettings), so the fallback is applied
  // once it is known — but never overriding an explicit localStorage choice or
  // a signed-in member's own preference. Applied during render (like the
  // themeSource sync above) so it never causes a cascading render from an effect.
  // A guest without an explicit theme choice opens with the forum's default
  // design via the initialTheme above; no separate fallback render needed here.



  useEffect(() => {
    // A stale guest `theme` state (the sign-out render sync runs during
    // render, this effect after commit) must not paint the old built-in
    // over the forced/default card DesignProvider already resolved: while
    // choice is off, or a force the stored choice predates is on, the
    // palette key is the resolved one, never the raw state. The render
    // sync above converges the state itself via guestThemeForPalette.
    const paletteTheme = (!profile && !previewDesignId
      && !isThemeChoiceAllowed(settings))
      ? (settings?.defaultDesignId || theme)
      : theme;
    const isStandardTheme = ['light', 'dark', 'neutral'].includes(paletteTheme);
    if (previewDesignId && activeDesign) {
      // Previewing a design: its own base theme governs the palette, no
      // matter which theme the viewer uses themselves. A default card IS its
      // own base theme, so its key governs directly.
      document.body.setAttribute('data-theme', activeDesign.isDefaultDesign
        ? activeDesign.key
        : resolveDesignBaseTheme(activeDesign, settings));
      document.body.setAttribute('data-custom-design', activeDesign.id);
      return;
    }
    if (activeDesign?.isDefaultDesign && BUILTIN_THEMES.includes(activeDesign.key)) {
      // The active card is a built-in theme card (e.g. the forum default
      // resolved as a fallback for a hidden/deactivated selection).
      document.body.setAttribute('data-theme', activeDesign.key);
      document.body.removeAttribute('data-custom-design');
      return;
    }
    if (isStandardTheme) {
      document.body.setAttribute('data-theme', paletteTheme);
      document.body.removeAttribute('data-custom-design');
    } else {
      // A selected custom design layers on top of its own base theme.
      const baseTheme = activeDesign
        ? resolveDesignBaseTheme(activeDesign, settings)
        : getFallbackTheme();
      document.body.setAttribute('data-theme', baseTheme);
      document.body.setAttribute('data-custom-design', paletteTheme);
    }
  }, [theme, profile, settings, settings?.defaultDesignId, getFallbackTheme, activeDesign, previewDesignId]);

  // Сохранение выбора темы: авторизованный → на сервер (users.settings), гость → localStorage.
  const changeTheme = useCallback((newTheme) => {
    setTheme(newTheme);
    if (profile) {
      updateSettings({ theme: newTheme }).catch(() => {});
    } else {
      try {
        localStorage.setItem(makeStorageKey('guest_theme', 'guest'), newTheme);
        // A choice made after a force beats the force until the next enable
        // (brief §2): stamp it with the current force version from the
        // snapshot, so the next boot's force check sees it as "after".
        localStorage.setItem(
          makeStorageKey('guest_theme_force_version', 'guest'),
          String(parseForceVersion(settings?.designForceVersion))
        );
      } catch {
        // localStorage может быть недоступен (приватный режим) — деградируем мягко.
      }
      // DesignProvider sits OUTSIDE ThemeProvider (main.jsx), so it cannot
      // read the theme context — and its target memo reads localStorage only
      // when its deps change, so a guest choice would otherwise never
      // re-resolve (the dropdown checkmark moved, the page did not). The
      // event is the bridge: DesignProvider re-reads the stored choice and
      // fetches that ONE card with a single-record GET. A same-tab setItem
      // fires no 'storage' event, so nothing else can carry this; the member
      // path needs no event (profile.settings.theme changes, and the memo
      // already depends on profile).
      window.dispatchEvent(new CustomEvent(GUEST_THEME_CHANGED_EVENT, { detail: { theme: newTheme } }));
    }
  }, [profile, updateSettings, settings]);

  const value = {
    theme,
    setTheme,
    // changeGuestTheme — обратная совместимость с Navbar, за ним та же логика.
    changeGuestTheme: changeTheme,
  };

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
};
