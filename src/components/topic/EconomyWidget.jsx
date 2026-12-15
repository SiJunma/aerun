import React from 'react';
import { Coins } from 'lucide-react';
import CurrencyAmount from '../common/CurrencyAmount';

/**
 * EconomyWidget — one widget card under a post (§5). Pure render of the
 * server payload: actions call back into the page handler (respond /
 * donate / pull / cancel), which talks to the API. The raffle pool never
 * renders here unless the server sent it (admin readers only, §5.1).
 */
const EconomyWidget = ({ widget, currency, lang, t, onAction }) => {
  if (!widget) return null;
  const statusKey = `economy.widget_status_${widget.status}`;
  const statusLabel = t(statusKey, widget.status);
  const settled = widget.status === 'completed' || widget.status === 'cancelled' || widget.status === 'expired' || widget.status === 'rejected';

  const progress = widget.goal_amount > 0
    ? Math.min(100, Math.round((widget.collected_amount / widget.goal_amount) * 100))
    : null;

  const act = (action, extra = {}) => onAction?.(widget, action, extra);

  return (
    <section className="economy-widget" data-economy-widget={widget.kind} data-widget-id={widget.id}>
      <div className="economy-widget__header">
        <span className="economy-widget__title">
          <Coins size={16} aria-hidden="true" />{' '}
          {widget.caption || t(`economy.widget_type_${widget.kind}`, widget.kind)}
        </span>
        <span className="economy-widget__status">{statusLabel}</span>
      </div>

      {widget.kind === 'offer' && (
        <p>
          <CurrencyAmount amount={widget.amount} currency={currency} lang={lang} />
        </p>
      )}

      {widget.kind === 'request' && (
        <p>
          <CurrencyAmount amount={widget.amount} currency={currency} lang={lang} />
        </p>
      )}

      {widget.kind === 'donation' && (
        <>
          <p>
            {t('economy.widget_collected', { amount: widget.collected_amount })}
            {widget.goal_amount > 0 && ` · ${t('economy.widget_goal', { goal: widget.goal_amount })}`}
          </p>
          {progress !== null && (
            <div className="economy-widget__progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="economy-widget__progress-fill" style={{ width: `${progress}%` }} />
            </div>
          )}
          {Array.isArray(widget.donations) && widget.donations.length > 0 && (
            <ul className="ui-stack ui-stack--xs">
              {widget.donations.map((d) => (
                <li key={d.id}>
                  {d.amount === null || d.amount === undefined
                    ? `· ${d.message || ''}`
                    : <><CurrencyAmount amount={d.amount} currency={currency} lang={lang} /> {d.message || ''}</>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {widget.kind === 'accrual' && (
        <p>
          <CurrencyAmount amount={widget.amount} currency={currency} lang={lang} />
        </p>
      )}

      {widget.kind === 'raffle' && (
        <>
          {widget.ticket_price > 0 && (
            <p>{t('economy.price_label')}: <CurrencyAmount amount={widget.ticket_price} currency={currency} lang={lang} /></p>
          )}
          {widget.mine && (
            <p>
              {t('economy.raffle_mine')}: {widget.mine.prize_kind}
              {widget.mine.prize_amount > 0 ? ` · ${widget.mine.prize_amount}` : ''}
            </p>
          )}
          {Array.isArray(widget.results) && widget.results.length > 0 && (
            <ul className="ui-stack ui-stack--xs">
              {widget.results.map((r, i) => (
                <li key={`${r.user_id}-${i}`}>{r.prize_kind}{r.prize_amount > 0 ? ` · ${r.prize_amount}` : ''}</li>
              ))}
            </ul>
          )}
        </>
      )}

      {!settled && onAction && (
        <div className="economy-widget__actions">
          {widget.kind === 'offer' && (
            <>
              <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => act('accept')}>{t('economy.transfer_accept')}</button>
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => act('decline')}>{t('economy.transfer_decline')}</button>
            </>
          )}
          {widget.kind === 'request' && (
            <>
              <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => act('pay')}>{t('economy.request_pay')}</button>
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => act('decline')}>{t('economy.transfer_decline')}</button>
            </>
          )}
          {widget.kind === 'donation' && (
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => act('donate')}>{t('economy.donate_btn')}</button>
          )}
          {widget.kind === 'accrual' && (
            <>
              <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => act('approve')}>{t('admin.economy_settings.requests_approve')}</button>
              <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => act('reject')}>{t('admin.economy_settings.requests_reject')}</button>
            </>
          )}
          {widget.kind === 'raffle' && (
            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={() => act('pull')}>
              {widget.mine ? t('economy.raffle_already') : t('economy.raffle_pull')}
            </button>
          )}
          <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => act('cancel')}>{t('economy.widget_cancel_btn')}</button>
        </div>
      )}
    </section>
  );
};

export default EconomyWidget;
