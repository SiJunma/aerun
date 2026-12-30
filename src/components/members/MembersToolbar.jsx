import React from 'react';
import { Search, RefreshCw, LayoutGrid, List } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { TooltipTrigger } from '../common/Tooltip';
import { CustomSelect } from '../common/CustomSelect';

// MembersToolbar — search, role chips, sort, refresh and view switch
// in ONE background card (owner, 2026-12-29: three separate blocks
// were visual noise; inner blocks carry no frames of their own).
// Pure presentation: every value and
// handler comes from the page, which keeps the committed search, sort,
// role and pagination state.
const MembersToolbar = ({
  searchInput,
  onSearchInputChange,
  sortKey,
  onSortChange,
  isRefreshing,
  onRefresh,
  viewMode,
  onViewModeChange,
  roleFilter,
  rolePills,
  onRoleFilterChange,
}) => {
  const { t } = useI18n();

  return (
    <div className="ui-card members-toolbar-card">
      <form
        id="members-filters"
        className="members-filters"
        onSubmit={(e) => e.preventDefault()}
      >
        <div className="members-search-card">
          <div className="ui-search-field members-search-field">
            <Search size={18} className="ui-search-field__icon" aria-hidden="true" />
            <label className="ui-sr-only" htmlFor="members-search-input">
              {t('forum.search_placeholder')}
            </label>
            <input
              id="members-search-input"
              className="ui-form__control ui-form__control--search"
              type="search"
              name="username"
              placeholder={t('forum.search_placeholder')}
              value={searchInput}
              onChange={(e) => onSearchInputChange(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>

      </form>

      {rolePills.pills.length > 0 && (
        <div className="ui-tabs members-role-filter" role="group" aria-label={t('forum.filter_by_role')}>
          <button
            type="button"
            className={`ui-tabs__tab${roleFilter === '' ? ' is-active' : ''}`}
            onClick={() => onRoleFilterChange('')}
            aria-pressed={roleFilter === ''}
          >
            <span>{t('forum.all_roles')}</span>
            <span className="ui-tabs__badge">{rolePills.total}</span>
          </button>
          {rolePills.pills.map((pill) => (
            <button
              key={pill.id}
              type="button"
              className={`ui-tabs__tab${roleFilter === pill.id ? ' is-active' : ''}`}
              onClick={() => onRoleFilterChange(pill.id)}
              aria-pressed={roleFilter === pill.id}
            >
              <span>{pill.label}</span>
              <span className="ui-tabs__badge">{pill.count}</span>
            </button>
          ))}
        </div>
      )}
        <div className="members-controls-card">
          <div className="ui-actions members-sort">
            <span className="ui-form__label ui-form__label--inline" id="members-sort-label">{t('forum.sort_by')}</span>
            <CustomSelect
              id="members-sort-select"
              ariaLabelledBy="members-sort-label"
              className="members-sort-select"
              value={sortKey}
              onChange={onSortChange}
              options={[
                // Activity first: it is the default order, so the control opens
                // on the option that is actually in effect.
                { value: 'last_seen-desc', label: t('forum.sort_recently_active') },
                { value: 'last_seen-asc', label: t('forum.sort_least_active') },
                { value: 'nickname-asc', label: t('forum.sort_name_az') },
                { value: 'nickname-desc', label: t('forum.sort_name_za') },
                // Role is alphabetical by the label shown on the badge, so the
                // options are named A-Z / Z-A. They used to read "Ранг"
                // (Rank), which described the old permission-weight order.
                { value: 'role-asc', label: t('forum.sort_role_az') },
                { value: 'role-desc', label: t('forum.sort_role_za') },
                { value: 'post_count-desc', label: t('forum.sort_most_posts') },
                { value: 'post_count-asc', label: t('forum.sort_fewest_posts') },
                { value: 'reputation-desc', label: t('forum.sort_highest_rep') },
                { value: 'reputation-asc', label: t('forum.sort_lowest_rep') },
                { value: 'created_at-desc', label: t('forum.sort_newest') },
                { value: 'created_at-asc', label: t('forum.sort_oldest') },
              ]}
            />
          </div>

          <TooltipTrigger content={t('forum.refresh_members')}><button
            type="button"
            className="members-refresh ui-btn ui-btn--icon ui-btn--ghost"
            onClick={onRefresh}
            disabled={isRefreshing}
            aria-label={t('forum.refresh_members')}>
            <RefreshCw size={14} className={isRefreshing ? 'spin' : ''} aria-hidden="true" />
          </button></TooltipTrigger>

          <div className="ui-tabs-wrap ui-tabs-wrap--sm members-view-toggle" role="group" aria-label={t('forum.stacked_view')}>
            <TooltipTrigger content={t('forum.view_cards')}><button
              type="button"
              className={`ui-tabs__tab${viewMode === 'cards' ? ' is-active' : ''}`}
              onClick={() => onViewModeChange('cards')}
              aria-pressed={viewMode === 'cards'}
              aria-label={t('forum.view_cards')}
            >
              <LayoutGrid size={16} aria-hidden="true" />
            </button></TooltipTrigger>
            <TooltipTrigger content={t('forum.view_list')}><button
              type="button"
              className={`ui-tabs__tab${viewMode === 'list' ? ' is-active' : ''}`}
              onClick={() => onViewModeChange('list')}
              aria-pressed={viewMode === 'list'}
              aria-label={t('forum.view_list')}
            >
              <List size={16} aria-hidden="true" />
            </button></TooltipTrigger>
          </div>
        </div>
    </div>
  );
};

export default MembersToolbar;
