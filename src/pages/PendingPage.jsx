import React from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';

import { usePageTitle } from '../contexts/TitleProvider';
import ForumSpinner from '../components/common/ForumSpinner';
import GateFormShell from '../components/layout/GateFormShell';
import { useSandboxOptOut } from '../contexts/SandboxOptOutContext';

// PendingPage — the gate for unverified/pending accounts.
//
// WHY THE LOCAL busy/error STATES. The buttons used to call
// resendVerificationEmail / checkVerificationStatus directly — back when both
// were empty stubs, so a click did nothing and showed nothing. Now the calls
// are real (PocketBase requestVerification + authRefresh) and can fail (mail
// off → 503, session expired, rate limit), so the page reports the outcome
// instead of swallowing it.
const PendingPage = () => {
  const { logout, profile, emailUnverified, resendVerificationEmail, checkVerificationStatus } = useAuth();
  const { translations } = useI18n(); // Access raw translations if needed, or just force key
  const { setPageTitle } = usePageTitle();
  const sandboxOptOut = useSandboxOptOut();
  const [busy, setBusy] = React.useState(null);
  const [notice, setNotice] = React.useState(null);

  // Force English for this page as requested
  // Memoised on `translations` (a stable module import) so the page-title effect
  // can depend on it without re-running on every render.
  const t = React.useCallback((path) => {
    const keys = path.split('.');
    let result = translations['en'];
    for (const key of keys) {
      if (result) result = result[key];
    }
    return result || path;
  }, [translations]);

  React.useEffect(() => {
    setPageTitle(emailUnverified ? (t('gatekeeper.pending_email_title') || 'Verify Email') : (t('gatekeeper.pending_title') || 'Pending Approval'));
  }, [setPageTitle, emailUnverified, t]);

  React.useEffect(() => {
    if (sandboxOptOut) return;
    if (profile && profile.status === 'active') {
      window.location.href = '/';
    }
  }, [profile, sandboxOptOut]);

  const handleResend = async () => {
    if (busy) return;
    setBusy('resend');
    setNotice(null);
    try {
      await resendVerificationEmail();
      setNotice({ variant: 'success', text: t('auth.verification_email_sent') });
    } catch (err) {
      setNotice({ variant: 'danger', text: `${t('auth.verification_email_failed')}: ${err?.message || 'request failed'}` });
    } finally {
      setBusy(null);
    }
  };

  const handleCheck = async () => {
    if (busy) return;
    setBusy('check');
    setNotice(null);
    try {
      const verified = await checkVerificationStatus();
      if (verified && !sandboxOptOut) {
        window.location.href = '/';
        return;
      }
      setNotice({ variant: 'info', text: t('gatekeeper.pending_banner_email') });
    } catch (err) {
      setNotice({ variant: 'danger', text: err?.message || 'request failed' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <GateFormShell page="pending" variant="--xl" warning>
          <h2 className="ui-state-page__title ui-state-page__title--warning">
            {emailUnverified ? t('gatekeeper.pending_email_title') : t('gatekeeper.pending_title')}
          </h2>
          <p className="ui-state-page__text">
            {emailUnverified ? t('gatekeeper.pending_email_message') : t('gatekeeper.pending_message')}
          </p>
          {notice && (
            <div className={`ui-notice ui-notice--${notice.variant === 'danger' ? 'alert-danger' : notice.variant}`} role="alert">
              {notice.text}
            </div>
          )}
          <div className="ui-state-page__actions">
            {emailUnverified && (
              <button type="button" className="ui-btn ui-btn--regular ui-btn--outline-primary" onClick={handleResend} disabled={!!busy}>
                {busy === 'resend' ? <ForumSpinner size="sm" /> : t('auth.resend_verification')}
              </button>
            )}
            <button type="button" className="ui-btn ui-btn--regular ui-btn--outline-danger" onClick={logout} disabled={!!busy}>{t('common.logout')}</button>
            <button type="button" className="ui-btn ui-btn--regular ui-btn--primary" onClick={handleCheck} disabled={!!busy}>
              {busy === 'check' ? <ForumSpinner size="sm" /> : t('common.check_status')}
            </button>
          </div>
    </GateFormShell>
  );
};

export default PendingPage;
