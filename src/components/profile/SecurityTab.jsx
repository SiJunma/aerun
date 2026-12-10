import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { pb } from '../../api/pocketbase';
import {
  fetchMyAuthState,
  changeMyPassword,
  changeMyEmail,
  unlinkProvider,
  linkTelegram,
  requestMyPasswordReset,
} from '../../api/account-credentials';
import { TelegramWidget } from '../auth/ProviderButtons';
import { Key, Mail } from 'lucide-react';
import ForumSpinner from '../common/ForumSpinner';
import { describeAuthError } from '../../utils/auth-errors';

/**
 * SecurityTab manages the caller's sign-in methods (Google OAuth, password, email).
 */
const SecurityTab = () => {
  const { user, checkVerificationStatus } = useAuth();
  const { t } = useI18n();
  const { showToast } = useToast();

  const [auth, setAuth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  // Which provider's link widget/flow is currently open (null = none). One
  // at a time: expanding a second row collapses the first.
  const [linkingId, setLinkingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const state = await fetchMyAuthState();
      setAuth(state);
      setEmailInput((prev) => (prev ? prev : state.email));
    } catch (err) {
      console.error('[SecurityTab] auth state', err);
      setError(err?.message || 'Failed to load your sign-in methods');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    load();
  }, [user, load]);

  if (!user) return null;

  // `successKey` may be a function of the action's result, so a toast can
  // depend on what the server did — the email change reports a sent letter
  // with one key and an applied address with another. The result is returned
  // on success (false on failure) so callers can read server-reported state.
  const run = async (key, action, successKey) => {
    setBusy(key);
    setError(null);
    try {
      const result = await action();
      const resolvedKey = typeof successKey === 'function' ? successKey(result) : successKey;
      showToast(t(resolvedKey), 'success');
      await load();
      // Void actions keep the old boolean contract; an action that returns a
      // payload hands it to the caller instead.
      return result === undefined ? true : result;
    } catch (err) {
      console.error('[SecurityTab]', key, err);
      setError(err?.message || 'Request failed');
      return false;
    } finally {
      setBusy(null);
    }
  };

  // Link/unlink are per-provider (Sprint 7). Linking an OAuth2 provider
  // runs PocketBase's authWithOAuth2 WHILE SIGNED IN: the SDK sends the
  // current session token, and PocketBase falls back to the caller's own
  // record and writes the ExternalAuth row for the identity just verified
  // (see oauth_link_guard.go server-side). If that identity already belongs
  // to a different account the server refuses (403) instead of signing this
  // session in as them — the id check below is the belt to that brace.
  // Telegram has no PocketBase provider, so it links through its widget to
  // POST /me/auth/telegram instead.
  const handleLinkProvider = (providerId) =>
    run(`link-${providerId}`, async () => {
      const previousToken = pb.authStore.token;
      const previousRecord = pb.authStore.record;
      let authData;
      try {
        authData = await pb.collection('users').authWithOAuth2({ provider: providerId });
      } catch (err) {
        // The guard's refusal (and any failed flow) must not leave a
        // half-switched auth store behind.
        pb.authStore.save(previousToken, previousRecord);
        throw err;
      }
      if (authData?.record?.id !== user?.uid && authData?.record?.id !== user?.id) {
        pb.authStore.save(previousToken, previousRecord);
        throw new Error(t('profile.auth_wrong_provider_account'));
      }
      setLinkingId(null);
    }, 'profile.auth_provider_linked');

  const handleLinkTelegram = (widgetData) =>
    run('link-telegram', async () => {
      try {
        await linkTelegram(widgetData);
      } catch (err) {
        // A Telegram id bound to another member is a 409 with a stable
        // server message; show the translated sentence, not the raw text.
        if (err?.status === 409 || /already linked to a different/.test(err?.message || '')) {
          throw new Error(t('profile.auth_telegram_taken'));
        }
        throw err;
      }
      setLinkingId(null);
    }, 'profile.auth_provider_linked');

  const handleUnlinkProvider = (providerId) =>
    run(`unlink-${providerId}`, () => unlinkProvider(providerId, currentPassword), 'profile.auth_provider_unlinked')
      .then((ok) => { if (ok) setCurrentPassword(''); });

  const handleChangePassword = (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError(t('profile.error_password_mismatch') || 'Passwords do not match');
      return;
    }
    run('password', () => changeMyPassword({
      currentPassword,
      newPassword,
    }), 'auth_password_changed').then((ok) => {
      if (ok) {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    });
  };

  const handleChangeEmail = (e) => {
    e.preventDefault();
    run('email', async () => {
      try {
        return await changeMyEmail({
          email: emailInput,
          currentPassword,
        });
      } catch (err) {
        // A taken address comes back as 409; the shared auth-error mapper
        // turns it into the translated "already registered" text instead of
        // the raw server message (RegisterForm uses the same fallback).
        throw new Error(describeAuthError(err, t) || err?.message || 'Request failed');
      }
    }, (res) => (res?.email_change_pending ? 'auth_email_change_sent' : 'auth_email_changed'))
      .then((res) => {
        if (!res) return;
        if (res.email_change_pending) {
          // Refresh the auth record so the site-wide banner picks up the
          // pending address right away, not on the next reload.
          checkVerificationStatus().catch(() => {});
        }
        setCurrentPassword('');
      });
  };

  if (loading && !auth) {
    return (
      <section className="ui-card profile-card">
        <div className="ui-card__body">
          <ForumSpinner variant="block" labelKey="common.loading" />
        </div>
      </section>
    );
  }

  const passwordMismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">{t('profile.auth_providers')}</h2>
      </header>
      <div className="ui-card__body">
        {error && (
          <div className="ui-notice ui-notice--danger" role="alert">
            {error}
          </div>
        )}

        <div className="profile-security-providers">
          {(auth?.providers || []).map((provider) => {
            const isTelegram = provider.kind === 'telegram';
            // The server's own verdict decides whether a Link action exists
            // (enabled AND configured). Fall back to `enabled` for payloads
            // from an older server that predates can_link.
            const canLink = provider.can_link !== undefined ? provider.can_link : provider.enabled;
            const linkBusy = busy === `link-${provider.provider}`;
            const unlinkBusy = busy === `unlink-${provider.provider}`;
            const linkOpen = linkingId === provider.provider;
            return (
            <div className="profile-security-provider-row" key={provider.provider}>
              <div className="profile-security-provider-info">
                <div className="profile-security-icon-circle">
                  <Key size={18} aria-hidden="true" />
                </div>
                <div>
                  <div className="profile-security-provider-name">
                    {provider.provider === 'google'
                      ? t('profile.auth_provider_google')
                      : provider.name || provider.provider}
                  </div>
                  <div className="ui-muted">
                    {provider.linked
                      ? t('profile.auth_linked')
                      : canLink
                        ? t('profile.auth_not_linked')
                        : t('profile.auth_provider_unavailable')}
                  </div>
                </div>
              </div>
              <div className="ui-actions">
                {provider.linked ? (
                  <>
                    <span className="profile-badge profile-badge--success">{t('profile.auth_linked')}</span>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--danger ui-btn--sm"
                      onClick={() => handleUnlinkProvider(provider.provider)}
                      disabled={unlinkBusy || !provider.can_unlink}
                      title={!provider.can_unlink ? t('profile.auth_only_method') : undefined}
                    >
                      {unlinkBusy ? <ForumSpinner size="sm" /> : t('profile.auth_unlink_provider', { name: provider.name || provider.provider })}
                    </button>
                  </>
                ) : canLink ? (
                  isTelegram ? (
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => setLinkingId(linkOpen ? null : provider.provider)}
                      disabled={linkBusy}
                      aria-expanded={linkOpen}
                    >
                      {linkBusy ? <ForumSpinner size="sm" /> : t('profile.auth_add_provider', { name: provider.name || provider.provider })}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => handleLinkProvider(provider.provider)}
                      disabled={linkBusy}
                    >
                      {linkBusy ? <ForumSpinner size="sm" /> : t('profile.auth_add_provider', { name: provider.name || provider.provider })}
                    </button>
                  )
                ) : (
                  <span className="profile-badge profile-badge--muted">{t('profile.auth_not_linked')}</span>
                )}
              </div>
              {isTelegram && linkOpen && !provider.linked && canLink && (
                <div className="profile-security-telegram-link">
                  <p className="ui-form__hint">{t('profile.auth_link_telegram_hint')}</p>
                  <TelegramWidget
                    botUsername={provider.bot_username}
                    onAuth={handleLinkTelegram}
                    disabled={linkBusy}
                  />
                </div>
              )}
            </div>
            );
          })}

          <div className="profile-security-provider-row">
            <div className="profile-security-provider-info">
              <div className="profile-security-icon-circle">
                <Key size={18} aria-hidden="true" />
              </div>
              <div>
                <div className="profile-security-provider-name">{t('profile.auth_provider_password')}</div>
                <div className="ui-muted">
                  {auth?.hasPassword ? t('profile.auth_linked') : t('profile.auth_not_linked')}
                </div>
              </div>
            </div>
            <div>
              {auth?.hasPassword ? (
                <span className="profile-badge profile-badge--success">{t('profile.auth_linked')}</span>
              ) : (
                <span className="profile-badge profile-badge--muted">{t('profile.auth_not_linked')}</span>
              )}
            </div>
          </div>
        </div>

        {(auth?.providers || []).some((p) => p.linked && !p.can_unlink) && (
          <div className="ui-notice ui-notice--warning profile-security-notice">
            {t('profile.auth_only_method')}
          </div>
        )}

        <div className="profile-security-panel">
          <div className="profile-section-heading">
            <Key size={16} aria-hidden="true" />
            <span>{auth?.hasPassword ? t('profile.auth_change_password') : t('profile.auth_add_password')}</span>
          </div>
          <p className="ui-form__hint">{t('profile.auth_password_set_desc')}</p>
          <form className="ui-form" onSubmit={handleChangePassword}>
            {auth?.hasPassword && (
              <div className="ui-form__group">
                <label htmlFor="sec-current-password" className="ui-form__label">
                  {t('profile.auth_current_password')}
                </label>
                <input
                  id="sec-current-password"
                  type="password"
                  autoComplete="current-password"
                  className="ui-form__control"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={busy === 'password'}
                />
              </div>
            )}
            <div className="ui-form__group">
              <label htmlFor="sec-new-password" className="ui-form__label">
                {t('profile.auth_new_password')}
              </label>
              <input
                id="sec-new-password"
                type="password"
                autoComplete="new-password"
                className="ui-form__control"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={busy === 'password'}
              />
              <span className="ui-form__hint">
                {t('profile.auth_password_hint', { size: auth?.minPasswordLength || 8 })}
              </span>
            </div>
            <div className="ui-form__group">
              <label htmlFor="sec-confirm-password" className="ui-form__label">
                {t('profile.auth_confirm_password')}
              </label>
              <input
                id="sec-confirm-password"
                type="password"
                autoComplete="new-password"
                className={`ui-form__control ${passwordMismatch ? 'ui-form__control--invalid' : ''}`}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={busy === 'password'}
              />
            </div>
            <div className="ui-actions">
              <button
                type="submit"
                className="ui-btn ui-btn--primary"
                disabled={busy === 'password' || !newPassword || newPassword !== confirmPassword}
              >
                {busy === 'password' ? <ForumSpinner size="sm" /> : t('common.save')}
              </button>
            </div>
          </form>

          {auth?.hasPassword && (
            <div className="profile-security-forgot">
              <button
                type="button"
                className="ui-btn ui-btn--ghost ui-btn--sm"
                onClick={() => setForgotOpen((v) => !v)}
              >
                {t('profile.auth_forgot_password')}
              </button>

              {forgotOpen && !auth?.mailEnabled && (
                <div className="ui-notice ui-notice--warning profile-security-forgot__box">
                  {t('profile.auth_reset_mail_disabled')}
                </div>
              )}

              {forgotOpen && auth?.mailEnabled && (
                <div className="ui-notice profile-security-forgot__box">
                  <div>{t('profile.auth_reset_mail_hint')}</div>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    disabled={busy === 'reset-mail'}
                    onClick={() =>
                      run(
                        'reset-mail',
                        () => requestMyPasswordReset(auth.email),
                        'profile.auth_reset_sent'
                      )
                    }
                  >
                    {busy === 'reset-mail' ? <ForumSpinner size="sm" /> : t('auth.send_reset_link')}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="profile-security-panel">
          <div className="profile-section-heading">
            <Mail size={16} aria-hidden="true" />
            <span>{t('profile.auth_change_email')}</span>
          </div>
          <p className="ui-form__hint">
            {auth?.mailEnabled
              ? t('profile.auth_email_change_desc')
              : t('profile.auth_email_change_mail_disabled')}
          </p>
          {auth?.pendingEmail && (
            <div className="ui-notice profile-security-notice" role="status">
              {t('profile.auth_email_change_pending', { email: auth.pendingEmail })}
            </div>
          )}
          {auth?.mailEnabled && !auth?.hasPassword && (
            <div className="ui-notice ui-notice--warning profile-security-notice" role="status">
              {t('profile.auth_email_needs_password')}
            </div>
          )}
          <form className="ui-form" onSubmit={handleChangeEmail}>
            <div className="ui-form__group">
              <label htmlFor="sec-email-input" className="ui-form__label">
                {t('profile.auth_email')}
              </label>
              <input
                id="sec-email-input"
                type="email"
                className="ui-form__control"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                disabled={busy === 'email' || !auth?.mailEnabled}
              />
            </div>
            {auth?.hasPassword && (
              <div className="ui-form__group">
                <label htmlFor="sec-email-password" className="ui-form__label">
                  {t('profile.auth_current_password')}
                </label>
                <input
                  id="sec-email-password"
                  type="password"
                  autoComplete="current-password"
                  className="ui-form__control"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={busy === 'email' || !auth?.mailEnabled}
                />
              </div>
            )}
            <div className="ui-actions">
              <button
                type="submit"
                className="ui-btn ui-btn--primary"
                disabled={busy === 'email' || !emailInput || emailInput === auth?.email || !auth?.mailEnabled || (auth?.mailEnabled && !auth?.hasPassword)}
              >
                {busy === 'email' ? <ForumSpinner size="sm" /> : t('common.save')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
};

export default SecurityTab;
