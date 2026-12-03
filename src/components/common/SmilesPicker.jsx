import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, FolderPlus, Pencil, Plus, RotateCw, Trash2, X, Upload } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useSmiles } from '../../contexts/SmilesProvider';
import { DEFAULT_USER_SMILE_GROUP, validateCustomSmileUrl } from '../../api/smiles';
import ConfirmModal from './ConfirmModal';

// Draft groups (custom groups with no stickers yet) have no server record —
// a group only exists on the server once a sticker carries its name. So the
// drafts live in localStorage, bound to this forum's domain AND to the
// account: another user on the same browser, or the same account on another
// domain (local stand vs production), must never see each other's drafts.
const draftGroupsStorageKey = (accountUid) => (
  accountUid ? `aerun:smiles:draft-groups:${window.location.origin}:${accountUid}` : null
);

const readStoredDraftGroups = (key) => {
  if (!key) return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((name) => typeof name === 'string' && name.trim().length > 0 && name.length <= 40);
  } catch {
    return [];
  }
};

const SmilesPicker = ({ onSelect }) => {
  const { t } = useI18n();
  const { showToast } = useToast();
  const {
    uid = '',
    defaultGroups = [],
    userGroups = [],
    conflictingUserSmileIds = new Set(),
    limits = { maxTotal: 10000, maxPerGroup: 10000 },
    loading,
    error,
    canUseCustomSmiles,
    refreshDefaultSmiles,
    addUserSmile,
    removeUserSmile,
    renameUserGroup,
    removeUserGroup,
  } = useSmiles() || {};

  const draftGroupsKey = draftGroupsStorageKey(uid);
  const [draftGroups, setDraftGroups] = useState(() => readStoredDraftGroups(draftGroupsKey));

  // Reload the drafts when the account (or domain) changes: login, logout,
  // or switching accounts must never show the previous account's drafts.
  useEffect(() => {
    setDraftGroups(readStoredDraftGroups(draftGroupsKey));
  }, [draftGroupsKey]);

  // Persist the drafts under the account + domain key.
  useEffect(() => {
    if (!draftGroupsKey) return;
    try {
      window.localStorage.setItem(draftGroupsKey, JSON.stringify(draftGroups));
    } catch {
      // Storage unavailable (private mode, quota) — drafts just stay in memory.
    }
  }, [draftGroups, draftGroupsKey]);

  // A draft stops being a draft the moment its first sticker lands on the
  // server: drop the stored name so it does not linger next to the real group.
  useEffect(() => {
    if (userGroups.length === 0) return;
    const serverNames = new Set(userGroups.map((grp) => grp.name));
    setDraftGroups((prev) => {
      const filtered = prev.filter((name) => !serverNames.has(name));
      return filtered.length === prev.length ? prev : filtered;
    });
  }, [userGroups]);
  const [selectedTabKey, setSelectedTabKey] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);

  const [newUrl, setNewUrl] = useState('');
  const [newCode, setNewCode] = useState('');
  const [bulkUrls, setBulkUrls] = useState('');
  const [brokenPreviewUrl, setBrokenPreviewUrl] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [renameDraft, setRenameDraft] = useState(null);
  const [newGroupInput, setNewGroupInput] = useState('');
  const [confirmState, setConfirmState] = useState({
    show: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const customTabGroups = useMemo(() => {
    if (!canUseCustomSmiles) return [];
    const byName = new Map();
    for (const grp of userGroups) {
      byName.set(grp.name, grp.items || []);
    }
    for (const name of draftGroups) {
      if (!byName.has(name)) {
        byName.set(name, []);
      }
    }
    if (byName.size === 0) {
      byName.set(DEFAULT_USER_SMILE_GROUP, []);
    }
    return Array.from(byName.entries()).map(([name, items]) => ({
      key: `custom:${name}`,
      name,
      label: name === DEFAULT_USER_SMILE_GROUP ? t('smiles.custom_default_group') : name,
      items,
      isCustom: true,
    }));
  }, [canUseCustomSmiles, userGroups, draftGroups, t]);

  const allTabs = useMemo(() => {
    const defTabs = defaultGroups.map((grp) => ({
      key: `default:${grp.id}`,
      id: grp.id,
      name: grp.name,
      label: grp.name,
      items: grp.items || [],
      isCustom: false,
    }));
    return [...defTabs, ...customTabGroups];
  }, [defaultGroups, customTabGroups]);

  const activeTab = useMemo(() => {
    if (allTabs.length === 0) return null;
    return allTabs.find((tab) => tab.key === selectedTabKey) || allTabs[0];
  }, [allTabs, selectedTabKey]);

  const effectiveEditMode = Boolean(activeTab?.isCustom && isEditMode);
  const renameValue = renameDraft !== null ? renameDraft : (activeTab?.name || '');
  const previewBroken = brokenPreviewUrl === newUrl;
  const urlCheck = useMemo(() => validateCustomSmileUrl(newUrl), [newUrl]);

  const mapUserError = (err) => {
    const reason = err?.data?.reason;
    if (reason === 'code_exists_default') return t('smiles.error_code_default');
    if (reason === 'code_exists_user') return t('smiles.error_code_duplicate');
    if (reason === 'user_smiles_limit_total') {
      return t('smiles.error_limit_total', { max: limits.maxTotal });
    }
    if (reason === 'user_smiles_limit_group') {
      return t('smiles.error_limit_group', { max: limits.maxPerGroup });
    }
    if (reason === 'invalid_url') return t('smiles.error_invalid_url');
    return err?.message || t('smiles.error_generic');
  };

  const handleSelectTab = (tab) => {
    setSelectedTabKey(tab.key);
    if (!tab.isCustom) {
      setIsEditMode(false);
    }
    setRenameDraft(null);
    setFormError('');
  };

  const handleAddSmile = async (e) => {
    e.preventDefault();
    if (!activeTab?.isCustom || submitting) return;

    const check = validateCustomSmileUrl(newUrl);
    if (!check.ok) {
      setFormError(
        check.reason === 'too_long'
          ? t('smiles.error_url_too_long')
          : t('smiles.error_invalid_url')
      );
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      await addUserSmile({
        group_name: activeTab.name,
        image_url: check.url,
        code: newCode.trim(),
      });
      setNewUrl('');
      setNewCode('');
      setBrokenPreviewUrl('');
      setDraftGroups((prev) => prev.filter((name) => name !== activeTab.name));
      showToast(t('smiles.toast_added'), 'success');
    } catch (err) {
      setFormError(mapUserError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkImport = async (e) => {
    e.preventDefault();
    if (!activeTab?.isCustom || submitting || !bulkUrls.trim()) return;

    setSubmitting(true);
    setFormError('');
    try {
      const urls = bulkUrls
        .split(/[\s,]+/)
        .map((u) => u.trim())
        .filter(Boolean);

      if (!urls.length) {
        setFormError(t('smiles.error_bulk_empty'));
        return;
      }

      let added = 0;
      for (const url of urls) {
        const check = validateCustomSmileUrl(url);
        if (!check.ok) continue;

        const autoCode = `[u${crypto.randomUUID().slice(0, 6)}]`;
        try {
          await addUserSmile({
            group_name: activeTab.name,
            image_url: check.url,
            code: autoCode,
          });
          added++;
        } catch {
          // skip on conflict/error
        }
      }

      setBulkUrls('');
      if (added > 0) {
        showToast(t('smiles.toast_bulk_added', { count: added }), 'success');
      } else {
        showToast(t('smiles.toast_bulk_none'), 'warning');
      }
    } catch (err) {
      setFormError(mapUserError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteSmile = (smile) => {
    setConfirmState({
      show: true,
      title: t('smiles.confirm_delete_smile_title'),
      message: t('smiles.confirm_delete_smile_message', { code: smile.code }),
      onConfirm: async () => {
        try {
          await removeUserSmile(smile.id);
          showToast(t('smiles.toast_deleted'), 'success');
        } catch (err) {
          showToast(mapUserError(err), 'danger');
        }
      },
    });
  };

  const handleCreateGroup = (e) => {
    e.preventDefault();
    const trimmed = newGroupInput.trim().slice(0, 40);
    if (!trimmed) {
      showToast(t('smiles.error_group_name_empty'), 'danger');
      return;
    }
    if (!draftGroups.includes(trimmed) && !userGroups.some((g) => g.name === trimmed)) {
      setDraftGroups((prev) => [...prev, trimmed]);
    }
    setNewGroupInput('');
    setSelectedTabKey(`custom:${trimmed}`);
    setRenameDraft(null);
  };

  const handleRenameGroup = async (e) => {
    e.preventDefault();
    if (!activeTab?.isCustom || submitting) return;
    const nextName = renameValue.trim().slice(0, 40);
    if (!nextName) {
      showToast(t('smiles.error_group_name_empty'), 'danger');
      return;
    }
    if (nextName === activeTab.name) return;

    setSubmitting(true);
    setFormError('');
    try {
      const hasServerItems = activeTab.items.length > 0;
      if (hasServerItems) {
        await renameUserGroup(activeTab.name, nextName);
      }
      setDraftGroups((prev) => {
        const filtered = prev.filter((g) => g !== activeTab.name);
        return hasServerItems ? filtered : [...filtered, nextName];
      });
      setSelectedTabKey(`custom:${nextName}`);
      setRenameDraft(null);
      showToast(t('smiles.toast_group_renamed'), 'success');
    } catch (err) {
      setFormError(mapUserError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteGroup = () => {
    if (!activeTab?.isCustom) return;
    setConfirmState({
      show: true,
      title: t('smiles.confirm_delete_group_title'),
      message: t('smiles.confirm_delete_group_message', { name: activeTab.label }),
      onConfirm: async () => {
        try {
          if (activeTab.items.length > 0) {
            await removeUserGroup(activeTab.name);
          }
          setDraftGroups((prev) => prev.filter((g) => g !== activeTab.name));
          setSelectedTabKey(allTabs[0]?.key || '');
          setRenameDraft(null);
          setIsEditMode(false);
          showToast(t('smiles.toast_group_deleted'), 'success');
        } catch (err) {
          showToast(mapUserError(err), 'danger');
        }
      },
    });
  };

  if (loading && defaultGroups.length === 0) {
    return (
      <div className="smiles-picker-container">
        <div className="smiles-picker-state">{t('smiles.loading')}</div>
      </div>
    );
  }

  if (error && defaultGroups.length === 0) {
    return (
      <div className="smiles-picker-container">
        <div className="smiles-picker-state smiles-picker-state--error">
          <span>{t('smiles.error_load')}</span>
          <button
            type="button"
            className="smiles-picker-retry-btn"
            onClick={() => refreshDefaultSmiles?.()}
          >
            <RotateCw size={14} aria-hidden="true" />
            <span>{t('smiles.retry')}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="smiles-picker-container">
      <div className="smiles-tabs-bar">
        <div className="smiles-tabs" role="tablist">
          {allTabs.map((tab) => {
            const isActive = activeTab?.key === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`smiles-tab-btn${isActive ? ' is-active' : ''}${tab.isCustom ? ' is-custom' : ''}`}
                onClick={() => handleSelectTab(tab)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {activeTab?.isCustom && (
          <button
            type="button"
            className={`smiles-edit-toggle-btn${effectiveEditMode ? ' is-active' : ''}`}
            onClick={() => {
              setIsEditMode((prev) => !prev);
              setFormError('');
            }}
            title={effectiveEditMode ? t('smiles.edit_mode_exit') : t('smiles.edit_mode_enter')}
            aria-label={effectiveEditMode ? t('smiles.edit_mode_exit') : t('smiles.edit_mode_enter')}
            aria-pressed={effectiveEditMode}
          >
            <Pencil size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      {effectiveEditMode && (
        <div className="smiles-edit-panel">
          <form className="editor-modal-card" onSubmit={handleRenameGroup}>
            <div className="editor-modal-field">
              <label className="editor-modal-label" htmlFor="smile-rename-input">
                {t('smiles.rename_group_btn')}
              </label>
              <input
                id="smile-rename-input"
                type="text"
                className="form-control"
                value={renameValue}
                onChange={(e) => setRenameDraft(e.target.value)}
                maxLength={40}
                aria-label={t('smiles.rename_group_btn')}
              />
            </div>
            <div className="smiles-group-tools">
              <button
                type="submit"
                className="smiles-action-btn"
                disabled={submitting || !renameValue.trim() || renameValue.trim() === activeTab.name}
                aria-label={t('smiles.rename_group_save')}
              >
                <Check size={14} aria-hidden="true" />
                <span>{t('smiles.rename_group_save')}</span>
              </button>
              <button
                type="button"
                className="smiles-action-btn smiles-action-btn--danger"
                onClick={handleDeleteGroup}
                disabled={submitting}
                title={t('smiles.delete_group_btn')}
                aria-label={t('smiles.delete_group_btn')}
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          </form>

          <form className="editor-modal-card" onSubmit={handleCreateGroup}>
            <div className="editor-modal-field">
              <label className="editor-modal-label" htmlFor="smile-create-group-input">
                {t('smiles.new_group_placeholder')}
              </label>
              <input
                id="smile-create-group-input"
                type="text"
                className="form-control"
                value={newGroupInput}
                onChange={(e) => setNewGroupInput(e.target.value)}
                placeholder={t('smiles.new_group_placeholder')}
                maxLength={40}
                aria-label={t('smiles.new_group_placeholder')}
              />
            </div>
            <button
              type="submit"
              className="smiles-action-btn"
              disabled={!newGroupInput.trim()}
              aria-label={t('smiles.new_group_btn')}
            >
              <FolderPlus size={14} aria-hidden="true" />
              <span>{t('smiles.new_group_btn')}</span>
            </button>
          </form>

          <form className="smiles-add-form editor-modal-card" onSubmit={handleAddSmile}>
            <div className="editor-modal-field">
              <label className="editor-modal-label" htmlFor="smile-url-input">
                {t('smiles.url_placeholder')}
              </label>
              <input
                id="smile-url-input"
                type="url"
                className="form-control"
                value={newUrl}
                onChange={(e) => {
                  setNewUrl(e.target.value);
                  setFormError('');
                }}
                placeholder={t('smiles.url_placeholder')}
                maxLength={2048}
                aria-label={t('smiles.url_placeholder')}
              />
            </div>
            <div className="editor-modal-field">
              <label className="editor-modal-label" htmlFor="smile-code-input">
                {t('smiles.code_placeholder')}
              </label>
              <input
                id="smile-code-input"
                type="text"
                className="form-control"
                value={newCode}
                onChange={(e) => {
                  setNewCode(e.target.value);
                  setFormError('');
                }}
                placeholder={t('smiles.code_placeholder')}
                maxLength={50}
                aria-label={t('smiles.code_placeholder')}
              />
            </div>
            <button
              type="submit"
              className="smiles-action-btn smiles-action-btn--primary"
              disabled={submitting || !newUrl.trim()}
              aria-label={t('smiles.add_btn')}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('smiles.add_btn')}</span>
            </button>

            {urlCheck.ok && (
              <div className="smiles-preview-row">
                <span className="smiles-preview-label">{t('smiles.preview_label')}:</span>
                {previewBroken ? (
                  <span className="smiles-preview-error">{t('smiles.preview_error')}</span>
                ) : (
                  <img
                    src={urlCheck.url}
                    alt={newCode || 'preview'}
                    className="smiles-preview-img"
                    onError={() => setBrokenPreviewUrl(newUrl)}
                  />
                )}
              </div>
            )}

            {formError && <div className="smiles-edit-error">{formError}</div>}
          </form>

          <form className="editor-modal-card" onSubmit={handleBulkImport}>
            <div className="editor-modal-field">
              <label className="editor-modal-label" htmlFor="bulk-import-textarea">
                {t('smiles.bulk_import_label')}
              </label>
              <textarea
                id="bulk-import-textarea"
                className="form-control"
                value={bulkUrls}
                onChange={(e) => {
                  setBulkUrls(e.target.value);
                  setFormError('');
                }}
                placeholder={t('smiles.bulk_import_placeholder_short')}
                rows={4}
                disabled={submitting}
                aria-label={t('smiles.bulk_import_label')}
              />
              <div className="editor-modal-hint">
                {t('smiles.bulk_import_hint')}
              </div>
            </div>
            <button
              type="submit"
              className="smiles-action-btn smiles-action-btn--primary"
              disabled={submitting || !bulkUrls.trim()}
              aria-label={t('smiles.bulk_import_btn')}
            >
              <Upload size={16} aria-hidden="true" />
              <span>{t('smiles.bulk_import_btn')}</span>
            </button>
          </form>

        </div>
      )}

      <div className="smiles-tab" role="tabpanel">
        {!activeTab || activeTab.items.length === 0 ? (
          <div className="smiles-picker-empty">
            {activeTab?.isCustom ? t('smiles.empty_custom') : t('smiles.empty_group')}
          </div>
        ) : (
          <div className="smiles-grid">
            {activeTab.items.map((smile) => {
              const isConflict = activeTab.isCustom && conflictingUserSmileIds.has(smile.id);
              const showDelete = effectiveEditMode;
              return (
                <div
                  key={smile.id || smile.code}
                  className={`smile-item-wrap${isConflict ? ' is-conflict' : ''}${showDelete ? ' is-editing' : ''}`}
                >
                  <button
                    type="button"
                    className="smile-item"
                    onClick={() => {
                      if (effectiveEditMode) return;
                      onSelect(smile.code);
                    }}
                    title={isConflict ? `${smile.code} — ${t('smiles.conflict_badge_title')}` : smile.code}
                    aria-disabled={effectiveEditMode ? true : undefined}
                  >
                    <img
                      src={smile.url}
                      alt={smile.code}
                      loading="lazy"
                      className="smile-image"
                    />
                  </button>
                  {isConflict && (
                    <span
                      className="smile-conflict-badge"
                      title={t('smiles.conflict_badge_title')}
                      aria-label={t('smiles.conflict_badge_title')}
                    >
                      <AlertTriangle size={11} aria-hidden="true" />
                    </span>
                  )}
                  {showDelete && (
                    <button
                      type="button"
                      className="smile-delete-btn"
                      onClick={() => handleDeleteSmile(smile)}
                      title={t('smiles.delete_smile_aria', { code: smile.code })}
                      aria-label={t('smiles.delete_smile_aria', { code: smile.code })}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
};

export default SmilesPicker;
