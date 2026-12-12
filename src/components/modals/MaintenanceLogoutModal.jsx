import React from 'react';
import { Hammer } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumModal from '../common/ForumModal';

const MaintenanceLogoutModal = ({ show, onHide }) => {
  const { t } = useI18n();

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={t('auth.maintenance_logout_title')}
      size="md"
    >
      <div className="logout-modal">
        <div className="logout-modal__icon logout-modal__icon--warning">
          <Hammer size={48} aria-hidden="true" />
        </div>
        <p className="logout-modal__message">
          {t('auth.maintenance_logout_message')}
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

export default MaintenanceLogoutModal;
