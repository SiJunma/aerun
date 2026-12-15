import React from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * Recent-search chips (max five, from searchHistory). A chip shows the
 * query words or the author filter, whichever the entry carries; clicking
 * it re-runs that search immediately.
 */
const SearchHistoryChips = ({ history, onSelect, onRemove, onClear }) => {
  const { t } = useI18n();
  if (!history || history.length === 0) return null;

  const labelOf = (entry) => {
    if (entry.q) return entry.q;
    if (entry.author) return entry.author;
    return t('search.topic_unknown');
  };

  return (
    <div className="search-history" aria-label={t('search.recent')}>
      <span className="search-history__label">{t('search.recent')}:</span>
      <div className="search-history__chips">
        {history.map((entry, index) => (
          <span key={`${entry.q}-${entry.author}-${entry.category_id}-${entry.topic_id}-${entry.as}-${index}`} className="search-chip">
            <button
              type="button"
              className="search-chip__main"
              onClick={() => onSelect(entry)}
              aria-label={labelOf(entry)}
            >
              {labelOf(entry)}
            </button>
            <button
              type="button"
              className="search-chip__remove"
              aria-label={t('search.remove_chip')}
              onClick={() => onRemove(index)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
      </div>
      <button type="button" className="search-history__clear" onClick={onClear}>
        {t('search.clear_history')}
      </button>
    </div>
  );
};

export default SearchHistoryChips;
