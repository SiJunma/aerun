import React, { useState, useEffect, useRef } from 'react';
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
    // The body pads evenly (auth-modal__body, 1.5rem on every side);
    // the old Bootstrap pt-0 left the form/image flush against the
    // header divider, which reads as a lost top margin.
    <ForumModal
      show={show}
      onHide={onHide}
      // Auth/registration must not close on an outside click (owner,
      // 2026-12-30) — a stray click would drop the half-filled form.
      backdrop="static"
      size={wantsSplit ? 'lg' : 'md'}
      showHeader
      title={mode === 'login' ? t('auth.sign_in_title') : mode === 'forgot_password' ? t('auth.forgot_password_title') : t('auth.register_title')}
      bodyClassName="auth-modal__body"
    >
      <GateFormShell page={gatePageKey} inModal suppressTerms={gatePageKey === 'register'}>
        {mode === 'login' ? (
            <>
              <LoginForm onSuccess={onHide} onForgotPassword={() => setMode('forgot_password')} />
              {settings?.registrationEnabled !== false && (
                <div className="auth-modal__switch">
                  <span className="auth-modal__switch-label">{t('auth.dont_have_account')}</span>
                  {' '}
                  <button
                    type="button"
                    className="ui-btn ui-btn--link auth-modal__switch-link"
                    onClick={() => setMode('register')}
                  >
                    {t('auth.register_link')}
                  </button>
                </div>
              )}
            </>
          ) : mode === 'forgot_password' ? (
            <ForgotPasswordForm onSuccess={onHide} onBackToLogin={() => setMode('login')} />
          ) : (
            <>
              <RegisterForm onSuccess={onHide} registerAs="modal" />
              <div className="auth-modal__switch">
                <span className="auth-modal__switch-label">{t('auth.already_have_account')}</span>
                {' '}
                <button
                  type="button"
                  className="ui-btn ui-btn--link auth-modal__switch-link"
                  onClick={() => setMode('login')}
                >
                  {t('auth.login_link')}
                </button>
              </div>
            </>
          )}
      </GateFormShell>
    </ForumModal>
  );
};

export default AuthModal;
