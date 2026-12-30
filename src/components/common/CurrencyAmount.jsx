import React from 'react';
import { currencyForm } from '../../utils/currency';

/**
 * CurrencyAmount — the shared money label: icon (text or uploaded
 * image, owner 2026-12-30) before or after the number + the
 * pluralised name. Renders NOTHING when `amount` is undefined — a
 * hidden balance never reaches the surface at all (§11: the key is
 * absent, not zero), so this component is the last line of that rule,
 * not the first. Legacy payloads (symbol/emoji/icon_url, no mode)
 * derive: image when a URL is set, text otherwise.
 */
const CurrencyAmount = ({ amount, currency, lang, className = '' }) => {
  if (amount === undefined || amount === null) return null;
  const image = currency?.icon_image ?? currency?.icon_url ?? '';
  const text = currency?.icon_text ?? currency?.symbol ?? currency?.icon_emoji ?? '';
  const mode = currency?.icon_mode === 'image' || (!currency?.icon_mode && image) ? 'image' : 'text';
  const icon = mode === 'image' && image ? (
    <img src={image} alt="" className="currency-amount__icon" referrerPolicy="no-referrer" />
  ) : mode === 'text' && text ? (
    <span className="currency-amount__icon" aria-hidden="true">{text}</span>
  ) : null;
  const after = currency?.icon_position === 'after';
  return (
    <span className={`currency-amount ${className}`.trim()} data-currency-amount="">
      {!after && icon}
      <span>{amount}</span>
      {after && icon}
      <span>{currencyForm(amount, lang, currency)}</span>
    </span>
  );
};

export default CurrencyAmount;
