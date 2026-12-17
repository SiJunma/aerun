import React, { useState, useEffect, useCallback, useRef } from 'react';
import { KeyRound, Plus } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchAdminAuthProviders, updateAdminAuthProvider } from '../../api/admin';
import ErrorCard from '../common/ErrorCard';
import ForumSpinner from '../common/ForumSpinner';
import SpoilerCard from '../common/SpoilerCard';
import AdminTabHeader from './AdminTabHeader';
import './AdminAuthProvidersSettings.css';

/**
 * AdminAuthProvidersSettings — the `?sub=providers` tab (Sprint 7).
 *
 * Everything about the cards comes from the SERVER catalog
 * (GET /admin/auth-providers): field labels/hints/types, docs links, the
 * exact redirect URL. The client hardcodes no provider list and no field
 * names — adding a PocketBase provider to the catalog server-side is all
 * it takes for a new card to become addable here. Secrets are sent only
 * when typed (empty = keep) and are never shown back, only masked.
 *
 * Built on the shared .ui-* primitives only (rule: new admin code carries
 * no react-bootstrap and no Bootstrap utility classes; this file is
 * pinned in scripts/check-shared-ui-components.mjs).
 */
export default function AdminAuthProvidersSettings() {
  const { t } = useI18n();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [providers, setProviders] = useState({});
  const [redirectUrl, setRedirectUrl] = useState('');
  const [openCards, setOpenCards] = useState({});
  const [drafts, setDrafts] = useState({});
  const [busyId, setBusyId] = useState(null);
  // Picked-but-not-yet-saved provider ids: picking one in the dropdown
  // renders its card immediately (empty draft, below) so the admin can
  // fill the keys and save — the server record is created by that save,
  // not by the pick. Without this the picked provider never became
  // "added" and no card ever appeared (post-verification P0).
  const [picked, setPicked] = useState({});
  // Order in which providers were picked (newest first). The card list
  // renders in this order so a just-added provider lands at the TOP of
  // the list where the admin is already looking — in catalog order it
  // could appear far below the fold and the pick looked like a no-op.
  // Local-only: after a reload the catalog order resumes.
  const [pickOrder, setPickOrder] = useState([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const pickerRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const data = await fetchAdminAuthProviders();
      setCatalog(data?.catalog || []);
      const byId = {};
      for (const p of data?.providers || []) byId[p.id] = p;
      setProviders(byId);
      setRedirectUrl(data?.redirectUrl || '');
      setDrafts({});
      // Prune picked ids the server now reports as added: visibility is
      // driven by the server state from here on. The GET returns a view
      // for EVERY catalog entry (empty ones included), so presence in
      // byId proves nothing — the added predicate decides. A picked id
      // the server does NOT report as added is an unsaved draft and
      // stays picked. (A delete clears its picked flag in act() before
      // this reload runs, so a deleted provider is no longer picked
      // here and returns to the picker via `available`.)
      const addedIds = new Set(
        Object.values(byId).filter((p) => hasServerData(p)).map((p) => p.id),
      );
      setPicked((prev) => {
        const next = {};
        for (const [id, on] of Object.entries(prev)) {
          if (on && !addedIds.has(id)) next[id] = on;
        }
        return next;
      });
      // Keep the pick order in step with the pruning above: only ids
      // that are still picked (unsaved drafts) keep their slot. Saved
      // and deleted providers drop out — their position from here on is
      // the catalog order, not the pick order.
      setPickOrder((prev) => prev.filter((id) => !addedIds.has(id)));
    } catch (err) {
      setFetchError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Close the picker on an outside click (the shared .ui-dropdown menu
  // has no built-in dismissal — the Navbar pattern, scoped to this tab).
  useEffect(() => {
    if (!pickerOpen) return undefined;
    const onDown = (event) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [pickerOpen]);

  const toggleCard = (id) => setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  const draftFor = (id) => drafts[id] || {};
  const setDraft = (id, patch) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  // A provider is "added" once the server holds data for it: enabled,
  // configured, or carrying any stored field. The picker lists the rest.
  // Pure predicate over a server state view — shared by isAdded (current
  // state during render) and by load()'s picked pruning (fresh payload).
  const hasServerData = (p) =>
    Boolean(p && (p.enabled || p.configured || p.hasSecret || p.hasBotToken || p.clientId));
  const isAdded = (id) => hasServerData(providers[id]);

  const act = async (id, payload, successKey) => {
    setBusyId(id);
    try {
      await updateAdminAuthProvider({ provider: id, ...payload });
      showToast(t(successKey), 'success');
      // Any successful server round-trip ends the picked (unsaved-draft)
      // phase for this provider: from here the server state alone drives
      // visibility. Clearing picked on delete is what returns the entry
      // to the dropdown (`available` excludes picked ids) — without it a
      // lingering flag left the provider in neither the cards nor the
      // picker until a page reload. On delete/clear the stored data is
      // also gone server-side, so null the local state immediately; the
      // reload below then confirms it.
      setPicked((prev) => {
        if (!prev[id]) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPickOrder((prev) => prev.filter((x) => x !== id));
      if (payload.delete || payload.clear) {
        setProviders((prev) => ({ ...prev, [id]: undefined }));
      }
      await load();
    } catch (err) {
      showToast(err.message || t('admin.settings.error', 'Error saving settings'), 'danger');
    } finally {
      setBusyId(null);
    }
  };

  const saveCard = (entry) => {
    const d = drafts[entry.id] || {};
    const payload = {};
    for (const [key, value] of Object.entries(d)) {
      if (key === 'enabled') payload.enabled = value;
      else if (value !== undefined && value !== '') payload[key] = value;
    }
    if (d.enabled === undefined) payload.enabled = Boolean(providers[entry.id]?.enabled);
    return act(entry.id, payload, 'admin.settings.providers.saved');
  };

  const toggleEnabled = (entry, enabled) =>
    act(entry.id, { enabled }, enabled ? 'admin.settings.providers.enabled' : 'admin.settings.providers.disabled');

  const addProvider = (entry) => {
    setPicked((prev) => ({ ...prev, [entry.id]: true }));
    // Newest pick first: its card renders at the top of the list.
    setPickOrder((prev) => [entry.id, ...prev.filter((x) => x !== entry.id)]);
    setOpenCards((prev) => ({ ...prev, [entry.id]: true }));
    setDrafts((prev) => ({ ...prev, [entry.id]: { enabled: false, ...prev[entry.id] } }));
    setPickerOpen(false);
  };

  // Render every added provider, plus every picked-but-unsaved one: a
  // pick alone creates no server record, so gating the render on
  // isAdded() (server fields only) left the picker dead on a clean
  // install — the card exists in the draft from the pick; the save is
  // what persists it.
  const available = catalog.filter((entry) => !isAdded(entry.id) && !picked[entry.id]);
  // Picker order: named providers alphabetically by display name; the
  // generic OIDC entries (kind comes from the server catalog — no provider
  // ids are hardcoded here) are NOT part of that alphabet: the menu renders
  // them below a divider so "Other provider (OIDC)" never reads as just
  // another named provider. sort() mutates only the fresh filter() copy —
  // the catalog state itself keeps server order for the card list below.
  const availableNamed = available
    .filter((entry) => entry.kind !== 'oidc')
    .sort((a, b) => a.name.localeCompare(b.name));
  const availableOidc = available
    .filter((entry) => entry.kind === 'oidc')
    .sort((a, b) => a.name.localeCompare(b.name));
  const pickerItem = (entry) => (
    <button
      key={entry.id}
      type="button"
      className="ui-dropdown__item"
      role="menuitem"
      onClick={() => addProvider(entry)}
    >
      {entry.name}
    </button>
  );
  // Picked providers render FIRST, in pick order (newest pick at the
  // top, right under the picker the admin just used); saved providers
  // follow in catalog order. pickOrder holds only still-picked ids —
  // act()/load() remove an id the moment its server round-trip lands.
  const pickRank = new Map(pickOrder.map((id, i) => [id, i]));
  const visible = catalog
    .filter((entry) => isAdded(entry.id) || picked[entry.id])
    .sort((a, b) => {
      const ra = pickRank.get(a.id);
      const rb = pickRank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return 0; // both saved: keep catalog order (stable sort)
    });

  // Unified tab header (AdminTabHeader): title + the one description in
  // the header card; the primary "Add provider" picker is the actions
  // card. Loading/error keep the header so the surface never loses it.
  const tabHeader = (actions) => (
    <AdminTabHeader
      icon={KeyRound}
      title={t('admin.settings.subtab_providers', 'Sign-in Providers')}
      description={t('admin.settings.providers.help', 'Providers are enabled here — PocketBase Admin UI is never needed. A sign-in button appears only for enabled and fully configured providers.')}
      actions={actions}
    />
  );

  if (loading) {
    return (
      <>
        {tabHeader()}
        <div className="ui-card ui-card--spacing">
          <ForumSpinner variant="block" labelKey="common.loading" />
        </div>
      </>
    );
  }
  if (fetchError) {
    return (
      <>
        {tabHeader()}
        <div className="ui-card ui-card--spacing">
          <ErrorCard error={fetchError} onRetry={load} />
        </div>
      </>
    );
  }

  return (
    <>
      {tabHeader(
        <div ref={pickerRef} className={`ui-dropdown${pickerOpen ? ' is-open' : ''}`}>
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--sm ui-dropdown__toggle"
            disabled={available.length === 0}
            aria-haspopup="menu"
            aria-expanded={pickerOpen}
            onClick={() => setPickerOpen((prev) => !prev)}
          >
            <Plus size={14} />
            {t('admin.settings.providers.add', 'Add provider')}
          </button>
          <div className="ui-dropdown__menu auth-providers__picker-menu" role="menu">
            {availableNamed.map(pickerItem)}
            {availableNamed.length > 0 && availableOidc.length > 0 && (
              <div className="ui-dropdown__divider" role="separator" />
            )}
            {availableOidc.map(pickerItem)}
          </div>
        </div>,
      )}
      <div className="ui-card ui-card--spacing auth-providers">
        <div className="ui-card__body">
        {redirectUrl && (
          <div className="ui-notice ui-notice--info auth-providers__notice">
            <div className="auth-providers__notice-label">{t('admin.settings.providers.redirect_label', 'Redirect URL (register exactly this in the provider console)')}</div>
            <code>{redirectUrl}</code>
          </div>
        )}

        {visible.length === 0 && (
          <p className="ui-muted">{t('admin.settings.providers.none_added', 'No providers added yet — use “Add provider” to pick one.')}</p>
        )}

        <div className="ui-stack ui-stack--cards">
          {visible.map((entry) => (
            <ProviderCard
              key={entry.id}
              entry={entry}
              pending={picked[entry.id] && !providers[entry.id]}
              state={providers[entry.id]}
              draft={draftFor(entry.id)}
              setDraft={(patch) => setDraft(entry.id, patch)}
              open={!!openCards[entry.id]}
              onToggle={() => toggleCard(entry.id)}
              busy={busyId === entry.id}
              onSave={() => saveCard(entry)}
              onToggleEnabled={(enabled) => toggleEnabled(entry, enabled)}
              onClear={() => act(entry.id, { clear: true }, 'admin.settings.providers.cleared')}
              onDelete={() => act(entry.id, { delete: true }, 'admin.settings.providers.deleted')}
              redirectUrl={redirectUrl}
            />
          ))}
        </div>
      </div>
      </div>
    </>
  );
}


/**
 * ProviderCard renders one catalog entry from its server field
 * definitions. Secret/password fields start empty with a "leave blank to
 * keep" placeholder; the stored mask is shown in the badge. Enabled can
 * only be switched on for a configured provider (the server refuses
 * otherwise, and the switch is disabled here too).
 */
function ProviderCard({ entry, state, pending, draft, setDraft, open, onToggle, busy, onSave, onToggleEnabled, onClear, onDelete, redirectUrl }) {
  const { t } = useI18n();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const configured = Boolean(state?.configured);
  const enabled = draft.enabled !== undefined ? draft.enabled : Boolean(state?.enabled);

  const fieldValue = (field) => {
    if (draft[field.key] !== undefined) return draft[field.key];
    if (field.type === 'password') return '';
    if (field.key === 'clientId') return state?.clientId || '';
    if (field.key === 'displayName') return state?.displayName || '';
    if (field.key === 'authUrl') return state?.authUrl || '';
    if (field.key === 'tokenUrl') return state?.tokenUrl || '';
    if (field.key === 'userInfoUrl') return state?.userInfoUrl || '';
    if (field.key === 'botUsername') return state?.botUsername || '';
    return '';
  };

  const secretMasked = state?.hasBotToken ? state?.botTokenMasked : state?.secretMasked;

  return (
    <SpoilerCard
      id={`provider-${entry.id}`}
      title={entry.name}
      open={open}
      onToggle={onToggle}
      onSave={onSave}
      saving={busy}
      headerExtra={(
        <>
          <span className={`auth-providers__badge${configured ? ' auth-providers__badge--configured' : ''}`}>
            {configured
              ? `${t('admin.settings.secrets_configured', 'Configured')}${secretMasked ? `: ${secretMasked}` : ''}`
              : t('admin.settings.secrets_not_set', 'Not set')}
          </span>
          {state?.enabled && <span className="auth-providers__badge auth-providers__badge--enabled">{t('admin.settings.providers.badge_enabled', 'Enabled')}</span>}
        </>
      )}
    >
      <div className="auth-providers__toggle-row">
        <label className={`ui-switch${busy || (!configured && !enabled) ? ' ui-switch--disabled' : ''}`} htmlFor={`provider-enabled-${entry.id}`}>
          <input
            id={`provider-enabled-${entry.id}`}
            type="checkbox"
            className="ui-switch__input"
            disabled={busy || (!configured && !enabled)}
            checked={enabled}
            onChange={(e) => { setDraft({ enabled: e.target.checked }); onToggleEnabled(e.target.checked); }}
          />
          <span>{t('admin.settings.providers.enabled_label', 'Enabled')}</span>
        </label>
        {entry.docsUrl && (
          <a href={entry.docsUrl} target="_blank" rel="noreferrer" className="auth-providers__docs-link">
            {t('admin.settings.providers.docs', 'Provider documentation')}
          </a>
        )}
      </div>

      {entry.extraNote && (
        <div className="ui-notice ui-notice--info auth-providers__notice">{t(entry.extraNote, entry.extraNoteFallback || entry.extraNote)}</div>
      )}
      {entry.kind !== 'telegram' && redirectUrl && (
        <div className="auth-providers__redirect-line ui-muted">
          {t('admin.settings.providers.redirect_label', 'Redirect URL')}: <code>{redirectUrl}</code>
        </div>
      )}

      {entry.fields.map((field) => (
        <div key={field.key} className="ui-form__group">
          <label className="ui-form__label" htmlFor={`provider-field-${entry.id}-${field.key}`}>
            {field.label}{field.required ? ' *' : ''}
            {field.type === 'password' && secretMasked ? ` (${secretMasked})` : ''}
          </label>
          <input
            id={`provider-field-${entry.id}-${field.key}`}
            className="ui-form__control"
            type={field.type}
            autoComplete="new-password"
            placeholder={field.type === 'password' && (state?.hasSecret || state?.hasBotToken)
              ? t('admin.settings.secrets_keep_placeholder', 'Leave blank to keep current value')
              : ''}
            value={fieldValue(field)}
            disabled={busy}
            onChange={(e) => setDraft({ [field.key]: e.target.value })}
          />
          {field.hint && <div className="ui-form__hint">{t(field.hint, field.hintFallback || field.hint)}</div>}
        </div>
      ))}

      {!pending && (
        <div className="ui-actions">
          <button
            type="button"
            className="ui-btn ui-btn--outline-secondary ui-btn--sm"
            disabled={busy}
            onClick={onClear}
          >
            {t('admin.settings.secrets_clear_btn', 'Clear')}
          </button>
          {!confirmDelete ? (
            <button
              type="button"
              className="ui-btn ui-btn--outline-danger ui-btn--sm"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              {t('common.delete', 'Delete')}
            </button>
          ) : (
            <>
              <span className="ui-form__error">{t('admin.settings.providers.confirm_delete', 'Erase this provider and its keys?')}</span>
              <button type="button" className="ui-btn ui-btn--danger ui-btn--sm" disabled={busy} onClick={onDelete}>
                {t('common.delete', 'Delete')}
              </button>
              <button type="button" className="ui-btn ui-btn--outline-secondary ui-btn--sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
                {t('common.cancel', 'Cancel')}
              </button>
            </>
          )}
        </div>
      )}
    </SpoilerCard>
  );
}

