import React, { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, ArrowRight } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { confirmEmailVerification } from '../api/account-credentials';
import ForumSpinner from '../components/common/ForumSpinner';

const ConfirmVerificationPage = () => {
  const { token } = useParams();
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();

  const [loading, setLoading] = useState(Boolean(token));
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(() => (token ? null : t('forum.missing_token')));

  useEffect(() => {
    setPageTitle(t('forum.email_verification'));
  }, [setPageTitle, lang, t]);

  useEffect(() => {
    if (!token) return;
    let alive = true;

    confirmEmailVerification(token)
      .then(() => {
        if (!alive) return;
        setSuccess(true);
        setError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setSuccess(false);
        setError(err?.message || t('forum.invalid_link'));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [token, t]);

  return (
    <div className="ui-state-page ui-state-page--container">
      <div className="ui-card ui-state-page__card ui-state-page__card--lg">
        <div className="ui-card__body ui-state-page__body">
          <div className="confirm-brand">
            <Link to="/" className="confirm-brand__link">
              Aerun
            </Link>
          </div>

          {loading && (
            <div className="confirm-spinner">
              <ForumSpinner className="forum-spinner--gap-bottom" />
              <p className="confirm-spinner__text">
                {t('forum.verifying_email')}
              </p>
            </div>
          )}

          {!loading && success && (
            <div className="confirm-result">
              <div className="confirm-result__icon confirm-result__icon--success">
                <CheckCircle2 size={54} />
              </div>
              <h4 className="confirm-result__title">
                {t('forum.email_verified_success')}
              </h4>
              <p className="confirm-result__text">
                {t('forum.email_verified_message')}
              </p>
              <Link to="/login" className="ui-btn ui-btn--primary ui-btn--block">
                <span>{t('forum.sign_in')}</span>
                <ArrowRight size={18} />
              </Link>
            </div>
          )}

          {!loading && error && (
            <div className="confirm-result">
              <div className="confirm-result__icon confirm-result__icon--danger">
                <AlertTriangle size={54} />
              </div>
              <h4 className="confirm-result__title">
                {t('forum.verification_failed')}
              </h4>
              <div className="ui-notice ui-notice--alert-danger confirm-error" role="alert">
                {error}
              </div>
              <div className="confirm-actions">
                <Link to="/login" className="ui-btn ui-btn--primary ui-btn--block">
                  {t('forum.go_to_sign_in')}
                </Link>
                <Link to="/" className="ui-btn ui-btn--outline-secondary ui-btn--block">
                  {t('forum.back_to_home')}
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ConfirmVerificationPage;

