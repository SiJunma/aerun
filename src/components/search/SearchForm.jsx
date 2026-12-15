import React from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveField } from '../../utils/text';

/**
 * Advanced search form (MyBB-style, three sections). Controlled component:
 * the page owns the params; this form only edits them and reports submit.
 * Categories arrive from the page (visibility-filtered server-side).
 */
const SearchForm = ({
  values,
  onChange,
  onSubmit,
  onReset,
  categories = [],
  topicTitle = '',
  onClearTopic,
}) => {
  const { t, lang } = useI18n();
  const set = (key, value) => onChange({ ...values, [key]: value });

  const grouped = React.useMemo(() => {
    const byGroup = new Map();
    for (const cat of categories) {
      const groupId = cat.group_id || '__ungrouped__';
      if (!byGroup.has(groupId)) byGroup.set(groupId, []);
      byGroup.get(groupId).push(cat);
    }
    return [...byGroup.entries()];
  }, [categories]);

  return (
    <form
      className="search-form-card"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(values);
      }}
    >
      {values.topic_id && (
        <div className="search-topic-banner" role="status">
          <Search size={16} aria-hidden="true" />
          <span className="search-topic-banner__text">
            {t('search.in_topic', { title: topicTitle || t('search.topic_unknown') })}
          </span>
          <button
            type="button"
            className="search-topic-banner__clear"
            onClick={() => {
              set('topic_id', '');
              onClearTopic?.();
            }}
          >
            <X size={14} aria-hidden="true" />
            <span>{t('search.search_everywhere')}</span>
          </button>
        </div>
      )}

      <fieldset className="search-section">
        <legend className="search-section__title">{t('search.criteria')}</legend>
        <div className="search-grid search-grid--stack">
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-q">
              {t('search.keywords')}
            </label>
            <input
              id="search-q"
              type="search"
              className="search-input"
              name="q"
              value={values.q || ''}
              onChange={(e) => set('q', e.target.value)}
              placeholder={t('search.keywords_placeholder')}
            />
            <span className="search-field__hint">{t('search.keywords_hint')}</span>
          </div>
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-author">
              {t('search.author')}
            </label>
            <input
              id="search-author"
              type="text"
              className="search-input"
              name="author"
              value={values.author || ''}
              onChange={(e) => set('author', e.target.value)}
              placeholder={t('search.author_placeholder')}
            />
            <label className="search-checkbox-label" htmlFor="search-exact-author">
              <input
                id="search-exact-author"
                type="checkbox"
                className="search-checkbox"
                checked={!!values.exact_author}
                onChange={(e) => set('exact_author', e.target.checked)}
              />
              <span>{t('search.author_exact')}</span>
            </label>
          </div>
        </div>
      </fieldset>

      <fieldset className="search-section">
        <legend className="search-section__title">{t('search.scope_section')}</legend>
        <div className="search-grid">
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-category">
              {t('search.category')}
            </label>
            <select
              id="search-category"
              className="search-select"
              name="category_id"
              value={values.category_id || ''}
              onChange={(e) => set('category_id', e.target.value)}
              disabled={!!values.topic_id}
            >
              <option value="">{t('search.all_categories')}</option>
              {grouped.map(([groupId, cats]) => (
                <optgroup key={groupId} label={cats[0]?.group_name || ''}>
                  {cats.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {resolveField(cat.title ?? cat.name, lang)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-in">
              {t('search.search_in')}
            </label>
            <select
              id="search-in"
              className="search-select"
              name="in"
              value={values.in || 'both'}
              onChange={(e) => set('in', e.target.value)}
            >
              <option value="both">{t('search.in_both')}</option>
              <option value="content">{t('search.in_content')}</option>
              <option value="title">{t('search.in_title')}</option>
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className="search-section">
        <legend className="search-section__title">{t('search.display_section')}</legend>
        <div className="search-grid">
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-sort">
              {t('search.sort_by')}
            </label>
            <select
              id="search-sort"
              className="search-select"
              name="sort"
              value={values.sort || 'created'}
              onChange={(e) => set('sort', e.target.value)}
            >
              <option value="created">{t('search.sort_created')}</option>
              <option value="relevance">{t('search.sort_relevance')}</option>
              <option value="author">{t('search.sort_author')}</option>
              <option value="title">{t('search.sort_title')}</option>
              <option value="category">{t('search.sort_category')}</option>
            </select>
          </div>
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-order">
              {t('search.order')}
            </label>
            <select
              id="search-order"
              className="search-select"
              name="order"
              value={values.order || 'desc'}
              onChange={(e) => set('order', e.target.value)}
            >
              <option value="desc">{t('search.order_desc')}</option>
              <option value="asc">{t('search.order_asc')}</option>
            </select>
          </div>
          <div className="search-field">
            <label className="search-field__label" htmlFor="search-as">
              {t('search.format')}
            </label>
            <select
              id="search-as"
              className="search-select"
              name="as"
              value={values.as || 'posts'}
              onChange={(e) => set('as', e.target.value)}
            >
              <option value="posts">{t('search.format_posts')}</option>
              <option value="topics">{t('search.format_topics')}</option>
            </select>
          </div>
        </div>
      </fieldset>

      <div className="search-actions">
        <button type="submit" className="search-submit-btn">
          <Search size={16} aria-hidden="true" />
          <span>{t('search.submit')}</span>
        </button>
        <button type="button" className="search-reset-btn" onClick={onReset}>
          <span>{t('search.reset')}</span>
        </button>
      </div>
    </form>
  );
};

export default SearchForm;

