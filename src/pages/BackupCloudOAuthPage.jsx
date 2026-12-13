import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CheckCircle2, AlertTriangle, ArrowRight, CloudUpload } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import GateFormShell from '../components/layout/GateFormShell';
import ForumSpinner from '../components/common/ForumSpinner';
import { exchangeCloudOAuth } from '../api/backups';

// OAuth landing page for offsite backup destinations (phase 6 fix
// P0-2). The provider redirects the BROWSER here with ?code&state —
// a redirect cannot carry an Authorization header, which is why the
// token swap itself lives behind the authenticated exchange endpoint
// and this page only forwards what it received. Route /auth/* is
// deliberately NOT behind ProtectedRoute (a redirect there would eat
// the code); the exchange endpoint enforces root-only server-side.

const BackupCloudOAuthPage = () => {
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const code = params.get('code') || '';
  const rawState = params.get('state') || '';
  // The server packs "<provider>.<hex>.<expiry>" into the state it
  // issued, so the provider is recovered from the state itself —
  // providers do not forward custom redirect parameters.
  const stateParts = rawState.split('.');
  const providerFromState = stateParts.length === 3 ? stateParts[0] : '';
  const state = stateParts.length === 3 ? stateParts[1] : rawState;
  const providerFromQuery = providerFromState || params.get('provider') || '';

  const [loading, setLoading] = useState(Boolean(code && state));
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState(() =>
    code && state ? null : t('admin.backups.cloud_oauth_missing_params')
  );

  useEffect(() => {
    setPageTitle(t('admin.backups.cloud_oauth_page_title'));
  }, [setPageTitle, lang, t]);

  // The exchange is single-use (code + state are consumed server-side);
  // guard against a double effect invocation sending it twice.
  const exchangeStartedRef = useRef(false);

  useEffect(() => {
    if (!code || !state || exchangeStartedRef.current) return undefined;
    exchangeStartedRef.current = true;
    let alive = true;
    exchangeCloudOAuth({ provider: providerFromQuery, code, state })
      .then(() => {
        if (!alive) return;
        setSuccess(true);
        setError(null);
      })
      .catch((err) => {
        if (!alive) return;
        setSuccess(false);
        setError(err?.message || t('admin.backups.cloud_oauth_failed'));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [code, state, providerFromQuery, t]);

  return (
    <GateFormShell page="confirm" variant="--lg">
      <div className="confirm-brand">
        <Link to="/" className="confirm-brand__link">
          Aerun
        </Link>
      </div>

      {loading && (
        <ForumSpinner variant="block" labelKey="admin.backups.cloud_oauth_working" />
      )}

      {!loading && success && (
        <div className="confirm-result">
          <div className="confirm-result__icon confirm-result__icon--success">
            <CheckCircle2 size={54} />
          </div>
          <h4 className="confirm-result__title">
            {t('admin.backups.cloud_oauth_success_title')}
          </h4>
          <p className="confirm-result__text">
            {t('admin.backups.cloud_oauth_success_text')}
          </p>
          <Link to="/admin?tab=backups&sub=cloud" className="ui-btn ui-btn--primary ui-btn--block">
            <CloudUpload size={18} aria-hidden="true" />
            <span>{t('admin.backups.cloud_oauth_back_to_admin')}</span>
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </div>
      )}

      {!loading && error && (
        <div className="confirm-result">
          <div className="confirm-result__icon confirm-result__icon--danger">
            <AlertTriangle size={54} />
          </div>
          <h4 className="confirm-result__title">
            {t('admin.backups.cloud_oauth_failed_title')}
          </h4>
          <div className="ui-notice ui-notice--alert-danger confirm-error" role="alert">
            {error}
          </div>
          <div className="confirm-actions">
            <Link to="/admin?tab=backups&sub=cloud" className="ui-btn ui-btn--primary ui-btn--block">
              <span>{t('admin.backups.cloud_oauth_back_to_admin')}</span>
            </Link>
            <Link to="/" className="ui-btn ui-btn--outline-secondary ui-btn--block">
              <span>{t('forum.back_to_home')}</span>
            </Link>
          </div>
        </div>
      )}
    </GateFormShell>
  );
};

export default BackupCloudOAuthPage;
