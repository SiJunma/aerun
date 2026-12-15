import React, { useEffect, useState } from 'react';
import { Coins } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { fetchMyEconomy, fetchMyEconomyHistory } from '../../../../api/economy';
import CurrencyAmount from '../../../common/CurrencyAmount';
import Pagination from '../../../common/ForumPagination';

/**
 * ProfileEconomyCard — the owner's own wallet tab (§4: своя история в
 * профиле). Shows balance / earned-total / held / available and the
 * caller's own ledger history. Public history of others is off by
 * default and stays off — there is deliberately no foreign twin.
 */
const ProfileEconomyCard = () => {
  const { t, lang } = useI18n();
  const { settings } = useAuth();
  const [wallet, setWallet] = useState(null);
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([
      fetchMyEconomy(),
      fetchMyEconomyHistory({ page, limit: 25 }),
    ])
      .then(([w, h]) => {
        if (!alive) return;
        setWallet(w);
        setItems(h?.items || []);
        setTotalPages(Math.max(1, h?.totalPages || 1));
        setError('');
      })
      .catch(() => { if (alive) setError(t('economy.grant_error')); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const currency = wallet?.currency || settings?.economyCurrency;

  if (!settings?.enableEconomy) return null;

  return (
    <div className="ui-stack">
      <section className="ui-card ui-card--spacing" aria-label={t('economy.history_title')}>
        <div className="ui-card__body">
          <h3 className="ui-title">
            <Coins size={18} aria-hidden="true" /> {t('economy.history_title')}
          </h3>
          {loading && !wallet ? (
            <p className="ui-muted">{t('common.loading')}</p>
          ) : wallet?.enabled === false ? (
            <p className="ui-muted">{t('economy.disabled_note')}</p>
          ) : (
            <>
              <dl className="ui-stack ui-stack--xs">
                <div className="ui-actions">
                  <dt className="ui-muted">{t('economy.balance_label')}</dt>
                  <dd><CurrencyAmount amount={wallet?.balance} currency={currency} lang={lang} /></dd>
                </div>
                <div className="ui-actions">
                  <dt className="ui-muted">{t('economy.earned_label')}</dt>
                  <dd><CurrencyAmount amount={wallet?.earned_total} currency={currency} lang={lang} /></dd>
                </div>
                <div className="ui-actions">
                  <dt className="ui-muted">{t('economy.held_label')}</dt>
                  <dd><CurrencyAmount amount={wallet?.held} currency={currency} lang={lang} /></dd>
                </div>
                <div className="ui-actions">
                  <dt className="ui-muted">{t('economy.available_label')}</dt>
                  <dd><CurrencyAmount amount={wallet?.available} currency={currency} lang={lang} /></dd>
                </div>
              </dl>
              {error && <p className="ui-notice ui-notice--danger">{error}</p>}
              {items.length === 0 ? (
                <p className="ui-muted">{t('economy.history_empty')}</p>
              ) : (
                <table className="economy-ledger-table">
                  <thead>
                    <tr>
                      <th>{t('economy.ledger_col_time', 'Time') || 'Time'}</th>
                      <th>{t('economy.ledger_col_type', 'Type') || 'Type'}</th>
                      <th>{t('economy.ledger_col_amount', 'Amount') || 'Amount'}</th>
                      <th>{t('economy.ledger_col_balance_after', 'Balance after') || 'Balance after'}</th>
                      <th>{t('economy.ledger_col_reason', 'Reason') || 'Reason'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => (
                      <tr key={row.id} data-ledger-row="">
                        <td>{String(row.created || '').replace('T', ' ').slice(0, 19)}</td>
                        <td>{row.type}</td>
                        <td><CurrencyAmount amount={row.amount} currency={currency} lang={lang} /></td>
                        <td>{row.balance_after}</td>
                        <td>{row.reason || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {totalPages > 1 && (
                <Pagination currentPage={page} totalPages={totalPages} onPageChange={setPage} />
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
};

export default ProfileEconomyCard;
