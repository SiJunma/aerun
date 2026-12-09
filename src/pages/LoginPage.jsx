import React, { useState } from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { Navigate, useLocation, Link } from 'react-router-dom';
import LoginForm from '../components/auth/LoginForm';
import ForgotPasswordForm from '../components/auth/ForgotPasswordForm';
import GateFormShell from '../components/layout/GateFormShell';
import { useI18n } from '../contexts/I18nProvider';

import { usePageTitle } from '../contexts/TitleProvider';
import { sanitizeHtml } from '../utils/text';

const LoginPage = () => {
  const { user, profile, settings, loading, gate, gateMode, hasPermission, PERMISSIONS } = useAuth();
  // login | forgot_password — the same mode switch AuthModal performs;
  // the page owns it so "Forgot password?" works from /login itself
  // (Sprint 3 step 5), not only from the modal.
  const [mode, setMode] = useState('login');
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  React.useEffect(() => {
    setPageTitle(t('auth.login', 'Вход'));
  }, [setPageTitle, t, lang]);

  /**
   * Maintenance notice on the white wall. Shown only when BOTH Maintenance Mode
   * and the White Wall for Guests are on AND the admin checked
   * "Show Maintenance Message". Renders the admin's HTML message in a
   * highlighted box; without a custom message a default text is shown.
   */
  // No manual useMemo here: its deps missed `t` and `lang`, which made the
  // compiler rule skip this component — and the computation is a few string
  // checks plus one sanitize of a short message, so memoizing it buys nothing.
  let maintenanceNotice = null;
  if (settings?.maintenanceMode && settings?.whitelistMode && settings?.showMaintenanceMessage) {
    const raw = settings?.maintenanceMessage;
    const custom = sanitizeHtml(
      typeof raw === 'string' ? raw : (raw?.[lang] || raw?.en || raw?.ru || '')
    );
    maintenanceNotice = custom || sanitizeHtml(t('forum.maintenance_default'));
  }

  // While the session/settings are still settling, render nothing and
  // redirect nowhere: AuthProvider's initial settings carry
  // whitelistMode:false, so deciding on them would bounce a white-wall
  // guest to "/" before the real settings arrive — and ProtectedRoute
  // would bounce that straight back to /login. Same hold-off RegisterPage
  // and ProtectedRoute already apply.
  if (loading || !settings) {
    return null;
  }

  // Behind the wall the full snapshot never arrives, so
  // settings.whitelistMode keeps its initial false forever here. The
  // wall flag must come from the /gate bootstrap (gate.whitelistMode),
  // exactly as ProtectedRoute reads it — otherwise this page sends the
  // walled guest home and ProtectedRoute sends them straight back,
  // looping / -> /login -> / at full CPU.
  const whitelistOn = gate?.whitelistMode ?? settings.whitelistMode;
  if (gateMode === null) {
    return null; // bootstrap not decided yet: no redirect on initials
  }

  if (user) {
    if (!profile) return null; // Wait for profile to load before redirecting

    // If banned, don't redirect anywhere - AuthProvider will handle the forced logout shortly.
    // This avoids a jarring jump to /banned before being kicked back to /
    if (profile.status === 'banned') return null;
    
    // Default redirect for other logged-in users
    const isAdmin = hasPermission(PERMISSIONS.ADMIN_ACCESS);
    const target = (isAdmin && (from === '/pending' || from === '/banned')) ? '/' : from;
    return <Navigate to={target} replace />;
  }

  // If whitelist mode is OFF, guests shouldn't see the separate login page.
  // They are redirected to the Home page where they can use the AuthModal popup.
  if (!whitelistOn) {
    return <Navigate to="/" replace />;
  }

  return (
    <GateFormShell page="login" variant="--sm">
      {maintenanceNotice && (
        <div
          className="ui-notice ui-notice--alert-warning maintenance-message"
          role="alert"
          dangerouslySetInnerHTML={{ __html: maintenanceNotice }}
        />
      )}
      {mode === 'forgot_password' ? (
        <ForgotPasswordForm onBackToLogin={() => setMode('login')} />
      ) : (
        <>
          <LoginForm onForgotPassword={() => setMode('forgot_password')} />
          {settings?.maintenanceMode && (
            <div className="auth-page-maintenance">
              {t('forum.admins_only')}
            </div>
          )}
          {settings?.registrationEnabled !== false && (
            <div className="auth-page-footer">
              <span className="auth-page-footer__muted">{t('auth.dont_have_account')}</span>
              <Link to="/register" className="auth-page-footer__link">
                {t('auth.register_link')}
              </Link>
            </div>
          )}
        </>
      )}
    </GateFormShell>
  );
};

export default LoginPage;
