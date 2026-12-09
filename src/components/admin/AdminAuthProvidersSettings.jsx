import React, { useState, useEffect, useCallback } from 'react';
import { Form, Button, Badge, Alert, Dropdown } from 'react-bootstrap';
import { KeyRound, Plus } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { fetchAdminAuthProviders, updateAdminAuthProvider } from '../../api/admin';
import ErrorCard from '../common/ErrorCard';
import ForumSpinner from '../common/ForumSpinner';
import SpoilerCard from '../common/SpoilerCard';

/**
 * AdminAuthProvidersSettings — the `?sub=providers` tab (Sprint 7).
 *
 * Everything about the cards comes from the SERVER catalog
 * (GET /admin/auth-providers): field labels/hints/types, docs links, the
 * exact redirect URL. The client hardcodes no provider list and no field
 * names — adding a PocketBase provider to the catalog server-side is all
 * it takes for a new card to become addable here. Secrets are sent only
 * when typed (empty = keep) and are never shown back, only masked.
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
    } catch (err) {
      setFetchError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggleCard = (id) => setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  const draftFor = (id) => drafts[id] || {};
  const setDraft = (id, patch) =>
    setDrafts((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  // A provider is "added" once the server holds a record for it: enabled,
  // configured, or carrying any stored field. The picker lists the rest.
  const isAdded = (id) => {
    const p = providers[id];
    if (!p) return false;
    return Boolean(p.enabled || p.configured || p.hasSecret || p.hasBotToken || p.clientId);
  };

  const act = async (id, payload, successKey) => {
    setBusyId(id);
    try {
      await updateAdminAuthProvider({ provider: id, ...payload });
      showToast(t(successKey), 'success');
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
    setOpenCards((prev) => ({ ...prev, [entry.id]: true }));
    setDrafts((prev) => ({ ...prev, [entry.id]: { enabled: false, ...prev[entry.id] } }));
  };

  const available = catalog.filter((entry) => !isAdded(entry.id));
  const added = catalog.filter((entry) => isAdded(entry.id));

  if (loading) {
    return (
      <div className="ui-card ui-card--spacing">
        <div className="d-flex align-items-center gap-2 text-muted py-3">
          <ForumSpinner size="sm" />
          <span>{t('common.loading', 'Loading...')}</span>
        </div>
      </div>
    );
  }
  if (fetchError) {
    return (
      <div className="ui-card ui-card--spacing">
        <ErrorCard error={fetchError} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="ui-card ui-card--spacing">
      <div className="ui-card__header d-flex align-items-center justify-content-between flex-wrap gap-2">
        <div className="d-flex align-items-center gap-2">
          <KeyRound size={18} className="text-primary" />
          <h5 className="mb-0 text-primary">{t('admin.settings.subtab_providers', 'Sign-in Providers')}</h5>
        </div>
        <Dropdown>
          <Dropdown.Toggle variant="primary" size="sm" disabled={available.length === 0}>
            <Plus size={14} className="me-1" />
            {t('admin.settings.providers.add', 'Add provider')}
          </Dropdown.Toggle>
          <Dropdown.Menu>
            {available.map((entry) => (
              <Dropdown.Item key={entry.id} onClick={() => addProvider(entry)}>
                {entry.name}
              </Dropdown.Item>
            ))}
          </Dropdown.Menu>
        </Dropdown>
      </div>

      <div className="ui-card__body">
        <p className="small text-muted mb-3">
          {t('admin.settings.providers.help', 'Providers are enabled here — PocketBase Admin UI is never needed. A sign-in button appears only for enabled and fully configured providers.')}
        </p>
        {redirectUrl && (
          <Alert variant="secondary" className="small">
            <div className="fw-bold">{t('admin.settings.providers.redirect_label', 'Redirect URL (register exactly this in the provider console)')}</div>
            <code>{redirectUrl}</code>
          </Alert>
        )}

        {added.length === 0 && (
          <p className="text-muted small">{t('admin.settings.providers.none_added', 'No providers added yet — use “Add provider” to pick one.')}</p>
        )}

        <div className="ui-stack">
          {added.map((entry) => (
            <ProviderCard
              key={entry.id}
              entry={entry}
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
  );
}


/**
 * ProviderCard renders one catalog entry from its server field
 * definitions. Secret/password fields start empty with a "leave blank to
 * keep" placeholder; the stored mask is shown in the badge. Enabled can
 * only be switched on for a configured provider (the server refuses
 * otherwise, and the switch is disabled here too).
 */
function ProviderCard({ entry, state, draft, setDraft, open, onToggle, busy, onSave, onToggleEnabled, onClear, onDelete, redirectUrl }) {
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
          <Badge bg={configured ? 'success' : 'secondary'}>
            {configured
              ? `${t('admin.settings.secrets_configured', 'Configured')}${secretMasked ? `: ${secretMasked}` : ''}`
              : t('admin.settings.secrets_not_set', 'Not set')}
          </Badge>
          {state?.enabled && <Badge bg="info">{t('admin.settings.providers.badge_enabled', 'Enabled')}</Badge>}
        </>
      )}
    >
      <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
        <Form.Check
          type="switch"
          id={`provider-${entry.id}-enabled`}
          label={t('admin.settings.providers.enabled_label', 'Enabled')}
          className="fw-bold"
          checked={enabled}
          disabled={busy || (!configured && !enabled)}
          onChange={(e) => { setDraft({ enabled: e.target.checked }); onToggleEnabled(e.target.checked); }}
        />
        {entry.docsUrl && (
          <a href={entry.docsUrl} target="_blank" rel="noreferrer" className="small">
            {t('admin.settings.providers.docs', 'Provider documentation')}
          </a>
        )}
      </div>

      {entry.extraNote && (
        <Alert variant="info" className="small">{entry.extraNote}</Alert>
      )}
      {entry.kind !== 'telegram' && redirectUrl && (
        <div className="small text-muted mb-3">
          {t('admin.settings.providers.redirect_label', 'Redirect URL')}: <code>{redirectUrl}</code>
        </div>
      )}

      {entry.fields.map((field) => (
        <Form.Group key={field.key} className="mb-3" controlId={`${entry.id}-${field.key}`}>
          <Form.Label className="small fw-bold">
            {field.label}{field.required ? ' *' : ''}
            {field.type === 'password' && secretMasked ? ` (${secretMasked})` : ''}
          </Form.Label>
          <Form.Control
            type={field.type}
            autoComplete="new-password"
            placeholder={field.type === 'password' && (state?.hasSecret || state?.hasBotToken)
              ? t('admin.settings.secrets_keep_placeholder', 'Leave blank to keep current value')
              : ''}
            value={fieldValue(field)}
            disabled={busy}
            onChange={(e) => setDraft({ [field.key]: e.target.value })}
          />
          {field.hint && <div className="small text-muted mt-1 opacity-75">{field.hint}</div>}
        </Form.Group>
      ))}

      <div className="d-flex align-items-center gap-2 flex-wrap mt-2">
        <Button
          type="button"
          variant="outline-secondary"
          size="sm"
          disabled={busy}
          onClick={onClear}
        >
          {t('admin.settings.secrets_clear_btn', 'Clear')}
        </Button>
        {!confirmDelete ? (
          <Button
            type="button"
            variant="outline-danger"
            size="sm"
            disabled={busy}
            onClick={() => setConfirmDelete(true)}
          >
            {t('common.delete', 'Delete')}
          </Button>
        ) : (
          <>
            <span className="small text-danger">{t('admin.settings.providers.confirm_delete', 'Erase this provider and its keys?')}</span>
            <Button type="button" variant="danger" size="sm" disabled={busy} onClick={onDelete}>
              {t('common.delete', 'Delete')}
            </Button>
            <Button type="button" variant="outline-secondary" size="sm" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t('common.cancel', 'Cancel')}
            </Button>
          </>
        )}
      </div>
    </SpoilerCard>
  );
}

