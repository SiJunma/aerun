import React, { useState } from 'react';
import ForumModal from '../common/ForumModal';
import { useToast } from '../../contexts/ToastProvider';
import { useI18n } from '../../contexts/I18nProvider';
import { grantCurrency, grantPostAuthor } from '../../api/economy';

/**
 * EconomyGrantModal — manual grant/debit (§4, §15.8 п.5): amount (signed),
 * mandatory reason, explicit force below zero with a warning. Used both
 * from the post menu (recipient = post author) and from the admin user
 * card (recipient = user_id). The server re-validates everything; the
 * modal only refuses to send nonsense (zero amount, empty reason).
 */
const EconomyGrantModal = ({ show, onHide, userId = '', userLabel = '', postId = '', onDone }) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [force, setForce] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!show) return null;

  const parsed = Number.parseInt(amount, 10);
  const reasonOk = reason.trim().length > 0;
  const amountOk = Number.isFinite(parsed) && parsed !== 0;
  const canSubmit = amountOk && reasonOk && !saving;

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    try {
      const payload = { amount: parsed, reason: reason.trim(), force };
      if (postId) {
        await grantPostAuthor({ postId, ...payload });
      } else {
        await grantCurrency({ userId, sourceId: '', ...payload });
      }
      showToast(t('economy.grant_success'), 'success');
      onDone?.();
      onHide?.();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ForumModal show={show} onHide={onHide} title={t('economy.grant_title')} data-testid="economy-grant-modal">
      <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {userLabel && <p className="ui-muted">{userLabel}</p>}
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="economy-grant-amount">{t('economy.grant_amount')}</label>
          <input
            id="economy-grant-amount"
            className="ui-form__control"
            type="number"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="economy-grant-reason">{t('economy.grant_reason')}</label>
          <textarea
            id="economy-grant-reason"
            className="ui-form__textarea"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('economy.grant_reason_placeholder')}
            required
          />
        </div>
        <div className="ui-form__group">
          <label className="ui-switch" htmlFor="economy-grant-force">
            <input
              type="checkbox"
              id="economy-grant-force"
              className="ui-switch__input"
              checked={force}
              onChange={(e) => setForce(e.target.checked)}
            />
            {t('economy.grant_force')}
          </label>
          <div className="ui-form__hint">{t('economy.grant_force_help')}</div>
        </div>
        {force && parsed < 0 && (
          <p className="ui-notice ui-notice--warning" role="alert">{t('economy.grant_force_help')}</p>
        )}
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--secondary" onClick={onHide} disabled={saving}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="ui-btn ui-btn--primary" disabled={!canSubmit}>
            {saving ? t('economy.saving', 'Saving…') : t('economy.grant_submit')}
          </button>
        </div>
      </form>
    </ForumModal>
  );
};

export default EconomyGrantModal;
