import React from 'react';
import { Button } from 'react-bootstrap';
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
      <div className="text-center py-3">
        <div 
          className="d-inline-flex p-4 rounded-circle mb-4" 
          style={{ background: 'rgba(220, 53, 69, 0.1)', border: '2px solid rgba(220, 53, 69, 0.2)' }}
        >
          <UserX size={48} className="text-danger" />
        </div>
        <p className="fs-5 mb-4 px-2">
          {t('auth.banned_logout_message')}
        </p>
        {reason && (
          <p className="mb-2 px-2">
            <strong>{t('auth.banned_reason_label')}</strong> {reason}
          </p>
        )}
        <p className="mb-4 px-2 text-muted">
          {until
            ? t('auth.banned_until_label', { date: new Date(until).toLocaleString(lang) })
            : t('auth.banned_permanent')}
        </p>
        <div className="d-grid gap-2 col-md-8 mx-auto">
          <Button 
            variant="primary" 
            onClick={onHide}
            className="fw-bold py-2 shadow-sm rounded-pill"
          >
            {t('common.close') || 'Close'}
          </Button>
        </div>
      </div>
    </ForumModal>
  );
};

export default BannedLogoutModal;
