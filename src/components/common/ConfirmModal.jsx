// @ts-check
import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';
import ForumModal from './ForumModal';

/**
 * @param {{
 *   show: boolean, onHide: () => void, title?: React.ReactNode,
 *   message?: React.ReactNode, children?: React.ReactNode,
 *   confirmText?: React.ReactNode, cancelText?: React.ReactNode,
 *   variant?: 'danger' | 'primary' | 'warning'
 * } & (
 *   {hideConfirm?: false, onConfirm: () => void} |
 *   {hideConfirm: true, onConfirm?: () => void}
 * )} props
 */
const ConfirmModal = ({
  show,
  onHide,
  onConfirm,
  title,
  message,
  confirmText,
  cancelText,
  variant = 'danger',
  // `children` renders below the message for confirmations that must enumerate
  // what is in the way, and `hideConfirm` turns the dialog into a pure warning
  // with no destructive button at all — used when the server would refuse the
  // operation anyway, so offering it would only produce a failed request.
  children,
  hideConfirm
}) => {
  const { t } = useI18n();

  const footer = (
    <>
      <button
        type="button"
        className="ui-btn ui-btn--outline-secondary confirm-modal__cancel"
        onClick={onHide}
      >
        {cancelText || t('common.cancel') || 'Cancel'}
      </button>
      {!hideConfirm && (
        <button
          type="button"
          className={`ui-btn ${variant === 'danger' ? 'ui-btn--danger-solid' : 'ui-btn--primary'} confirm-modal__confirm`}
          onClick={() => {
            onConfirm();
            onHide();
          }}
        >
          {confirmText || t('common.confirm') || 'Confirm'}
        </button>
      )}
    </>
  );

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={title || t('common.confirm_title') || 'Confirm Action'}
      footer={footer}
      className="premium-modal confirm-modal"
    >
      <p className="confirm-modal__message">
        {message || t('common.confirm_message') || 'Are you sure you want to proceed?'}
      </p>
      {children}
    </ForumModal>
  );
};

export default ConfirmModal;
