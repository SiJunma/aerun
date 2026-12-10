import React, { useState, useEffect, useRef } from 'react';
import { Button } from 'react-bootstrap';
import LoginForm from '../auth/LoginForm';
import RegisterForm from '../auth/RegisterForm';
import ForgotPasswordForm from '../auth/ForgotPasswordForm';
import GateFormShell from '../layout/GateFormShell';
import ForumModal from '../common/ForumModal';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { resolveGatePageConfig } from '../../utils/gatePages';

const AuthModal = ({ show, onHide, initialMode = 'login' }) => {
  const [mode, setMode] = useState(initialMode);
  const { t } = useI18n();
  const { settings, user } = useAuth();
  const onHideRef = useRef(onHide);

  // Track the latest onHide without mutating a ref during render (React forbids
  // this). The effect runs after every render, so onHideRef.current is always
  // up to date for the safety net below.
  useEffect(() => {
    onHideRef.current = onHide;
  }, [onHide]);

  useEffect(() => {
    if (show) {
      setTimeout(() => setMode(initialMode), 0);
    }
  }, [show, initialMode]);

  // Safety net: the forms call onSuccess -> onHide after login/register, but if
  // that callback is ever missed (an exception between authStore write and the
  // call, a stale closure, an interrupted render), the user is already signed in
  // while show is still true — the modal would keep covering the forum. A
  // signed-in user never needs this guest-only modal, so close it as soon as
  // the session appears.
  //
  // Closing itself is synchronous because the modal renders through ForumModal
  // (if (!show) return null): there is no exit transition left for the auth
  // state storm to interrupt. The per-modal sweep for stuck exit-transition
  // leftovers that used to live here is obsolete — removed with the migration.
  useEffect(() => {
    if (show && user) {
      onHideRef.current?.();
    }
  }, [show, user]);

  // The gate-page config for this mode (Sprint 4 step 7): login and
  // forgot_password share the login page's config; register uses its own.
  // The shared GateFormShell paints title/message/image/layout/CSS/JS/HTML
  // — the modal contributes only the dialog container, and never the
  // page backgroundUrl.
  const gatePageKey = mode === 'register' ? 'register' : 'login';
  const gateCfg = resolveGatePageConfig(settings?.gatePages, gatePageKey);
  const wantsSplit = (gateCfg.layout === 'split' || (gateCfg.layout !== 'centered' && gateCfg.imageUrl)) && gateCfg.imageUrl;

  return (
    // The header no longer carries pb-0: the body already starts with pt-0, and
    // the extra header padding pushed the title away from the close button.
    // `border-0` stays — the modal draws its own separator.
    <ForumModal
      show={show}
      onHide={onHide}
      size={wantsSplit ? 'lg' : 'md'}
      showHeader
      headerClassName="border-0"
      title={mode === 'login' ? t('auth.sign_in_title') : mode === 'forgot_password' ? t('auth.forgot_password_title') : t('auth.register_title')}
      bodyClassName="px-4 pb-4 pt-0"
      contentClassName="shadow-lg rounded-4 overflow-hidden bg-card"
    >
      <GateFormShell page={gatePageKey} inModal suppressTerms={gatePageKey === 'register'}>
        {mode === 'login' ? (
            <>
              <LoginForm onSuccess={onHide} onForgotPassword={() => setMode('forgot_password')} />
              {settings?.registrationEnabled !== false && (
                <div className="mt-4 text-center small border-top pt-3">
                  <span className="text-muted">{t('auth.dont_have_account')}</span>
                  <Button
                    variant="link"
                    className="p-0 mb-1 fw-bold text-decoration-none text-primary"
                    onClick={() => setMode('register')}
                  >
                    {t('auth.register_link')}
                  </Button>
                </div>
              )}
            </>
          ) : mode === 'forgot_password' ? (
            <ForgotPasswordForm onSuccess={onHide} onBackToLogin={() => setMode('login')} />
          ) : (
            <>
              <RegisterForm onSuccess={onHide} registerAs="modal" />
              <div className="mt-4 text-center small border-top pt-3">
                <span className="text-muted">{t('auth.already_have_account')}</span>
                <Button
                  variant="link"
                  className="p-0 mb-1 fw-bold text-decoration-none text-primary"
                  onClick={() => setMode('login')}
                >
                  {t('auth.login_link')}
                </Button>
              </div>
            </>
          )}
      </GateFormShell>
    </ForumModal>
  );
};

export default AuthModal;
