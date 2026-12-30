import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Pencil, Trash2, ListPlus } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import {
  fetchProfileFieldDefinitions,
  createProfileFieldDefinition,
  updateProfileFieldDefinition,
  deleteProfileFieldDefinition,
  fetchAdminRoles,
} from '../../api/admin';
import { resolveField } from '../../utils/text';
import ForumModal from '../common/ForumModal';
import ConfirmModal from '../common/ConfirmModal';
import { CustomSelect } from '../common/CustomSelect';
import { TooltipTrigger } from '../common/Tooltip';
import AdminTabHeader from './AdminTabHeader';
import AdminListHead from './AdminListHead';
import './ProfileFieldsTab.css';

// Custom profile field definitions (CONCEPT_CUSTOM_PROFILE_FIELDS.md §8):
// the admin surface that mints, edits and deactivates fields. Definitions
// only — VALUES are edited on the member's own profile page (§5), never
// here.
//
// Theming: shared .ui-* primitives carry every control (ui-card, ui-form,
// ui-btn, ui-switch, ui-badge); this tab's CSS holds only the grid delta.
// No tables — the list is a definition grid like the other admin grids.
// Validation appears only after a save attempt (the admin-wide rule), and
// long explanations live in hints under the field, placeholders stay short.

const TYPES = ['text', 'textarea', 'url', 'image_url', 'html'];
const TYPE_CEILINGS = { text: 256, textarea: 4096, url: 512, image_url: 512, html: 16384 };
const VISIBILITIES = ['all', 'members', 'roles'];
const KEY_PATTERN = /^[a-z0-9_]{1,64}$/;

const emptyForm = () => ({
  key: '',
  labelEn: '',
  labelRu: '',
  type: 'text',
  maxLength: '',
  placeholderEn: '',
  placeholderRu: '',
  sortOrder: '',
  isActive: true,
  showInProfile: true,
  showInPosts: false,
  hideLabelInPosts: false,
  cssOnlyInPosts: false,
  visibility: 'all',
  visibleRoles: [],
  ownerCanEdit: true,
});

const formFromDefinition = (def) => ({
  key: def.key || '',
  labelEn: typeof def.label === 'object' && def.label ? (def.label.en || '') : (typeof def.label === 'string' ? def.label : ''),
  labelRu: typeof def.label === 'object' && def.label ? (def.label.ru || '') : '',
  type: def.type || 'text',
  maxLength: def.max_length ? String(def.max_length) : '',
  placeholderEn: typeof def.placeholder === 'object' && def.placeholder ? (def.placeholder.en || '') : '',
  placeholderRu: typeof def.placeholder === 'object' && def.placeholder ? (def.placeholder.ru || '') : '',
  sortOrder: def.sort_order ? String(def.sort_order) : '',
  isActive: def.is_active !== false,
  showInProfile: def.show_in_profile !== false,
  showInPosts: def.show_in_posts === true,
  hideLabelInPosts: def.hide_label_in_posts === true,
  cssOnlyInPosts: def.css_only_in_posts === true,
  visibility: def.visibility || 'all',
  visibleRoles: Array.isArray(def.visible_roles) ? def.visible_roles : [],
  ownerCanEdit: def.owner_can_edit !== false,
});

const bilingual = (en, ru) => {
  const out = {};
  if (en.trim()) out.en = en.trim();
  if (ru.trim()) out.ru = ru.trim();
  return out;
};

export default function ProfileFieldsTab() {
  const { t, lang } = useI18n();
  const { showToast } = useToast();

  const [fields, setFields] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const [confirmState, setConfirmState] = useState({ show: false, title: '', message: '', onConfirm: null });

  const refresh = useCallback(async () => {
    try {
      const [defs, roleRows] = await Promise.all([
        fetchProfileFieldDefinitions(),
        fetchAdminRoles().catch(() => []),
      ]);
      setFields(defs);
      setRoles(roleRows);
      setError('');
    } catch (err) {
      console.error(err);
      setError(t('admin.profile_fields.error_load'));
    }
  }, [t]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    refresh().finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [refresh]);

  const typeOptions = useMemo(
    () => TYPES.map((value) => ({ value, label: t(`admin.profile_fields.type_${value}`) })),
    [t],
  );
  const visibilityOptions = useMemo(
    () => VISIBILITIES.map((value) => ({ value, label: t(`admin.profile_fields.visibility_${value}`) })),
    [t],
  );
  const roleOptions = useMemo(
    () => roles.map((role) => ({
      value: role.id,
      label: resolveField(role.name, lang) || role.id,
    })),
    [roles, lang],
  );

  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  const openEdit = (def) => {
    setEditing(def);
    setForm(formFromDefinition(def));
    setSubmitAttempted(false);
    setModalOpen(true);
  };

  // Validation runs only after a save attempt (the admin-wide rule): the
  // form never nags while typing, and a failed attempt marks the faulty
  // fields instead of silently doing nothing.
  const validate = () => {
    const errors = {};
    if (!editing && !KEY_PATTERN.test(form.key.trim())) {
      errors.key = t('admin.profile_fields.err_key_format');
    }
    if (!TYPES.includes(form.type)) {
      errors.type = t('admin.profile_fields.err_type');
    }
    if (!form.labelEn.trim() && !form.labelRu.trim()) {
      errors.label = t('admin.profile_fields.err_label');
    }
    const ceiling = TYPE_CEILINGS[form.type] || 0;
    const maxLength = Number(form.maxLength);
    if (ceiling > 0 && maxLength > ceiling) {
      errors.maxLength = t('admin.profile_fields.err_max_length');
    }
    return errors;
  };

  const fieldErrors = submitAttempted ? validate() : {};

  const handleSave = async () => {
    if (saving) return;
    setSubmitAttempted(true);
    const errors = validate();
    if (Object.keys(errors).length > 0) return;

    const payload = {
      label: bilingual(form.labelEn, form.labelRu),
      type: form.type,
      max_length: form.maxLength === '' ? 0 : Number(form.maxLength),
      placeholder: bilingual(form.placeholderEn, form.placeholderRu),
      sort_order: form.sortOrder === '' ? 0 : Number(form.sortOrder),
      is_active: form.isActive,
      show_in_profile: form.showInProfile,
      show_in_posts: form.showInPosts,
      hide_label_in_posts: form.hideLabelInPosts,
      css_only_in_posts: form.type === 'image_url' && form.cssOnlyInPosts,
      visibility: form.visibility,
      visible_roles: form.visibility === 'roles' ? form.visibleRoles : [],
      owner_can_edit: form.ownerCanEdit,
    };
    if (!editing) payload.key = form.key.trim();

    setSaving(true);
    try {
      if (editing) {
        await updateProfileFieldDefinition(editing.id, payload);
        showToast(t('admin.profile_fields.toast_saved'), 'success');
      } else {
        await createProfileFieldDefinition(payload);
        showToast(t('admin.profile_fields.toast_created'), 'success');
      }
      setModalOpen(false);
      await refresh();
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('admin.profile_fields.toast_error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (def) => {
    if ((def.filled_count || 0) > 0) {
      setConfirmState({
        show: true,
        title: t('admin.profile_fields.confirm_delete_title'),
        message: t('admin.profile_fields.confirm_delete_has_values', { key: def.key }),
        onConfirm: null,
      });
      return;
    }
    setConfirmState({
      show: true,
      title: t('admin.profile_fields.confirm_delete_title'),
      message: t('admin.profile_fields.confirm_delete_message', { key: def.key }),
      onConfirm: async () => {
        try {
          await deleteProfileFieldDefinition(def.id);
          showToast(t('admin.profile_fields.toast_deleted'), 'success');
          await refresh();
        } catch (err) {
          console.error(err);
          showToast(err?.message || t('admin.profile_fields.toast_delete_error'), 'danger');
        }
      },
    });
  };

  const handleToggleActive = async (def) => {
    try {
      await updateProfileFieldDefinition(def.id, { is_active: !(def.is_active !== false) });
      showToast(t('admin.profile_fields.toast_saved'), 'success');
      await refresh();
    } catch (err) {
      console.error(err);
      showToast(err?.message || t('admin.profile_fields.toast_error'), 'danger');
    }
  };

  const exampleHint = t('admin.profile_fields.example_hint', {
    value: t(`admin.profile_fields.example_${form.type}`),
    key: editing ? editing.key : (form.key.trim() || 'key'),
    profile: t('admin.profile_fields.form_show_in_profile'),
    posts: t('admin.profile_fields.form_show_in_posts'),
  });

  const switchRow = (id, labelKey, hintKey, checked, onChange, { sub = false, disabled = false } = {}) => (
    <div className={`ui-setting${sub ? ' ui-setting--sub' : ''}`}>
      <label className={`ui-switch${sub ? ' ui-switch--sm' : ''}${disabled ? ' ui-switch--disabled' : ''}`} htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          className="ui-switch__input"
          checked={checked}
          disabled={saving || disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{t(labelKey)}</span>
      </label>
      {hintKey && <div className="ui-setting__hint">{t(hintKey)}</div>}
    </div>
  );

  return (
    <div className="ui-stack ui-stack--md profile-fields-tab">
      <AdminTabHeader
        icon={ListPlus}
        title={t('admin.tabs.profile_fields')}
        description={t('admin.profile_fields.desc')}
      />

      <AdminListHead
        title={t('admin.profile_fields.list_title')}
        action={(
          <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" onClick={openCreate}>
            <Plus size={16} aria-hidden="true" />
            <span>{t('admin.profile_fields.create_btn')}</span>
          </button>
        )}
      />

      {error && <div className="ui-notice ui-notice--danger">{error}</div>}

      {loading ? (
        <p className="ui-muted">{t('admin.profile_fields.loading')}</p>
      ) : fields.length === 0 ? (
        <p className="ui-muted">{t('admin.profile_fields.empty')}</p>
      ) : (
        <div className="profile-fields-grid">
          {fields.map((def) => {
            const isActive = def.is_active !== false;
            const label = resolveField(def.label, lang) || def.key;
            return (
              <article key={def.id} className="ui-card profile-fields-card">
                <div className="ui-card__body profile-fields-card__body">
                  <div className="profile-fields-card__head">
                    <span className="profile-fields-card__title">{label}</span>
                    <span className={`ui-badge ui-badge--inline${isActive ? '' : ' ui-badge--secondary'}`}>
                      {isActive ? t('admin.profile_fields.on') : t('admin.profile_fields.off')}
                    </span>
                  </div>
                  <dl className="profile-fields-meta">
                    <div className="profile-fields-meta__row">
                      <dt>{t('admin.profile_fields.col_key')}</dt>
                      <dd>
                        {/* No pf-<key> here: the theme contract lives on
                            value rows (profile, posts, edit form). A
                            custom theme must never have to hook the admin. */}
                        <code>{def.key}</code>
                      </dd>
                    </div>
                    <div className="profile-fields-meta__row">
                      <dt>{t('admin.profile_fields.col_type')}</dt>
                      <dd>{t(`admin.profile_fields.type_${def.type}`)}</dd>
                    </div>
                    <div className="profile-fields-meta__row">
                      <dt>{t('admin.profile_fields.col_visibility')}</dt>
                      <dd>{t(`admin.profile_fields.visibility_${def.visibility || 'all'}`)}</dd>
                    </div>
                    <div className="profile-fields-meta__row">
                      <dt>{t('admin.profile_fields.col_filled')}</dt>
                      <dd>{def.filled_count || 0}</dd>
                    </div>
                  </dl>
                  <div className="ui-actions">
                    <TooltipTrigger content={t('admin.profile_fields.edit_btn')}>
                      <button type="button" className="ui-btn ui-btn--secondary ui-btn--icon" aria-label={t('admin.profile_fields.edit_btn')} onClick={() => openEdit(def)}>
                        <Pencil size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipTrigger content={isActive ? t('admin.profile_fields.deactivate_btn') : t('admin.profile_fields.activate_btn')}>
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary ui-btn--sm"
                        onClick={() => handleToggleActive(def)}
                      >
                        <span>{isActive ? t('admin.profile_fields.deactivate_btn') : t('admin.profile_fields.activate_btn')}</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipTrigger content={t('admin.profile_fields.delete_btn')}>
                      <button type="button" className="ui-btn ui-btn--danger ui-btn--icon" aria-label={t('admin.profile_fields.delete_btn')} onClick={() => handleDelete(def)}>
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ForumModal
        show={modalOpen}
        onHide={() => setModalOpen(false)}
        title={editing ? t('admin.profile_fields.edit_btn') : t('admin.profile_fields.create_btn')}
        size="lg"
        footer={(
          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={handleSave}
              disabled={saving}
            >
              <span>{saving ? t('common.loading') : t('admin.profile_fields.save_btn')}</span>
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--outline-secondary"
              onClick={() => setModalOpen(false)}
              disabled={saving}
            >
              <span>{t('admin.profile_fields.cancel_btn')}</span>
            </button>
          </div>
        )}
      >
        <div className="ui-form">
          {!editing && (
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="profile-field-key">
                {t('admin.profile_fields.form_key')}
              </label>
              <input
                id="profile-field-key"
                type="text"
                className={`ui-form__control${fieldErrors.key ? ' ui-form__control--invalid' : ''}`}
                value={form.key}
                disabled={saving}
                onChange={(e) => setField('key', e.target.value)}
              />
              <div className="ui-form__hint">{t('admin.profile_fields.form_key_hint')}</div>
              {fieldErrors.key && <div className="ui-form__error" role="alert">{fieldErrors.key}</div>}
            </div>
          )}

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-label-en">
              {t('admin.profile_fields.form_label_en')}
            </label>
            <input
              id="profile-field-label-en"
              type="text"
              className={`ui-form__control${fieldErrors.label ? ' ui-form__control--invalid' : ''}`}
              value={form.labelEn}
              disabled={saving}
              onChange={(e) => setField('labelEn', e.target.value)}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-label-ru">
              {t('admin.profile_fields.form_label_ru')}
            </label>
            <input
              id="profile-field-label-ru"
              type="text"
              className={`ui-form__control${fieldErrors.label ? ' ui-form__control--invalid' : ''}`}
              value={form.labelRu}
              disabled={saving}
              onChange={(e) => setField('labelRu', e.target.value)}
            />
            <div className="ui-form__hint">{t('admin.profile_fields.form_label_hint')}</div>
            {fieldErrors.label && <div className="ui-form__error" role="alert">{fieldErrors.label}</div>}
          </div>

          <div className="ui-form__group">
            <span className="ui-form__label" id="profile-field-type-label">
              {t('admin.profile_fields.form_type')}
            </span>
            <CustomSelect
              id="profile-field-type"
              ariaLabelledBy="profile-field-type-label"
              value={form.type}
              options={typeOptions}
              disabled={saving}
              onChange={(value) => setField('type', value)}
            />
            <div className="ui-form__hint">{t('admin.profile_fields.form_type_hint')}</div>
            {fieldErrors.type && <div className="ui-form__error" role="alert">{fieldErrors.type}</div>}
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-max-length">
              {t('admin.profile_fields.form_max_length')}
            </label>
            <input
              id="profile-field-max-length"
              type="number"
              min={0}
              className={`ui-form__control${fieldErrors.maxLength ? ' ui-form__control--invalid' : ''}`}
              value={form.maxLength}
              disabled={saving}
              onChange={(e) => setField('maxLength', e.target.value)}
            />
            <div className="ui-form__hint">{t('admin.profile_fields.form_max_length_hint')}</div>
            {fieldErrors.maxLength && <div className="ui-form__error" role="alert">{fieldErrors.maxLength}</div>}
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-placeholder-en">
              {t('admin.profile_fields.form_placeholder_en')}
            </label>
            <input
              id="profile-field-placeholder-en"
              type="text"
              className="ui-form__control"
              value={form.placeholderEn}
              disabled={saving}
              onChange={(e) => setField('placeholderEn', e.target.value)}
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-placeholder-ru">
              {t('admin.profile_fields.form_placeholder_ru')}
            </label>
            <input
              id="profile-field-placeholder-ru"
              type="text"
              className="ui-form__control"
              value={form.placeholderRu}
              disabled={saving}
              onChange={(e) => setField('placeholderRu', e.target.value)}
            />
            <div className="ui-form__hint">{t('admin.profile_fields.form_placeholder_hint')}</div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="profile-field-sort-order">
              {t('admin.profile_fields.form_sort_order')}
            </label>
            <input
              id="profile-field-sort-order"
              type="number"
              className="ui-form__control"
              value={form.sortOrder}
              disabled={saving}
              onChange={(e) => setField('sortOrder', e.target.value)}
            />
          </div>

          <div className="ui-settings-list">
            {switchRow('profile-field-active', 'admin.profile_fields.form_is_active', 'admin.profile_fields.form_is_active_hint', form.isActive, (v) => setField('isActive', v))}
            {switchRow('profile-field-show-profile', 'admin.profile_fields.form_show_in_profile', null, form.showInProfile, (v) => setField('showInProfile', v))}
            {switchRow('profile-field-show-posts', 'admin.profile_fields.form_show_in_posts', 'admin.profile_fields.form_show_in_posts_hint', form.showInPosts, (v) => setField('showInPosts', v))}
            {form.type === 'image_url' && switchRow(
              'profile-field-css-only', 'admin.profile_fields.form_css_only', 'admin.profile_fields.form_css_only_hint',
              form.cssOnlyInPosts, (v) => setField('cssOnlyInPosts', v), { sub: true, disabled: !form.showInPosts },
            )}
            {(form.type !== 'image_url' || !form.cssOnlyInPosts) && switchRow('profile-field-hide-label-posts', 'admin.profile_fields.form_hide_label_in_posts', 'admin.profile_fields.form_hide_label_in_posts_hint', form.hideLabelInPosts, (v) => setField('hideLabelInPosts', v), { sub: true, disabled: !form.showInPosts })}
            {switchRow('profile-field-owner-edit', 'admin.profile_fields.form_owner_can_edit', 'admin.profile_fields.form_owner_can_edit_hint', form.ownerCanEdit, (v) => setField('ownerCanEdit', v))}
          </div>

          <div className="ui-form__group">
            <span className="ui-form__label" id="profile-field-visibility-label">
              {t('admin.profile_fields.form_visibility')}
            </span>
            <CustomSelect
              id="profile-field-visibility"
              ariaLabelledBy="profile-field-visibility-label"
              value={form.visibility}
              options={visibilityOptions}
              disabled={saving}
              onChange={(value) => setField('visibility', value)}
            />
            <div className="ui-form__hint">{t('admin.profile_fields.form_visibility_hint')}</div>
          </div>

          {form.visibility === 'roles' && (
            <div className="ui-form__group">
              <span className="ui-form__label" id="profile-field-visible-roles-label">
                {t('admin.profile_fields.form_visible_roles')}
              </span>
              {roleOptions.length === 0 ? (
                <div className="ui-form__hint">{t('admin.profile_fields.no_roles')}</div>
              ) : (
                <div className="ui-settings-list" role="group" aria-labelledby="profile-field-visible-roles-label">
                  {roleOptions.map((option) => (
                    <div className="ui-setting" key={option.value}>
                      <label className="ui-switch" htmlFor={`profile-field-role-${option.value}`}>
                        <input
                          id={`profile-field-role-${option.value}`}
                          type="checkbox"
                          className="ui-switch__input"
                          checked={form.visibleRoles.includes(option.value)}
                          disabled={saving}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...form.visibleRoles, option.value]
                              : form.visibleRoles.filter((roleId) => roleId !== option.value);
                            setField('visibleRoles', next);
                          }}
                        />
                        <span>{option.label}</span>
                      </label>
                    </div>
                  ))}
                </div>
              )}
              <div className="ui-form__hint">{t('admin.profile_fields.form_visible_roles_hint')}</div>
            </div>
          )}

          <div className="ui-form__hint">{exampleHint}</div>
          {form.type === 'image_url' && (
            <div className="ui-form__hint">
              {t('admin.profile_fields.image_variable_hint', { key: KEY_PATTERN.test(form.key.trim()) ? form.key.trim() : 'key' })}
            </div>
          )}
        </div>
      </ForumModal>

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
}

