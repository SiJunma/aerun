import React from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { Navigate, useLocation, Link } from 'react-router-dom';
import RegisterForm from '../components/auth/RegisterForm';
import { useI18n } from '../contexts/I18nProvider';

import { usePageTitle } from '../contexts/TitleProvider';

const RegisterPage = () => {
  const { user, settings, loading, hasPermission, PERMISSIONS } = useAuth();
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  React.useEffect(() => {
    setPageTitle(t('auth.register', 'Регистрация'));
  }, [setPageTitle, t, lang]);
  
  if (user) {
    // If admin logs in/registers, don't send them back to the maintenance/pending page
    const isAdmin = hasPermission(PERMISSIONS.ADMIN_ACCESS);
    const target = (isAdmin && (from === '/pending' || from === '/banned')) ? '/' : from;
    return <Navigate to={target} replace />;
  }

  // While the session/settings are still settling, render nothing and
  // redirect nowhere: AuthProvider's initial settings carry
  // whitelistMode:false, so deciding on them would bounce a white-wall
  // guest to "/" before the real settings arrive — and ProtectedRoute
  // would bounce that straight back to /login.
  if (loading || !settings) {
    return null;
  }

  // Registration is closed: the login page is where a guest behind the
  // white wall belongs (it hides its own "register" link in this state).
  if (settings.registrationEnabled === false) {
    return <Navigate to="/login" replace />;
  }

  // White Wall OFF: guests browse the forum and register through the
  // AuthModal in the Navbar — there is no separate register page to show.
  if (settings.whitelistMode === false) {
    return <Navigate to="/" replace />;
  }

  // White Wall ON + registration open: this page IS the way in for a new
  // member (Navbar links here instead of opening the modal), so the form
  // below must stay reachable — any blanket redirect here loops
  // /register -> / -> /login behind the wall.

  return (
    <div className="ui-state-page ui-state-page--container">
      <div className="ui-card ui-state-page__card">
        <div className="ui-card__body ui-state-page__body">
          <RegisterForm />
          <div className="auth-page-footer">
            <span className="auth-page-footer__muted">{t('auth.already_have_account')}</span>
            <Link to="/login" className="auth-page-footer__link">
              {t('auth.login_link')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

export default RegisterPage;
