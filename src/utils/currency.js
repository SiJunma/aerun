// Currency amount formatting — the ONE place a money label is composed,
// mirroring the server's plural rules (internal/economy currency.go):
// RU one/few/many (1 монета / 2 монеты / 5 монет), EN one/other
// (1 coin / 2 coins). Every surface (profile tile, post card, navbar,
// shop, widgets) formats identically, so a threshold or a balance reads
// the same everywhere.

const DEFAULT_NAMES = {
  ru_one: 'монета',
  ru_few: 'монеты',
  ru_many: 'монет',
  en_one: 'coin',
  en_other: 'coins',
};

export const currencyNamesOf = (currency) => {
  const names = currency?.names || {};
  return {
    ru_one: names.ru_one || DEFAULT_NAMES.ru_one,
    ru_few: names.ru_few || DEFAULT_NAMES.ru_few,
    ru_many: names.ru_many || DEFAULT_NAMES.ru_many,
    en_one: names.en_one || DEFAULT_NAMES.en_one,
    en_other: names.en_other || DEFAULT_NAMES.en_other,
  };
};

export const currencyForm = (amount, lang, currency) => {
  const names = currencyNamesOf(currency);
  if (lang === 'ru') {
    const a = Math.abs(Number(amount) || 0);
    const mod10 = a % 10;
    const mod100 = a % 100;
    if (mod10 === 1 && mod100 !== 11) return names.ru_one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return names.ru_few;
    return names.ru_many;
  }
  return Math.abs(Number(amount) || 0) === 1 ? names.en_one : names.en_other;
};

export const formatCurrencyAmount = (amount, lang, currency) =>
  `${amount} ${currencyForm(amount, lang, currency)}`;
