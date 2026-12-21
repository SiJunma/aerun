import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { describeAuthError } from '../../utils/auth-errors';
import { resolveField } from '../../utils/text';
import { makeStorageKey } from '../../utils/storageScope';
import ForumSpinner from '../common/ForumSpinner';
import ProviderButtons from './ProviderButtons';

const LoginForm = ({ onSuccess, onForgotPassword }) => {
  const { loginWithProvider, loginWithTelegram, loginWithEmail, settings, gate } = useAuth();
  const { t, lang } = useI18n();
  const [authError, setAuthError] = useState(null);
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingProvider, setLoadingProvider] = useState(null);
  const authProviders = Array.isArray(gate?.authProviders) ? gate.authProviders : [];

  React.useEffect(() => {
    const error = sessionStorage.getItem(makeStorageKey('auth_error', 'guest'));
    if (error === 'registration_disabled') {
      setAuthError(t('auth.error_registration_disabled'));
    } else if (error === 'need_registration') {
      setAuthError(t('auth.error_registration_needed'));
    } else if (error === 'nickname_taken_at_registration') {
      setAuthError(t('auth.error_nickname_taken_at_registration'));
    }

    if (error) {
      sessionStorage.removeItem(makeStorageKey('auth_error', 'guest'));
    }
  }, [t]);

  const handleProviderLogin = async (provider) => {
    try {
      setLoadingProvider(provider.id);
      setAuthError(null);
      sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
      await loginWithProvider(provider.id);
      setLoadingProvider(null);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingProvider(null);
      console.error(t('auth.login_failed'), error);
      if (error.code === 'auth/account-exists-with-different-credential') {
        setAuthError(t('auth.link_account_password'));
      } else {
        setAuthError(describeAuthError(error, t) || error.message);
      }
    }
  };

  const handleTelegramLogin = async (provider, user) => {
    try {
      setLoadingProvider(provider.id);
      setAuthError(null);
      sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
      await loginWithTelegram(user);
      setLoadingProvider(null);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingProvider(null);
      console.error(t('auth.login_failed'), error);
      setAuthError(describeAuthError(error, t) || error.message);
    }
  };

  const handleEmailLogin = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;

    try {
      setLoadingEmail(true);
      setAuthError(null);
      sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
      await loginWithEmail(email.trim(), password);
      setLoadingEmail(false);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingEmail(false);
      console.error(t('auth.login_failed'), error);
      if (error.code === 'auth/user-not-found') {
        setAuthError(t('auth.email_not_found'));
      } else if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
        setAuthError(t('auth.wrong_password'));
      } else {
        setAuthError(describeAuthError(error, t) || error.message);
      }
    }
  };

  return (
    <div className="auth-form">
      <h2 className="auth-form__title">
        {resolveField(settings?.forumName, lang) || t('auth.login_title')}
      </h2>
      <p className="auth-form__subtitle">
        {settings?.whitelistMode === false
          ? t('auth.login_subtitle_public')
          : settings?.maintenanceMode
            ? t('auth.login_subtitle_maintenance')
            : t('auth.login_subtitle_closed')}
      </p>

      {authError && (
        <div className="ui-notice ui-notice--alert-warning auth-form__error" role="alert">
          {authError}
        </div>
      )}

      <form onSubmit={handleEmailLogin} className="ui-form ui-form--no-gap auth-form__body">
        <div className="ui-form__group ui-form__group--no-gap auth-form__field">
          <label className="ui-form__label" htmlFor="login-email">{t('common.email')}</label>
          <input
            id="login-email"
            className="ui-form__control"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loadingEmail || loadingProvider}
            required
          />
        </div>

        <div className="ui-form__group ui-form__group--no-gap auth-form__field--last">
          <label className="ui-form__label" htmlFor="login-password">{t('auth.password')}</label>
          <input
            id="login-password"
            className="ui-form__control"
            type="password"
            placeholder={t('auth.password_placeholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loadingEmail || loadingProvider}
            required
          />
          {onForgotPassword && (
            <div className="auth-form__forgot-row">
              <button type="button" className="ui-btn ui-btn--link" onClick={onForgotPassword}>
                {t('auth.forgot_password')}
              </button>
            </div>
          )}
        </div>

        <button
          type="submit"
          className="ui-btn ui-btn--primary ui-btn--lg ui-btn--block"
          disabled={loadingEmail || loadingProvider || !email.trim() || !password.trim()}
        >
          {loadingEmail ? <ForumSpinner size="sm" /> : t('auth.sign_in_email')}
        </button>
      </form>

      <ProviderButtons
        providers={authProviders}
        loadingId={loadingProvider}
        onOAuth2={handleProviderLogin}
        onTelegram={handleTelegramLogin}
        disabled={loadingEmail}
        signInLabel={(provider) =>
          provider.id === 'google'
            ? t('auth.sign_in_google')
            : t('auth.sign_in_with_provider', { name: provider.name || provider.id })}
      />
    </div>
  );
};

export default LoginForm;
