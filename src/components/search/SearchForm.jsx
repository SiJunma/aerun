import React from 'react';
import { Search, X } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { resolveField } from '../../utils/text';
import { Button } from '../common/Button';
import { CustomSelect } from '../common/CustomSelect';

/**
 * Advanced search form (MyBB-style, three sections). Controlled component:
 * the page owns the params; this form only edits them and reports submit.
 * Categories arrive from the page (visibility-filtered server-side).
 *
 * Controls are the shared forum primitives, never local forks: inputs carry
 * .ui-form__control, the checkbox .ui-form__check (the one checkbox for the
 * whole app), every dropdown is the shared CustomSelect, and both actions
 * are the shared Button. This file owns only layout (grids, sections).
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

  // Category dropdown options for the shared CustomSelect: the empty
  // "all" value first, then one group per forum group (group label +
  // its categories), in the order the index returned them.
  const categoryOptions = React.useMemo(() => {
    const byGroup = new Map();
    for (const cat of categories) {
      const groupId = cat.group_id || '__ungrouped__';
      if (!byGroup.has(groupId)) byGroup.set(groupId, []);
      byGroup.get(groupId).push(cat);
    }
    return [
      { value: '', label: t('search.all_categories') },
      ...[...byGroup.values()].map((cats) => ({
        group: true,
        label: cats[0]?.group_name || '',
        options: cats.map((cat) => ({
          value: cat.id,
          label: resolveField(cat.title ?? cat.name, lang),
        })),
      })),
    ];
  }, [categories, t, lang]);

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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<X size={14} aria-hidden="true" />}
            onClick={() => {
              set('topic_id', '');
              onClearTopic?.();
            }}
          >
            {t('search.search_everywhere')}
          </Button>
        </div>
      )}

      <fieldset className="search-section">
        <legend className="search-section__title">{t('search.criteria')}</legend>
        <div className="search-grid search-grid--stack">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-q">
              {t('search.keywords')}
            </label>
            <input
              id="search-q"
              type="search"
              className="ui-form__control"
              name="q"
              value={values.q || ''}
              onChange={(e) => set('q', e.target.value)}
              placeholder={t('search.keywords_placeholder')}
            />
            <span className="ui-form__hint">{t('search.keywords_hint')}</span>
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-author">
              {t('search.author')}
            </label>
            <input
              id="search-author"
              type="text"
              className="ui-form__control"
              name="author"
              value={values.author || ''}
              onChange={(e) => set('author', e.target.value)}
              placeholder={t('search.author_placeholder')}
            />
            <label className="search-check" htmlFor="search-exact-author">
              <input
                id="search-exact-author"
                type="checkbox"
                className="ui-form__check"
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
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-category">
              {t('search.category')}
            </label>
            <CustomSelect
              id="search-category"
              className="search-select-control"
              value={values.category_id || ''}
              onChange={(value) => set('category_id', value)}
              options={categoryOptions}
              disabled={!!values.topic_id}
              ariaLabel={t('search.category')}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-in">
              {t('search.search_in')}
            </label>
            <CustomSelect
              id="search-in"
              className="search-select-control"
              value={values.in || 'both'}
              onChange={(value) => set('in', value)}
              options={[
                { value: 'both', label: t('search.in_both') },
                { value: 'content', label: t('search.in_content') },
                { value: 'title', label: t('search.in_title') },
              ]}
              ariaLabel={t('search.search_in')}
            />
          </div>
        </div>
      </fieldset>

      <fieldset className="search-section">
        <legend className="search-section__title">{t('search.display_section')}</legend>
        <div className="search-grid">
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-sort">
              {t('search.sort_by')}
            </label>
            <CustomSelect
              id="search-sort"
              className="search-select-control"
              value={values.sort || 'created'}
              onChange={(value) => set('sort', value)}
              options={[
                { value: 'created', label: t('search.sort_created') },
                { value: 'relevance', label: t('search.sort_relevance') },
                { value: 'author', label: t('search.sort_author') },
                { value: 'title', label: t('search.sort_title') },
                { value: 'category', label: t('search.sort_category') },
              ]}
              ariaLabel={t('search.sort_by')}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-order">
              {t('search.order')}
            </label>
            <CustomSelect
              id="search-order"
              className="search-select-control"
              value={values.order || 'desc'}
              onChange={(value) => set('order', value)}
              options={[
                { value: 'desc', label: t('search.order_desc') },
                { value: 'asc', label: t('search.order_asc') },
              ]}
              ariaLabel={t('search.order')}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="search-as">
              {t('search.format')}
            </label>
            <CustomSelect
              id="search-as"
              className="search-select-control"
              value={values.as || 'posts'}
              onChange={(value) => set('as', value)}
              options={[
                { value: 'posts', label: t('search.format_posts') },
                { value: 'topics', label: t('search.format_topics') },
              ]}
              ariaLabel={t('search.format')}
            />
          </div>
        </div>
      </fieldset>

      <div className="search-actions">
        <Button type="submit" leftIcon={<Search size={16} aria-hidden="true" />}>
          {t('search.submit')}
        </Button>
        <Button type="button" variant="secondary" onClick={onReset}>
          {t('search.reset')}
        </Button>
      </div>
    </form>
  );
};

export default SearchForm;

