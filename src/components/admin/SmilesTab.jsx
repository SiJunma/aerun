import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useSmiles } from '../../contexts/SmilesProvider';
import {
  adminCreateSmileGroup,
  adminDeleteSmileGroup,
  adminDeleteSmileItem,
  adminFetchSmiles,
  adminReorderSmileGroups,
  adminReorderSmileItems,
  adminUpdateSmileGroup,
  adminUpdateSmileItem,
  adminUploadSmileItem,
  resolveSmileUrl,
} from '../../api/smiles';
import ConfirmModal from '../common/ConfirmModal';
import ForumModal from '../common/ForumModal';
import './SmilesTab.css';

const MAX_SMILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

const isValidSmileFile = (file) => {
  if (!file) return false;
  if (file.type && ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
    return true;
  }
  const lower = (file.name || '').toLowerCase();
  return ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
};

const codeFromFilename = (filename) => {
  const base = (filename || '').replace(/\.[^.]+$/, '');
  const clean = base
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 48);
  return clean ? `[${clean}]` : '';
};

export default function SmilesTab() {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { refreshDefaultSmiles } = useSmiles() || {};
  const fileInputRef = useRef(null);

  const [groups, setGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [pendingFile, setPendingFile] = useState(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState('');
  const [pendingCode, setPendingCode] = useState('');
  const [uploading, setUploading] = useState(false);

  const [groupModal, setGroupModal] = useState({
    show: false,
    mode: 'create',
    groupId: '',
    name: '',
    slug: '',
  });
  const [itemModal, setItemModal] = useState({
    show: false,
    itemId: '',
    code: '',
  });
  const [confirmState, setConfirmState] = useState({
    show: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const loadAll = useCallback(async () => {
    try {
      const list = await adminFetchSmiles();
      setGroups(list);
      setSelectedGroupId((prev) => {
        if (prev && list.some((g) => g.id === prev)) return prev;
        return list[0]?.id || '';
      });
      setError('');
    } catch (err) {
      console.error(err);
      setError(t('admin.smiles.error_load'));
    }
  }, [t]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    loadAll().finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [loadAll]);

  useEffect(() => {
    if (!pendingFile) {
      setPendingPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(pendingFile);
    setPendingPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingFile]);

  const syncAll = useCallback(async () => {
    await loadAll();
    if (refreshDefaultSmiles) {
      await refreshDefaultSmiles();
    }
  }, [loadAll, refreshDefaultSmiles]);

  const enabledGroupsCount = useMemo(
    () => groups.filter((g) => g.enabled).length,
    [groups]
  );

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const mapServerError = useCallback((err) => {
    const reason = err?.data?.reason;
    if (reason === 'code_exists_default') return t('admin.smiles.error_code_exists');
    if (reason === 'slug_exists') return t('admin.smiles.error_slug_exists');
    if (reason === 'min_enabled_groups') return t('admin.smiles.error_min_enabled');
    return err?.message || t('admin.smiles.error_generic');
  }, [t]);

  const handleOpenCreateGroup = () => {
    setGroupModal({
      show: true,
      mode: 'create',
      groupId: '',
      name: '',
      slug: '',
    });
  };

  const handleOpenRenameGroup = (group) => {
    setGroupModal({
      show: true,
      mode: 'edit',
      groupId: group.id,
      name: group.name,
      slug: group.slug,
    });
  };

  const handleSaveGroupModal = async (e) => {
    e.preventDefault();
    const name = groupModal.name.trim();
    const slug = groupModal.slug.trim();
    if (!name || busy) return;

    setBusy(true);
    try {
      if (groupModal.mode === 'create') {
        const created = await adminCreateSmileGroup({ name, slug, enabled: true });
        if (created?.id) setSelectedGroupId(created.id);
        showToast(t('admin.smiles.toast_group_created'), 'success');
      } else {
        await adminUpdateSmileGroup(groupModal.groupId, { name, slug });
        showToast(t('admin.smiles.toast_group_updated'), 'success');
      }
      setGroupModal((prev) => ({ ...prev, show: false }));
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleGroupEnabled = async (group) => {
    if (busy) return;
    if (group.enabled && enabledGroupsCount <= 1) {
      showToast(t('admin.smiles.error_min_enabled'), 'danger');
      return;
    }
    setBusy(true);
    try {
      await adminUpdateSmileGroup(group.id, { enabled: !group.enabled });
      showToast(t('admin.smiles.toast_group_updated'), 'success');
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveGroup = async (index, delta) => {
    const target = index + delta;
    if (busy || target < 0 || target >= groups.length) return;
    const reordered = [...groups];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setBusy(true);
    try {
      await adminReorderSmileGroups(reordered.map((g) => g.id));
      showToast(t('admin.smiles.toast_reordered'), 'success');
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGroup = (group) => {
    if (group.enabled && enabledGroupsCount <= 1) {
      showToast(t('admin.smiles.error_min_enabled'), 'danger');
      return;
    }
    const itemCount = Array.isArray(group.items) ? group.items.length : 0;
    setConfirmState({
      show: true,
      title: t('admin.smiles.confirm_delete_group_title'),
      message: t('admin.smiles.confirm_delete_group_message', {
        name: group.name,
        count: itemCount,
      }),
      onConfirm: async () => {
        try {
          await adminDeleteSmileGroup(group.id);
          showToast(t('admin.smiles.toast_group_deleted'), 'success');
          await syncAll();
        } catch (err) {
          showToast(mapServerError(err), 'danger');
        }
      },
    });
  };

  const handleFilePick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!isValidSmileFile(file)) {
      setError(t('admin.smiles.error_upload_type'));
      return;
    }
    if (file.size > MAX_SMILE_BYTES) {
      setError(t('admin.smiles.error_upload_size'));
      return;
    }
    setError('');
    setPendingFile(file);
    setPendingCode(codeFromFilename(file.name));
  };

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!selectedGroup || !pendingFile || uploading) return;

    setUploading(true);
    setError('');
    try {
      await adminUploadSmileItem({
        group_id: selectedGroup.id,
        code: pendingCode.trim(),
        enabled: true,
        file: pendingFile,
      });
      setPendingFile(null);
      setPendingCode('');
      showToast(t('admin.smiles.toast_item_uploaded'), 'success');
      await syncAll();
    } catch (err) {
      const msg = mapServerError(err);
      setError(msg);
      showToast(msg, 'danger');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleItemEnabled = async (item) => {
    if (busy) return;
    setBusy(true);
    try {
      await adminUpdateSmileItem(item.id, { enabled: !item.enabled });
      showToast(t('admin.smiles.toast_item_updated'), 'success');
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveItem = async (index, delta) => {
    if (!selectedGroup || busy) return;
    const items = selectedGroup.items || [];
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const reordered = [...items];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);
    setBusy(true);
    try {
      await adminReorderSmileItems(selectedGroup.id, reordered.map((it) => it.id));
      showToast(t('admin.smiles.toast_reordered'), 'success');
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEditItem = (item) => {
    setItemModal({
      show: true,
      itemId: item.id,
      code: item.code,
    });
  };

  const handleSaveItemModal = async (e) => {
    e.preventDefault();
    const code = itemModal.code.trim();
    if (!code || busy) return;
    setBusy(true);
    try {
      await adminUpdateSmileItem(itemModal.itemId, { code });
      setItemModal((prev) => ({ ...prev, show: false }));
      showToast(t('admin.smiles.toast_item_updated'), 'success');
      await syncAll();
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = (item) => {
    setConfirmState({
      show: true,
      title: t('admin.smiles.confirm_delete_item_title'),
      message: t('admin.smiles.confirm_delete_item_message', { code: item.code }),
      onConfirm: async () => {
        try {
          await adminDeleteSmileItem(item.id);
          showToast(t('admin.smiles.toast_item_deleted'), 'success');
          await syncAll();
        } catch (err) {
          showToast(mapServerError(err), 'danger');
        }
      },
    });
  };

  return (
    <div className="admin-stack smiles-admin-tab">
      <div className="admin-actions smiles-admin-header">
        <div className="admin-stack admin-stack--xs">
          <h3 className="admin-title">{t('admin.smiles.title')}</h3>
          <span className="admin-muted">{t('admin.smiles.desc')}</span>
        </div>
        <button
          type="button"
          className="admin-btn admin-btn--primary"
          onClick={handleOpenCreateGroup}
          disabled={busy}
        >
          <Plus size={16} aria-hidden="true" />
          <span>{t('admin.smiles.create_group_btn')}</span>
        </button>
      </div>

      {error && <div className="admin-notice admin-notice--danger">{error}</div>}

      {loading ? (
        <p className="admin-muted">{t('admin.smiles.loading')}</p>
      ) : groups.length === 0 ? (
        <p className="admin-muted">{t('admin.smiles.empty_groups')}</p>
      ) : (
        <div className="smiles-admin-layout">
          <section className="admin-card">
            <div className="admin-card__header">
              <h4 className="admin-subtitle">{t('admin.smiles.groups_title')}</h4>
            </div>
            <div className="admin-card__body smiles-admin-groups">
              {groups.map((group, idx) => {
                const isSelected = selectedGroup?.id === group.id;
                const isLastEnabled = group.enabled && enabledGroupsCount <= 1;
                const count = Array.isArray(group.items) ? group.items.length : 0;
                return (
                  <div
                    key={group.id}
                    className={`smiles-admin-group-row${isSelected ? ' is-selected' : ''}${!group.enabled ? ' is-disabled' : ''}`}
                  >
                    <div className="smiles-admin-group-main">
                      <button
                        type="button"
                        className="smiles-admin-group-select"
                        onClick={() => setSelectedGroupId(group.id)}
                      >
                        <span className="smiles-admin-group-name">{group.name}</span>
                        <span className="admin-muted">
                          {group.slug} · {t('admin.smiles.items_count', { count })}
                        </span>
                      </button>
                      <div className="admin-actions">
                        <button
                          type="button"
                          className="admin-btn admin-btn--ghost admin-btn--icon"
                          onClick={() => handleMoveGroup(idx, -1)}
                          disabled={busy || idx === 0}
                          title={t('admin.smiles.move_up')}
                          aria-label={t('admin.smiles.move_up')}
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--ghost admin-btn--icon"
                          onClick={() => handleMoveGroup(idx, 1)}
                          disabled={busy || idx === groups.length - 1}
                          title={t('admin.smiles.move_down')}
                          aria-label={t('admin.smiles.move_down')}
                        >
                          <ArrowDown size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="admin-actions smiles-admin-group-controls">
                      <label
                        className={`admin-switch${isLastEnabled ? ' admin-switch--disabled' : ''}`}
                        title={isLastEnabled ? t('admin.smiles.min_enabled_hint') : undefined}
                      >
                        <input
                          type="checkbox"
                          className="admin-switch__input"
                          checked={Boolean(group.enabled)}
                          disabled={busy || isLastEnabled}
                          onChange={() => handleToggleGroupEnabled(group)}
                        />
                        <span>{t('admin.smiles.enabled_label')}</span>
                      </label>
                      <div className="admin-actions">
                        <button
                          type="button"
                          className="admin-btn admin-btn--secondary admin-btn--icon"
                          onClick={() => handleOpenRenameGroup(group)}
                          disabled={busy}
                          title={t('admin.smiles.rename')}
                          aria-label={t('admin.smiles.rename')}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--danger admin-btn--icon"
                          onClick={() => handleDeleteGroup(group)}
                          disabled={busy || isLastEnabled}
                          title={isLastEnabled ? t('admin.smiles.min_enabled_hint') : t('admin.smiles.delete')}
                          aria-label={t('admin.smiles.delete')}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {selectedGroup && (
            <div className="admin-stack admin-stack--xs">
              <section className="admin-card admin-card--spacing">
                <div className="admin-card__header">
                  <h4 className="admin-subtitle">
                    {t('admin.smiles.upload_title')} — {selectedGroup.name}
                  </h4>
                </div>
                <div className="admin-card__body">
                  <form className="smiles-admin-upload-box" onSubmit={handleUploadSubmit}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      hidden
                      onChange={handleFilePick}
                    />
                    <button
                      type="button"
                      className="admin-btn admin-btn--secondary"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      <Upload size={16} aria-hidden="true" />
                      <span>{t('admin.smiles.upload_file_btn')}</span>
                    </button>

                    {pendingPreviewUrl && (
                      <div className="smiles-admin-upload-preview">
                        <img src={pendingPreviewUrl} alt={pendingCode || 'preview'} />
                      </div>
                    )}

                    <div className="admin-form__group smiles-admin-upload-code">
                      <label className="admin-form__label" htmlFor="admin-smile-code">
                        {t('admin.smiles.code_label')}
                      </label>
                      <input
                        id="admin-smile-code"
                        type="text"
                        className="admin-form__control"
                        value={pendingCode}
                        onChange={(e) => setPendingCode(e.target.value)}
                        placeholder={t('admin.smiles.code_placeholder')}
                        disabled={uploading}
                      />
                    </div>

                    <button
                      type="submit"
                      className="admin-btn admin-btn--primary"
                      disabled={!pendingFile || uploading}
                    >
                      <span>{uploading ? t('admin.smiles.uploading') : t('admin.smiles.upload_submit_btn')}</span>
                    </button>
                  </form>
                </div>
              </section>

              <section className="admin-card">
                <div className="admin-card__header">
                  <h4 className="admin-subtitle">
                    {selectedGroup.name} ({selectedGroup.items?.length || 0})
                  </h4>
                </div>
                <div className="admin-card__body">
                  {!selectedGroup.items || selectedGroup.items.length === 0 ? (
                    <p className="admin-muted">{t('admin.smiles.empty_items')}</p>
                  ) : (
                    <div className="smiles-admin-grid">
                      {selectedGroup.items.map((item, idx) => (
                        <article
                          key={item.id}
                          className={`smiles-admin-item-card${!item.enabled ? ' is-disabled' : ''}`}
                        >
                          <div className="smiles-admin-item-thumb">
                            <img
                              src={resolveSmileUrl(item.image_url)}
                              alt={item.code}
                              loading="lazy"
                            />
                          </div>
                          <span className="smiles-admin-item-code" title={item.code}>
                            {item.code}
                          </span>
                          <div className="smiles-admin-item-footer">
                            <label className="admin-switch">
                              <input
                                type="checkbox"
                                className="admin-switch__input"
                                checked={Boolean(item.enabled)}
                                disabled={busy}
                                onChange={() => handleToggleItemEnabled(item)}
                                aria-label={t('admin.smiles.enabled_label')}
                              />
                            </label>
                            <div className="admin-actions">
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--icon"
                                onClick={() => handleMoveItem(idx, -1)}
                                disabled={busy || idx === 0}
                                title={t('admin.smiles.move_left')}
                                aria-label={t('admin.smiles.move_left')}
                              >
                                <ArrowLeft size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--icon"
                                onClick={() => handleMoveItem(idx, 1)}
                                disabled={busy || idx === selectedGroup.items.length - 1}
                                title={t('admin.smiles.move_right')}
                                aria-label={t('admin.smiles.move_right')}
                              >
                                <ArrowRight size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--secondary admin-btn--icon"
                                onClick={() => handleOpenEditItem(item)}
                                disabled={busy}
                                title={t('admin.smiles.edit_code_btn')}
                                aria-label={t('admin.smiles.edit_code_btn')}
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--danger admin-btn--icon"
                                onClick={() => handleDeleteItem(item)}
                                disabled={busy}
                                title={t('admin.smiles.delete')}
                                aria-label={t('admin.smiles.delete')}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      <ForumModal
        show={groupModal.show}
        onHide={() => setGroupModal((prev) => ({ ...prev, show: false }))}
        title={groupModal.mode === 'create' ? t('admin.smiles.create_group_btn') : t('admin.smiles.rename_group_title')}
      >
        <form className="admin-form" onSubmit={handleSaveGroupModal}>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="smile-group-name">
              {t('admin.smiles.group_name_label')}
            </label>
            <input
              id="smile-group-name"
              type="text"
              className="admin-form__control"
              value={groupModal.name}
              onChange={(e) => setGroupModal((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={t('admin.smiles.group_name_placeholder')}
              maxLength={64}
              required
              autoFocus
            />
          </div>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="smile-group-slug">
              {t('admin.smiles.group_slug_label')}
            </label>
            <input
              id="smile-group-slug"
              type="text"
              className="admin-form__control"
              value={groupModal.slug}
              onChange={(e) => setGroupModal((prev) => ({ ...prev, slug: e.target.value }))}
              placeholder={t('admin.smiles.group_slug_placeholder')}
              maxLength={64}
            />
          </div>
          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setGroupModal((prev) => ({ ...prev, show: false }))}
            >
              {t('admin.smiles.cancel_btn')}
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
              disabled={busy || !groupModal.name.trim()}
            >
              {t('admin.smiles.save_btn')}
            </button>
          </div>
        </form>
      </ForumModal>

      <ForumModal
        show={itemModal.show}
        onHide={() => setItemModal((prev) => ({ ...prev, show: false }))}
        title={t('admin.smiles.edit_code_btn')}
      >
        <form className="admin-form" onSubmit={handleSaveItemModal}>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="smile-item-code-edit">
              {t('admin.smiles.code_label')}
            </label>
            <input
              id="smile-item-code-edit"
              type="text"
              className="admin-form__control"
              value={itemModal.code}
              onChange={(e) => setItemModal((prev) => ({ ...prev, code: e.target.value }))}
              maxLength={64}
              required
              autoFocus
            />
          </div>
          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setItemModal((prev) => ({ ...prev, show: false }))}
            >
              {t('admin.smiles.cancel_btn')}
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
              disabled={busy || !itemModal.code.trim()}
            >
              {t('admin.smiles.save_btn')}
            </button>
          </div>
        </form>
      </ForumModal>

      <ConfirmModal
        show={confirmState.show}
        title={confirmState.title}
        message={confirmState.message}
        onConfirm={confirmState.onConfirm}
        onHide={() => setConfirmState((prev) => ({ ...prev, show: false }))}
      />
    </div>
  );
}
