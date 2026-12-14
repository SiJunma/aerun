import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { sanitizeHtml } from '../utils/text';
import ForumSpinner from '../components/common/ForumSpinner';
import GateFormShell from '../components/layout/GateFormShell';
import { resolveGatePageConfig } from '../utils/gatePages';
import { useSandboxOptOut } from '../contexts/SandboxOptOutContext';

// MaintenancePage — the white wall's own page (Sprint 3).
//
// Maintenance used to be a banner in the layout plus a notice on /login
// (and, server-side, nothing but registration being off). Since Sprint 1
// the server predicate refuses non-admins while maintenance runs, so the
// wall needs a page of its own to land on — same shape as BannedPage.
//
// The message: the gate-page config (Sprint 4) wins when the admin has
// set one; until then the bootstrap's maintenanceMessage fallback rides
// here (the server field does not exist yet — Sprint 0 journal — so this
// is the dictionary default today). The `maintenanceMessage` value is
// sanitised like the old /login notice was: admin text, but rendered
// through the sanitizer rather than raw.
const MaintenancePage = () => {
  const { logout, user, profile, checkVerificationStatus, gate } = useAuth();
  const { t, lang } = useI18n();
  const { setPageTitle } = usePageTitle();
  const sandboxOptOut = useSandboxOptOut();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPageTitle(t('gatekeeper.maintenance_title'));
  }, [setPageTitle, t, lang]);

  const customMessage = resolveGatePageConfig(gate?.gatePages, 'maintenance').message || '';
  const fallbackRaw = gate?.maintenanceMessage || '';
  const messageHtml = sanitizeHtml(
    customMessage
      || (typeof fallbackRaw === 'string'
        ? fallbackRaw
        : (fallbackRaw?.[lang] || fallbackRaw?.en || fallbackRaw?.ru || '')),
  );

  const handleCheckStatus = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const verified = await checkVerificationStatus();
      if (verified && !sandboxOptOut) {
        window.location.href = '/';
      }
    } catch {
      // Honest silence is wrong here — but the page has no error slot of
      // its own; the check simply did not pass. The button stays.
    } finally {
      setBusy(false);
    }
  }, [busy, checkVerificationStatus, sandboxOptOut]);

  return (
    <GateFormShell page="maintenance" variant="--xl" warning>
      <h2 className="ui-state-page__title ui-state-page__title--warning">
        {t('gatekeeper.maintenance_title')}
      </h2>
      {messageHtml ? (
        <div
          className="ui-state-page__text"
          dangerouslySetInnerHTML={{ __html: messageHtml }}
        />
      ) : (
        <p className="ui-state-page__text">
          {t('gatekeeper.maintenance_message')}
        </p>
      )}
      <div className="ui-state-page__actions">
        {user && profile?.status === 'pending' && (
          <button
            type="button"
            className="ui-btn ui-btn--regular ui-btn--primary"
            onClick={handleCheckStatus}
            disabled={busy}
          >
            {busy ? <ForumSpinner size="sm" /> : t('common.check_status')}
          </button>
        )}
        {/* The admin sign-in door: behind the wall /login is reachable
            from here (the route itself stays, only the redirect off it
            changes for a signed-in non-admin), and without the wall the
            guest already has the forum. A signed-in member keeps Logout. */}
        {!user && (
          <a href="/login" className="ui-btn ui-btn--regular ui-btn--primary">
            {t('auth.sign_in_title')}
          </a>
        )}
        {user && (
          <button
            type="button"
            className="ui-btn ui-btn--regular ui-btn--outline-danger"
            onClick={logout}
          >
            {t('common.logout')}
          </button>
        )}
      </div>
    </GateFormShell>
  );
};

export default MaintenancePage;
