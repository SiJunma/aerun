import React from 'react';
import { UserX } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumModal from '../common/ForumModal';
import { makeStorageKey } from '../../utils/storageScope';

// The ban explanation written at eviction time (AuthProvider): what the
// admin recorded when banning this account, read once here because the
// modal renders after the sign-out, when no profile remains. Empty
// reason/expiry simply omit their lines — a permanent ban with no reason
// on file still explains itself with the generic message.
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

const BannedLogoutModal = ({ show, onHide }) => {
  const { t, lang } = useI18n();
  const { reason, until } = readBanDetails();

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('auth.banned_logout_title')}
      size="md"
    >
      <div className="logout-modal">
        <div className="logout-modal__icon logout-modal__icon--danger">
          <UserX size={48} aria-hidden="true" />
        </div>
        <p className="logout-modal__message">
          {t('auth.banned_logout_message')}
        </p>
        {reason && (
          <p className="logout-modal__reason">
            <strong>{t('auth.banned_reason_label')}</strong> {reason}
          </p>
        )}
        <p className="logout-modal__until">
          {until
            ? t('auth.banned_until_label', { date: new Date(until).toLocaleString(lang) })
            : t('auth.banned_permanent')}
        </p>
        <div className="logout-modal__actions">
          <button
            type="button"
            className="ui-btn ui-btn--primary logout-modal__close"
            onClick={onHide}
          >
            {t('common.close') || 'Close'}
          </button>
        </div>
      </div>
    </ForumModal>
  );
};

export default BannedLogoutModal;
