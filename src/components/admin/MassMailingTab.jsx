import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Send, Eye, Pause, Play, XCircle, Pencil } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { CustomSelect } from '../common/CustomSelect';
import ConfirmModal from '../common/ConfirmModal';
import ForumModal from '../common/ForumModal';
import {
  previewMailingAudience,
  fetchMailCampaigns,
  createMailCampaign,
  updateMailCampaign,
  launchMailCampaign,
  pauseMailCampaign,
  resumeMailCampaign,
  cancelMailCampaign,
  previewMailingEmail,
  sendMailingTest,
  fetchMailingSettings,
  updateMailingSettings,
} from '../../api/mailing';
import AdminTabHeader from './AdminTabHeader';
import './MassMailingTab.css';

const PER_PAGE = 20;

/**
 * Mass mailing tab (CONCEPT_MASS_MAILING.md phase 1): compose, build
 * the audience from rules + manual checkbox edits, preview, test,
 * launch, pause/resume/cancel, and the sending caps. The audience is
 * resolved on the server on every change — this component only sends
 * rules and include/exclude edits, so the count it shows is the count
 * launch will snapshot.
 */
const MassMailingTab = () => {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [campaigns, setCampaigns] = useState([]);
  const [settings, setSettings] = useState({ hourly_cap: 200, daily_cap: 200, from_address: '', reply_to: '' });
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [draftId, setDraftId] = useState(null);

  const [base, setBase] = useState('all');
  const [roleIds, setRoleIds] = useState(() => new Set());
  const [activityMode, setActivityMode] = useState('');
  const [activityDays, setActivityDays] = useState(30);
  const [registeredAfter, setRegisteredAfter] = useState('');
  const [accountAgeDays, setAccountAgeDays] = useState(0);
  const [minPosts, setMinPosts] = useState(0);
  const [verifiedOnly, setVerifiedOnly] = useState(true);
  const [includeIds, setIncludeIds] = useState(() => new Set());
  const [excludeIds, setExcludeIds] = useState(() => new Set());

  const [preview, setPreview] = useState(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [previewHtml, setPreviewHtml] = useState(null);
  const [launchOpen, setLaunchOpen] = useState(false);
  const previewSeq = useRef(0);

  const audience = useMemo(() => ({
    base,
    role_ids: [...roleIds],
    activity_mode: activityMode,
    activity_days: Number(activityDays) || 0,
    registered_after: registeredAfter,
    account_age_days: Number(accountAgeDays) || 0,
    min_posts: Number(minPosts) || 0,
    verified_only: verifiedOnly,
    include_ids: [...includeIds],
    exclude_ids: [...excludeIds],
  }), [base, roleIds, activityMode, activityDays, registeredAfter, accountAgeDays, minPosts, verifiedOnly, includeIds, excludeIds]);

  const loadCampaigns = useCallback(async () => {
    const res = await fetchMailCampaigns();
    setCampaigns(res.items || []);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [settingsRes] = await Promise.all([fetchMailingSettings(), loadCampaigns()]);
        setSettings(settingsRes.settings);
      } catch {
        showToast(t('admin.mailing.load_failed'), 'error');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const seq = ++previewSeq.current;
    const timer = setTimeout(async () => {
      try {
        const res = await previewMailingAudience(audience, { page, perPage: PER_PAGE, search });
        if (previewSeq.current === seq) setPreview(res);
      } catch {
        if (previewSeq.current === seq) showToast(t('admin.mailing.load_failed'), 'error');
      }
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audience, page, search]);

  const togglePerson = (person, wantSelected) => {
    if (person.hard_exclusions?.length) return;
    setIncludeIds((prev) => {
      const next = new Set(prev);
      if (wantSelected && !person.in_rules) next.add(person.id);
      if (!wantSelected) next.delete(person.id);
      return next;
    });
    setExcludeIds((prev) => {
      const next = new Set(prev);
      if (!wantSelected && person.in_rules) next.add(person.id);
      if (wantSelected) next.delete(person.id);
      return next;
    });
  };

  const togglePage = (wantSelected) => {
    (preview?.items || []).forEach((person) => togglePerson(person, wantSelected));
  };

  const toggleRole = (roleId) => {
    setRoleIds((prev) => {
      const next = new Set(prev);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });
    setPage(1);
  };

  const run = async (action, successKey) => {
    setBusy(true);
    try {
      const result = await action();
      if (successKey) showToast(t(successKey), 'success');
      return result;
    } catch (err) {
      showToast(err?.message || t('admin.mailing.action_failed'), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const saveDraft = async () => {
    const payload = { subject, body, audience };
    const res = await run(
      () => (draftId ? updateMailCampaign(draftId, payload) : createMailCampaign(payload)),
      'admin.mailing.draft_saved',
    );
    if (res?.campaign) {
      setDraftId(res.campaign.id);
      await loadCampaigns();
      return res.campaign.id;
    }
    return null;
  };

  const openLaunch = async () => {
    const id = await saveDraft();
    if (id) setLaunchOpen(true);
  };

  const confirmLaunch = async () => {
    const res = await run(() => launchMailCampaign(draftId), 'admin.mailing.launched');
    if (res) {
      setDraftId(null);
      setSubject('');
      setBody('');
      setIncludeIds(new Set());
      setExcludeIds(new Set());
      await loadCampaigns();
    }
  };

  const editDraft = (campaign) => {
    const aud = campaign.audience || {};
    setDraftId(campaign.id);
    setSubject(campaign.subject || '');
    setBody(campaign.body || '');
    setBase(aud.base || 'all');
    setRoleIds(new Set(aud.role_ids || []));
    setActivityMode(aud.activity_mode || '');
    setActivityDays(aud.activity_days || 30);
    setRegisteredAfter(aud.registered_after || '');
    setAccountAgeDays(aud.account_age_days || 0);
    setMinPosts(aud.min_posts || 0);
    setVerifiedOnly(aud.verified_only !== false);
    setIncludeIds(new Set(aud.include_ids || []));
    setExcludeIds(new Set(aud.exclude_ids || []));
    setPage(1);
  };

  const campaignAction = async (action) => {
    const res = await run(action, null);
    if (res) await loadCampaigns();
  };

  const openPreview = async () => {
    const res = await run(() => previewMailingEmail({ subject, body }), null);
    if (res) setPreviewHtml(res.html);
  };

  const saveSettings = async () => {
    const res = await run(
      () => updateMailingSettings({
        hourly_cap: Number(settings.hourly_cap) || 200,
        daily_cap: Number(settings.daily_cap) || 200,
        from_address: settings.from_address,
        reply_to: settings.reply_to,
      }),
      'admin.mailing.settings_saved',
    );
    if (res?.settings) setSettings(res.settings);
  };

  const counts = preview?.counts || { rules: 0, manual_included: 0, manual_excluded: 0, hard_excluded: 0, recipients: 0 };
  const totalPages = Math.max(1, Math.ceil((preview?.total || 0) / PER_PAGE));
  const eta = counts.recipients <= Math.min(settings.hourly_cap || 200, settings.daily_cap || 200)
    ? t('admin.mailing.eta_now')
    : t('admin.mailing.eta_hours', {
      hours: Math.max(
        Math.ceil(counts.recipients / Math.max(1, settings.hourly_cap || 200)),
        Math.ceil(counts.recipients / Math.max(1, settings.daily_cap || 200)) * 24,
      ),
    });

  return (
    <div className="ui-stack ui-stack--md mailing-tab">
      <AdminTabHeader
        icon={Send}
        title={t('admin.mailing.title')}
        description={t('admin.mailing.hint')}
      />
      <div className="ui-card mailing-card">
        <div className="ui-card__body ui-form">
          <h3 className="ui-title">{t('admin.mailing.compose_title')}</h3>

          <label className="ui-form__label" htmlFor="mailing-subject">{t('admin.mailing.subject')}</label>
          <p className="ui-form__hint">{t('admin.mailing.subject_hint')}</p>
          <input
            id="mailing-subject"
            className="ui-form__control"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />

          <label className="ui-form__label" htmlFor="mailing-body">{t('admin.mailing.body')}</label>
          <textarea
            id="mailing-body"
            className="ui-form__textarea mailing-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <p className="ui-form__hint">{t('admin.mailing.body_hint')}</p>
        </div>
      </div>

      <div className="ui-card mailing-card">
        <div className="ui-card__body ui-form">
          <h3 className="ui-title">{t('admin.mailing.audience_title')}</h3>

          <label className="ui-form__label" htmlFor="mailing-base">{t('admin.mailing.base')}</label>
          <CustomSelect
            id="mailing-base"
            value={base}
            onChange={(value) => { setBase(value); setPage(1); }}
            options={[
              { value: 'all', label: t('admin.mailing.base_all') },
              { value: 'roles', label: t('admin.mailing.base_roles') },
              { value: 'manual', label: t('admin.mailing.base_manual') },
            ]}
          />

          {base === 'roles' && (
            <div className="ui-stack">
              <span className="ui-form__label">{t('admin.mailing.roles')}</span>
              <div className="mailing-roles">
                {(preview?.roles || []).map((role) => (
                  <label key={role.id} className="ui-switch" htmlFor={`mailing-role-${role.id}`}>
                    <input
                      id={`mailing-role-${role.id}`}
                      type="checkbox"
                      className="ui-switch__input"
                      checked={roleIds.has(role.id)}
                      onChange={() => toggleRole(role.id)}
                    />
                    <span>{role.name || role.id} ({role.count})</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="mailing-rules">
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-activity">{t('admin.mailing.activity')}</label>
              <CustomSelect
                id="mailing-activity"
                value={activityMode}
                onChange={(value) => { setActivityMode(value); setPage(1); }}
                options={[
                  { value: '', label: t('admin.mailing.activity_any') },
                  { value: 'active_within', label: t('admin.mailing.activity_active') },
                  { value: 'inactive_longer', label: t('admin.mailing.activity_inactive') },
                ]}
              />
            </div>
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-activity-days">{t('admin.mailing.activity_days')}</label>
              <input
                id="mailing-activity-days"
                type="number"
                min="1"
                className="ui-form__control"
                value={activityDays}
                onChange={(e) => setActivityDays(e.target.value)}
              />
            </div>
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-registered-after">{t('admin.mailing.registered_after')}</label>
              <input
                id="mailing-registered-after"
                type="date"
                className="ui-form__control"
                value={registeredAfter}
                onChange={(e) => { setRegisteredAfter(e.target.value); setPage(1); }}
              />
            </div>
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-account-age">{t('admin.mailing.account_age_days')}</label>
              <input
                id="mailing-account-age"
                type="number"
                min="0"
                className="ui-form__control"
                value={accountAgeDays}
                onChange={(e) => setAccountAgeDays(e.target.value)}
              />
            </div>
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-min-posts">{t('admin.mailing.min_posts')}</label>
              <input
                id="mailing-min-posts"
                type="number"
                min="0"
                className="ui-form__control"
                value={minPosts}
                onChange={(e) => setMinPosts(e.target.value)}
              />
            </div>
          </div>

          <label className="ui-switch" htmlFor="mailing-verified-only">
            <input
              id="mailing-verified-only"
              type="checkbox"
              className="ui-switch__input"
              checked={verifiedOnly}
              onChange={(e) => { setVerifiedOnly(e.target.checked); setPage(1); }}
            />
            <span>{t('admin.mailing.verified_only')}</span>
          </label>
          <p className="ui-form__hint">{t('admin.mailing.verified_only_hint')}</p>

          <p className="ui-muted">
            {t('admin.mailing.counts', {
              rules: counts.rules,
              included: counts.manual_included,
              excluded: counts.manual_excluded,
              hard: counts.hard_excluded,
              total: counts.recipients,
            })}
          </p>

          <div className="mailing-list-tools">
            <input
              id="mailing-search"
              aria-label={t('admin.mailing.search_placeholder')}
              className="ui-form__control mailing-search"
              placeholder={t('admin.mailing.search_placeholder')}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => togglePage(true)}>
              {t('admin.mailing.select_page')}
            </button>
            <button type="button" className="ui-btn ui-btn--secondary" onClick={() => togglePage(false)}>
              {t('admin.mailing.clear_page')}
            </button>
          </div>

          <div className="mailing-table-wrap">
            <table className="ui-table mailing-table">
              <thead>
                <tr>
                  <th aria-label={t('admin.mailing.col_member')} />
                  <th>{t('admin.mailing.col_member')}</th>
                  <th>{t('admin.mailing.col_role')}</th>
                  <th>{t('admin.mailing.col_status')}</th>
                </tr>
              </thead>
              <tbody>
                {(preview?.items || []).map((person) => (
                  <tr key={person.id}>
                    <td>
                      <input
                        type="checkbox"
                        id={`mailing-person-${person.id}`}
                        className="ui-form__check"
                        checked={person.selected}
                        disabled={Boolean(person.hard_exclusions?.length)}
                        onChange={(e) => togglePerson(person, e.target.checked)}
                        aria-label={person.nickname}
                      />
                    </td>
                    <td>
                      {person.nickname}
                      {(person.hard_exclusions || []).map((reason) => (
                        <span key={reason} className="ui-badge mailing-badge">
                          {t(`admin.mailing.exclusion_${reason}`)}
                        </span>
                      ))}
                    </td>
                    <td>{person.role}</td>
                    <td>{person.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mailing-pager">
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              {t('admin.mailing.prev_page')}
            </button>
            <span className="ui-muted">{t('admin.mailing.page_of', { page, pages: totalPages })}</span>
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              {t('admin.mailing.next_page')}
            </button>
          </div>

          <div className="ui-actions">
            <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} onClick={saveDraft}>
              {t('admin.mailing.save_draft')}
            </button>
            <button type="button" className="ui-btn ui-btn--secondary" disabled={busy} onClick={openPreview}>
              <Eye size={16} aria-hidden="true" /> {t('admin.mailing.preview')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              disabled={busy}
              onClick={() => run(() => sendMailingTest({ subject, body }), 'admin.mailing.test_queued')}
            >
              {t('admin.mailing.test_send')}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              disabled={busy || counts.recipients === 0}
              onClick={openLaunch}
            >
              <Send size={16} aria-hidden="true" /> {t('admin.mailing.launch')}
            </button>
          </div>
        </div>
      </div>

      <div className="ui-card mailing-card">
        <div className="ui-card__body ui-form">
          <h3 className="ui-title">{t('admin.mailing.campaigns_title')}</h3>
          {campaigns.length === 0 && <p className="ui-muted">{t('admin.mailing.campaigns_empty')}</p>}
          {campaigns.map((campaign) => (
            <div key={campaign.id} className="mailing-campaign">
              <div className="mailing-campaign__main">
                <span className="mailing-campaign__subject">{campaign.subject}</span>
                <span className="ui-badge">{t(`admin.mailing.status_${campaign.status}`)}</span>
                <span className="ui-muted">
                  {t('admin.mailing.progress', {
                    sent: campaign.counters.sent,
                    skipped: campaign.counters.skipped,
                    failed: campaign.counters.failed,
                    pending: campaign.counters.pending,
                    cancelled: campaign.counters.cancelled,
                    total: campaign.counters.recipients_total,
                  })}
                </span>
              </div>
              <div className="mailing-campaign__actions">
                {campaign.status === 'draft' && (
                  <button type="button" className="ui-btn ui-btn--secondary ui-btn--sm" onClick={() => editDraft(campaign)}>
                    <Pencil size={14} aria-hidden="true" /> {t('admin.mailing.edit_draft')}
                  </button>
                )}
                {(campaign.status === 'queued' || campaign.status === 'sending') && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    onClick={() => campaignAction(() => pauseMailCampaign(campaign.id))}
                  >
                    <Pause size={14} aria-hidden="true" /> {t('admin.mailing.pause')}
                  </button>
                )}
                {campaign.status === 'paused' && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary ui-btn--sm"
                    onClick={() => campaignAction(() => resumeMailCampaign(campaign.id))}
                  >
                    <Play size={14} aria-hidden="true" /> {t('admin.mailing.resume')}
                  </button>
                )}
                {campaign.status !== 'done' && campaign.status !== 'cancelled' && (
                  <button
                    type="button"
                    className="ui-btn ui-btn--danger ui-btn--sm"
                    onClick={() => campaignAction(() => cancelMailCampaign(campaign.id))}
                  >
                    <XCircle size={14} aria-hidden="true" /> {t('admin.mailing.cancel')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="ui-card mailing-card">
        <div className="ui-card__body ui-form">
          <h3 className="ui-title">{t('admin.mailing.settings_title')}</h3>
          <div className="mailing-rules">
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-hourly-cap">{t('admin.mailing.hourly_cap')}</label>
              <input
                id="mailing-hourly-cap"
                type="number"
                min="1"
                className="ui-form__control"
                value={settings.hourly_cap}
                onChange={(e) => setSettings((s) => ({ ...s, hourly_cap: e.target.value }))}
              />
            </div>
            <div className="ui-form">
              <label className="ui-form__label" htmlFor="mailing-daily-cap">{t('admin.mailing.daily_cap')}</label>
              <input
                id="mailing-daily-cap"
                type="number"
                min="1"
                className="ui-form__control"
                value={settings.daily_cap}
                onChange={(e) => setSettings((s) => ({ ...s, daily_cap: e.target.value }))}
              />
            </div>
          </div>
          <p className="ui-form__hint">{t('admin.mailing.caps_hint')}</p>
          <label className="ui-form__label" htmlFor="mailing-from">{t('admin.mailing.from_address')}</label>
          <input
            id="mailing-from"
            className="ui-form__control"
            value={settings.from_address}
            onChange={(e) => setSettings((s) => ({ ...s, from_address: e.target.value }))}
          />
          <p className="ui-form__hint">{t('admin.mailing.from_hint')}</p>
          <label className="ui-form__label" htmlFor="mailing-reply">{t('admin.mailing.reply_to')}</label>
          <input
            id="mailing-reply"
            className="ui-form__control"
            value={settings.reply_to}
            onChange={(e) => setSettings((s) => ({ ...s, reply_to: e.target.value }))}
          />
          <p className="ui-form__hint">{t('admin.mailing.reply_hint')}</p>
          <div className="ui-actions">
            <button type="button" className="ui-btn ui-btn--primary" disabled={busy} onClick={saveSettings}>
              {t('admin.mailing.save_settings')}
            </button>
          </div>
        </div>
      </div>

      <ConfirmModal
        show={launchOpen}
        onHide={() => setLaunchOpen(false)}
        onConfirm={confirmLaunch}
        title={t('admin.mailing.launch_confirm_title')}
        message={t('admin.mailing.launch_confirm_body', { count: counts.recipients, eta })}
        confirmText={t('admin.mailing.launch')}
        variant="primary"
      />

      <ForumModal
        show={previewHtml !== null}
        onHide={() => setPreviewHtml(null)}
        title={t('admin.mailing.preview')}
      >
        <iframe className="mailing-preview-frame" title={t('admin.mailing.preview')} sandbox="allow-same-origin" srcDoc={previewHtml || ''} />
      </ForumModal>
    </div>
  );
};

export default MassMailingTab;
