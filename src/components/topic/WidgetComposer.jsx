import React, { useState } from 'react';
import { Coins } from 'lucide-react';
import { CustomSelect } from '../common/CustomSelect';

/**
 * WidgetComposer — the "insert economy widget" control (§5: вставка —
 * кнопкой в композере). It builds a widget SPEC; the author submits the
 * post/draft with the spec attached, and the server validates + stores
 * it on the draft, activating atomically at publication. Nothing here
 * talks to the network.
 */
const WidgetComposer = ({ t, onSpec, disabled = false }) => {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('offer');
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const [goal, setGoal] = useState('');
  const [caption, setCaption] = useState('');

  const submit = () => {
    const spec = { kind, caption: caption.trim() };
    if (kind === 'offer' || kind === 'request' || kind === 'accrual') {
      spec.amount = Number.parseInt(amount, 10);
      if (!Number.isFinite(spec.amount) || spec.amount <= 0) return;
    }
    if (kind === 'offer' || kind === 'request') {
      spec.recipient_id = recipient.trim();
      if (!spec.recipient_id) return;
    }
    if (kind === 'donation') {
      spec.goal_amount = Number.parseInt(goal, 10) || 0;
    }
    onSpec?.(spec);
    setOpen(false);
  };

  if (!open) {
    return (
      <button
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--sm"
        onClick={() => setOpen(true)}
        disabled={disabled}
        data-economy-widget-insert=""
      >
        <Coins size={14} aria-hidden="true" /> {t('economy.widget_btn')}
      </button>
    );
  }

  return (
    <form className="ui-form economy-widget__form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor="widget-kind">{t('economy.widget_type_offer')}</label>
        <CustomSelect
          id="widget-kind"
          value={kind}
          onChange={(next) => setKind(next)}
          ariaLabel={t('economy.widget_type_offer')}
          options={[
            { value: 'offer', label: t('economy.widget_type_offer') },
            { value: 'request', label: t('economy.widget_type_request') },
            { value: 'donation', label: t('economy.widget_type_donation') },
            { value: 'accrual', label: t('economy.widget_type_accrual') },
          ]}
        />
      </div>
      {(kind === 'offer' || kind === 'request' || kind === 'accrual') && (
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="widget-amount">{t('economy.transfer_amount')}</label>
          <input id="widget-amount" className="ui-form__control" type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        </div>
      )}
      {(kind === 'offer' || kind === 'request') && (
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="widget-recipient">{t('economy.transfer_recipient')}</label>
          <input id="widget-recipient" className="ui-form__control" value={recipient} onChange={(e) => setRecipient(e.target.value)} required />
        </div>
      )}
      {kind === 'donation' && (
        <div className="ui-form__group">
          <label className="ui-form__label" htmlFor="widget-goal">{t('economy.widget_goal_label')}</label>
          <input id="widget-goal" className="ui-form__control" type="number" min="0" step="1" value={goal} onChange={(e) => setGoal(e.target.value)} />
        </div>
      )}
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor="widget-caption">{t('economy.widget_caption')}</label>
        <input id="widget-caption" className="ui-form__control" value={caption} onChange={(e) => setCaption(e.target.value)} />
      </div>
      <div className="ui-actions">
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
        <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">{t('economy.widget_insert')}</button>
      </div>
    </form>
  );
};

export default WidgetComposer;
