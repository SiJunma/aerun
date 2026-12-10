import React, { useMemo } from 'react';
import Navigation from './Navbar';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { useDesign } from '../../contexts/DesignProvider';
import { useLocation } from 'react-router-dom';
import ConnectionStatusBanner from '../common/ConnectionStatusBanner';
import EmailVerificationBanner from '../common/EmailVerificationBanner';
import ScrollButtons from '../common/ScrollButtons';
import RawHtml from '../common/RawHtml';
import { resolveField } from '../../utils/text';
import { canStaffModerateProfile } from '../../config/profileNavigation';

const Layout = ({ children }) => {
  const { settings, profile, hasPermission } = useAuth();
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

  // The header/footer HTML renders raw, without sanitization — see
  // RawHtml. Both fields are admin-only, and an admin can already run
  // arbitrary JS in every visitor's browser through the design JS field
  // (DesignProvider), so raw rendering does not expand the trust boundary.

  // forumName is a plain string now; resolveField keeps the defensive
  // object fallback for a snapshot that still carries the old {en, ru} shape.
  const forumTitle = resolvedDesign?.forumTitle
    || resolveField(settings?.forumName, lang)
    || 'Aerun Forum';

  return (
    <div id="forum-wrapper" className="forum-wrapper">
      <div id="forum" className="forum">
        <div className="app-wrapper">
          <ConnectionStatusBanner />
          <Navigation />

          {settings?.maintenanceMode && (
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
            </div>
          )}

          <EmailVerificationBanner />

          {location.pathname === '/' && (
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
