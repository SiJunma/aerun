import React from 'react';
import { formatCurrencyAmount } from '../../utils/currency';

/**
 * CurrencyAmount — the shared money label: icon (emoji, uploaded image
 * or the configured symbol) + the pluralised amount. Renders NOTHING
 * when `amount` is undefined — a hidden balance never reaches the
 * surface at all (§11: the key is absent, not zero), so this component
 * is the last line of that rule, not the first.
 */
const CurrencyAmount = ({ amount, currency, lang, className = '' }) => {
  if (amount === undefined || amount === null) return null;
  const icon = currency?.icon_emoji || currency?.symbol || '';
  return (
    <span className={`currency-amount ${className}`.trim()} data-currency-amount="">
      {currency?.icon_url ? (
        <img src={currency.icon_url} alt="" className="currency-amount__icon" referrerPolicy="no-referrer" />
      ) : icon ? (
        <span className="currency-amount__icon" aria-hidden="true">{icon}</span>
      ) : null}
      <span>{formatCurrencyAmount(amount, lang, currency)}</span>
    </span>
  );
};

export default CurrencyAmount;
