import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pencil,
  Plus,
  SmilePlus,
  Trash2,
  Upload,
  GripVertical,
} from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useSmiles } from '../../contexts/SmilesProvider';
import UnsavedChangesActions from '../common/UnsavedChangesButton';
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

export default function SmilesTab({ onAddSmileToReactions = null }) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { refreshDefaultSmiles } = useSmiles() || {};
  const fileInputRef = useRef(null);

  const [groups, setGroups] = useState([]);
  const [originalGroups, setOriginalGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingChanges, setPendingChanges] = useState(0);

  // Drag & drop state
  const [draggingGroupId, setDraggingGroupId] = useState(null);
  const [dragOverGroupIndex, setDragOverGroupIndex] = useState(null);
  const [draggingItemId, setDraggingItemId] = useState(null);
  const [dragOverItemIndex, setDragOverItemIndex] = useState(null);
  const [dragOverGroupId, setDragOverGroupId] = useState(null);

  const [pendingFiles, setPendingFiles] = useState([]);
  const [pendingPreviews, setPendingPreviews] = useState([]);
  const [pendingCodes, setPendingCodes] = useState({});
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
      setOriginalGroups(JSON.parse(JSON.stringify(list)));
      setSelectedGroupId((prev) => {
        if (prev && list.some((g) => g.id === prev)) return prev;
        return list[0]?.id || '';
      });
      setError('');
      setPendingChanges(0);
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
    return () => {
      pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [pendingPreviews]);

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

  // ── Drag & Drop handlers ────────────────────────────────────────────────

  const handleGroupDragStart = useCallback((e, groupId) => {
    setDraggingGroupId(groupId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleGroupDragOver = useCallback((e, index) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setDragOverGroupIndex(index);
  }, []);

  const handleGroupDragLeave = useCallback(() => {
    setDragOverGroupIndex(null);
  }, []);

  const handleGroupDrop = useCallback((e, targetIndex) => {
    e.preventDefault();
    if (draggingGroupId === null) return;
    const sourceIndex = groups.findIndex((g) => g.id === draggingGroupId);
    if (sourceIndex === -1 || sourceIndex === targetIndex) {
      setDraggingGroupId(null);
      setDragOverGroupIndex(null);
      return;
    }
    const reordered = [...groups];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setGroups(reordered);
    setPendingChanges((c) => c + 1);
    setDraggingGroupId(null);
    setDragOverGroupIndex(null);
  }, [groups, draggingGroupId]);

  const handleGroupDragEnd = useCallback(() => {
    setDraggingGroupId(null);
    setDragOverGroupIndex(null);
  }, []);

  const handleItemDragStart = useCallback((e, itemId, groupId) => {
    setDraggingItemId(itemId);
    setDragOverGroupId(groupId);
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleItemDragOver = useCallback((e, index, groupId) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverGroupId !== groupId) {
      setDragOverGroupId(groupId);
    }
    setDragOverItemIndex(index);
  }, [dragOverGroupId]);

  const handleItemDragLeave = useCallback(() => {
    setDragOverItemIndex(null);
  }, []);

  const handleItemDrop = useCallback((e, targetIndex, targetGroupId) => {
    e.preventDefault();
    if (draggingItemId === null) return;
    const sourceGroupId = selectedGroup?.id;
    const sourceItems = selectedGroup?.items || [];
    const sourceIndex = sourceItems.findIndex((it) => it.id === draggingItemId);
    if (sourceGroupId !== targetGroupId) {
      setDraggingItemId(null);
      setDragOverItemIndex(null);
      return;
    }
    if (sourceIndex === -1 || sourceIndex === targetIndex) {
      setDraggingItemId(null);
      setDragOverItemIndex(null);
      return;
    }
    const reordered = [...sourceItems];
    const [moved] = reordered.splice(sourceIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setGroups((prev) =>
      prev.map((g) => (g.id === targetGroupId ? { ...g, items: reordered } : g))
    );
    setPendingChanges((c) => c + 1);
    setDraggingItemId(null);
    setDragOverItemIndex(null);
  }, [selectedGroup, draggingItemId]);

  const handleItemDragEnd = useCallback(() => {
    setDraggingItemId(null);
    setDragOverItemIndex(null);
  }, []);

  // ── Откат несохранённых изменений ────────────────────────────────────────

  const handleDiscardAll = useCallback(() => {
    if (pendingChanges === 0) return;
    setGroups(JSON.parse(JSON.stringify(originalGroups)));
    setPendingChanges(0);
  }, [pendingChanges, originalGroups]);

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

  const handleSaveGroupModal = (e) => {
    e.preventDefault();
    const name = groupModal.name.trim();
    const slug = groupModal.slug.trim();
    if (!name) return;

    if (groupModal.mode === 'create') {
      const newGroup = {
        id: `local-${Date.now()}`,
        name,
        slug,
        enabled: true,
        items: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        _local: true,
      };
      setGroups((prev) => [newGroup, ...prev]);
      setSelectedGroupId(newGroup.id);
      setPendingChanges((c) => c + 1);
    } else {
      setGroups((prev) =>
        prev.map((g) =>
          g.id === groupModal.groupId
            ? { ...g, name, slug, updated_at: new Date().toISOString() }
            : g
        )
      );
      setPendingChanges((c) => c + 1);
    }
    setGroupModal((prev) => ({ ...prev, show: false }));
    showToast(
      groupModal.mode === 'create'
        ? t('admin.smiles.toast_group_created')
        : t('admin.smiles.toast_group_updated'),
      'success'
    );
  };

  const handleToggleGroupEnabled = (group) => {
    if (group.enabled && enabledGroupsCount <= 1) {
      showToast(t('admin.smiles.error_min_enabled'), 'danger');
      return;
    }
    setGroups((prev) =>
      prev.map((g) =>
        g.id === group.id
          ? { ...g, enabled: !group.enabled, updated_at: new Date().toISOString() }
          : g
      )
    );
    setPendingChanges((c) => c + 1);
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
      onConfirm: () => {
        setGroups((prev) => {
          const next = prev.filter((g) => g.id !== group.id);
          if (selectedGroupId === group.id) {
            setSelectedGroupId(next[0]?.id || '');
          }
          return next;
        });
        setPendingChanges((c) => c + 1);
        showToast(t('admin.smiles.toast_group_deleted'), 'success');
      },
    });
  };

  const handleFilePick = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const validFiles = [];
    const newPreviews = [];
    const newCodes = { ...pendingCodes };

    for (const file of files) {
      if (!isValidSmileFile(file)) {
        setError(t('admin.smiles.error_upload_type'));
        return;
      }
      if (file.size > MAX_SMILE_BYTES) {
        setError(t('admin.smiles.error_upload_size'));
        return;
      }
      validFiles.push(file);
      newPreviews.push(URL.createObjectURL(file));
      newCodes[file.name] = codeFromFilename(file.name);
    }

    setError('');
    setPendingFiles((prev) => [...prev, ...validFiles]);
    setPendingPreviews((prev) => [...prev, ...newPreviews]);
    setPendingCodes(newCodes);
  };

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!selectedGroup || !pendingFiles.length || uploading) return;

    setUploading(true);
    setError('');
    try {
      const newItems = pendingFiles.map((file, idx) => ({
        id: `local-item-${Date.now()}-${idx}`,
        group: selectedGroup.id,
        code: (pendingCodes[file.name] || '').trim() || codeFromFilename(file.name),
        image_url: URL.createObjectURL(file),
        enabled: true,
        sort_order: (selectedGroup.items?.length || 0) + idx,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        _local: true,
        _file: file,
      }));

      setGroups((prev) =>
        prev.map((g) =>
          g.id === selectedGroup.id
            ? { ...g, items: [...(g.items || []), ...newItems] }
            : g
        )
      );
      setPendingFiles([]);
      setPendingPreviews([]);
      setPendingCodes({});
      setPendingChanges((c) => c + newItems.length);
      showToast(t('admin.smiles.toast_items_uploaded', { count: newItems.length }), 'success');
    } catch (err) {
      const msg = mapServerError(err);
      setError(msg);
      showToast(msg, 'danger');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleItemEnabled = (item) => {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup?.id
          ? {
              ...g,
              items: (g.items || []).map((it) =>
                it.id === item.id
                  ? { ...it, enabled: !item.enabled, updated_at: new Date().toISOString() }
                  : it
              ),
            }
          : g
      )
    );
    setPendingChanges((c) => c + 1);
  };

  const handleOpenEditItem = (item) => {
    setItemModal({
      show: true,
      itemId: item.id,
      code: item.code,
    });
  };

  const handleSaveItemModal = (e) => {
    e.preventDefault();
    const code = itemModal.code.trim();
    if (!code) return;
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup?.id
          ? {
              ...g,
              items: (g.items || []).map((it) =>
                it.id === itemModal.itemId
                  ? { ...it, code, updated_at: new Date().toISOString() }
                  : it
              ),
            }
          : g
      )
    );
    setItemModal((prev) => ({ ...prev, show: false }));
    setPendingChanges((c) => c + 1);
    showToast(t('admin.smiles.toast_item_updated'), 'success');
  };

  const handleDeleteItem = (item) => {
    setConfirmState({
      show: true,
      title: t('admin.smiles.confirm_delete_item_title'),
      message: t('admin.smiles.confirm_delete_item_message', { code: item.code }),
      onConfirm: async () => {
        try {
          setGroups((prev) =>
            prev.map((g) =>
              g.id === selectedGroup?.id
                ? {
                    ...g,
                    items: (g.items || []).filter((it) => it.id !== item.id),
                  }
                : g
            )
          );
          setPendingChanges((c) => c + 1);
          showToast(t('admin.smiles.toast_item_deleted'), 'success');
        } catch (err) {
          showToast(mapServerError(err), 'danger');
        }
      },
    });
  };

  // ── Отложенное сохранение (batch) ─────────────────────────────────────────

  const handleSaveAll = async () => {
    if (busy || pendingChanges === 0) return;

    setBusy(true);
    try {
      const origById = new Map(
        originalGroups.map((g) => [g.id, g])
      );
      const currById = new Map(groups.map((g) => [g.id, g]));

      // 1. Удалённые группы
      for (const [gid, og] of origById) {
        if (!currById.has(gid) && !og._local) {
          await adminDeleteSmileGroup(gid);
        }
      }

      // 2. Новые группы
      for (const cg of groups) {
        if (cg._local) {
          const created = await adminCreateSmileGroup({
            name: cg.name,
            slug: cg.slug,
            enabled: cg.enabled,
          });
          // Заменяем локальный id на реальный, чтобы последующие item-связки работали
          setGroups((prev) =>
            prev.map((g) =>
              g.id === cg.id ? { ...g, id: created?.id || cg.id, _local: false } : g
            )
          );
          if (created?.id) origById.set(created.id, cg);
        }
      }

      // 3. Порядок групп (по id, исключая локальные без реального id)
      const currOrder = groups
        .filter((g) => !g._local)
        .map((g) => g.id);
      const origOrder = originalGroups
        .filter((g) => !g._local)
        .map((g) => g.id);
      if (JSON.stringify(currOrder) !== JSON.stringify(origOrder)) {
        await adminReorderSmileGroups(currOrder);
      }

      // 4. Изменения внутри групп (name/slug/enabled + items)
      for (const cg of groups) {
        if (cg._local) continue;
        const og = origById.get(cg.id);
        if (!og) continue;

        // name / slug / enabled
        if (
          cg.name !== og.name ||
          cg.slug !== og.slug ||
          cg.enabled !== og.enabled
        ) {
          await adminUpdateSmileGroup(cg.id, {
            name: cg.name,
            slug: cg.slug,
            enabled: cg.enabled,
          });
        }

        // items inside the group
        const origItems = new Map((og.items || []).map((it) => [it.id, it]));
        const currItems = new Map((cg.items || []).map((it) => [it.id, it]));

        // Удалённые items
        for (const [iid, oi] of origItems) {
          if (!currItems.has(iid) && !oi._local) {
            await adminDeleteSmileItem(iid);
          }
        }

        // Новые items (с файлом)
        for (const ci of cg.items || []) {
          if (ci._local && ci._file) {
            await adminUploadSmileItem({
              group_id: cg.id,
              code: ci.code.trim(),
              enabled: ci.enabled,
              file: ci._file,
            });
          }
        }

        // Порядок items
        const currItemOrder = (cg.items || [])
          .filter((it) => !it._local)
          .map((it) => it.id);
        const origItemOrder = (og.items || [])
          .filter((it) => !it._local)
          .map((it) => it.id);
        if (JSON.stringify(currItemOrder) !== JSON.stringify(origItemOrder)) {
          await adminReorderSmileItems(cg.id, currItemOrder);
        }

        // Изменённые items (enabled / code)
        for (const ci of cg.items || []) {
          if (ci._local) continue;
          const oi = origItems.get(ci.id);
          if (!oi) continue;
          if (ci.enabled !== oi.enabled || ci.code !== oi.code) {
            await adminUpdateSmileItem(ci.id, {
              enabled: ci.enabled,
              code: ci.code,
            });
          }
        }
      }

      setPendingChanges(0);
      setOriginalGroups(JSON.parse(JSON.stringify(groups)));
      showToast(t('admin.smiles.toast_saved'), 'success');
      if (refreshDefaultSmiles) {
        await refreshDefaultSmiles();
      }
    } catch (err) {
      showToast(mapServerError(err), 'danger');
    } finally {
      setBusy(false);
    }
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
        <UnsavedChangesActions
          count={pendingChanges}
          onSave={handleSaveAll}
          onDiscard={handleDiscardAll}
          saving={busy}
        />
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
                const isDragOver = dragOverGroupIndex === idx && draggingGroupId !== null;
                return (
                  <div
                    key={group.id}
                    className={`smiles-admin-group-row${isSelected ? ' is-selected' : ''}${!group.enabled ? ' is-disabled' : ''}${isDragOver ? ' drag-over' : ''}`}
                    onDragOver={(e) => handleGroupDragOver(e, idx)}
                    onDragLeave={handleGroupDragLeave}
                    onDrop={(e) => handleGroupDrop(e, idx)}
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
                          className="admin-btn admin-btn--ghost admin-btn--icon smiles-drag-handle"
                          draggable
                          onDragStart={(e) => handleGroupDragStart(e, group.id)}
                          onDragOver={(e) => handleGroupDragOver(e, idx)}
                          onDragLeave={handleGroupDragLeave}
                          onDrop={(e) => handleGroupDrop(e, idx)}
                          onDragEnd={handleGroupDragEnd}
                          title={t('admin.smiles.drag_to_reorder')}
                          aria-label={t('admin.smiles.drag_to_reorder')}
                        >
                          <GripVertical size={16} aria-hidden="true" />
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
                      multiple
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

                    {pendingPreviews.length > 0 && (
                      <div className="smiles-admin-upload-previews">
                        {pendingPreviews.map((previewUrl, idx) => (
                          <div key={idx} className="smiles-admin-upload-preview-wrapper">
                            <img src={previewUrl} alt="preview" />
                            <div className="admin-form__group smiles-admin-upload-code">
                              <label className="admin-form__label" htmlFor={`admin-smile-code-${idx}`}>
                                {t('admin.smiles.code_label')} {idx + 1}
                              </label>
                              <input
                                id={`admin-smile-code-${idx}`}
                                type="text"
                                className="admin-form__control"
                                value={pendingCodes[pendingFiles[idx]?.name] || ''}
                                onChange={(e) => {
                                  const fileName = pendingFiles[idx]?.name;
                                  if (fileName) {
                                    setPendingCodes((prev) => ({ ...prev, [fileName]: e.target.value }));
                                  }
                                }}
                                placeholder={t('admin.smiles.code_placeholder')}
                                disabled={uploading}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <button
                      type="submit"
                      className="admin-btn admin-btn--primary"
                      disabled={!pendingFiles.length || uploading}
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
                      {selectedGroup.items.map((item, idx) => {
                        const isDragOver = dragOverItemIndex === idx && dragOverGroupId === selectedGroup?.id && draggingItemId !== null;
                        return (
                          <article
                            key={item.id}
                            className={`smiles-admin-item-card${!item.enabled ? ' is-disabled' : ''}${isDragOver ? ' drag-over' : ''}`}
                            onDragOver={(e) => handleItemDragOver(e, idx, selectedGroup.id)}
                            onDragLeave={handleItemDragLeave}
                            onDrop={(e) => handleItemDrop(e, idx, selectedGroup.id)}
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
                                onChange={() => handleToggleItemEnabled(item)}
                                aria-label={t('admin.smiles.enabled_label')}
                              />
                            </label>
                            <div className="admin-actions">
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--icon smiles-drag-handle"
                                draggable
                                onDragStart={(e) => handleItemDragStart(e, item.id, selectedGroup.id)}
                                onDragOver={(e) => handleItemDragOver(e, idx, selectedGroup.id)}
                                onDragLeave={handleItemDragLeave}
                                onDrop={(e) => handleItemDrop(e, idx, selectedGroup.id)}
                                onDragEnd={handleItemDragEnd}
                                title={t('admin.smiles.drag_to_reorder')}
                                aria-label={t('admin.smiles.drag_to_reorder')}
                              >
                                <GripVertical size={16} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--secondary admin-btn--icon"
                                onClick={() => handleOpenEditItem(item)}
                                title={t('admin.smiles.edit_code_btn')}
                                aria-label={t('admin.smiles.edit_code_btn')}
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                              {onAddSmileToReactions && (
                                <button
                                  type="button"
                                  className="admin-btn admin-btn--secondary admin-btn--icon"
                                  onClick={() => onAddSmileToReactions(item)}
                                  title={t('admin.smiles.add_to_reactions')}
                                  aria-label={t('admin.smiles.add_to_reactions')}
                                >
                                  <SmilePlus size={14} aria-hidden="true" />
                                </button>
                              )}
                              <button
                                type="button"
                                className="admin-btn admin-btn--danger admin-btn--icon"
                                onClick={() => handleDeleteItem(item)}
                                title={t('admin.smiles.delete')}
                                aria-label={t('admin.smiles.delete')}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        </article>
                      )
                    })}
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
