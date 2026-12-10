import React, { useCallback, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';

import { usePageTitle } from '../contexts/TitleProvider';
import GateFormShell from '../components/layout/GateFormShell';
import { makeStorageKey } from '../utils/storageScope';

// The ban explanation written at eviction time (AuthProvider interstitial
// / mid-session eviction): reason + optional term. Read on mount — the
// page renders after the sign-out, when no profile remains to read from.
// Empty values simply omit their lines (a permanent ban still says so).
const readBanDetails = () => {
  try {
    const raw = sessionStorage.getItem(makeStorageKey('ban_details', 'guest'));
    if (!raw) return { reason: '', until: '' };
    const parsed = JSON.parse(raw);
    return { reason: parsed?.reason || '', until: parsed?.until || '' };
  } catch {
    return { reason: '', until: '' };
  }
};

const BannedPage = () => {
  const { logout } = useAuth();
  const banDetails = readBanDetails();
  const { translations } = useI18n();
  const { setPageTitle } = usePageTitle();

  // Force English for this page as requested
  // Memoised on `translations` (a stable module import) so the page-title effect
  // below can depend on it without re-running on every render.
  const t = useCallback((path) => {
    const keys = path.split('.');
    let result = translations['en'];
    for (const key of keys) {
      if (result) result = result[key];
    }
    return result || path;
  }, [translations]);

  useEffect(() => {
    setPageTitle(t('gatekeeper.banned_title') || 'Access Banned');
  }, [setPageTitle, t]);

  return (
    <GateFormShell page="banned" variant="--xl" danger>
      <h2 className="ui-state-page__title ui-state-page__title--danger">{t('gatekeeper.banned_title')}</h2>
      <p className="ui-state-page__text">
        {t('gatekeeper.banned_message')}
      </p>
      {banDetails.reason && (
        <p className="ui-state-page__text">
          <strong>{t('auth.banned_reason_label')}</strong> {banDetails.reason}
        </p>
      )}
      <p className="ui-state-page__text">
        {banDetails.until
          ? t('auth.banned_until_label', { date: new Date(banDetails.until).toLocaleDateString() })
          : t('auth.banned_permanent')}
      </p>
      <div className="ui-state-page__actions">
        <button type="button" className="ui-btn ui-btn--regular ui-btn--outline-danger" onClick={logout}>{t('common.logout')}</button>
        {/* Purely informational page — the doors out are login (another
            account, or this one after an unban) and registration. */}
        <Link to="/login" className="ui-btn ui-btn--regular ui-btn--primary">
          {t('auth.sign_in_title')}
        </Link>
        <Link to="/register" className="ui-btn ui-btn--regular ui-btn--outline-primary">
          {t('auth.register_title')}
        </Link>
      </div>
    </GateFormShell>
  );
};

export default BannedPage;
