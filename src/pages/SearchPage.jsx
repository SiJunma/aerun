import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, SearchX } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { usePageTitle } from '../contexts/TitleProvider';
import { searchForum, normalizeSearchParams, buildSearchQueryString } from '../api/search';
import { fetchForumIndex } from '../api/categories';
import { sendApi } from '../api/pocketbase';
import {
  getSearchHistory,
  saveSearchHistory,
  removeSearchHistoryItem,
  clearSearchHistory,
} from '../utils/searchHistory';
import SearchForm from '../components/search/SearchForm';
import SearchHistoryChips from '../components/search/SearchHistoryChips';
import SearchPostCard from '../components/search/SearchPostCard';
import SearchResultsHeader from '../components/search/SearchResultsHeader';
import ForumBreadcrumbs from '../components/common/ForumBreadcrumbs';
import TopicRow from '../components/common/TopicRow';
import ForumPagination from '../components/common/ForumPagination';
import ForumEmptyState from '../components/common/ForumEmptyState';
import ErrorCard from '../components/common/ErrorCard';
import Skeleton from '../components/common/Skeleton';

const DEFAULT_PARAMS = {
  q: '',
  author: '',
  exact_author: false,
  category_id: '',
  topic_id: '',
  in: 'both',
  sort: 'created',
  order: 'desc',
  as: 'posts',
  page: 1,
  limit: 20,
};

function paramsFromSearch(searchParams) {
  return normalizeSearchParams({
    q: searchParams.get('q') || '',
    author: searchParams.get('author') || '',
    exact_author: searchParams.get('exact_author') === '1',
    category_id: searchParams.get('category_id') || '',
    topic_id: searchParams.get('topic_id') || '',
    in: searchParams.get('in') || 'both',
    sort: searchParams.get('sort') || 'created',
    order: searchParams.get('order') || 'desc',
    as: searchParams.get('as') || 'posts',
    page: Number.parseInt(searchParams.get('page') || '1', 10),
    limit: Number.parseInt(searchParams.get('limit') || '20', 10),
  });
}

function hasSearchCriteria(params) {
  return Boolean(params.q || params.author);
}

/**
 * Full-text search page (PLAN_SEARCH_PAGE_SPRINTS.md Sprints 4–6).
 * URL is the source of truth: form edits write the URL, and back/forward
 * navigation rehydrates the form and re-runs the search.
 */
const SearchPage = () => {
  const { t, lang } = useI18n();
  const { user } = useAuth();
  usePageTitle(t('search.title'));
  const [searchParams, setSearchParams] = useSearchParams();
  const resultsRef = useRef(null);

  const urlParams = useMemo(() => paramsFromSearch(searchParams), [searchParams]);
  const [formValues, setFormValues] = useState(urlParams);
  const [results, setResults] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [categories, setCategories] = useState([]);
  const [topicTitle, setTopicTitle] = useState('');
  const [history, setHistory] = useState(() => getSearchHistory());

  // Back/forward: the URL changed under us — mirror it into the form.
  useEffect(() => {
    setFormValues(urlParams);
  }, [urlParams]);

  // Visible categories (server-filtered) + groups for the select.
  useEffect(() => {
    let alive = true;
    fetchForumIndex()
      .then(({ categories: cats, groups }) => {
        if (!alive) return;
        const groupTitles = new Map((groups || []).map((g) => [g.id, g.title]));
        setCategories(
          (cats || []).map((cat) => ({
            ...cat,
            group_name:
              groupTitles.get(cat.group_id) != null
                ? (typeof groupTitles.get(cat.group_id) === 'object'
                    ? groupTitles.get(cat.group_id)?.[lang]
                    : groupTitles.get(cat.group_id))
                : '',
          })),
        );
      })
      .catch(() => {
        if (alive) setCategories([]);
      });
    return () => {
      alive = false;
    };
  }, [lang]);

  // Topic banner title when the page is scoped to one topic.
  useEffect(() => {
    if (!urlParams.topic_id) {
      setTopicTitle('');
      return;
    }
    let alive = true;
    sendApi(`/api/aerun/topics/${urlParams.topic_id}`)
      .then((res) => {
        if (alive) setTopicTitle(res?.topic?.title || res?.title || '');
      })
      .catch(() => {
        if (alive) setTopicTitle('');
      });
    return () => {
      alive = false;
    };
  }, [urlParams.topic_id]);

  const runSearch = useCallback(async (params) => {
    if (!hasSearchCriteria(params)) {
      setResults(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await searchForum(params);
      setResults(data);
      setHistory(saveSearchHistory(params));
    } catch (err) {
      setError(err);
      setResults(null);
    } finally {
      setLoading(false);
    }
  }, []);

  // URL is the trigger: every params change (submit, chip, pagination,
  // back/forward) flows through here exactly once.
  useEffect(() => {
    runSearch(urlParams);
  }, [urlParams, runSearch]);

  const submit = useCallback(
    (values) => {
      const params = normalizeSearchParams({ ...values, page: 1 });
      const query = buildSearchQueryString(params);
      setSearchParams(query ? new URLSearchParams(query) : new URLSearchParams(), { replace: false });
    },
    [setSearchParams],
  );

  const reset = useCallback(() => {
    setFormValues(DEFAULT_PARAMS);
    setSearchParams(new URLSearchParams(), { replace: false });
  }, [setSearchParams]);

  const selectHistory = useCallback(
    (entry) => {
      const params = normalizeSearchParams({ ...entry, page: 1 });
      setFormValues(params);
      const query = buildSearchQueryString(params);
      setSearchParams(query ? new URLSearchParams(query) : new URLSearchParams(), { replace: false });
    },
    [setSearchParams],
  );

  const removeHistoryItem = useCallback((index) => {
    setHistory(removeSearchHistoryItem(index));
  }, []);

  const clearHistory = useCallback(() => {
    clearSearchHistory();
    setHistory([]);
  }, []);

  const handlePageChange = useCallback(
    (page) => {
      const params = { ...urlParams, page };
      const query = buildSearchQueryString(params);
      setSearchParams(query ? new URLSearchParams(query) : new URLSearchParams(), { replace: false });
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [urlParams, setSearchParams],
  );

  const clearTopic = useCallback(() => {
    const params = { ...urlParams, topic_id: '' };
    setFormValues((prev) => ({ ...prev, topic_id: '' }));
    const query = buildSearchQueryString(params);
    setSearchParams(query ? new URLSearchParams(query) : new URLSearchParams(), { replace: false });
  }, [urlParams, setSearchParams]);

  const searched = hasSearchCriteria(urlParams);
  const items = results?.items || [];
  const total = results?.total ?? 0;
  const totalPages = results?.total_pages ?? 0;

  return (
    <main className="search-page">
      <nav id="topic-breadcrumbs-top" className="search-page__breadcrumbs" aria-label="breadcrumb">
        <ForumBreadcrumbs items={[{ label: t('search.title'), active: true }]} />
      </nav>

      <header className="search-page__header">
        <h1 className="search-page__title">
          <Search size={28} className="search-page__title-icon" aria-hidden="true" />
          <span>{t('search.title')}</span>
        </h1>
        <p className="search-page__subtitle">{t('search.subtitle')}</p>
      </header>

      <SearchHistoryChips
        history={history}
        onSelect={selectHistory}
        onRemove={removeHistoryItem}
        onClear={clearHistory}
      />

      <SearchForm
        values={formValues}
        onChange={setFormValues}
        onSubmit={submit}
        onReset={reset}
        categories={categories}
        topicTitle={topicTitle}
        onClearTopic={clearTopic}
      />

      <div ref={resultsRef}>
        {searched && loading && (
          <div className="search-skeletons" aria-label={t('search.loading')}>
            {[0, 1, 2].map((i) => (
              <div key={i} className="search-result-card">
                <Skeleton width="55%" height="1rem" />
                <Skeleton width="85%" height="0.9rem" />
                <Skeleton width="70%" height="0.9rem" />
              </div>
            ))}
          </div>
        )}

        {searched && error && (
          <ErrorCard error={error} onRetry={() => runSearch(urlParams)} />
        )}

        {searched && !loading && !error && results && total === 0 && (
          <ForumEmptyState
            icon={SearchX}
            title={t('search.empty_title')}
            description={t('search.empty_desc')}
          />
        )}

        {searched && !loading && !error && results && total > 0 && (
          <>
            <SearchResultsHeader
              as={results.as || urlParams.as}
              total={total}
              page={results.page || urlParams.page}
              totalPages={totalPages}
            />
            {urlParams.as === 'topics' ? (
              <div className="search-results-list">
                {items.map((item) => (
                  <TopicRow
                    key={item.id}
                    topic={item}
                    user={user}
                    lang={lang}
                    showCategory
                    categoryName={item.category_name}
                    highlightedTitle={item.highlighted_title || ''}
                  />
                ))}
              </div>
            ) : (
              <div className="search-results-list">
                {items.map((item) => (
                  <SearchPostCard key={item.id} item={item} highlightQuery={urlParams.q} />
                ))}
              </div>
            )}
            <div className="search-pagination-row">
              <ForumPagination
                currentPage={results.page || urlParams.page}
                totalPages={totalPages}
                onPageChange={handlePageChange}
              />
            </div>
          </>
        )}
      </div>
    </main>
  );
};

export default SearchPage;

