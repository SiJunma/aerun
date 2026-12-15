import React, { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { fetchMyAuthState } from '../../api/account-credentials';
import ForumSpinner from '../common/ForumSpinner';

const ForgotPasswordForm = ({ onSuccess, onBackToLogin }) => {
  const { resetPassword } = useAuth();
  const { t } = useI18n();

  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  // Honest mail state (Sprint 3 step 5): when the server's mail stack is
  // off, PocketBase still answers 204 to a reset request while nothing
  // leaves the server — the same trap resend-verification exists to
  // avoid. `mailEnabled` is the server's own statement (the same field
  // SecurityTab branches on), fetched once on mount; null = asking.
  const [mailEnabled, setMailEnabled] = useState(null);

  useEffect(() => {
    let alive = true;
    fetchMyAuthState()
      .then((state) => { if (alive) setMailEnabled(state.mailEnabled); })
      .catch(() => { if (alive) setMailEnabled(null); });
    return () => { alive = false; };
  }, []);

  const handleReset = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;

    try {
      setLoading(true);
      setError('');
      setSuccess('');
      await resetPassword(email.trim());
      setSuccess(t('auth.reset_link_sent'));
      if (onSuccess) setTimeout(onSuccess, 3000);
    } catch (err) {
      console.error(err);
      if (err.code === 'auth/user-not-found') {
        setError(t('auth.user_not_found'));
      } else if (err.code === 'auth/invalid-email') {
        setError(t('auth.invalid_email'));
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="forgot-password">
      <h2 className="forgot-password__title">
        {t('auth.forgot_password_title')}
      </h2>
      <p className="forgot-password__desc">
        {t('auth.forgot_password_desc')}
      </p>

      {error && (
        <div role="alert" className="ui-notice ui-notice--danger forgot-password__notice">
          {error}
        </div>
      )}

      {success && (
        <div role="alert" className="ui-notice ui-notice--success forgot-password__notice">
          {success}
        </div>
      )}

      {mailEnabled === false && (
        <div role="alert" className="ui-notice ui-notice--warning forgot-password__notice">
          {t('auth.mail_disabled')}
        </div>
      )}

      <form onSubmit={handleReset} className="ui-form">
        <div className="ui-form__group forgot-password__group">
          <label htmlFor="forgot-password-email" className="ui-form__label">{t('common.email')}</label>
          <input
            id="forgot-password-email"
            type="email"
            className="ui-form__control"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            disabled={loading || success}
          />
        </div>

        <button
          type="submit"
          className="ui-btn ui-btn--primary ui-btn--lg forgot-password__submit"
          disabled={loading || success || !email.trim() || mailEnabled === false}
        >
          {loading ? <ForumSpinner size="sm" /> : t('auth.send_reset_link')}
        </button>
      </form>

      {onBackToLogin && (
        <div className="forgot-password__back">
          <button type="button" className="ui-btn ui-btn--link forgot-password__back-link" onClick={onBackToLogin}>
            &larr; {t('common.back_to_main')}
          </button>
        </div>
      )}
    </div>
  );
};

export default ForgotPasswordForm;
