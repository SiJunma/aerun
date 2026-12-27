import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { RotateCw, ShieldBan, BarChart3 } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useAuth } from '../../contexts/AuthProvider';
import { useToast } from '../../contexts/ToastProvider';
import { PERMISSIONS } from '../../constants/permissions';
import {
  fetchAnalyticsDashboard,
  fetchAnalyticsTopics,
  fetchAnalyticsSuspicious,
  fetchAnalyticsVisits,
  fetchIPBans,
  unbanIP,
} from '../../api/analytics';
import ErrorCard from '../common/ErrorCard';
import ForumPagination from '../common/ForumPagination';
import DailyVisitsChart from './DailyVisitsChart';
import HourlyDistributionChart from './HourlyDistributionChart';
import WeeklyDistributionChart from './WeeklyDistributionChart';
import RankedBarList from './RankedBarList';
import TopTopicsTable from './TopTopicsTable';
import RecentVisitsTable from './RecentVisitsTable';
import { entryDisplayLabel } from '../../utils/visits';
import SuspiciousActivitySection from './SuspiciousActivitySection';
import AdminIPModal from '../modals/AdminIPModal';
import BanIPModal from '../modals/BanIPModal';
import AdminTabHeader from './AdminTabHeader';
import './VisitsTab.css';

const getTodayUTC = () => new Date().toISOString().slice(0, 10);

const shiftDaysUTC = (isoDate, deltaDays) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
};

const VISITS_PERIOD_STORAGE_KEY = 'aerun:visits:period';
const PERIOD_MODES = ['today', '7d', '30d', 'day', 'custom'];

const isValidISODate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
};

// The range switcher remembers the user's choice across visits. Anything
// invalid or from the future falls back to the 30-day default.
const loadSavedPeriod = (todayStr) => {
  const fallback = {
    mode: '30d',
    singleDate: todayStr,
    rangeFrom: shiftDaysUTC(todayStr, -6),
    rangeTo: todayStr,
  };
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(VISITS_PERIOD_STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw);
    if (!saved || !PERIOD_MODES.includes(saved.mode)) return fallback;
    const singleDate = isValidISODate(saved.singleDate) && saved.singleDate <= todayStr
      ? saved.singleDate : todayStr;
    const rangeFrom = isValidISODate(saved.rangeFrom)
      ? saved.rangeFrom : shiftDaysUTC(todayStr, -6);
    const rangeTo = isValidISODate(saved.rangeTo) && saved.rangeTo <= todayStr
      ? saved.rangeTo : todayStr;
    if (saved.mode === 'custom' && rangeFrom > rangeTo) return fallback;
    return { mode: saved.mode, singleDate, rangeFrom, rangeTo };
  } catch {
    return fallback;
  }
};

export default function VisitsTab() {
  const { t } = useI18n();
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  const canManageBans = hasPermission(PERMISSIONS.MANAGE_IP_BANS);

  const todayStr = getTodayUTC();
  const [initialPeriod] = useState(() => loadSavedPeriod(todayStr));
  const [periodMode, setPeriodMode] = useState(initialPeriod.mode);
  const [singleDate, setSingleDate] = useState(initialPeriod.singleDate);
  const [rangeFrom, setRangeFrom] = useState(initialPeriod.rangeFrom);
  const [rangeTo, setRangeTo] = useState(initialPeriod.rangeTo);

  useEffect(() => {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(VISITS_PERIOD_STORAGE_KEY, JSON.stringify({
        mode: periodMode,
        singleDate,
        rangeFrom,
        rangeTo,
      }));
    } catch {
      // Private mode / full storage: the switcher still works, it just
      // won't remember the choice.
    }
  }, [periodMode, singleDate, rangeFrom, rangeTo]);

  const [loading, setLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState(null);
  const [dashboardData, setDashboardData] = useState(null);
  const [topicsData, setTopicsData] = useState([]);
  const [suspiciousData, setSuspiciousData] = useState(null);

  // Visits table state
  const [visits, setVisits] = useState([]);
  const [visitsTotal, setVisitsTotal] = useState(0);
  const [visitsPage, setVisitsPage] = useState(1);
  const [visitsFilter, setVisitsFilter] = useState('all');
  const [visitsQuery, setVisitsQuery] = useState('');
  const [visitsError, setVisitsError] = useState(null);

  // IP Bans table state
  const [ipBans, setIpBans] = useState([]);
  const [bansTotal, setBansTotal] = useState(0);
  const [bansPage, setBansPage] = useState(1);
  const [bansStatus, setBansStatus] = useState('active');
  const [unbanningId, setUnbanningId] = useState('');

  // Modals state
  const [selectedIP, setSelectedIP] = useState('');
  const [selectedHash, setSelectedHash] = useState('');
  const [showIPModal, setShowIPModal] = useState(false);

  const [showBanModal, setShowBanModal] = useState(false);
  const [banInitialIP, setBanInitialIP] = useState('');
  const [banAccountCount, setBanAccountCount] = useState(0);

  const dateRangeError = useMemo(() => {
    const maxDate = getTodayUTC();
    if (periodMode === 'day') {
      if (!singleDate) return t('admin.visits.periods.date_required', 'Select a date.');
      if (singleDate > maxDate) return t('admin.visits.periods.date_in_future', 'Date cannot be in the future.');
    }
    if (periodMode === 'custom') {
      if (!rangeFrom || !rangeTo) return t('admin.visits.periods.range_required', 'Select both start and end dates.');
      if (rangeFrom > rangeTo) return t('admin.visits.periods.start_after_end', 'Start date cannot be after end date.');
      if (rangeTo > maxDate) return t('admin.visits.periods.date_in_future', 'End date cannot be in the future.');
    }
    return '';
  }, [periodMode, singleDate, rangeFrom, rangeTo, t]);

  const activePeriodParams = useMemo(() => {
    if (periodMode === 'day') {
      return { period: 'custom', from: singleDate, to: singleDate };
    }
    if (periodMode === 'custom') {
      return { period: 'custom', from: rangeFrom, to: rangeTo };
    }
    return { period: periodMode };
  }, [periodMode, singleDate, rangeFrom, rangeTo]);

  const fetchDashboard = useCallback(async () => {
    if (dateRangeError) return;
    setLoading(true);
    setDashboardError(null);
    try {
      const [dashJson, topJson, suspJson] = await Promise.all([
        fetchAnalyticsDashboard(activePeriodParams),
        fetchAnalyticsTopics(activePeriodParams, 15),
        fetchAnalyticsSuspicious(),
      ]);
      setDashboardData(dashJson);
      setTopicsData(topJson?.items || []);
      setSuspiciousData(suspJson);
    } catch (err) {
      setDashboardError(err);
    } finally {
      setLoading(false);
    }
  }, [activePeriodParams, dateRangeError]);

  const fetchVisits = useCallback(async () => {
    if (dateRangeError) return;
    setVisitsError(null);
    try {
      const data = await fetchAnalyticsVisits({
        page: visitsPage,
        limit: 25,
        filter: visitsFilter,
        query: visitsQuery,
        ...activePeriodParams,
      });
      setVisits(data?.items || []);
      setVisitsTotal(data?.total || 0);
    } catch (err) {
      setVisitsError(err);
    }
  }, [visitsPage, visitsFilter, visitsQuery, activePeriodParams, dateRangeError]);

  const loadBans = useCallback(async () => {
    if (!canManageBans) return;
    try {
      const data = await fetchIPBans({ page: bansPage, limit: 15, status: bansStatus });
      setIpBans(data?.items || []);
      setBansTotal(data?.total || 0);
    } catch {
      // Non-fatal: table remains empty or previous snapshot
    }
  }, [canManageBans, bansPage, bansStatus]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  useEffect(() => {
    fetchVisits();
  }, [fetchVisits]);

  useEffect(() => {
    loadBans();
  }, [loadBans]);

  const handleSelectIP = (ip, ipHash) => {
    setSelectedIP(ip || '');
    setSelectedHash(ipHash || '');
    setShowIPModal(true);
  };

  const handleOpenBanModal = (ip, accCount) => {
    setBanInitialIP(ip || '');
    setBanAccountCount(accCount || 0);
    setShowBanModal(true);
  };

  const handleUnbanRow = async (banId) => {
    setUnbanningId(banId);
    try {
      await unbanIP(banId);
      loadBans();
    } catch (err) {
      showToast(err.message || 'Failed to unban IP', 'danger');
    } finally {
      setUnbanningId('');
    }
  };

  const refreshAll = () => {
    fetchDashboard();
    fetchVisits();
    loadBans();
  };

  const kpis = dashboardData?.kpis || {};
  const bansTotalPages = Math.ceil(bansTotal / 15) || 1;

  const calcDelta = (curr = 0, prev = 0) => {
    if (!prev) return curr > 0 ? '+100%' : '0%';
    const pct = Math.round(((curr - prev) / prev) * 100);
    return pct >= 0 ? `+${pct}%` : `${pct}%`;
  };

  return (
    <div className="ui-stack ui-stack--xl visits-dashboard">
      <AdminTabHeader
        icon={BarChart3}
        title={t('admin.tabs.visits')}
        actions={(
          <>
            {canManageBans && (
              <button
                type="button"
                className="ui-btn ui-btn--danger visits-danger-btn"
                onClick={() => handleOpenBanModal('', 0)}
              >
                <ShieldBan size={16} />
                {t('admin.visits.ban_table.add_ban', 'Block IP / Subnet')}
              </button>
            )}
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={refreshAll}
              disabled={loading}
            >
              <RotateCw size={16} className={loading ? 'spin' : ''} />
              {t('admin.visits.refresh', 'Refresh Data')}
            </button>
          </>
        )}
      />
      {/* Period switcher: a view control for the dashboard below, so it
          stays in its own controls bar, not in the tab header. */}
      <div className="visits-header-bar">
        <div className="ui-actions">
          {[
            { id: 'today', label: t('admin.visits.periods.today', 'Today') },
            { id: '7d', label: t('admin.visits.periods.seven_days', '7 Days') },
            { id: '30d', label: t('admin.visits.periods.thirty_days', '30 Days') },
            { id: 'day', label: t('admin.visits.periods.single_day', 'Day') },
            { id: 'custom', label: t('admin.visits.periods.custom_range', 'Range') },
          ].map((p) => (
            <button
              key={p.id}
              type="button"
              className={periodMode === p.id ? 'ui-btn ui-btn--primary ui-btn--sm' : 'ui-btn ui-btn--outlined ui-btn--sm'}
              onClick={() => {
                setPeriodMode(p.id);
                setVisitsPage(1);
              }}
            >
              {p.label}
            </button>
          ))}

          {periodMode === 'day' && (
            <div className="ui-actions">
              <label className="visits-date-field" htmlFor="visits-date-single">
                <span className="ui-form__label ui-form__label--inline">{t('admin.visits.periods.date_label', 'Date')}:</span>
                <input
                  id="visits-date-single"
                  type="date"
                  className="ui-form__control visits-date-input"
                  value={singleDate}
                  max={todayStr}
                  onChange={(e) => {
                    setSingleDate(e.target.value);
                    setVisitsPage(1);
                  }}
                />
              </label>
            </div>
          )}

          {periodMode === 'custom' && (
            <div className="ui-actions">
              <label className="visits-date-field" htmlFor="visits-date-from">
                <span className="ui-form__label ui-form__label--inline">{t('admin.visits.periods.from_label', 'From')}:</span>
                <input
                  id="visits-date-from"
                  type="date"
                  className="ui-form__control visits-date-input"
                  value={rangeFrom}
                  max={rangeTo || todayStr}
                  onChange={(e) => {
                    setRangeFrom(e.target.value);
                    setVisitsPage(1);
                  }}
                />
              </label>
              <label className="visits-date-field" htmlFor="visits-date-to">
                <span className="ui-form__label ui-form__label--inline">{t('admin.visits.periods.to_label', 'To')}:</span>
                <input
                  id="visits-date-to"
                  type="date"
                  className="ui-form__control visits-date-input"
                  value={rangeTo}
                  min={rangeFrom || undefined}
                  max={todayStr}
                  onChange={(e) => {
                    setRangeTo(e.target.value);
                    setVisitsPage(1);
                  }}
                />
              </label>
            </div>
          )}

          {dateRangeError && (
            <div className="visits-date-error" role="alert">
              {dateRangeError}
            </div>
          )}
        </div>

      </div>

      {dashboardError && (
        <ErrorCard error={dashboardError} onRetry={fetchDashboard} />
      )}

      {/* 1. KPI Cards Row */}
      <div className="visits-kpi-grid">
        {/* Online Now */}
        <div className="visits-kpi-card">
          <div className="visits-kpi-label">{t('admin.visits.kpi.online_now', 'Online Now')}</div>
          <div className="visits-kpi-value">{kpis.online_now || 0}</div>
          <div className="visits-kpi-subtext">
            <span>{kpis.members_online || 0} {t('admin.visits.kpi.members', 'members')}</span>
            <span>·</span>
            <span>{kpis.guests_online || 0} {t('admin.visits.kpi.guests', 'guests')}</span>
          </div>
        </div>

        {/* Total Visits */}
        <div className="visits-kpi-card">
          <div className="visits-kpi-label">{t('admin.visits.kpi.total_visits', 'Visits')}</div>
          <div className="visits-kpi-value">{(kpis.total_visits || 0).toLocaleString()}</div>
          <div className="visits-kpi-subtext">
            <span
              className={
                (kpis.total_visits || 0) >= (kpis.prev_visits || 0)
                  ? 'visits-delta--positive'
                  : 'visits-delta--negative'
              }
            >
              {calcDelta(kpis.total_visits, kpis.prev_visits)}
            </span>
            <span>{t('admin.visits.kpi.vs_prev', 'vs prev')}</span>
            <span>·</span>
            <span>{kpis.bot_visits || 0} {t('admin.visits.kpi.bots', 'bots')}</span>
          </div>
        </div>

        {/* Unique Visitors */}
        <div className="visits-kpi-card">
          <div className="visits-kpi-label">{t('admin.visits.kpi.unique_visitors', 'Unique Visitors')}</div>
          <div className="visits-kpi-value">{(kpis.unique_visitors || 0).toLocaleString()}</div>
          <div className="visits-kpi-subtext">
            <span
              className={
                (kpis.unique_visitors || 0) >= (kpis.prev_uniques || 0)
                  ? 'visits-delta--positive'
                  : 'visits-delta--negative'
              }
            >
              {calcDelta(kpis.unique_visitors, kpis.prev_uniques)}
            </span>
            <span>{t('admin.visits.kpi.vs_prev', 'vs prev')}</span>
          </div>
        </div>

        {/* Registrations */}
        <div className="visits-kpi-card">
          <div className="visits-kpi-label">{t('admin.visits.kpi.registrations', 'New Registrations')}</div>
          <div className="visits-kpi-value">+{kpis.registrations || 0}</div>
          <div className="visits-kpi-subtext">
            <span
              className={
                (kpis.registrations || 0) >= (kpis.prev_reg || 0)
                  ? 'visits-delta--positive'
                  : 'visits-delta--negative'
              }
            >
              {calcDelta(kpis.registrations, kpis.prev_reg)}
            </span>
            <span>{t('admin.visits.kpi.vs_prev', 'vs prev')}</span>
          </div>
        </div>

        {/* Posts */}
        <div className="visits-kpi-card">
          <div className="visits-kpi-label">{t('admin.visits.kpi.posts', 'Posts Created')}</div>
          <div className="visits-kpi-value">+{kpis.posts_count || 0}</div>
          <div className="visits-kpi-subtext">
            <span
              className={
                (kpis.posts_count || 0) >= (kpis.prev_posts || 0)
                  ? 'visits-delta--positive'
                  : 'visits-delta--negative'
              }
            >
              {calcDelta(kpis.posts_count, kpis.prev_posts)}
            </span>
            <span>{t('admin.visits.kpi.vs_prev', 'vs prev')}</span>
          </div>
        </div>
      </div>

      {/* 2. Recent Visits Table */}
      <div className="ui-card">
        <div className="ui-card__header">
          <h3 className="visits-card-title">
            {t('admin.visits.sections.recent_visits', 'Recent Visits Log')}
          </h3>
        </div>
        <div className="ui-card__body">
          {visitsError ? (
            <ErrorCard error={visitsError} onRetry={fetchVisits} />
          ) : (
            <RecentVisitsTable
              visits={visits}
              total={visitsTotal}
              page={visitsPage}
              limit={25}
              filter={visitsFilter}
              query={visitsQuery}
              onPageChange={setVisitsPage}
              onFilterChange={(f) => {
                setVisitsFilter(f);
                setVisitsPage(1);
              }}
              onSearchChange={(q) => {
                setVisitsQuery(q);
                setVisitsPage(1);
              }}
              onSelectIP={handleSelectIP}
            />
          )}
        </div>
      </div>

      {/* 3. Daily Traffic Dynamics Chart */}
      <div className="ui-card">
        <div className="ui-card__header">
          <h3 className="visits-card-title">
            {t('admin.visits.charts.daily_dynamics', 'Daily Visits Dynamics')}
          </h3>
        </div>
        <div className="ui-card__body">
          <DailyVisitsChart data={dashboardData?.daily_series || []} />
        </div>
      </div>

      {/* 4. Two-Column Grid: Left (Hourly, Weekly & Entry Paths), Right (Countries, Devices, Browsers, OS) */}
      <div className="visits-two-column-grid">
        <div className="ui-stack ui-stack--xl">
          <div className="ui-card">
            <div className="ui-card__header">
              <h3 className="visits-card-title visits-card-title--sm">
                {t('admin.visits.charts.hourly_distribution', '24h Visits by Hour')}
              </h3>
            </div>
            <div className="ui-card__body">
              <HourlyDistributionChart data={dashboardData?.hourly_series || []} />
            </div>
          </div>

          <div className="ui-card">
            <div className="ui-card__header">
              <h3 className="visits-card-title visits-card-title--sm">
                {t('admin.visits.charts.dow_distribution', 'Visits by Day of Week')}
              </h3>
            </div>
            <div className="ui-card__body">
              <WeeklyDistributionChart data={dashboardData?.dow_series || []} />
            </div>
          </div>

          <div className="ui-card">
            <div className="ui-card__header">
              <h3 className="visits-card-title visits-card-title--sm">
                {t('admin.visits.sections.top_entry_paths', 'Top Visit Entry Paths')}
              </h3>
            </div>
            <div className="ui-card__body">
              <RankedBarList
                items={dashboardData?.top_entry_paths || []}
                renderName={(item, name) => (
                  <a
                    href={item.name || '/'}
                    target="_blank"
                    rel="noreferrer"
                    className="ui-truncate visits-topic-link"
                    title={name}
                  >
                    {entryDisplayLabel(item.name, item.entry_title, t('admin.visits.table.home_entry', 'Home'))}
                  </a>
                )}
              />
            </div>
          </div>
        </div>

        <div className="ui-stack ui-stack--xl">
          <div className="ui-card">
            <div className="ui-card__header">
              <h3 className="visits-card-title visits-card-title--sm">
                {t('admin.visits.sections.top_countries', 'Top Countries')}
              </h3>
            </div>
            <div className="ui-card__body">
              {dashboardData?.geoip_available === false ? (
                <div className="visits-geoip-hint">
                  <p>{t('admin.visits.geoip.not_connected', 'GeoIP database is not connected')}</p>
                  <p>{t('admin.visits.geoip.hint', 'Register at MaxMind, generate a license key in Manage License Keys, paste it into the admin settings, and update the GeoLite2-City database.')}</p>
                  <div className="visits-geoip-links">
                    <Link to="/admin?tab=settings&sub=secrets">{t('admin.visits.geoip.open_admin_settings', 'Open admin settings')}</Link>
                    <a href="https://www.maxmind.com/en/geolite2/signup" target="_blank" rel="noreferrer">{t('admin.visits.geoip.maxmind_signup', 'MaxMind GeoLite2 signup')}</a>
                  </div>
                </div>
              ) : (
                <RankedBarList items={dashboardData?.top_countries || []} />
              )}
            </div>
          </div>

          <div className="ui-card">
            <div className="ui-card__header">
              <h3 className="visits-card-title visits-card-title--sm">
                {t('admin.visits.sections.top_devices', 'Devices')} & {t('admin.visits.sections.top_browsers', 'Browsers')}
              </h3>
            </div>
            <div className="ui-card__body ui-stack ui-stack--lg">
              <div>
                <h4 className="visits-sub-heading">
                  {t('admin.visits.sections.top_devices', 'Devices')}
                </h4>
                <RankedBarList items={dashboardData?.top_devices || []} />
              </div>
              <div>
                <h4 className="visits-sub-heading">
                  {t('admin.visits.sections.top_browsers', 'Browsers')}
                </h4>
                <RankedBarList items={dashboardData?.top_browsers || []} />
              </div>
              <div>
                <h4 className="visits-sub-heading">
                  {t('admin.visits.sections.top_os', 'Operating Systems')}
                </h4>
                <RankedBarList items={dashboardData?.top_os || []} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Popular Topics Table */}
      <div className="ui-card">
        <div className="ui-card__header">
          <h3 className="visits-card-title">
            {t('admin.visits.sections.topic_visits', 'Popular Topics Readership')}
          </h3>
        </div>
        <div className="ui-card__body">
          <TopTopicsTable topics={topicsData} />
        </div>
      </div>

      {/* 6. Suspicious Activity & Security Anomalies */}
      <div className="ui-card">
        <div className="ui-card__header">
          <h3 className="visits-card-title">
            {t('admin.visits.sections.suspicious', 'Security & Abuse Anomalies')}
          </h3>
        </div>
        <div className="ui-card__body">
          <SuspiciousActivitySection
            anomalies={suspiciousData}
            onSelectIP={handleSelectIP}
          />
        </div>
      </div>

      {/* 7. Active IP Bans Management (§6 / Sprint 4) */}
      {canManageBans && (
        <div className="ui-card">
          <div className="ui-card__header visits-card-header-flex">
            <h3 className="visits-card-title">
              {t('admin.visits.sections.ip_bans', 'Blocked IP Addresses & Subnets')}
            </h3>
            <div className="visits-filter-group">
              {[
                { id: 'active', label: t('admin.visits.ban_table.status_active', 'Active Bans') },
                { id: 'all', label: t('admin.visits.ban_table.status_all', 'All History') },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  className={bansStatus === st.id ? 'ui-btn ui-btn--primary ui-btn--sm' : 'ui-btn ui-btn--outlined ui-btn--sm'}
                  onClick={() => {
                    setBansStatus(st.id);
                    setBansPage(1);
                  }}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>
          <div className="ui-card__body">
            {ipBans.length === 0 ? (
              <div className="visits-empty-state">
                {t('admin.visits.ban_table.empty', 'No active IP bans.')}
              </div>
            ) : (
              <>
                <div className="visits-table-scroll">
                  <table className="visits-table">
                    <thead>
                      <tr>
                        <th>{t('admin.visits.ban_table.target', 'IP / Subnet')}</th>
                        <th>{t('admin.visits.ban_table.reason', 'Reason')}</th>
                        <th>{t('admin.visits.ban_table.created_at', 'Created')}</th>
                        <th>{t('admin.visits.ban_table.expires', 'Expires')}</th>
                        <th>{t('admin.visits.ban_table.actions', 'Actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ipBans.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <span className="visits-ip-badge">{b.ip_or_subnet}</span>
                          </td>
                          <td>{b.reason}</td>
                          <td className="ui-muted visits-text-nowrap">
                            {b.created_at ? new Date(b.created_at).toLocaleDateString() : '—'}
                          </td>
                          <td className="ui-muted visits-text-nowrap">
                            {b.expires_at
                              ? new Date(b.expires_at).toLocaleString()
                              : t('admin.visits.ban_table.permanent', 'Permanent')}
                          </td>
                          <td>
                            {b.is_active ? (
                              <button
                                type="button"
                                className="ui-btn ui-btn--outlined ui-btn--sm"
                                disabled={unbanningId === b.id}
                                onClick={() => handleUnbanRow(b.id)}
                              >
                                {t('admin.visits.ban_table.unban', 'Unban')}
                              </button>
                            ) : (
                              <span className="ui-muted">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {bansTotalPages > 1 && (
                  <div className="visits-pagination-row">
                    <ForumPagination
                      currentPage={bansPage}
                      totalPages={bansTotalPages}
                      onPageChange={setBansPage}
                      centered
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <AdminIPModal
        show={showIPModal}
        onHide={() => setShowIPModal(false)}
        targetIP={selectedIP}
        targetHash={selectedHash}
        onOpenBanModal={handleOpenBanModal}
        onUnbanSuccess={refreshAll}
      />

      <BanIPModal
        show={showBanModal}
        onHide={() => setShowBanModal(false)}
        initialIP={banInitialIP}
        associatedAccountsCount={banAccountCount}
        onBanSuccess={refreshAll}
      />
    </div>
  );
}
