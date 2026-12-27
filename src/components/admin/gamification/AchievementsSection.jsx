import React, { useCallback, useEffect, useState } from 'react';
import { Medal, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  fetchAdminAchievementDefs,
  createAchievementDef,
  updateAchievementDef,
  createAchievementCategory,
  adminGrantAchievement,
  adminRevokeAchievement,
} from '../../../api/achievements';
import { fetchAdminItemDefs, fetchAdminAwardDefs } from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import AdminTabHeader from '../AdminTabHeader';
import {
  CreateActionButton,
  SystemToggleCard,
  makeLocalized,
  useSystemToggle,
} from './shared';

/**
 * AchievementsSection — the Achievements section of the Gamification
 * group. Achievements are their own system: the master toggle lives in
 * the section header (also in forum Settings), the section stays visible with
 * the toggle OFF so definitions can be configured before enabling, and
 * everything here works while the economy and rewards are off (their
 * payload legs are simply skipped at unlock time).
 *
 * Rights follow the shared gamification pair: manage_economy configures
 * (toggle, definitions, categories), economy_grant manually unlocks
 * and revokes. A grant-only holder sees the definition list and the
 * grant form, nothing editable.
 */

// Condition types of v1; the target field exists only for the two
// place-bound conditions (a specific topic / a specific category).
const ACHIEVEMENT_CONDITIONS = [
  'registered',
  'posts',
  'game_posts',
  'topics',
  'account_age_days',
  'streak_days',
  'post_in_topic',
  'post_in_category',
  'reputation',
  'currency_earned',
  'first_purchase',
];

const TARGET_CONDITIONS = ['post_in_topic', 'post_in_category'];

const emptyLevel = () => ({
  threshold: 1,
  titleEn: '',
  titleRu: '',
  icon: '',
  payloadItemDefId: '',
  payloadAwardDefId: '',
  payloadCurrency: 0,
});

const emptyForm = () => ({
  id: '',
  titleEn: '',
  titleRu: '',
  descEn: '',
  descRu: '',
  icon: '',
  imageUrl: '',
  color: '',
  categoryId: '',
  secret: false,
  enabled: true,
  sortOrder: 0,
  conditionType: 'posts',
  conditionTarget: '',
  mode: 'single',
  threshold: 1,
  levels: [emptyLevel()],
  payloadItemDefId: '',
  payloadAwardDefId: '',
  payloadCurrency: 0,
});

const AchievementsSection = () => {
  const { t, lang } = useI18n();
  const { hasPermission, PERMISSIONS } = useAuth();
  const { showToast } = useToast();
  const localized = makeLocalized(lang);
  const achievementsToggle = useSystemToggle('enableAchievements');
  const canManage = hasPermission(PERMISSIONS.MANAGE_ECONOMY);
  const canGrant = hasPermission(PERMISSIONS.ECONOMY_GRANT);

  const [defs, setDefs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(null);
  const [itemDefs, setItemDefs] = useState([]);
  const [awardDefs, setAwardDefs] = useState([]);
  const [categoryForm, setCategoryForm] = useState({ slug: '', titleEn: '', titleRu: '', sortOrder: 0 });
  const [grantForm, setGrantForm] = useState({ userId: '', defId: '', level: 0 });

  const loadDefs = useCallback(async () => {
    try {
      const res = await fetchAdminAchievementDefs();
      setDefs(res?.defs || []);
      setCategories(res?.categories || []);
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Payload pickers read the rewards admin lists. Rewards may be off or
  // unconfigured — a failed read leaves the selects empty (the badge
  // itself never depends on them), it must not break this section.
  const loadPayloadDefs = useCallback(async () => {
    const [items, awards] = await Promise.allSettled([fetchAdminItemDefs(), fetchAdminAwardDefs()]);
    if (items.status === 'fulfilled') setItemDefs(items.value?.items || []);
    if (awards.status === 'fulfilled') setAwardDefs(awards.value?.items || []);
  }, []);

  useEffect(() => {
    loadDefs();
    if (canManage) loadPayloadDefs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const conditionLabel = (type) => t(`admin.achievements.condition_${type}`);

  const submitDef = async () => {
    if (!form) return;
    const levels = form.mode === 'levels'
      ? form.levels.map((level, index) => ({
        level: index + 1,
        threshold: Number(level.threshold) || 0,
        title: { en: level.titleEn || '', ru: level.titleRu || '' },
        icon: level.icon || '',
        payload_item_def_id: level.payloadItemDefId || '',
        payload_award_def_id: level.payloadAwardDefId || '',
        payload_currency: Number(level.payloadCurrency) || 0,
      }))
      : [];
    if (form.mode === 'levels'
      && (levels.length === 0 || levels.some((level, index) => level.threshold <= 0
        || (index > 0 && level.threshold <= levels[index - 1].threshold)))) {
      showToast(t('admin.achievements.levels_invalid'), 'danger');
      return;
    }
    // Payload placement: single mode carries it on the definition,
    // levels mode carries it per level (the unused side is sent empty
    // so switching modes never leaves a stale payload behind).
    const payload = {
      title: { en: form.titleEn, ru: form.titleRu },
      description: { en: form.descEn, ru: form.descRu },
      icon: form.icon || '',
      image_url: form.imageUrl || '',
      color: form.color || '',
      category_id: form.categoryId || '',
      secret: Boolean(form.secret),
      enabled: form.enabled !== false,
      sort_order: Number(form.sortOrder) || 0,
      condition_type: form.conditionType,
      condition_target: TARGET_CONDITIONS.includes(form.conditionType)
        ? (form.conditionTarget || '').trim()
        : '',
      mode: form.mode,
      threshold: form.mode === 'single' ? Number(form.threshold) || 0 : 0,
      levels,
      payload_item_def_id: form.mode === 'single' ? form.payloadItemDefId || '' : '',
      payload_award_def_id: form.mode === 'single' ? form.payloadAwardDefId || '' : '',
      payload_currency: form.mode === 'single' ? Number(form.payloadCurrency) || 0 : 0,
    };
    try {
      if (form.id) {
        await updateAchievementDef({ id: form.id, ...payload });
      } else {
        await createAchievementDef(payload);
      }
      showToast(t('admin.achievements.toast_saved'), 'success');
      setForm(null);
      loadDefs();
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const editDef = (d) => setForm({
    id: d.id,
    titleEn: d.title?.en || '',
    titleRu: d.title?.ru || '',
    descEn: d.description?.en || '',
    descRu: d.description?.ru || '',
    icon: d.icon || '',
    imageUrl: d.image_url || '',
    color: d.color || '',
    categoryId: d.category_id || '',
    secret: Boolean(d.secret),
    enabled: Boolean(d.enabled),
    sortOrder: d.sort_order ?? 0,
    conditionType: d.condition_type || 'posts',
    conditionTarget: d.condition_target || '',
    mode: d.mode === 'levels' ? 'levels' : 'single',
    threshold: d.threshold ?? 1,
    levels: (d.levels || []).length > 0
      ? [...d.levels]
        .sort((a, b) => (a.level || 0) - (b.level || 0))
        .map((level) => ({
          threshold: level.threshold ?? 1,
          titleEn: level.title?.en || '',
          titleRu: level.title?.ru || '',
          icon: level.icon || '',
          payloadItemDefId: level.payload_item_def_id || '',
          payloadAwardDefId: level.payload_award_def_id || '',
          payloadCurrency: level.payload_currency ?? 0,
        }))
      : [emptyLevel()],
    payloadItemDefId: d.payload_item_def_id || '',
    payloadAwardDefId: d.payload_award_def_id || '',
    payloadCurrency: d.payload_currency ?? 0,
  });

  const submitCategory = async () => {
    if (!categoryForm.slug.trim() || !categoryForm.titleEn.trim()) return;
    try {
      await createAchievementCategory({
        slug: categoryForm.slug.trim(),
        title: { en: categoryForm.titleEn, ru: categoryForm.titleRu },
        sort_order: Number(categoryForm.sortOrder) || 0,
      });
      showToast(t('admin.achievements.toast_saved'), 'success');
      setCategoryForm({ slug: '', titleEn: '', titleRu: '', sortOrder: 0 });
      loadDefs();
    } catch (err) {
      showToast(err?.message || t('admin.achievements.toast_error'), 'danger');
    }
  };

  const submitGrant = async (revoke = false) => {
    const g = grantForm;
    if (!g.userId.trim() || !g.defId) return;
    try {
      const args = { userId: g.userId.trim(), defId: g.defId, level: Number(g.level) || 0 };
      if (revoke) {
        await adminRevokeAchievement(args);
      } else {
        await adminGrantAchievement(args);
      }
      showToast(t('admin.achievements.grant_success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.achievements.grant_error'), 'danger');
    }
  };

  const f = form || emptyForm();
  const set = (key) => (e) =>
    setForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const setLevel = (index, key) => (e) => {
    const value = e?.target ? e.target.value : e;
    setForm({
      ...f,
      levels: f.levels.map((level, i) => (i === index ? { ...level, [key]: value } : level)),
    });
  };

  const payloadFields = (idPrefix, values, onChange) => (
    <>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`${idPrefix}-payload-item`}>
          {t('admin.achievements.payload_item')}
        </label>
        <CustomSelect
          id={`${idPrefix}-payload-item`}
          value={values.payloadItemDefId || ''}
          onChange={(next) => onChange('payloadItemDefId')(next)}
          ariaLabel={t('admin.achievements.payload_item')}
          disabled={itemDefs.length === 0}
          options={[
            { value: '', label: '—' },
            ...itemDefs.map((d) => ({ value: d.id, label: localized(d.name) || d.id })),
          ]}
        />
      </div>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`${idPrefix}-payload-award`}>
          {t('admin.achievements.payload_award')}
        </label>
        <CustomSelect
          id={`${idPrefix}-payload-award`}
          value={values.payloadAwardDefId || ''}
          onChange={(next) => onChange('payloadAwardDefId')(next)}
          ariaLabel={t('admin.achievements.payload_award')}
          disabled={awardDefs.length === 0}
          options={[
            { value: '', label: '—' },
            ...awardDefs.map((d) => ({ value: d.id, label: localized(d.title) || d.id })),
          ]}
        />
      </div>
      <div className="ui-form__group">
        <label className="ui-form__label" htmlFor={`${idPrefix}-payload-currency`}>
          {t('admin.achievements.payload_currency')}
        </label>
        <input
          id={`${idPrefix}-payload-currency`}
          className="ui-form__control"
          type="number"
          min="0"
          step="1"
          value={values.payloadCurrency ?? 0}
          onChange={onChange('payloadCurrency')}
        />
      </div>
    </>
  );

  return (
    <>
      <AdminTabHeader
        icon={Medal}
        title={t('admin.achievements.title')}
        actions={canManage ? (
          <CreateActionButton
            label={t('admin.achievements.create')}
            clearForm={() => setForm(emptyForm())}
            fieldId="achievement-title-en"
          />
        ) : null}
      />
      {canManage && (
        <SystemToggleCard
          id="gamification-achievements-toggle"
          label={t('admin.gamification.achievements_toggle')}
          help={t('admin.gamification.achievements_toggle_help')}
          checked={achievementsToggle.enabled}
          busy={achievementsToggle.busy}
          onToggle={achievementsToggle.onToggle}
          notice={!achievementsToggle.enabled ? t('admin.gamification.achievements_disabled_note') : null}
        />
      )}
      <div className="ui-card ui-card--spacing">
        <div className="ui-card__body ui-form">
          {defs.length === 0 ? (
            <p className="ui-muted">{t('admin.achievements.empty')}</p>
          ) : (
            <ul className="ui-stack economy-admin__list">
              {defs.map((d) => (
                <li key={d.id} data-achievement-def-row="" className="ui-actions economy-admin__row">
                  <span>
                    {d.icon ? `${d.icon} ` : ''}
                    {localized(d.title) || d.id}
                    {` · ${conditionLabel(d.condition_type)}`}
                    {d.mode === 'levels'
                      ? ` · ${t('admin.achievements.mode_levels')} (${(d.levels || []).length})`
                      : ` · ${d.threshold ?? 0}`}
                    {d.secret ? ` · ${t('admin.achievements.secret')}` : ''}
                    {d.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => editDef(d)}
                    >
                      {t('common.edit')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canManage && (
            <>
              <h4 className="ui-subtitle economy-admin__section-title">
                {t(f.id ? 'admin.achievements.edit' : 'admin.achievements.create')}
              </h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitDef(); }}>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-title-en">
                    {t('admin.economy_settings.field_title_en')}
                  </label>
                  <input id="achievement-title-en" className="ui-form__control" value={f.titleEn} onChange={set('titleEn')} required />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-title-ru">
                    {t('admin.economy_settings.field_title_ru')}
                  </label>
                  <input id="achievement-title-ru" className="ui-form__control" value={f.titleRu} onChange={set('titleRu')} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-desc-en">
                    {t('admin.achievements.field_description_en')}
                  </label>
                  <textarea id="achievement-desc-en" className="ui-form__textarea" value={f.descEn} onChange={set('descEn')} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-desc-ru">
                    {t('admin.achievements.field_description_ru')}
                  </label>
                  <textarea id="achievement-desc-ru" className="ui-form__textarea" value={f.descRu} onChange={set('descRu')} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-icon">
                    {t('admin.economy_settings.field_icon')}
                  </label>
                  <input id="achievement-icon" className="ui-form__control" value={f.icon} onChange={set('icon')} />
                  <div className="ui-form__hint">{t('admin.achievements.field_icon_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-image-url">
                    {t('admin.achievements.field_image_url')}
                  </label>
                  <input id="achievement-image-url" className="ui-form__control" value={f.imageUrl} onChange={set('imageUrl')} />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-color">
                    {t('admin.achievements.field_color')}
                  </label>
                  <input id="achievement-color" className="ui-form__control" value={f.color} onChange={set('color')} />
                  <div className="ui-form__hint">{t('admin.achievements.field_color_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category">
                    {t('admin.achievements.category')}
                  </label>
                  <CustomSelect
                    id="achievement-category"
                    value={f.categoryId || ''}
                    onChange={(next) => set('categoryId')(next)}
                    ariaLabel={t('admin.achievements.category')}
                    options={[
                      { value: '', label: t('admin.achievements.category_none') },
                      ...categories.map((c) => ({ value: c.id, label: localized(c.title) || c.slug || c.id })),
                    ]}
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-condition">
                    {t('admin.achievements.condition')}
                  </label>
                  <CustomSelect
                    id="achievement-condition"
                    value={f.conditionType}
                    onChange={(next) => set('conditionType')(next)}
                    ariaLabel={t('admin.achievements.condition')}
                    options={ACHIEVEMENT_CONDITIONS.map((type) => ({
                      value: type,
                      label: conditionLabel(type),
                    }))}
                  />
                </div>
                {TARGET_CONDITIONS.includes(f.conditionType) && (
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="achievement-condition-target">
                      {t('admin.achievements.condition_target')}
                    </label>
                    <input
                      id="achievement-condition-target"
                      className="ui-form__control"
                      value={f.conditionTarget}
                      onChange={set('conditionTarget')}
                      required
                    />
                    <div className="ui-form__hint">{t('admin.achievements.condition_target_hint')}</div>
                  </div>
                )}
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-mode">
                    {t('admin.achievements.mode')}
                  </label>
                  <CustomSelect
                    id="achievement-mode"
                    value={f.mode}
                    onChange={(next) => set('mode')(next)}
                    ariaLabel={t('admin.achievements.mode')}
                    options={[
                      { value: 'single', label: t('admin.achievements.mode_single') },
                      { value: 'levels', label: t('admin.achievements.mode_levels') },
                    ]}
                  />
                  <div className="ui-form__hint">{t('admin.achievements.mode_hint')}</div>
                </div>
                {f.mode === 'single' ? (
                  <>
                    <div className="ui-form__group">
                      <label className="ui-form__label" htmlFor="achievement-threshold">
                        {t('admin.achievements.threshold')}
                      </label>
                      <input
                        id="achievement-threshold"
                        className="ui-form__control"
                        type="number"
                        min="0"
                        step="1"
                        value={f.threshold}
                        onChange={set('threshold')}
                      />
                      <div className="ui-form__hint">{t('admin.achievements.threshold_hint')}</div>
                    </div>
                    <h4 className="ui-subtitle economy-admin__section-title">
                      {t('admin.achievements.payload')}
                    </h4>
                    <div className="ui-form__hint">{t('admin.achievements.payload_hint')}</div>
                    {payloadFields('achievement', f, set)}
                  </>
                ) : (
                  <>
                    <h4 className="ui-subtitle economy-admin__section-title">
                      {t('admin.achievements.levels')}
                    </h4>
                    <div className="ui-form__hint">{t('admin.achievements.levels_hint')}</div>
                    {f.levels.map((level, index) => (
                      <div className="ui-card ui-card--spacing" key={index}>
                        <div className="ui-card__body ui-form">
                          <div className="ui-actions economy-admin__row">
                            <span className="ui-subtitle">
                              {t('admin.achievements.level_number', { level: index + 1 })}
                            </span>
                            <button
                              type="button"
                              className="ui-btn ui-btn--secondary ui-btn--sm"
                              disabled={f.levels.length <= 1}
                              onClick={() => setForm({
                                ...f,
                                levels: f.levels.filter((_, i) => i !== index),
                              })}
                            >
                              <Trash2 size={16} aria-hidden="true" /> {t('admin.achievements.level_remove')}
                            </button>
                          </div>
                          <div className="ui-form__group">
                            <label className="ui-form__label" htmlFor={`achievement-level-${index}-threshold`}>
                              {t('admin.achievements.threshold')}
                            </label>
                            <input
                              id={`achievement-level-${index}-threshold`}
                              className="ui-form__control"
                              type="number"
                              min="1"
                              step="1"
                              value={level.threshold}
                              onChange={setLevel(index, 'threshold')}
                              required
                            />
                          </div>
                          <div className="ui-form__group">
                            <label className="ui-form__label" htmlFor={`achievement-level-${index}-title-en`}>
                              {t('admin.achievements.level_title_en')}
                            </label>
                            <input
                              id={`achievement-level-${index}-title-en`}
                              className="ui-form__control"
                              value={level.titleEn}
                              onChange={setLevel(index, 'titleEn')}
                            />
                          </div>
                          <div className="ui-form__group">
                            <label className="ui-form__label" htmlFor={`achievement-level-${index}-title-ru`}>
                              {t('admin.achievements.level_title_ru')}
                            </label>
                            <input
                              id={`achievement-level-${index}-title-ru`}
                              className="ui-form__control"
                              value={level.titleRu}
                              onChange={setLevel(index, 'titleRu')}
                            />
                          </div>
                          <div className="ui-form__group">
                            <label className="ui-form__label" htmlFor={`achievement-level-${index}-icon`}>
                              {t('admin.achievements.level_icon')}
                            </label>
                            <input
                              id={`achievement-level-${index}-icon`}
                              className="ui-form__control"
                              value={level.icon}
                              onChange={setLevel(index, 'icon')}
                            />
                          </div>
                          {payloadFields(
                            `achievement-level-${index}`,
                            level,
                            (key) => setLevel(index, key),
                          )}
                        </div>
                      </div>
                    ))}
                    <div className="ui-actions">
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => setForm({ ...f, levels: [...f.levels, emptyLevel()] })}
                      >
                        <Plus size={16} aria-hidden="true" /> {t('admin.achievements.level_add')}
                      </button>
                    </div>
                    <div className="ui-form__hint">{t('admin.achievements.payload_hint')}</div>
                  </>
                )}
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-sort-order">
                    {t('admin.achievements.sort_order')}
                  </label>
                  <input
                    id="achievement-sort-order"
                    className="ui-form__control"
                    type="number"
                    step="1"
                    value={f.sortOrder}
                    onChange={set('sortOrder')}
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-switch" htmlFor="achievement-secret">
                    <input
                      type="checkbox"
                      id="achievement-secret"
                      className="ui-switch__input"
                      checked={Boolean(f.secret)}
                      onChange={set('secret')}
                    />
                    {t('admin.achievements.secret')}
                  </label>
                  <div className="ui-form__hint">{t('admin.achievements.secret_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-switch" htmlFor="achievement-enabled">
                    <input
                      type="checkbox"
                      id="achievement-enabled"
                      className="ui-switch__input"
                      checked={f.enabled !== false}
                      onChange={set('enabled')}
                    />
                    {t('admin.economy_settings.enabled_label')}
                  </label>
                </div>
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                    {t(f.id ? 'common.save' : 'admin.achievements.create')}
                  </button>
                </div>
              </form>

              <h4 className="ui-subtitle economy-admin__section-title">
                {t('admin.achievements.category_create')}
              </h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitCategory(); }}>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-slug">
                    {t('admin.achievements.category_slug')}
                  </label>
                  <input
                    id="achievement-category-slug"
                    className="ui-form__control"
                    value={categoryForm.slug}
                    onChange={(e) => setCategoryForm({ ...categoryForm, slug: e.target.value })}
                    required
                  />
                  <div className="ui-form__hint">{t('admin.achievements.category_slug_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-title-en">
                    {t('admin.economy_settings.field_title_en')}
                  </label>
                  <input
                    id="achievement-category-title-en"
                    className="ui-form__control"
                    value={categoryForm.titleEn}
                    onChange={(e) => setCategoryForm({ ...categoryForm, titleEn: e.target.value })}
                    required
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-title-ru">
                    {t('admin.economy_settings.field_title_ru')}
                  </label>
                  <input
                    id="achievement-category-title-ru"
                    className="ui-form__control"
                    value={categoryForm.titleRu}
                    onChange={(e) => setCategoryForm({ ...categoryForm, titleRu: e.target.value })}
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-category-sort-order">
                    {t('admin.achievements.sort_order')}
                  </label>
                  <input
                    id="achievement-category-sort-order"
                    className="ui-form__control"
                    type="number"
                    step="1"
                    value={categoryForm.sortOrder}
                    onChange={(e) => setCategoryForm({ ...categoryForm, sortOrder: e.target.value })}
                  />
                </div>
                <div className="ui-actions">
                  <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
                    {t('admin.achievements.category_create')}
                  </button>
                </div>
              </form>
            </>
          )}

          {canGrant && (
            <>
              <h4 className="ui-subtitle economy-admin__section-title">
                {t('admin.achievements.grant_title')}
              </h4>
              <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitGrant(false); }}>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-grant-user">
                    {t('admin.achievements.grant_user')}
                  </label>
                  <input
                    id="achievement-grant-user"
                    className="ui-form__control"
                    value={grantForm.userId}
                    onChange={(e) => setGrantForm({ ...grantForm, userId: e.target.value })}
                  />
                  <div className="ui-form__hint">{t('admin.achievements.grant_user_hint')}</div>
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-grant-def">
                    {t('admin.achievements.title')}
                  </label>
                  <CustomSelect
                    id="achievement-grant-def"
                    value={grantForm.defId}
                    onChange={(next) => setGrantForm({ ...grantForm, defId: next })}
                    ariaLabel={t('admin.achievements.title')}
                    disabled={defs.length === 0}
                    options={[
                      { value: '', label: '—' },
                      ...defs.map((d) => ({ value: d.id, label: localized(d.title) || d.id })),
                    ]}
                  />
                </div>
                <div className="ui-form__group">
                  <label className="ui-form__label" htmlFor="achievement-grant-level">
                    {t('admin.achievements.grant_level')}
                  </label>
                  <input
                    id="achievement-grant-level"
                    className="ui-form__control"
                    type="number"
                    min="0"
                    step="1"
                    value={grantForm.level}
                    onChange={(e) => setGrantForm({ ...grantForm, level: e.target.value })}
                  />
                  <div className="ui-form__hint">{t('admin.achievements.grant_level_hint')}</div>
                </div>
                <div className="ui-actions">
                  <button
                    type="submit"
                    className="ui-btn ui-btn--primary ui-btn--sm"
                    disabled={!grantForm.userId.trim() || !grantForm.defId}
                  >
                    {t('admin.achievements.grant_btn')}
                  </button>
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    disabled={!grantForm.userId.trim() || !grantForm.defId}
                    onClick={() => submitGrant(true)}
                  >
                    {t('admin.achievements.revoke_btn')}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </>
  );
};

export default AchievementsSection;
