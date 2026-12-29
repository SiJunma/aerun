import React, { useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { describeAuthError } from '../../utils/auth-errors';
import { resolveField } from '../../utils/text';
import { checkNicknameExists } from '../../api/forum';
import { makeStorageKey } from '../../utils/storageScope';
import { isEligibleCarriedTheme } from '../../utils/carriedTheme';
import { resolveGatePageConfig } from '../../utils/gatePages';
import ForumSpinner from '../common/ForumSpinner';
import TermsConsent from './TermsConsent';
import ProviderButtons from './ProviderButtons';

/**
 * RegisterForm — the ONE two-step registration machine (Sprint 5).
 * Step 1 collects identity; step 2 authenticates. Returning to step 1
 * preserves nickname, admin message and terms consent. The same form is
 * used by RegisterPage and AuthModal inside the shared GateFormShell.
 * Provider buttons come from the /gate catalog (Sprint 7): OAuth2 via
 * loginWithProvider, Telegram via its widget + loginWithTelegram.
 */
const RegisterForm = ({ onSuccess, registerAs = 'page' }) => {
  const { loginWithProvider, loginWithTelegram, registerWithEmail, settings, gate } = useAuth();
  const { t, lang } = useI18n();

  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [nicknameError, setNicknameError] = useState('');
  const [adminMessage, setAdminMessage] = useState('');
  const [authError, setAuthError] = useState(null);
  const [checkingNickname, setCheckingNickname] = useState(false);
  const [loadingEmail, setLoadingEmail] = useState(false);
  const [loadingProvider, setLoadingProvider] = useState(null);
  const [termsChecked, setTermsChecked] = useState(false);

  const gatePages = gate?.gatePages || settings?.gatePages || {};
  const registerCfg = resolveGatePageConfig(gatePages, 'register');
  const hasTerms = Boolean(registerCfg.termsHtml || registerCfg.termsUrl);
  const termsAccepted = !hasTerms || termsChecked === true;
  const authProviders = Array.isArray(gate?.authProviders) ? gate.authProviders : [];
  const showProviders = registerCfg.showProviders !== false && authProviders.length > 0;

  React.useEffect(() => {
    const error = sessionStorage.getItem(makeStorageKey('auth_error', 'guest'));
    if (error === 'nickname_taken_at_registration') {
      setStep(1);
      setNicknameError(t('auth.error_nickname_taken_at_registration'));
      sessionStorage.removeItem(makeStorageKey('auth_error', 'guest'));
    }
  }, [t]);

  // registrationEnabled + adminNickname used to come from a getGlobalSettings
  // fetch (/settings snapshot) on mount. Behind the wall that snapshot is
  // refused (403 gate_closed) — the form must not ask at all. The effective
  // registrationEnabled already rides the /gate bootstrap; adminNickname
  // does not, so behind the wall the label stays the generic one and the
  // full snapshot (when admitted) fills it via settings.
  const registrationEnabled = gate?.registrationEnabled ?? settings?.registrationEnabled ?? true;
  const adminNickname = settings?.adminNickname || '';

  const persistIdentitySession = async () => {
    sessionStorage.setItem(makeStorageKey('is_registering', 'guest'), 'true');
    if (nickname.trim()) {
      sessionStorage.setItem(makeStorageKey('pending_nickname', 'guest'), nickname.trim());
    } else {
      sessionStorage.removeItem(makeStorageKey('pending_nickname', 'guest'));
    }
    if (adminMessage.trim()) {
      sessionStorage.setItem(makeStorageKey('pending_message', 'guest'), adminMessage.trim());
    } else {
      sessionStorage.removeItem(makeStorageKey('pending_message', 'guest'));
    }
    try {
      const guestTheme = localStorage.getItem(makeStorageKey('guest_theme', 'guest')) || '';
      const guestLang = lang || localStorage.getItem(makeStorageKey('language', 'guest')) || '';
      const themeEligible = guestTheme ? await isEligibleCarriedTheme(guestTheme, settings) : false;
      if (themeEligible) sessionStorage.setItem(makeStorageKey('pending_theme', 'guest'), guestTheme);
      else sessionStorage.removeItem(makeStorageKey('pending_theme', 'guest'));
      if (guestLang) sessionStorage.setItem(makeStorageKey('pending_language', 'guest'), guestLang);
      else sessionStorage.removeItem(makeStorageKey('pending_language', 'guest'));
    } catch {
      // Storage unavailable — seeding is best-effort.
    }
    if (lang) {
      sessionStorage.setItem(makeStorageKey('language', 'guest'), lang);
      localStorage.setItem(makeStorageKey('language', 'guest'), lang);
      sessionStorage.setItem(makeStorageKey('preferred_language', 'guest'), lang);
      localStorage.setItem(makeStorageKey('preferred_language', 'guest'), lang);
    }
  };

  const prepareSession = async () => {
    if (nickname.trim()) {
      setNicknameError('');
      const isTaken = await checkNicknameExists(nickname.trim());
      if (isTaken) {
        setStep(1);
        setNicknameError(t('auth.error_nickname_taken'));
        return false;
      }
    }
    await persistIdentitySession();
    return true;
  };

  const handleNextStep = async (event) => {
    event.preventDefault();
    if (checkingNickname || loadingEmail || loadingProvider) return;
    setAuthError(null);
    setNicknameError('');
    if (hasTerms && !termsAccepted) return;
    if (!nickname.trim()) {
      setStep(2);
      return;
    }
    setCheckingNickname(true);
    try {
      const isTaken = await checkNicknameExists(nickname.trim());
      if (isTaken) {
        setNicknameError(t('auth.error_nickname_taken'));
        return;
      }
      setStep(2);
    } catch (error) {
      console.error(t('auth.login_failed'), error);
      setAuthError(describeAuthError(error, t) || error.message);
    } finally {
      setCheckingNickname(false);
    }
  };

  const handleProviderRegister = async (provider) => {
    try {
      setLoadingProvider(provider.id);
      setAuthError(null);
      const isOk = await prepareSession();
      if (!isOk) {
        setLoadingProvider(null);
        return;
      }
      await loginWithProvider(provider.id);
      setLoadingProvider(null);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingProvider(null);
      console.error(t('auth.login_failed'), error);
      setAuthError(describeAuthError(error, t) || error.message);
    }
  };

  const handleTelegramRegister = async (provider, user) => {
    try {
      setLoadingProvider(provider.id);
      setAuthError(null);
      // The widget answered before we could prepare the session — persist
      // the step-1 identity now so finalize can apply it after sign-in.
      const isOk = await prepareSession();
      if (!isOk) {
        setLoadingProvider(null);
        return;
      }
      await loginWithTelegram(user);
      setLoadingProvider(null);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingProvider(null);
      console.error(t('auth.login_failed'), error);
      setAuthError(describeAuthError(error, t) || error.message);
    }
  };

  const returnToStepOneWithNicknameError = (message) => {
    setStep(1);
    setNicknameError(message || t('auth.error_nickname_taken'));
  };

  const handleEmailRegister = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;
    if (password.length < 8) {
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
        theme: sessionStorage.getItem(makeStorageKey('pending_theme', 'guest')) || '',
        language: lang || localStorage.getItem(makeStorageKey('language', 'guest')) || ''
      });
      setLoadingEmail(false);
      if (onSuccess) onSuccess();
    } catch (error) {
      setLoadingEmail(false);
      console.error(t('auth.login_failed'), error);
      const msg = error?.message || '';
      const lowered = msg.toLowerCase();
      if (lowered.includes('nickname is already taken') || lowered.includes('this nickname is already taken')) {
        returnToStepOneWithNicknameError(t('auth.error_nickname_taken_at_registration'));
      } else if (lowered.includes('password must be at least')) {
        setAuthError(t('auth.password_too_weak'));
      } else if (msg.includes('email') || error?.code === 'validation_not_unique') {
        setAuthError(t('auth.email_already_in_use'));
      } else if (msg.includes('nickname')) {
        returnToStepOneWithNicknameError(msg.includes('already taken')
          ? t('auth.error_nickname_taken_at_registration')
          : msg);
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
  const busy = loadingEmail || loadingProvider || checkingNickname;

  return (
    <div className={`auth-form auth-form--register register-form--${registerAs}`}>
      <h2 className="auth-form__title">
        {resolveField(settings?.forumName, lang) || t('auth.register_title')}
      </h2>
      <p className="auth-form__subtitle">{t('auth.register_subtitle', { name: forumName })}</p>

      {authError && (
        <div className="ui-notice ui-notice--alert-danger auth-form__error" role="alert">
          {authError}
        </div>
      )}

      {step === 1 ? (
        <form onSubmit={handleNextStep} className="ui-form ui-form--no-gap auth-form__body">
          <div className="ui-form__group ui-form__group--no-gap auth-form__field">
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
              disabled={busy}
            />
            {nicknameError ? (
              <span className="ui-form__error">{nicknameError}</span>
            ) : (
              <span className="ui-form__hint">{t('auth.optional_nickname_help')}</span>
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
              disabled={busy}
            />
            <span className="ui-form__hint">{t('auth.admin_message_help')}</span>
          </div>

          {hasTerms && (
            <TermsConsent
              termsHtml={registerCfg.termsHtml || ''}
              termsUrl={registerCfg.termsUrl || ''}
              checked={termsChecked}
              onConsentChange={setTermsChecked}
            />
          )}

          <p className="auth-form__hint register-form__next-hint">{t('auth.registration_step2_hint')}</p>

          <button
            type="submit"
            className="ui-btn ui-btn--primary ui-btn--lg ui-btn--block"
            disabled={busy || !termsAccepted}
          >
            {checkingNickname ? <ForumSpinner size="sm" /> : t('auth.registration_next')}
          </button>
        </form>
      ) : (
        <>
          <div className="register-form__summary" role="status">
            <span>{nickname.trim()
              ? t('auth.registration_as', { name: nickname.trim() })
              : t('auth.registration_as_random')}</span>
            <button
              type="button"
              className="ui-btn ui-btn--link register-form__edit"
              onClick={() => setStep(1)}
              disabled={busy}
            >
              {t('common.edit')}
            </button>
          </div>

          <form onSubmit={handleEmailRegister} className="ui-form ui-form--no-gap auth-form__body">
            <div className="ui-form__group ui-form__group--no-gap auth-form__field">
              <label className="ui-form__label" htmlFor="register-email">{t('common.email')} *</label>
              <input
                id="register-email"
                className="ui-form__control"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={loadingEmail || loadingProvider}
                required
              />
            </div>

            <div className="ui-form__group ui-form__group--no-gap auth-form__field--last">
              <label className="ui-form__label" htmlFor="register-password">{t('auth.password')} *</label>
              <input
                id="register-password"
                className="ui-form__control"
                type="password"
                placeholder={t('auth.password_placeholder')}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loadingEmail || loadingProvider}
                required
              />
            </div>

            <button
              type="submit"
              className="ui-btn ui-btn--primary ui-btn--lg ui-btn--block"
              disabled={loadingEmail || loadingProvider || !email.trim() || !password.trim() || !termsAccepted}
            >
              {loadingEmail ? <ForumSpinner size="sm" /> : t('auth.sign_up_email')}
            </button>
          </form>

          {showProviders && (
            <ProviderButtons
              providers={authProviders}
              loadingId={loadingProvider}
              onOAuth2={handleProviderRegister}
              onTelegram={handleTelegramRegister}
              disabled={loadingEmail || !termsAccepted}
              dividerLabel={t('auth.or_register_with')}
              signInLabel={(provider) =>
                t('auth.sign_up_with_provider', { name: provider.name || provider.id })}
            />
          )}
        </>
      )}
    </div>
  );
};

export default RegisterForm;
