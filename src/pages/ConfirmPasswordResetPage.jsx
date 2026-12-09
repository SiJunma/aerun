import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CheckCircle2, Lock, ArrowRight } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { confirmPasswordReset } from '../api/account-credentials';
import ForumSpinner from '../components/common/ForumSpinner';

const ConfirmPasswordResetPage = () => {
  const { token } = useParams();
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();

  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setPageTitle(t('forum.reset_password'));
  }, [setPageTitle, lang, t]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!password || !passwordConfirm) {
      setError(t('forum.fill_both_fields'));
      return;
    }
    if (password !== passwordConfirm) {
      setError(t('forum.passwords_not_match'));
      return;
    }
    if (password.length < 8) {
      setError(t('forum.password_min_length'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await confirmPasswordReset({ token, password, passwordConfirm });
      setSuccess(true);
    } catch (err) {
      setError(err?.message || t('forum.reset_failed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ui-state-page ui-state-page--container">
      <div className="ui-card ui-state-page__card">
        <div className="ui-card__body ui-state-page__body">
          <div className="confirm-brand">
            <Link to="/" className="confirm-brand__link">
              Aerun
            </Link>
          </div>

          {success ? (
            <div className="confirm-result">
              <div className="confirm-result__icon confirm-result__icon--success">
                <CheckCircle2 size={54} />
              </div>
              <h4 className="confirm-result__title">
                {t('forum.password_reset_success')}
              </h4>
              <p className="confirm-result__text">
                {t('forum.sign_in_now')}
              </p>
              <Link to="/login" className="ui-btn ui-btn--primary ui-btn--block">
                <span>{t('forum.sign_in')}</span>
                <ArrowRight size={18} />
              </Link>
            </div>
          ) : (
            <>
              <div className="confirm-heading">
                <div className="confirm-icon-circle">
                  <Lock size={28} />
                </div>
                <h4 className="confirm-heading__title">
                  {t('forum.set_new_password')}
                </h4>
                <p className="confirm-heading__hint">
                  {t('forum.password_at_least_8')}
                </p>
              </div>

              {error && (
                <div className="ui-notice ui-notice--alert-danger confirm-error" role="alert">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="ui-form ui-form--no-gap confirm-form">
                <div className="ui-form__group ui-form__group--no-gap auth-form__field">
                  <label className="ui-form__label" htmlFor="reset-password">
                    {t('forum.new_password')}
                  </label>
                  <input
                    id="reset-password"
                    className="ui-form__control"
                    type="password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    disabled={submitting}
                  />
                </div>

                <div className="ui-form__group ui-form__group--no-gap auth-form__field--last">
                  <label className="ui-form__label" htmlFor="reset-password-confirm">
                    {t('forum.confirm_password')}
                  </label>
                  <input
                    id="reset-password-confirm"
                    className="ui-form__control"
                    type="password"
                    placeholder="••••••••"
                    value={passwordConfirm}
                    onChange={(e) => setPasswordConfirm(e.target.value)}
                    required
                    disabled={submitting}
                  />
                </div>

                <button
                  type="submit"
                  className="ui-btn ui-btn--primary ui-btn--block"
                  disabled={submitting}
                >
                  {submitting ? (
                    <>
                      <ForumSpinner size="sm" />
                      <span>{t('forum.saving')}</span>
                    </>
                  ) : (
                    <span>{t('forum.save_password')}</span>
                  )}
                </button>
              </form>

              <div className="confirm-back">
                <Link to="/login" className="confirm-back__link">
                  {t('forum.back_to_login')}
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default ConfirmPasswordResetPage;

