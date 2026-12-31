import React, { useState } from 'react';
import { GripVertical, Trophy } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useToast } from '../../contexts/ToastProvider';
import { saveTopPageSettings, topSettingsPatch } from '../../api/top-settings';
import { TOP_CATALOG, topTitleKey } from '../../api/tops';
import AdminTabHeader from './AdminTabHeader';

/**
 * Top page settings (PLAN_TOP_PAGE.md): the page switch and the
 * narrowing configurator. The admin may only disable catalog tops and
 * reorder them; a top whose system is off is marked as such and stays
 * hidden on the page until that system is enabled, whatever its
 * switch here says. The write is one partial global-settings PATCH.
 */
const SYSTEM_SETTING = {
  game_topics: 'enableGameTopics',
  reputation: 'enableReputation',
  economy: 'enableEconomy',
  rewards: 'enableRewards',
  achievements: 'enableAchievements',
};

const normalizeOrder = (order) => {
  const seen = new Set();
  const out = [];
  for (const id of order || []) {
    if (TOP_CATALOG.some((entry) => entry.id === id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  for (const entry of TOP_CATALOG) {
    if (!seen.has(entry.id)) out.push(entry.id);
  }
  return out;
};

const TopPageSettings = () => {
  const { t } = useI18n();
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const [edits, setEdits] = useState({});
  const initial = {
    enabled: Boolean(settings?.enableTopPage),
    order: normalizeOrder(settings?.topPageConfig?.order),
    disabled: settings?.topPageConfig?.disabled || [],
  };
  const draft = { ...initial, ...edits };
  const { enabled, order, disabled } = draft;
  const patch = topSettingsPatch(initial, draft);
  const [saving, setSaving] = useState(false);
  const canSave = !saving && Object.keys(patch).length > 0;
  const [draggingId, setDraggingId] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  // Keep only real edits so reverting a field lets later snapshots update it.
  const change = (values) => {
    const delta = topSettingsPatch(initial, { ...draft, ...values });
    setEdits({
      ...(delta.enableTopPage !== undefined ? { enabled: delta.enableTopPage } : {}),
      ...delta.topPageConfig,
    });
  };

  // Drag & drop reorder, same pattern as the sticker groups in SmilesTab.
  const handleDragStart = (e, id) => {
    setDraggingId(id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverIndex(index);
  };

  const handleDrop = (e, targetIndex) => {
    e.preventDefault();
    if (draggingId === null) return;
    const sourceIndex = order.indexOf(draggingId);
    if (sourceIndex !== -1 && sourceIndex !== targetIndex) {
      const next = [...order];
      const [moved] = next.splice(sourceIndex, 1);
      next.splice(targetIndex, 0, moved);
      change({ order: next });
    }
    setDraggingId(null);
    setDragOverIndex(null);
  };

  const handleDragEnd = () => {
    setDraggingId(null);
    setDragOverIndex(null);
  };

  const toggleTop = (id, on) => {
    change({ disabled: on ? disabled.filter((x) => x !== id) : [...disabled, id] });
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await saveTopPageSettings(patch, user?.uid);
      setEdits({});
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.settings.error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-stack ui-stack--md admin-settings-tab">
      <AdminTabHeader
        icon={Trophy}
        title={t('admin.settings.subtab_tops')}
        description={t('admin.settings.tops_enable_help')}
        actions={(
          <label className="ui-switch" htmlFor="top-page-switch">
            <input
              type="checkbox"
              id="top-page-switch"
              className="ui-switch__input"
              disabled={saving}
              checked={enabled}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            {t('admin.settings.tops_enable')}
          </label>
        )}
      />
      <div className="ui-card">
        <div className="ui-card__body">
          <form className="ui-form" onSubmit={(e) => e.preventDefault()}>
            <div className="ui-settings-list">
              <div className="ui-setting">
                <h3 className="ui-subtitle">{t('admin.settings.tops_configurator')}</h3>
                <div className="ui-setting__hint">{t('admin.settings.tops_configurator_help')}</div>
                <div className="ui-stack tops-admin__list">
                  {order.map((id, index) => {
                    const entry = TOP_CATALOG.find((x) => x.id === id);
                    const systemOff = entry?.system
                      && !settings?.[SYSTEM_SETTING[entry.system]];
                    return (
                      <div
                        key={id}
                        className={`tops-admin__row${draggingId === id ? ' tops-admin__row--dragging' : ''}${dragOverIndex === index && draggingId !== id ? ' tops-admin__row--drag-over' : ''}`}
                        data-top={id}
                        draggable={!saving}
                        onDragStart={(e) => handleDragStart(e, id)}
                        onDragOver={(e) => handleDragOver(e, index)}
                        onDragLeave={() => setDragOverIndex(null)}
                        onDrop={(e) => handleDrop(e, index)}
                        onDragEnd={handleDragEnd}
                      >
                        <span className="tops-admin__grip" aria-hidden="true">
                          <GripVertical size={16} />
                        </span>
                        <label className="ui-switch" htmlFor={`top-switch-${id}`}>
                          <input
                            type="checkbox"
                            id={`top-switch-${id}`}
                            className="ui-switch__input"
                            disabled={saving}
                            checked={!disabled.includes(id)}
                            onChange={(e) => toggleTop(id, e.target.checked)}
                          />
                          {t(topTitleKey(id))}
                        </label>
                        {systemOff && (
                          <span className="ui-muted tops-admin__system-off">
                            {t('admin.settings.tops_system_off', {
                              system: t(`admin.settings.tops_system_${entry.system}`),
                            })}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="ui-actions">
              <button
                type="button"
                className="ui-btn ui-btn--primary admin-btn--wide"
                onClick={save}
                disabled={!canSave}
              >
                {saving ? t('admin.settings.saving') : t('admin.settings.save_btn')}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default TopPageSettings;
