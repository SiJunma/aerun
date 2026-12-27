import React, { useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { useI18n } from '../contexts/I18nProvider';
import { useAuth } from '../contexts/AuthProvider';
import { useToast } from '../contexts/ToastProvider';
import { fetchShopGoods, buyGood, fetchMyOrders, sellBackGood } from '../api/economy';
import { resolveField } from '../utils/text';
import CurrencyAmount from '../components/common/CurrencyAmount';
import ErrorCard from '../components/common/ErrorCard';
import ForumEmptyState from '../components/common/ForumEmptyState';

/**
 * ShopPage (§6): the goods grid. Purchase is "buy now" (no cart in v1);
 * a gift purchase asks for the recipient. Entitlement goods (profile
 * fields, nickname colour, mask slots, tokens, status styling) show as
 * Owned once bought; owned values are re-worn free from the profile.
 */
const ShopPage = () => {
  const { t, lang } = useI18n();
  const { user, settings } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchShopGoods();
      setItems(res?.items || []);
      if (user) {
        try {
          const ord = await fetchMyOrders();
          setOrders(ord?.items || []);
        } catch {
          setOrders([]);
        }
      }
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [user]);

  const sellBack = async (good) => {
    const order = orders.find(
      (o) => o.good_id === good.id && o.status === 'completed' && o.recipient_id === user?.uid,
    );
    if (!order) return;
    setBusyId(good.id);
    try {
      await sellBackGood({ orderId: order.id });
      showToast(t('economy.grant_success'), 'success');
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  const buy = async (good, gift = false) => {
    if (!user) {
      showToast(t('economy.frozen_note'), 'danger');
      return;
    }
    setBusyId(good.id);
    try {
      const payload = { buyerId: user.uid, goodId: good.id };
      if (gift) {
        const recipient = window.prompt(t('economy.gift_to_label'));
        if (!recipient) { setBusyId(''); return; }
        payload.recipientId = recipient.trim();
        payload.anonymous = window.confirm(t('economy.gift_anonymous'));
        payload.giftMessage = window.prompt(t('economy.gift_message')) || '';
      }
      await buyGood(payload);
      showToast(t('economy.grant_success'), 'success');
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  // The shop is a sub-setting of the economy: closed while the economy
  // is off, and equally closed while its own sub-switch is off.
  if (!settings?.enableEconomy || settings?.economyCurrency?.enable_shop === false) {
    return (
      <main className="shop-page">
        <ForumEmptyState
          icon={ShoppingBag}
          title={t(settings?.enableEconomy ? 'economy.shop_disabled_note' : 'economy.disabled_note')}
        />
      </main>
    );
  }

  if (error && items.length === 0 && !loading) {
    return (
      <main className="shop-page">
        <ErrorCard title={t('economy.grant_error')} error={error} onRetry={load} />
      </main>
    );
  }

  return (
    <main className="shop-page">
      <header className="shop-page__header">
        <h1><ShoppingBag size={22} aria-hidden="true" /> {t('nav.shop')}</h1>
      </header>
      {loading ? (
        <p className="ui-muted">{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <ForumEmptyState icon={ShoppingBag} title={t('economy.shop_empty')} />
      ) : (
        <div className="economy-shop-grid">
          {items.map((good) => (
            <article key={good.id} className="ui-card ui-card--spacing economy-good" data-good-id={good.id}>
              {good.image_url && (
                <img src={good.image_url} alt="" className="economy-good__image" referrerPolicy="no-referrer" loading="lazy" />
              )}
              <h3 className="ui-title">{resolveField(good.title, lang) || good.title?.en || good.title?.ru || ''}</h3>
              {good.description && (
                <p className="ui-muted">{resolveField(good.description, lang) || ''}</p>
              )}
              <p>
                <CurrencyAmount amount={good.price} currency={settings.economyCurrency} lang={lang} />
                {' · '}
                {good.unlimited_stock ? t('economy.stock_unlimited') : t('economy.stock_left', { count: good.stock })}
              </p>
              {good.owned && <span className="ui-badge ui-badge--inline ui-badge--success">{t('economy.owned_badge')}</span>}
              <div className="ui-actions">
                <button
                  type="button"
                  className="ui-btn ui-btn--primary ui-btn--sm"
                  disabled={busyId === good.id || (!good.unlimited_stock && good.stock < 1)}
                  onClick={() => buy(good, false)}
                >
                  {t('economy.buy_btn')}
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  disabled={busyId === good.id}
                  onClick={() => buy(good, true)}
                >
                  {t('economy.buy_gift_btn')}
                </button>
                {good.sellback_price > 0 && orders.some(
                  (o) => o.good_id === good.id && o.status === 'completed' && o.recipient_id === user?.uid,
                ) && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--ghost ui-btn--sm"
                    disabled={busyId === good.id}
                    onClick={() => sellBack(good)}
                  >
                    {t('economy.sell_back_btn')}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
};

export default ShopPage;
