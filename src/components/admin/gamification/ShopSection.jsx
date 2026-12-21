import React, { useCallback, useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { fetchAdminGoods, createAdminGood } from '../../../api/economy';
import { CustomSelect } from '../../common/CustomSelect';
import AdminTabHeader from '../AdminTabHeader';
import { CreateActionButton, kindLabel, makeLocalized } from './shared';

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
      await createAdminGood({
        title: { en: goodForm.titleEn, ru: goodForm.titleRu },
        description: { en: goodForm.descEn, ru: goodForm.descRu },
        price: Number(goodForm.price) || 0,
        stock: Number(goodForm.stock) || 0,
        unlimited_stock: Boolean(goodForm.unlimited),
        per_user_limit: Number(goodForm.limit) || 0,
        kind: goodForm.kind || 'profile_field',
        profile_field_key: goodForm.fieldKey,
        profile_field_value: goodForm.fieldValue,
        style_value: goodForm.styleValue,
        token_key: goodForm.tokenKey,
        sellback_price: Number(goodForm.sellback) || 0,
        enabled: goodForm.enabled !== false,
      });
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
    // CustomSelect hands over the raw value, inputs hand over an event.
    const set = (key) => (e) => setGoodForm({ ...f, [key]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
    return (
      <>
        <AdminTabHeader
          icon={ShoppingBag}
          title={t('admin.gamification.section_shop')}
          description={t('admin.gamification.shop_requires_economy')}
          actions={<CreateActionButton label={t('admin.economy_settings.shop_admin_create')} clearForm={setGoodForm} fieldId="good-title-en" />}
        />
        <div className="ui-card ui-card--spacing">
          <div className="ui-card__body ui-form">
            {!economyEnabled && (
              <p className="ui-notice ui-notice--warning">{t('admin.gamification.economy_disabled_note')}</p>
            )}
            {economyEnabled && !shopEnabled && (
              <p className="ui-notice ui-notice--warning">{t('admin.gamification.shop_switched_off_note')}</p>
            )}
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
                  onChange={(next) => set('kind')(next)}
                  ariaLabel={t('admin.economy_settings.field_kind')}
                  options={['profile_field', 'item', 'award', 'nickname_color', 'mask_slot', 'nickname_token', 'status_style']
                    .map((kind) => ({ value: kind, label: kindLabel(t, kind) }))}
                />
              </div>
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
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-field-key">{t('admin.economy_settings.field_profile_field_key')}</label>
                <input id="good-field-key" className="ui-form__control" value={f.fieldKey || ''} onChange={set('fieldKey')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-form__label" htmlFor="good-field-value">{t('admin.economy_settings.field_profile_field_value')}</label>
                <input id="good-field-value" className="ui-form__control" value={f.fieldValue || ''} onChange={set('fieldValue')} />
              </div>
              <div className="ui-form__group">
                <label className="ui-switch" htmlFor="good-enabled">
                  <input type="checkbox" id="good-enabled" className="ui-switch__input" checked={f.enabled !== false} onChange={set('enabled')} />
                  {t('admin.economy_settings.enabled_label')}
                </label>
              </div>
              <div className="ui-actions">
                <button type="submit" className="ui-btn ui-btn--primary ui-btn--sm">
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
