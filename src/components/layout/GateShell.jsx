import React, { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { Outlet, useLocation } from 'react-router-dom';
import PwaManifestLink from '../PwaManifestLink';
import { resolveGatePageConfig } from '../../utils/gatePages';

/**
 * GateShell — the separate page shell for the gate pages (Sprint 3).
 *
 * /login, /register, /pending, /banned, /maintenance and /auth/* render
 * here, with NO Layout: no Navbar, no sidebars, no forum background, no
 * GlobalModals, no UnsentReplyNotice, no RealtimeStatusBanner, no
 * PreviewDesignKeeper. PwaManifestLink stays (the manifest is public and
 * touches no forum data); ToastProvider lives above the router in
 * main.jsx and stays for login errors.
 *
 * The shell owns ONLY the container and the no-flash rule. The form with
 * its wrapper and side image is the shared GateFormShell (plan decision
 * 16) — GateShell never duplicates form logic, and Sprint 4's
 * customisation (title, message, image, layout, CSS/JS/HTML) lands in
 * GateFormShell, not here.
 *
 * NO-FLASH (plan decision 6, Sprint 3 step 1): nothing renders — no
 * default form, no greeting, no logo — until ALL of these hold:
 *   (a) the /gate bootstrap has decided (gateMode !== null);
 *   (b) the active design's CSS has been injected (DesignProvider does
 *       the injection; `activeDesign` non-null means it is at least
 *       resolved — a custom card with overwriteCss=false injects an
 *       empty sheet, which still counts as "injected");
 *   (c) fonts are ready (document.fonts.ready after injection);
 *   (d) the page's side image (Sprint 4 config), if any, is preloaded.
 * Each wait has a deadline (GATE_WAIT_TIMEOUT_MS) after which the shell
 * renders as-is: a slow font must never hang the login forever. Until
 * then: an empty shell — no text, no forum chrome.
 */

// 3000ms per wait, per the plan's suggestion; recorded in the Sprint 3
// journal entry. Fail-open by design.
const GATE_WAIT_TIMEOUT_MS = 3000;

const withTimeout = (promise, ms) =>
  Promise.race([
    promise.then(() => true).catch(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), ms)),
  ]);

const GateShell = () => {
  const { gateMode, gate } = useAuth();
  const { activeDesign } = useDesign();
  const location = useLocation();
  // Readiness is remembered PER PAGE KEY, derived at render: navigating
  // login -> register makes ready false again without an effect reset
  // (the previous useEffect reset tripped set-state-in-effect), so the
  // new page's image preloads before its form paints.
  const [readyForPage, setReadyForPage] = useState(null);

  // The page side image preload (d) reads the Sprint 4 config already in
  // the bootstrap. The page key comes from the route ('/login' -> login);
  // /auth/* confirm pages and / have no config key, so nothing preloads
  // there. (A placeholder config key used to sit here — no config ever
  // carried it, so the preload never ran.)
  const pageKey = location.pathname.replace(/^\//, '').split('/')[0] || '';
  // Resolved through the shared-defaults chain: a page with no own image
  // preloads the default's, exactly like the painted form (GateFormShell).
  const pageCfg = resolveGatePageConfig(gate?.gatePages, pageKey);
  const imageUrl = pageCfg.imageUrl || null;
  const backgroundUrl = pageCfg.backgroundUrl || null;
  const ready = readyForPage === pageKey;

  useEffect(() => {
    if (ready) return undefined;
    // (a) bootstrap decided?
    if (gateMode === null) return undefined;
    // (b) design resolved (CSS injected by DesignProvider's effect)?
    if (!activeDesign) return undefined;

    let cancelled = false;
    (async () => {
      // (c) fonts after injection.
      if (typeof document !== 'undefined' && document.fonts?.ready) {
        await withTimeout(document.fonts.ready, GATE_WAIT_TIMEOUT_MS);
      }
      // (d) side image, when the page config names one. The background
      // is a CSS image, not an <img>, so it preloads the same way —
      // otherwise it paints in late and shifts the page under the form.
      const preloadUrls = [imageUrl, backgroundUrl].filter(Boolean);
      for (const url of preloadUrls) {
        if (typeof Image === 'undefined') break;
        const img = new Image();
        const decoded = new Promise((resolve, reject) => {
          img.onload = () => {
            if (typeof img.decode === 'function') {
              img.decode().then(resolve, reject);
            } else {
              resolve();
            }
          };
          img.onerror = () => reject(new Error('gate image failed to load'));
        });
        img.src = url;
        await withTimeout(decoded, GATE_WAIT_TIMEOUT_MS);
      }
      if (!cancelled) setReadyForPage(pageKey);
    })();
    return () => { cancelled = true; };
  }, [ready, gateMode, activeDesign, imageUrl, backgroundUrl, pageKey]);

  if (!ready) {
    // Empty shell: no text, no forum chrome, no form — the void is the
    // point (a default-then-custom flash is the bug this rule kills).
    return <div className="gate-shell gate-shell--waiting" aria-hidden="true" />;
  }

  return (
    <div className="gate-shell">
      <PwaManifestLink />
      <Outlet />
    </div>
  );
};

export default GateShell;
