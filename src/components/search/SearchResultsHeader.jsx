import React from 'react';
import { useI18n } from '../../contexts/I18nProvider';

/**
 * Results statistics line: «Найдено N сообщений (Страница X из Y)».
 */
const SearchResultsHeader = ({ as, total, page, totalPages }) => {
  const { t } = useI18n();
  const key = as === 'topics' ? 'search.results_topics' : 'search.results_posts';
  return (
    <p className="search-results-header" role="status">
      {t(key, { total, page, totalPages })}
    </p>
  );
};

export default SearchResultsHeader;
