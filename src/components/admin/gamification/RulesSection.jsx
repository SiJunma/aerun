import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Zap } from 'lucide-react';
import { TooltipTrigger } from '../../common/Tooltip';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import {
  fetchEconomySettings,
  updateEconomySettings,
  fetchAdminRules,
  createRule,
  updateRule,
  fetchRetroPreview,
  runRetroactive,
} from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import { ruleDraft, ruleRequest } from './ruleForm';
import AdminTabHeader from '../AdminTabHeader';
import {
  CreateActionButton,
  SystemToggleCard,
  economySettingsFormFrom,
  economySettingsPayload,
  makeLocalized,
  triggerLabel,
} from './shared';

/**
 * RulesSection — the Rules section of the Gamification group: the
 * shared accrual engine, belonging to neither system alone. A rule
 * pays the legs whose system is on (currency with the economy,
 * awards with rewards, items with the inventory) and skips the rest. The automation switch
 * lives here, in the section header; it is stored with the economy
 * settings and saved as the full payload with its one flag flipped,
 * so it never clobbers the currency form's values.
 */
const RulesSection = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { settings } = useAuth();
  const localized = makeLocalized(lang);

  const [rules, setRules] = useState([]);
  const [ruleForm, setRuleForm] = useState(null);
  const [retroByRule, setRetroByRule] = useState({});
  const [settingsForm, setSettingsForm] = useState(null);
  const [automationBusy, setAutomationBusy] = useState(false);

  const loadRules = useCallback(async () => {
    try {
      const res = await fetchAdminRules();
      setRules(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetchEconomySettings();
      setSettingsForm(economySettingsFormFrom(res?.settings || {}));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadRules();
    loadSettings();
  }, [loadRules, loadSettings]);

  const submitRule = async () => {
    if (!ruleForm) return;
    const payload = ruleRequest(ruleForm);
    try {
      if (ruleForm.id) {
        await updateRule(payload);
      } else {
        await createRule(payload);
      }
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setRuleForm(null);
      loadRules();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const previewRetro = async (ruleId) => {
    try {
      const res = await fetchRetroPreview(ruleId);
      setRetroByRule((prev) => ({ ...prev, [ruleId]: res }));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const runRetro = async (ruleId) => {
    try {
      const res = await runRetroactive(ruleId);
      showToast(
        t('admin.economy_settings.toast_saved'),
        'success',
      );
      setRetroByRule((prev) => ({ ...prev, [ruleId]: { ...res, emission: res?.emission ?? 0 } }));
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  const automationEnabled = settingsForm
    ? settingsForm.enable_automation
    : settings?.economyCurrency?.enable_automation !== false;

  const toggleAutomation = async (next) => {
    if (!settingsForm || automationBusy) return;
    setAutomationBusy(true);
    try {
      const nextForm = { ...settingsForm, enable_automation: next };
      await updateEconomySettings(economySettingsPayload(nextForm));
      setSettingsForm(nextForm);
      showToast(t('admin.economy_settings.toast_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setAutomationBusy(false);
    }
  };

  const toggleCard = (
    <SystemToggleCard
      id="gamification-automation-toggle"
      label={t('admin.economy_settings.sub_automation')}
      help={t('admin.gamification.automation_toggle_help')}
      checked={automationEnabled}
      busy={automationBusy || !settingsForm}
      onToggle={toggleAutomation}
    />
  );

  return renderRules();

  function renderRules() {
    const f = ruleForm || {};
    const set = (key) => (e) =>
      setRuleForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    const triggers = ['post_created', 'topic_created'];
    const numField = (id, labelKey, key) => (
      <div className="ui-form__group" key={id}>
        <label className="ui-form__label" htmlFor={id}>{t(labelKey)}</label>
        <input id={id} className="ui-form__control" type="number" min="0" value={f[key] ?? ''} onChange={set(key)} />
      </div>
    );
    return (
      <>
        <AdminTabHeader
          icon={Zap}
          title={t('admin.gamification.section_rules')}
          description={t('admin.gamification.desc_rules')}
          actions={<CreateActionButton label={t('admin.economy_settings.rules_admin_create')} clearForm={setRuleForm} fieldId="rule-title-en" />}
        />
        {toggleCard}
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            {rules.length === 0 ? (
              <p className="ui-muted">{t('admin.economy_settings.rules_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {rules.map((r) => {
                  const retro = retroByRule[r.id];
                  const unavailable = r.moderated || !triggers.includes(r.trigger);
                  return (
                    <li key={r.id} data-rule-row="" className="ui-stack economy-admin__list">
                      <div className="ui-actions economy-admin__row">
                        <span>{localized(r.title) || r.id} · {triggerLabel(t, r.trigger)} · v{r.version}{r.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}</span>
                        <span className="ui-actions">
                          <TooltipTrigger content={t('common.edit')}><button type="button" disabled={unavailable} className="ui-btn ui-btn--secondary ui-btn--icon" aria-label={t('common.edit')} onClick={() => setRuleForm(ruleDraft(r))}><Pencil size={16} aria-hidden="true" /></button></TooltipTrigger>
                          <button type="button" disabled={unavailable} className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => previewRetro(r.id)}>{t('economy.rules_retro_preview')}</button>
                          <button type="button" disabled={unavailable} className="ui-btn ui-btn--ghost ui-btn--sm" onClick={() => runRetro(r.id)}>{t('economy.rules_retro_run')}</button>
                        </span>
                      </div>
                      {unavailable && <p className="ui-muted">{t('admin.economy_settings.rule_unavailable')}</p>}
                      {retro && (
                        <p className="ui-muted">{t('economy.rules_retro_users')}: {retro.users ?? retro.paid ?? 0} · {t('economy.rules_retro_emission')}: {retro.emission ?? 0}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t(f.id ? 'admin.economy_settings.rules_admin_edit' : 'admin.economy_settings.rules_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitRule(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-title-en">{t('admin.economy_settings.field_title_en')}</label>
                <input id="rule-title-en" className="ui-form__control" value={f.titleEn || ''} onChange={set('titleEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-title-ru">{t('admin.economy_settings.field_title_ru')}</label>
                <input id="rule-title-ru" className="ui-form__control" value={f.titleRu || ''} onChange={set('titleRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="rule-trigger">{t('economy.rules_trigger')}</label>
                <CustomSelect
                  id="rule-trigger"
                  value={f.trigger || 'post_created'}
                  onChange={(next) => set('trigger')(next)}
                  ariaLabel={t('economy.rules_trigger')}
                  options={triggers.map((tr) => ({ value: tr, label: triggerLabel(t, tr) }))}
                />
              </div>
              {numField('rule-min-signs', 'economy.rules_min_signs', 'minSigns')}
              {numField('rule-reward', 'economy.rules_reward', 'reward')}
              {numField('rule-cap', 'economy.rules_cap', 'cap')}
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="rule-enabled">
                  <input type="checkbox" id="rule-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">{t(f.id ? 'common.save' : 'admin.economy_settings.rules_admin_create')}</button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }
};

export default RulesSection;
