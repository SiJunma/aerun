import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CheckCircle2, Mail, ArrowRight } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { confirmEmailChange } from '../api/account-credentials';
import ForumSpinner from '../components/common/ForumSpinner';

const ConfirmEmailChangePage = () => {
  const { token } = useParams();
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();

  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setPageTitle(t('forum.confirm_email_change'));
  }, [setPageTitle, lang, t]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!password) {
      setError(t('forum.enter_password'));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await confirmEmailChange({ token, password });
      setSuccess(true);
    } catch (err) {
      setError(err?.message || t('forum.confirm_email_change_failed'));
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
                {t('profile.auth_email_changed')}
              </h4>
              <p className="confirm-result__text">
                {t('forum.sign_in_with_new_email')}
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
                  <Mail size={28} />
                </div>
                <h4 className="confirm-heading__title">
                  {t('forum.confirm_email_change')}
                </h4>
                <p className="confirm-heading__hint">
                  {t('forum.confirm_email_change_hint')}
                </p>
              </div>

              {error && (
                <div className="ui-notice ui-notice--alert-danger confirm-error" role="alert">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="ui-form ui-form--no-gap confirm-form">
                <div className="ui-form__group ui-form__group--no-gap auth-form__field--last">
                  <label className="ui-form__label" htmlFor="confirm-email-change-password">
                    {t('profile.auth_current_password')}
                  </label>
                  <input
                    id="confirm-email-change-password"
                    className="ui-form__control"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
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
                    <span>{t('forum.confirm_new_email')}</span>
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

export default ConfirmEmailChangePage;
