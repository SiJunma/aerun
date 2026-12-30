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
import ForumModal from '../components/common/ForumModal';
import UserMultiSelect from '../components/common/UserMultiSelect';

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
  const [gift, setGift] = useState(null); // { good, users: [], anonymous, message }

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

  const buy = async (good) => {
    if (!user) {
      showToast(t('economy.frozen_note'), 'danger');
      return;
    }
    setBusyId(good.id);
    try {
      await buyGood({ buyerId: user.uid, goodId: good.id });
      showToast(t('economy.grant_success'), 'success');
      await load();
    } catch (err) {
      showToast(err?.message || t('economy.grant_error'), 'danger');
    } finally {
      setBusyId('');
    }
  };

  // Gift purchase is a forum modal (recipient picker, anonymous switch,
  // message) — never native prompt/confirm dialogs.
  const submitGift = async () => {
    const recipient = gift?.users?.[0];
    if (!user || !gift?.good || !recipient?.id) return;
    setBusyId(gift.good.id);
    try {
      await buyGood({
        buyerId: user.uid,
        goodId: gift.good.id,
        recipientId: recipient.id,
        anonymous: Boolean(gift.anonymous),
        giftMessage: gift.message.trim(),
      });
      showToast(t('economy.grant_success'), 'success');
      setGift(null);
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
            <article key={good.id} className="ui-card economy-good" data-good-id={good.id}>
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
                  onClick={() => buy(good)}
                >
                  {t('economy.buy_btn')}
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn--secondary ui-btn--sm"
                  disabled={busyId === good.id}
                  onClick={() => setGift({ good, users: [], anonymous: false, message: '' })}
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
      <ForumModal
        show={Boolean(gift)}
        onHide={() => setGift(null)}
        backdrop="static"
        title={t('economy.buy_gift_btn')}
        footer={(
          <>
            <button type="button" className="ui-btn ui-btn--outline-secondary" onClick={() => setGift(null)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              disabled={!gift?.users?.length || busyId === gift?.good?.id}
              onClick={submitGift}
            >
              {t('economy.buy_gift_btn')}
            </button>
          </>
        )}
      >
        {gift && (
          <div className="ui-form ui-stack">
            <div>
              <span className="ui-form__label">{t('economy.gift_to_label')}</span>
              <UserMultiSelect
                selectedUsers={gift.users}
                onChange={(users) => setGift((prev) => ({ ...prev, users: users.slice(-1) }))}
                minLength={1}
                t={t}
              />
            </div>
            <label className="ui-switch" htmlFor="shop-gift-anonymous">
              <input
                type="checkbox"
                id="shop-gift-anonymous"
                className="ui-switch__input"
                checked={gift.anonymous}
                onChange={(e) => setGift((prev) => ({ ...prev, anonymous: e.target.checked }))}
              />
              <span>{t('economy.gift_anonymous')}</span>
            </label>
            <div>
              <label className="ui-form__label" htmlFor="shop-gift-message">{t('economy.gift_message')}</label>
              <textarea
                id="shop-gift-message"
                className="ui-form__textarea"
                rows={3}
                value={gift.message}
                onChange={(e) => setGift((prev) => ({ ...prev, message: e.target.value }))}
              />
            </div>
          </div>
        )}
      </ForumModal>
    </main>
  );
};

export default ShopPage;
