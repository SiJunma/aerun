import React, { useEffect, useMemo, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { X } from 'lucide-react';
import Navigation from './Navbar';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { matchPath, useLocation } from 'react-router-dom';
import ConnectionStatusBanner from '../common/ConnectionStatusBanner';
import EmailVerificationBanner from '../common/EmailVerificationBanner';
import ScrollButtons from '../common/ScrollButtons';
import RawHtml from '../common/RawHtml';
import { makeStorageKey } from '../../utils/storageScope';
import { canStaffModerateProfile } from '../../config/profileNavigation';
import { useForumTitle } from '../../hooks/useForumTitle';

// Dismissing the maintenance banner is session-scoped (like the one-shot
// modal flags): the × hides it until the banner is explicitly brought
// back from the navbar chip, and a fresh browser session — or maintenance
// being toggled off and on — shows it again. The chip dispatches
// MAINTENANCE_BANNER_SHOW_EVENT; this listener is the only reader besides
// the × itself.
export const MAINTENANCE_BANNER_SHOW_EVENT = 'aerun:maintenance-banner-show';
const maintenanceBannerHiddenKey = () => makeStorageKey('maintenance_banner_hidden', 'guest');

const Layout = ({ children }) => {
  const { settings, profile, hasPermission, gate } = useAuth();
  const { lang, t } = useI18n();
  const { resolvedDesign } = useDesign();
  const location = useLocation();
  const isAdminRoute = location.pathname.startsWith('/admin');

  const isProfileEditDashboard = useMemo(() => {
    if (!location.pathname.startsWith('/profile/')) return false;
    const uidFromPath = location.pathname.split('/')[2];
    const isOwn = Boolean(profile && (uidFromPath === profile.uid || uidFromPath === 'me'));
    const mode = new URLSearchParams(location.search).get('mode');

    if (mode === 'preview') return false;
    if (mode === 'edit') {
      return isOwn || canStaffModerateProfile(hasPermission, {
        enableCharacters: settings?.enableCharacters !== false,
        enableReputation: Boolean(settings?.enableReputation),
      });
    }
    return isOwn;
  }, [location.pathname, location.search, profile, hasPermission, settings?.enableCharacters, settings?.enableReputation]);

  const isFullWidthRoute = isAdminRoute || isProfileEditDashboard;

  // Banner dismissed for this session (× on the banner). Seeded from
  // sessionStorage once at mount; the navbar chip brings it back via the
  // show event. A maintenance OFF→ON cycle also resets it (effect below),
  // so a new maintenance episode always announces itself once.
  const [maintenanceBannerHidden, setMaintenanceBannerHidden] = useState(() => {
    try {
      return sessionStorage.getItem(maintenanceBannerHiddenKey()) === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const onShow = () => {
      try { sessionStorage.removeItem(maintenanceBannerHiddenKey()); } catch { /* private mode */ }
      setMaintenanceBannerHidden(false);
    };
    window.addEventListener(MAINTENANCE_BANNER_SHOW_EVENT, onShow);
    return () => window.removeEventListener(MAINTENANCE_BANNER_SHOW_EVENT, onShow);
  }, []);
  // A REAL maintenance OFF→ON edge (mid-session toggle) re-announces the
  // banner. The episode is keyed off the GATE BOOTSTRAP flag, not the
  // snapshot: settings.maintenanceMode starts at its `false` initial and
  // only later becomes true, so keying off it reset the dismissal on
  // every cold load. The bootstrap value is stable once decided; the
  // first decided value seeds the episode without resetting. Derived at
  // render (the GateShell pattern — no setState-in-effect).
  const bootMaintenance = gate?.maintenanceMode;
  const [prevBootMaintenance, setPrevBootMaintenance] = useState(null);
  if (bootMaintenance !== undefined && bootMaintenance !== prevBootMaintenance) {
    const risingEdge = prevBootMaintenance === false && bootMaintenance === true;
    setPrevBootMaintenance(bootMaintenance);
    if (risingEdge) {
      try { sessionStorage.removeItem(maintenanceBannerHiddenKey()); } catch { /* private mode */ }
      setMaintenanceBannerHidden(false);
    }
  }
  const dismissMaintenanceBanner = () => {
    try { sessionStorage.setItem(maintenanceBannerHiddenKey(), 'true'); } catch { /* private mode */ }
    setMaintenanceBannerHidden(true);
  };

  // The header/footer HTML renders raw, without sanitization — see
  // RawHtml. Both fields are admin-only, and an admin can already run
  // arbitrary JS in every visitor's browser through the design JS field
  // (DesignProvider), so raw rendering does not expand the trust boundary.

  // One reader for the forum name (active card's title override > settings
  // name — see useForumTitle). The navbar brand text moved out of the top
  // bar: on the home page it is the <h1> below (right after the custom
  // header banner), on every other page it is the first breadcrumb crumb.
  const forumTitle = useForumTitle();
  const isHomeRoute = location.pathname === '/';
  // Stable styling hook. Never expose route parameters or query strings.
  const page = matchPath('/category/:categoryId/new-topic', location.pathname)
    ? 'new-topic'
    : location.pathname.split('/')[1].toLowerCase() || 'home';
  // Section hook for custom designs: on category routes the wrapper itself
  // carries the category id, so a design can style one section (and its
  // new-topic page) without touching the rest. Topic pages carry the same
  // data-category-id on their <main>, where the topic's category is known.
  const categoryMatch = matchPath('/category/:categoryId/*', location.pathname)
    || matchPath('/category/:categoryId', location.pathname);
  const routeCategoryId = categoryMatch?.params?.categoryId;

  return (
    <div id="forum-wrapper" className="forum-wrapper" data-page={page} data-category-id={routeCategoryId}>
      <div id="forum" className="forum">
        <div className="app-wrapper">
          <ConnectionStatusBanner />
          <Navigation />

          {settings?.maintenanceMode && !maintenanceBannerHidden && (
            <div id="forum-status" className="forum-status-banner maintenance-status-banner">
              <span className="forum-status-banner__text">
                {/* The banner carries the admin's maintenance message (the
                    "Show Maintenance Message" text), falling back to the
                    dictionary line only when none is set — both audiences
                    (guest spectator and admin) read the same words. */}
                {(() => {
                  const raw = settings?.maintenanceMessage;
                  const custom = typeof raw === 'string'
                    ? raw
                    : (raw?.[lang] || raw?.en || raw?.ru || '');
                  return custom || t('auth.maintenance_banner');
                })()}
              </span>
              <TooltipTrigger content={t('common.dismiss')}><button
 type="button"
 className="ui-btn forum-status-banner__dismiss"
 onClick={dismissMaintenanceBanner}
 aria-label={t('common.dismiss')}>
                <X size={16} aria-hidden="true" />
              </button></TooltipTrigger>
            </div>
          )}

          <EmailVerificationBanner />

          {isHomeRoute && (
            <RawHtml id="forum-banner" className="forum-banner" html={resolvedDesign?.headerHtml} />
          )}

          {isFullWidthRoute ? (
            <main className="admin-main-fullwidth">
              <div className="admin-viewport-wrapper">
                {children}
              </div>
            </main>
          ) : (
            <main className="forum-main-content">
              <div className="ui-container">
                {/* Home heading: the forum name as the page <h1>, straight
                    after the custom header banner and before the index
                    content. It lives in Layout (not MainPage) so it renders
                    in every MainPage state — loading skeleton, error, empty
                    and loaded — in the same .ui-container column as the
                    category list, and never depends on the index fetch. */}
                {isHomeRoute && (
                  <h1 id="forum-home-title" className="forum-home-title">{forumTitle}</h1>
                )}
                {children}
              </div>
            </main>
          )}
        </div>
        {!isFullWidthRoute && (
          <footer id="forum-about" className="forum-about footer-custom">
            <div className="ui-container">
              <RawHtml className="forum-custom-footer" html={resolvedDesign?.footerHtml} />
              <p className="forum-about__copyright">
                &copy; {new Date().getFullYear()} {forumTitle}
              </p>
            </div>
          </footer>
        )}
        <ScrollButtons />
      </div>
    </div>
  );
};

export default Layout;
