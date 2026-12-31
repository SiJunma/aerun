import React, { useCallback, useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchAdminGoods, createAdminGood, updateAdminGood, fetchAdminItemDefs, fetchAdminAwardDefs } from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import { goodBody, repairGoodLink } from './goodForm';
import AdminTabHeader from '../AdminTabHeader';
import { CreateActionButton, kindLabel, makeLocalized } from './shared';

// Mounted only for the selected kind, or for one explicit repair.
function DefinitionSelect({ kind, id, value, onChange }) {
  const { t, lang } = useI18n();
  const localized = makeLocalized(lang);
  const [definitions, setDefinitions] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const fetchDefinitions = kind === 'item' ? fetchAdminItemDefs : fetchAdminAwardDefs;
    fetchDefinitions().then(({ items }) => {
      if (active) setDefinitions(items.filter((entry) => entry.enabled));
    }).catch((err) => {
      if (!active) return;
      console.error('Loading shop definitions failed', err);
      setFailed(true);
    });
    return () => { active = false; };
  }, [kind, attempt]);

  const label = kind === 'item' ? t('admin.economy_settings.shop_item') : t('admin.economy_settings.shop_award');
  return (
    <div className="ui-form__group">
      <label className="ui-form__label" htmlFor={id}>{label}</label>
      <CustomSelect
        id={id}
        value={value || ''}
        onChange={onChange}
        ariaLabel={label}
        disabled={!definitions?.length}
        placeholder={!definitions && !failed ? t('common.loading') : t('admin.economy_settings.shop_choose_definition')}
        options={(definitions || []).map((entry) => ({
          value: entry.id,
          label: localized(kind === 'item' ? entry.name : entry.title) || entry.id,
        }))}
      />
      {failed && (
        <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => {
          setFailed(false);
          setAttempt((n) => n + 1);
        }}>{t('admin.economy_settings.shop_retry_definitions')}</button>
      )}
      {definitions?.length === 0 && (
        <p className="ui-form__hint">{t('admin.economy_settings.shop_no_definitions')}</p>
      )}
    </div>
  );
}

/**
 * ShopSection — the Shop section of the Gamification group. The shop
 * is a sub-setting of the economy, not a system of its own: it works
 * only while the economy is on and the shop sub-switch (Economy
 * section, Currency tab) is enabled. The goods stay configurable here
 * either way, with a notice saying why the shop page is closed.
 */
const ShopSection = () => {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { settings } = useAuth();
  const localized = makeLocalized(lang);
  const economyEnabled = Boolean(settings?.enableEconomy);
  const shopEnabled = settings?.economyCurrency?.enable_shop !== false;

  const [goods, setGoods] = useState([]);
  const [goodForm, setGoodForm] = useState(null);

  const [repair, setRepair] = useState(null);
  const [savingRepair, setSavingRepair] = useState(false);

  const repairGood = async (good) => {
    if (savingRepair || !repair?.definitionId) return;
    setSavingRepair(true);
    try {
      const { good: saved } = await updateAdminGood(repairGoodLink(good, repair.definitionId));
      setGoods((rows) => rows.map((row) => row.id === saved.id ? saved : row));
      setRepair(null);
      showToast(t('admin.economy_settings.toast_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    } finally {
      setSavingRepair(false);
    }
  };

  const loadGoods = useCallback(async () => {
    try {
      const res = await fetchAdminGoods();
      setGoods(res?.items || []);
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { loadGoods(); }, [loadGoods]);

  const submitGood = async () => {
    if (!goodForm) return;
    try {
      await createAdminGood(goodBody(goodForm));
      showToast(t('admin.economy_settings.toast_saved'), 'success');
      setGoodForm(null);
      loadGoods();
    } catch (err) {
      showToast(err?.message || t('admin.economy_settings.toast_error'), 'danger');
    }
  };

  return renderShop();

  function renderShop() {
    const f = goodForm || {};
    const needsDefinition = f.kind === 'item' || f.kind === 'award';
    // CustomSelect hands over the raw value, inputs hand over an event.
    const set = (key) => (e) => setGoodForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    return (
      <>
        <AdminTabHeader
          icon={ShoppingBag}
          title={t('admin.gamification.section_shop')}
          titleInfo={!economyEnabled
            ? t('admin.gamification.economy_disabled_tooltip')
            : (!shopEnabled ? t('admin.gamification.shop_switched_off_note') : null)}
          description={t('admin.gamification.desc_shop')}
          actions={<CreateActionButton label={t('admin.economy_settings.shop_admin_create')} clearForm={setGoodForm} fieldId="good-title-en" />}
        />
        <div className="ui-card">
          <div className="ui-card__body ui-form">
            {goods.length === 0 ? (
              <p className="ui-muted">{t('economy.shop_empty')}</p>
            ) : (
              <ul className="ui-stack economy-admin__list">
                {goods.map((g) => (
                  <li key={g.id} data-good-row="" className="ui-actions economy-admin__row">
                    <span>
                      {localized(g.title) || g.id} · {g.price} · {kindLabel(t, g.kind)}
                      {g.enabled ? '' : ` · ${t('admin.economy_settings.state_disabled')}`}
                    </span>
                    {g.definition_unavailable && (
                      <>
                        <span className="ui-muted">{t('admin.economy_settings.shop_missing_definition')}</span>
                        {repair?.id === g.id ? (
                          <>
                            <DefinitionSelect
                              kind={g.kind}
                              id={`good-repair-${g.id}`}
                              value={repair.definitionId}
                              onChange={(definitionId) => setRepair({ id: g.id, definitionId })}
                            />
                            <button type="button" className="ui-btn ui-btn--primary ui-btn--sm" disabled={savingRepair || !repair.definitionId} onClick={() => repairGood(g)}>
                              {t('common.save')}
                            </button>
                            <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={savingRepair} onClick={() => setRepair(null)}>
                              {t('common.cancel')}
                            </button>
                          </>
                        ) : (
                          <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" disabled={savingRepair} onClick={() => setRepair({ id: g.id })}>
                            {t('admin.economy_settings.shop_link_definition')}
                          </button>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <h4 className="ui-subtitle economy-admin__section-title">{t('admin.economy_settings.shop_admin_create')}</h4>
            <form className="ui-form" onSubmit={(e) => { e.preventDefault(); submitGood(); }}>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-title-en">{t('admin.economy_settings.field_title_en')}</label>
                <input id="good-title-en" className="ui-form__control" value={f.titleEn || ''} onChange={set('titleEn')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-title-ru">{t('admin.economy_settings.field_title_ru')}</label>
                <input id="good-title-ru" className="ui-form__control" value={f.titleRu || ''} onChange={set('titleRu')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-kind">{t('admin.economy_settings.field_kind')}</label>
                <CustomSelect
                  id="good-kind"
                  value={f.kind || 'profile_field'}
                  onChange={(kind) => setGoodForm({ ...f, kind, definitionId: '' })}
                  ariaLabel={t('admin.economy_settings.field_kind')}
                  options={['profile_field', 'item', 'award', 'nickname_color', 'mask_slot', 'nickname_token', 'status_style']
                    .map((kind) => ({ value: kind, label: kindLabel(t, kind) }))}
                />
              </div>
              {needsDefinition && (
                <DefinitionSelect
                  key={f.kind}
                  kind={f.kind}
                  id="good-definition"
                  value={f.definitionId}
                  onChange={set('definitionId')}
                />
              )}
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-price">{t('economy.price_label')}</label>
                <input id="good-price" className="ui-form__control" type="number" min="0" step="1" value={f.price || ''} onChange={set('price')} required />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-stock">{t('admin.economy_settings.field_stock')}</label>
                <input id="good-stock" className="ui-form__control" type="number" min="0" step="1" value={f.stock ?? ''} onChange={set('stock')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="good-unlimited">
                  <input type="checkbox" id="good-unlimited" className="ui-switch__input" checked={Boolean(f.unlimited)} onChange={set('unlimited')} />
                  {t('economy.stock_unlimited')}
                </label>
              </div>
              {!needsDefinition && (
                <>
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="good-field-key">{t('admin.economy_settings.field_profile_field_key')}</label>
                    <input id="good-field-key" className="ui-form__control" value={f.fieldKey || ''} onChange={set('fieldKey')} />
                  </div>
                  <div className="ui-form__group">
                    <label className="ui-form__label" htmlFor="good-field-value">{t('admin.economy_settings.field_profile_field_value')}</label>
                    <input id="good-field-value" className="ui-form__control" value={f.fieldValue || ''} onChange={set('fieldValue')} />
                  </div>
                </>
              )}
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="good-enabled">
                  <input type="checkbox" id="good-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" disabled={needsDefinition && !f.definitionId} className="ui-btn ui-btn--primary ui-btn--sm">
                  {t('admin.economy_settings.shop_admin_create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      </>
    );
  }
};

export default ShopSection;
