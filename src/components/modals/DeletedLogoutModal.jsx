import React from 'react';
import { UserX } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumModal from '../common/ForumModal';

// The counterpart of BannedLogoutModal for a SOFT-DELETED account.
//
// The two states are told apart in the copy, because they are told apart in
// the product: a ban is a temporary staff decision that can be lifted, while
// a soft delete retires the account — the session is dead, the profile keeps
// rendering for everybody else, and nothing here can be undone from the
// browser.
const DeletedLogoutModal = ({ show, onHide }) => {
  const { t } = useI18n();

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('auth.deleted_logout_title')}
      size="md"
    >
      <div className="logout-modal">
        <div className="logout-modal__icon logout-modal__icon--muted">
          <UserX size={48} aria-hidden="true" />
        </div>
        <p className="logout-modal__message">
          {t('auth.deleted_logout_message')}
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

export default DeletedLogoutModal;
