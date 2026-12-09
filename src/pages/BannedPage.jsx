import React, { useCallback, useEffect } from 'react';
import { useAuth } from '../contexts/AuthProvider';
import { useI18n } from '../contexts/I18nProvider';

import { usePageTitle } from '../contexts/TitleProvider';

const BannedPage = () => {
  const { logout } = useAuth();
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
    <div className="ui-state-page">
      <div className="ui-card ui-state-page__card ui-state-page__card--xl ui-state-page__card--danger">
        <div className="ui-card__body ui-state-page__body">
          <h2 className="ui-state-page__title ui-state-page__title--danger">{t('gatekeeper.banned_title')}</h2>
          <p className="ui-state-page__text">
            {t('gatekeeper.banned_message')}
          </p>
          <div className="ui-state-page__actions">
            <button type="button" className="ui-btn ui-btn--regular ui-btn--outline-danger" onClick={logout}>{t('common.logout')}</button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BannedPage;
