import React, { useState } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { CustomSelect } from '../common/CustomSelect';
import { EMPTY_ADMIN_USERS_FILTERS } from './adminUsersFilters';

/**
 * AdminUsersFilterBar — the shared sort/filter controls for member
 * lists (owner, 2026-12-31): the admin users tab and the award grant
 * picker narrow and order by the same axes, server-side, through
 * GET /admin/users. Sort is one combined field+direction select (the
 * member board's vocabulary); filters are role, status, verified
 * email, the registration and last-visit windows, and the post /
 * topic / reputation ranges. The value object is the wire shape
 * fetchAdminUsers forwards, with `sortKey` standing in for the
 * sort/order pair.
 */
const SORT_OPTIONS = [
  ['created_at-desc', 'admin.users.filter_sort_created_desc'],
  ['created_at-asc', 'admin.users.filter_sort_created_asc'],
  ['last_seen-desc', 'admin.users.filter_sort_last_seen_desc'],
  ['last_seen-asc', 'admin.users.filter_sort_last_seen_asc'],
  ['post_count-desc', 'admin.users.filter_sort_posts_desc'],
  ['post_count-asc', 'admin.users.filter_sort_posts_asc'],
  ['topics_count-desc', 'admin.users.filter_sort_topics_desc'],
  ['topics_count-asc', 'admin.users.filter_sort_topics_asc'],
  ['reputation-desc', 'admin.users.filter_sort_reputation_desc'],
  ['reputation-asc', 'admin.users.filter_sort_reputation_asc'],
  ['nickname-asc', 'admin.users.filter_sort_nickname_asc'],
  ['nickname-desc', 'admin.users.filter_sort_nickname_desc'],
];

const DATE_FIELDS = [
  ['created_from', 'admin.users.filter_registered_from'],
  ['created_to', 'admin.users.filter_registered_to'],
  ['last_seen_from', 'admin.users.filter_last_seen_from'],
  ['last_seen_to', 'admin.users.filter_last_seen_to'],
];

const NUMBER_FIELDS = [
  ['min_posts', 'admin.users.filter_min_posts'],
  ['max_posts', 'admin.users.filter_max_posts'],
  ['min_topics', 'admin.users.filter_min_topics'],
  ['max_topics', 'admin.users.filter_max_topics'],
  ['min_reputation', 'admin.users.filter_min_reputation'],
  ['max_reputation', 'admin.users.filter_max_reputation'],
];

const AdminUsersFilterBar = ({ value, onChange, roles = [], idPrefix = 'admin-users-filter' }) => {
  const { t } = useI18n();
  // Collapsed by default (owner, 2026-12-31): fourteen controls are
  // a wall over the list; the toggle carries the active count so a
  // narrowed list never looks like the whole forum.
  const [expanded, setExpanded] = useState(false);
  const filters = { ...EMPTY_ADMIN_USERS_FILTERS, ...(value || {}) };
  const set = (key) => (next) => onChange({ ...filters, [key]: next });
  const activeCount = Object.entries(filters).filter(
    ([key, v]) => v !== EMPTY_ADMIN_USERS_FILTERS[key],
  ).length;
  const isFiltered = activeCount > 0;

  return (
    <div className="admin-users-filter-wrap">
      <button
        type="button"
        className="ui-btn ui-btn--secondary ui-btn--sm admin-users-filter__toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
        {t('admin.users.filter_toggle')}
        {isFiltered && (
          <span className="ui-badge ui-badge--inline admin-users-filter__count">{activeCount}</span>
        )}
        <ChevronDown
          size={16}
          aria-hidden="true"
          className={`admin-users-filter__chevron${expanded ? ' is-open' : ''}`}
        />
      </button>
      {expanded && (
    <div className="admin-users-filter">
      <div className="ui-form__group admin-users-filter__field">
        <label className="ui-form__label" htmlFor={`${idPrefix}-sort`}>
          {t('admin.users.filter_sort')}
        </label>
        <CustomSelect
          id={`${idPrefix}-sort`}
          value={filters.sortKey}
          onChange={set('sortKey')}
          ariaLabel={t('admin.users.filter_sort')}
          options={SORT_OPTIONS.map(([optionValue, labelKey]) => ({
            value: optionValue,
            label: t(labelKey),
          }))}
        />
      </div>
      <div className="ui-form__group admin-users-filter__field">
        <label className="ui-form__label" htmlFor={`${idPrefix}-role`}>
          {t('admin.users.table_role')}
        </label>
        <CustomSelect
          id={`${idPrefix}-role`}
          value={filters.role}
          onChange={set('role')}
          ariaLabel={t('admin.users.table_role')}
          options={[
            { value: '', label: t('admin.users.filter_role_all') },
            ...roles
              .filter((role) => role.id !== 'root')
              .map((role) => ({ value: role.id, label: role.name || role.id })),
          ]}
        />
      </div>
      <div className="ui-form__group admin-users-filter__field">
        <label className="ui-form__label" htmlFor={`${idPrefix}-status`}>
          {t('admin.users.table_status')}
        </label>
        <CustomSelect
          id={`${idPrefix}-status`}
          value={filters.status}
          onChange={set('status')}
          ariaLabel={t('admin.users.table_status')}
          options={[
            { value: '', label: t('admin.users.filter_status_all') },
            { value: 'active', label: t('admin.users.status_active') },
            { value: 'pending', label: t('admin.users.status_pending') },
            { value: 'banned', label: t('admin.users.status_banned') },
            { value: 'deleted', label: t('admin.users.filter_status_deleted') },
          ]}
        />
      </div>
      <div className="ui-form__group admin-users-filter__field">
        <label className="ui-form__label" htmlFor={`${idPrefix}-verified`}>
          {t('admin.users.filter_verified_all')}
        </label>
        <CustomSelect
          id={`${idPrefix}-verified`}
          value={filters.verified}
          onChange={set('verified')}
          ariaLabel={t('admin.users.filter_verified_all')}
          options={[
            { value: '', label: t('admin.users.filter_verified_all') },
            { value: 'true', label: t('admin.users.filter_verified_yes') },
            { value: 'false', label: t('admin.users.filter_verified_no') },
          ]}
        />
      </div>
      {DATE_FIELDS.map(([key, labelKey]) => (
        <div className="ui-form__group admin-users-filter__field" key={key}>
          <label className="ui-form__label" htmlFor={`${idPrefix}-${key}`}>
            {t(labelKey)}
          </label>
          <input
            id={`${idPrefix}-${key}`}
            type="date"
            className="ui-form__control"
            value={filters[key]}
            onChange={(e) => set(key)(e.target.value)}
          />
        </div>
      ))}
      {NUMBER_FIELDS.map(([key, labelKey]) => (
        <div className="ui-form__group admin-users-filter__field" key={key}>
          <label className="ui-form__label" htmlFor={`${idPrefix}-${key}`}>
            {t(labelKey)}
          </label>
          <input
            id={`${idPrefix}-${key}`}
            type="number"
            className="ui-form__control"
            value={filters[key]}
            onChange={(e) => set(key)(e.target.value)}
          />
        </div>
      ))}
      {isFiltered && (
        <div className="ui-form__group admin-users-filter__field admin-users-filter__reset">
          <button
            type="button"
            className="ui-btn ui-btn--secondary ui-btn--sm"
            onClick={() => onChange({ ...EMPTY_ADMIN_USERS_FILTERS })}
          >
            {t('admin.users.filter_reset')}
          </button>
        </div>
      )}
    </div>
      )}
    </div>
  );
};

export default AdminUsersFilterBar;
