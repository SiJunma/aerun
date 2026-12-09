import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { describeAuthError } from '../../utils/auth-errors';
import { resolveField } from '../../utils/text';
import { checkNicknameExists } from '../../api/forum';
import { getGlobalSettings } from '../../api/admin';
import { makeStorageKey } from '../../utils/storageScope';
import { isEligibleCarriedTheme } from '../../utils/carriedTheme';
import ForumSpinner from '../common/ForumSpinner';

const RegisterForm = ({ onSuccess }) => {
  const { loginWithGoogle, registerWithEmail, settings } = useAuth();
  const { t, lang } = useI18n();
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [adminMessage, setAdminMessage] = useState('');
  const [adminNickname, setAdminNickname] = useState('');
  const [registrationEnabled, setRegistrationEnabled] = useState(true);
  const [authError, setAuthError] = useState(null);
  
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);

  React.useEffect(() => {
    const error = sessionStorage.getItem(makeStorageKey('auth_error', 'guest'));
    if (error === 'nickname_taken_at_registration') {
      setAuthError(t('auth.error_nickname_taken_at_registration'));
      sessionStorage.removeItem(makeStorageKey('auth_error', 'guest'));
    }
  }, [t]);

  React.useEffect(() => {
    getGlobalSettings(data => {
      if (data) {
        if (data.adminNickname) setAdminNickname(data.adminNickname);
        if (data.registrationEnabled === false) setRegistrationEnabled(false);
      }
    });
  }, []);

  const prepareSession = async () => {
    if (nickname.trim()) {
      setNicknameError('');
      const isTaken = await checkNicknameExists(nickname.trim());
      if (isTaken) {
        setNicknameError(t('auth.error_nickname_taken'));
        return false;
      }
      sessionStorage.setItem(makeStorageKey('pending_nickname', 'guest'), nickname.trim());
    } else {
      sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
    }

    sessionStorage.setItem(makeStorageKey('is_registering', 'guest'), 'true');
    // Snapshot the guest-side theme/language BEFORE the OAuth redirect, so a
    // brand-new Google account can be seeded once on return (same contract as
    // the email path above). Only read here — never written back elsewhere.
    // A carried custom theme is snapshotted only while it is eligible
    // (brief §2): a custom id the forum no longer offers must not seed the
    // fresh account — the default applies instead.
    try {
      const guestTheme = localStorage.getItem(makeStorageKey('guest_theme', 'guest')) || '';
      const guestLang = lang || localStorage.getItem(makeStorageKey('language', 'guest')) || '';
      const themeEligible = guestTheme ? await isEligibleCarriedTheme(guestTheme, settings) : false;
      if (themeEligible) sessionStorage.setItem(makeStorageKey('pending_theme', 'guest'), guestTheme);
      else sessionStorage.removeItem(makeStorageKey('pending_theme', 'guest'));
      if (guestLang) sessionStorage.setItem(makeStorageKey('pending_language', 'guest'), guestLang);
      else sessionStorage.removeItem(makeStorageKey('pending_language', 'guest'));
    } catch {
      // Storage may be unavailable (private mode) — seeding is best-effort,
      // the live fallbacks keep rendering either way.
    }
    if (lang) {
      sessionStorage.setItem(makeStorageKey('language', 'guest'), lang);
      localStorage.setItem(makeStorageKey('language', 'guest'), lang);
      sessionStorage.setItem(makeStorageKey('preferred_language', 'guest'), lang);
      localStorage.setItem(makeStorageKey('preferred_language', 'guest'), lang);
    }
    
    if (adminMessage.trim()) {
      sessionStorage.setItem(makeStorageKey('pending_message', 'guest'), adminMessage.trim());
    } else {
      sessionStorage.removeItem(makeStorageKey('pending_message', 'guest'));
    }
    return true;
  };

  const handleGoogleRegister = async () => {
    try {
      setLoadingGoogle(true);
      setAuthError(null);
      const isOk = await prepareSession();
      if (!isOk) {
        setLoadingGoogle(false);
        return;
      }
      await loginWithGoogle();
      setLoadingGoogle(false);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingGoogle(false);
      console.error(t('auth.login_failed'), error);
      setAuthError(describeAuthError(error, t) || error.message);
    }
  };

  const handleEmailRegister = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;

    if (password.length < 6) {
      setAuthError(t('auth.password_too_weak'));
      return;
    }

    try {
      setLoadingEmail(true);
      setAuthError(null);
      setNicknameError('');

      const isOk = await prepareSession();
      if (!isOk) {
        setLoadingEmail(false);
        return;
      }

      await registerWithEmail(email.trim(), password, nickname.trim(), adminMessage.trim(), {
        // Seed the fresh account with what the forum shows right now, so the
        // first profile save never rewrites theme/language from a default.
        // The theme is the one prepareSession() just vetted into
        // pending_theme — an ineligible carried custom theme never reaches
        // the new account (brief §2).
        theme: sessionStorage.getItem(makeStorageKey('pending_theme', 'guest')) || '',
        language: lang || localStorage.getItem(makeStorageKey('language', 'guest')) || ''
      });
      // Reset before closing: if the exit transition is ever interrupted and the
      // modal remounts, it must not reopen with a stuck spinner.
      setLoadingEmail(false);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingEmail(false);
      console.error(t('auth.login_failed'), error);
      const msg = error?.message || '';
      if (msg.includes('email') || error?.code === 'validation_not_unique') {
        setAuthError(t('auth.email_already_in_use'));
      } else if (msg.includes('nickname')) {
        setNicknameError(msg);
      } else {
        setAuthError(msg || 'Registration failed');
      }
    }
  };

  const adminMessageLabel = adminNickname
    ? t('auth.admin_message_to').replace('{name}', adminNickname)
    : t('auth.admin_message');

  if (!registrationEnabled) {
    return (
      <div className="auth-form">
        <h2 className="ui-state-page__title ui-state-page__title--danger">{t('auth.registration_disabled_title')}</h2>
        <p className="ui-state-page__text">{t('auth.registration_disabled_message')}</p>
      </div>
    );
  }

  const forumName = resolveField(settings?.forumName, lang) || 'Aerun Forum';

  return (
    <div className="auth-form">
      <h2 className="auth-form__title">
        {resolveField(settings?.forumName, lang) || t('auth.register_title')}
      </h2>
      <p className="auth-form__subtitle">{t('auth.register_subtitle', { name: forumName })}</p>

      {authError && (
        <div className="ui-notice ui-notice--alert-danger auth-form__error" role="alert">
          {authError}
        </div>
      )}

      <form onSubmit={handleEmailRegister} className="ui-form ui-form--no-gap auth-form__body">
        <div className="ui-form__group ui-form__group--no-gap auth-form__field">
          <label className="ui-form__label" htmlFor="register-email">{t('common.email')} *</label>
          <input
            id="register-email"
            className="ui-form__control"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={loadingEmail || loadingGoogle}
            required
          />
        </div>

        <div className="ui-form__group ui-form__group--no-gap auth-form__field">
          <label className="ui-form__label" htmlFor="register-password">{t('auth.password')} *</label>
          <input
            id="register-password"
            className="ui-form__control"
            type="password"
            placeholder={t('auth.password_placeholder')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={loadingEmail || loadingGoogle}
            required
          />
        </div>

        <div className="ui-form__group ui-form__group--no-gap auth-form__field auth-form__field--spaced">
          <label className="ui-form__label" htmlFor="register-nickname">{t('auth.optional_nickname')}</label>
          <input
            id="register-nickname"
            className={`ui-form__control ${nicknameError ? 'ui-form__control--invalid' : ''}`}
            type="text"
            placeholder={t('auth.optional_nickname_placeholder')}
            value={nickname}
            onChange={(e) => {
              setNickname(e.target.value);
              setNicknameError('');
            }}
            maxLength={30}
            aria-invalid={!!nicknameError}
            disabled={loadingEmail || loadingGoogle}
          />
          {nicknameError ? (
            <span className="ui-form__error">
              {nicknameError}
            </span>
          ) : (
            <span className="ui-form__hint">
              {t('auth.optional_nickname_help')}
            </span>
          )}
        </div>

        <div className="ui-form__group ui-form__group--no-gap auth-form__field--last">
          <label className="ui-form__label" htmlFor="register-admin-message">{adminMessageLabel}</label>
          <textarea
            id="register-admin-message"
            className="ui-form__textarea"
            rows={2}
            placeholder={t('auth.admin_message_placeholder')}
            value={adminMessage}
            onChange={(e) => setAdminMessage(e.target.value)}
            maxLength={500}
            disabled={loadingEmail || loadingGoogle}
          />
          <span className="ui-form__hint">
            {t('auth.admin_message_help')}
          </span>
        </div>

        <button
          type="submit"
          className="ui-btn ui-btn--primary ui-btn--lg ui-btn--block"
          disabled={loadingEmail || loadingGoogle || !email.trim() || !password.trim()}
        >
          {loadingEmail ? <ForumSpinner size="sm" /> : t('auth.sign_up_email')}
        </button>
      </form>

      <div className="auth-form__divider">
        <div className="auth-form__divider-line"></div>
        <div className="auth-form__divider-text">{t('auth.or_continue_with')}</div>
        <div className="auth-form__divider-line"></div>
      </div>

      <button
        type="button"
        className="ui-btn ui-btn--outline-secondary ui-btn--lg ui-btn--block auth-form__google"
        onClick={handleGoogleRegister}
        disabled={loadingEmail || loadingGoogle}
      >
        {loadingGoogle ? (
          <ForumSpinner size="sm" />
        ) : (
          <>
            <img
              className="auth-form__google-icon"
              src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg"
              alt="Google"
            />
            <span>{t('auth.sign_up_google')}</span>
          </>
        )}
      </button>
    </div>
  );
};

export default RegisterForm;
