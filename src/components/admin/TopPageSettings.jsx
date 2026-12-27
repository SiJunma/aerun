import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Trophy } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useToast } from '../../contexts/ToastProvider';
import { updateGlobalSettings } from '../../api/admin';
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
  const [enabled, setEnabled] = useState(false);
  const [order, setOrder] = useState(() => TOP_CATALOG.map((entry) => entry.id));
  const [disabled, setDisabled] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setEnabled(Boolean(settings?.enableTopPage));
    setOrder(normalizeOrder(settings?.topPageConfig?.order));
    setDisabled(settings?.topPageConfig?.disabled || []);
  }, [settings?.enableTopPage, settings?.topPageConfig]);

  const move = (index, delta) => {
    const next = [...order];
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    setOrder(next);
  };

  const toggleTop = (id, on) => {
    setDisabled((prev) => (on ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const save = async () => {
    setSaving(true);
    try {
      await updateGlobalSettings(
        { enableTopPage: enabled, topPageConfig: { order, disabled } },
        user?.uid,
      );
      showToast(t('admin.settings.success'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.settings.error'), 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="ui-stack ui-stack--xl admin-settings-tab">
      <AdminTabHeader icon={Trophy} title={t('admin.settings.subtab_tops')} />
      <div className="ui-card">
        <div className="ui-card__body">
          <form className="ui-form" onSubmit={(e) => e.preventDefault()}>
            <div className="ui-settings-list">
              <div className="ui-setting">
                <label className="ui-switch" htmlFor="top-page-switch">
                  <input
                    type="checkbox"
                    id="top-page-switch"
                    className="ui-switch__input"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  {t('admin.settings.tops_enable')}
                </label>
                <div className="ui-setting__hint">{t('admin.settings.tops_enable_help')}</div>
              </div>
              <div className="ui-setting">
                <div className="ui-form__label">{t('admin.settings.tops_configurator')}</div>
                <div className="ui-setting__hint">{t('admin.settings.tops_configurator_help')}</div>
                <div className="ui-stack tops-admin__list">
                  {order.map((id, index) => {
                    const entry = TOP_CATALOG.find((x) => x.id === id);
                    const systemOff = entry?.system
                      && !settings?.[SYSTEM_SETTING[entry.system]];
                    return (
                      <div key={id} className="tops-admin__row" data-top={id}>
                        <label className="ui-switch" htmlFor={`top-switch-${id}`}>
                          <input
                            type="checkbox"
                            id={`top-switch-${id}`}
                            className="ui-switch__input"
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
                        <span className="tops-admin__moves">
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm"
                            aria-label={t('admin.settings.tops_move_up')}
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                          >
                            <ArrowUp size={16} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm"
                            aria-label={t('admin.settings.tops_move_down')}
                            disabled={index === order.length - 1}
                            onClick={() => move(index, 1)}
                          >
                            <ArrowDown size={16} aria-hidden="true" />
                          </button>
                        </span>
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
                disabled={saving}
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
