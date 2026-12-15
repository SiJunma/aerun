import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import {
  Download,
  PackagePlus,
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
  importSmilePack,
  resolveSmileUrl,
} from '../../api/smiles';
import ConfirmModal from '../common/ConfirmModal';
import { CustomSelect } from '../common/CustomSelect';
import ForumModal from '../common/ForumModal';
import './SmilesTab.css';

const MAX_SMILE_BYTES = 5 * 1024 * 1024;
const MAX_SMILE_PACK_BYTES = 100 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];

const EXAMPLE_PACK_CONFIG = {
  pack: 'Owls — Sample',
  version: 1,
  groups: [
    {
      slug: 'owls',
      name: 'Owls',
    },
  ],
  items: [
    {
      file: 'owls/owl_001.webp',
      code: 'owl_001',
      group: 'owls',
      sort_order: 0,
      enabled: true,
    },
    {
      file: 'owls/owl_002.webp',
      group: 'owls',
    },
  ],
};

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
  const packInputRef = useRef(null);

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
    groupId: '',
  });
  const [confirmState, setConfirmState] = useState({
    show: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const [packModal, setPackModal] = useState({
    show: false,
    file: null,
    report: null,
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

  // Drop one picked file before it is staged: files, previews and
  // codes are parallel arrays keyed by index / filename, so all three
  // must shrink together or the surviving cards point at the wrong
  // previews. The preview URL is revoked here — the unmount cleanup
  // only revokes whatever is still in state.
  const handleRemovePendingFile = (idx) => {
    const fileName = pendingFiles[idx]?.name;
    const previewUrl = pendingPreviews[idx];
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPendingFiles((prev) => prev.filter((_, i) => i !== idx));
    setPendingPreviews((prev) => prev.filter((_, i) => i !== idx));
    if (fileName) {
      setPendingCodes((prev) => {
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
    }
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

  const openPackModal = () => {
    setPackModal({ show: true, file: null, report: null });
  };

  const handlePickPackFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_SMILE_PACK_BYTES || !/\.zip$/i.test(file.name)) {
      showToast(t('admin.smiles.error_pack_file'), 'danger');
      e.target.value = '';
      return;
    }
    setPackModal((prev) => ({
      ...prev,
      file,
      report: null,
    }));
  };

  const handleDownloadExampleConfig = () => {
    const blob = new Blob([JSON.stringify(EXAMPLE_PACK_CONFIG, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'smiles.example.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleImportPackSubmit = async (e) => {
    e.preventDefault();
    if (!packModal.file) return;
    // A pack import writes to the server at once, so it cannot merge with
    // unsaved local edits — save or discard them first, or the reload below
    // would wipe them.
    if (pendingChanges > 0) {
      showToast(t('admin.smiles.error_unsaved_changes'), 'danger');
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('pack', packModal.file);
      const report = await importSmilePack(fd);
      setPackModal((prev) => ({ ...prev, file: null, report }));
      if (packInputRef.current) {
        packInputRef.current.value = '';
      }
      showToast(
        t('admin.smiles.toast_pack_imported', { count: report?.imported?.length || 0 }),
        'success'
      );
      await loadAll();
    } catch (err) {
      showToast(err?.message || t('admin.smiles.error_generic'), 'danger');
    } finally {
      setBusy(false);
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
      groupId: item.group_id || item.group || selectedGroup?.id || '',
    });
  };

  const handleSaveItemModal = (e) => {
    e.preventDefault();
    const code = itemModal.code.trim();
    if (!code || !itemModal.groupId) return;
    const targetGroupId = itemModal.groupId;
    setGroups((prev) => {
      let currentGroupId = null;
      for (const g of prev) {
        if ((g.items || []).some((it) => it.id === itemModal.itemId)) {
          currentGroupId = g.id;
          break;
        }
      }
      const moving =
        currentGroupId && currentGroupId !== targetGroupId
          ? (prev.find((g) => g.id === currentGroupId)?.items || []).find(
              (it) => it.id === itemModal.itemId
            )
          : null;
      return prev.map((g) => {
        if (g.id === currentGroupId && g.id === targetGroupId) {
          return {
            ...g,
            items: (g.items || []).map((it) =>
              it.id === itemModal.itemId
                ? { ...it, code, updated_at: new Date().toISOString() }
                : it
            ),
          };
        }
        if (g.id === currentGroupId) {
          return { ...g, items: (g.items || []).filter((it) => it.id !== itemModal.itemId) };
        }
        if (g.id === targetGroupId && moving) {
          return {
            ...g,
            items: [
              ...(g.items || []),
              {
                ...moving,
                code,
                group: targetGroupId,
                group_id: targetGroupId,
                updated_at: new Date().toISOString(),
              },
            ],
          };
        }
        return g;
      });
    });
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

      // 2. Новые группы (запоминаем local id -> реальный id для связок ниже).
      // Раньше шаг 4 пропускал такие группы целиком (if (cg._local) continue),
      // поэтому стикеры, загруженные в только что созданную группу, терялись
      // при сохранении: группа создавалась, а её items никуда не уходили.
      const idMap = new Map();
      for (const cg of groups) {
        if (cg._local) {
          const created = await adminCreateSmileGroup({
            name: cg.name,
            slug: cg.slug,
            enabled: cg.enabled,
          });
          if (created?.id) {
            idMap.set(cg.id, created.id);
            origById.set(created.id, cg);
          }
        }
      }
      const realGroupId = (gid) => idMap.get(gid) || gid;

      // 3. Порядок групп (по id, включая новые — с реальными id)
      const currOrder = groups.map((g) => realGroupId(g.id));
      const origOrder = originalGroups
        .filter((g) => !g._local)
        .map((g) => g.id);
      if (
        !currOrder.some((id) => String(id).startsWith('local-')) &&
        JSON.stringify(currOrder) !== JSON.stringify(origOrder)
      ) {
        await adminReorderSmileGroups(currOrder);
      }

      // 4. Перенос items между группами: PATCH group_id (плюс code/enabled,
      // если их тоже поменяли) — до пересчёта порядка, иначе reorder
      // target-группы упадёт на проверке принадлежности item группе.
      const origItemGroup = new Map();
      const currItemIds = new Set();
      for (const og of originalGroups) {
        for (const it of og.items || []) origItemGroup.set(it.id, og.id);
      }
      for (const cg of groups) {
        for (const it of cg.items || []) currItemIds.add(it.id);
      }
      for (const cg of groups) {
        for (const ci of cg.items || []) {
          if (ci._local) continue;
          const origGid = origItemGroup.get(ci.id);
          if (!origGid || origGid === cg.id) continue;
          const oi = (originalGroups
            .find((g) => g.id === origGid)?.items || []
          ).find((it) => it.id === ci.id);
          if (!oi) continue;
          const patch = { group_id: realGroupId(cg.id) };
          if (ci.code !== oi.code) patch.code = ci.code;
          if (ci.enabled !== oi.enabled) patch.enabled = ci.enabled;
          await adminUpdateSmileItem(ci.id, patch);
        }
      }

      // 5. Изменения внутри групп (name/slug/enabled + items)
      for (const cg of groups) {
        const groupId = realGroupId(cg.id);
        const isNewGroup = cg._local;
        const og = origById.get(groupId);
        if (!og) continue;

        // name / slug / enabled — только для существующих групп (новые уже
        // созданы с этими значениями)
        if (
          !isNewGroup &&
          (cg.name !== og.name ||
            cg.slug !== og.slug ||
            cg.enabled !== og.enabled)
        ) {
          await adminUpdateSmileGroup(groupId, {
            name: cg.name,
            slug: cg.slug,
            enabled: cg.enabled,
          });
        }

        // items inside the group
        const origItems = new Map((og.items || []).map((it) => [it.id, it]));
        const currItems = new Map((cg.items || []).map((it) => [it.id, it]));

        // Удалённые items (в новой группе удалять нечего — их нет на сервере;
        // перенесённые в другую группу — не удалять, их увёл шаг 4)
        if (!isNewGroup) {
          for (const [iid, oi] of origItems) {
            if (!currItems.has(iid) && !oi._local && !currItemIds.has(iid)) {
              await adminDeleteSmileItem(iid);
            }
          }
        }

        // Новые items (с файлом) — с реальным id группы
        for (const ci of cg.items || []) {
          if (ci._local && ci._file) {
            await adminUploadSmileItem({
              group_id: groupId,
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
        if (!isNewGroup && JSON.stringify(currItemOrder) !== JSON.stringify(origItemOrder)) {
          await adminReorderSmileItems(groupId, currItemOrder);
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

      // Перечитываем с сервера: у новых групп и items теперь реальные id,
      // локальная копия (stale closure) для этого не годится. loadAll сбрасывает
      // pendingChanges в 0 только при успехе — при ошибке Save можно повторить.
      const mappedSelectedId = realGroupId(selectedGroupId);
      await loadAll();
      if (mappedSelectedId) setSelectedGroupId(mappedSelectedId);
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
    <div className="ui-stack smiles-admin-tab">
      <div className="smiles-admin-tab-header">
        <div className="ui-stack ui-stack--xs">
          <h3 className="ui-title">{t('admin.smiles.title')}</h3>
          <span className="ui-muted">{t('admin.smiles.desc')}</span>
        </div>
        <div className="ui-actions smiles-admin-tab-header-actions">
          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--primary"
              onClick={handleOpenCreateGroup}
              disabled={busy}
            >
              <Plus size={16} aria-hidden="true" />
              <span>{t('admin.smiles.create_group_btn')}</span>
            </button>
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={openPackModal}
              disabled={busy}
            >
              <PackagePlus size={15} aria-hidden="true" />
              <span>{t('admin.smiles.import_pack_btn')}</span>
            </button>
          </div>
          <div className="smiles-admin-tab-header-save">
            <UnsavedChangesActions
              count={pendingChanges}
              onSave={handleSaveAll}
              onDiscard={handleDiscardAll}
              saving={busy}
            />
          </div>
        </div>
      </div>

      {error && <div className="ui-notice ui-notice--danger">{error}</div>}

      {loading ? (
        <p className="ui-muted">{t('admin.smiles.loading')}</p>
      ) : groups.length === 0 ? (
        <p className="ui-muted">{t('admin.smiles.empty_groups')}</p>
      ) : (
        <div className="smiles-admin-layout">
          <section className="ui-card">
            <div className="ui-card__header">
              <h4 className="ui-subtitle">{t('admin.smiles.groups_title')}</h4>
            </div>
            <div className="ui-card__body smiles-admin-groups">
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
                        <span className="ui-muted">
                          {group.slug} · {t('admin.smiles.items_count', { count })}
                        </span>
                      </button>
                      <div className="ui-actions">
                        <TooltipTrigger content={t('admin.smiles.drag_to_reorder')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon smiles-drag-handle"
 draggable
 onDragStart={(e) => handleGroupDragStart(e, group.id)}
 onDragOver={(e) => handleGroupDragOver(e, idx)}
 onDragLeave={handleGroupDragLeave}
 onDrop={(e) => handleGroupDrop(e, idx)}
 onDragEnd={handleGroupDragEnd}
 aria-label={t('admin.smiles.drag_to_reorder')}>
                          <GripVertical size={16} aria-hidden="true" />
                        </button></TooltipTrigger>
                      </div>
                    </div>

                    <div className="ui-actions smiles-admin-group-controls">
                      <TooltipTrigger content={isLastEnabled ? t('admin.smiles.min_enabled_hint') : undefined}><label
 className={`ui-switch${isLastEnabled ? ' ui-switch--disabled' : ''}`} htmlFor={`smile-group-enabled-${group.id}`}>
                        <input
                          id={`smile-group-enabled-${group.id}`}
                          type="checkbox"
                          className="ui-switch__input"
                          checked={Boolean(group.enabled)}
                          disabled={busy || isLastEnabled}
                          onChange={() => handleToggleGroupEnabled(group)}
                        />
                        <span>{t('admin.smiles.enabled_label')}</span>
                      </label></TooltipTrigger>
                      <div className="ui-actions">
                        <TooltipTrigger content={t('admin.smiles.rename')}><button
 type="button"
 className="ui-btn ui-btn--secondary ui-btn--icon"
 onClick={() => handleOpenRenameGroup(group)}
 disabled={busy}
 aria-label={t('admin.smiles.rename')}>
                          <Pencil size={14} aria-hidden="true" />
                        </button></TooltipTrigger>
                        <TooltipTrigger content={isLastEnabled ? t('admin.smiles.min_enabled_hint') : t('admin.smiles.delete')}><button
 type="button"
 className="ui-btn ui-btn--danger ui-btn--icon"
 onClick={() => handleDeleteGroup(group)}
 disabled={busy || isLastEnabled}
 aria-label={t('admin.smiles.delete')}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button></TooltipTrigger>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {selectedGroup && (
            <div className="ui-stack ui-stack--xs">
              <section className="ui-card ui-card--spacing">
                <div className="ui-card__header">
                  <div className="ui-actions smiles-admin-header">
                    <h4 className="ui-subtitle">
                      {t('admin.smiles.upload_title')} — {selectedGroup.name}
                    </h4>
                  </div>
                </div>
                <div className="ui-card__body">
                  <form className="smiles-admin-upload-box" onSubmit={handleUploadSubmit}>
                    <input
                      id="smiles-file-input"
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      hidden
                      onChange={handleFilePick}
                    />
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                    >
                      <Upload size={16} aria-hidden="true" />
                      <span>{t('admin.smiles.upload_file_btn')}</span>
                    </button>

                    {pendingPreviews.length > 0 && (
                      <div className="smiles-admin-upload-selected">
                        <h5 className="ui-subtitle smiles-admin-upload-selected-title">
                          {t('admin.smiles.selected_title', { count: pendingFiles.length })}
                        </h5>
                        <div className="smiles-admin-upload-previews">
                          {pendingPreviews.map((previewUrl, idx) => (
                            <div key={idx} className="smiles-admin-upload-preview-wrapper">
                              <TooltipTrigger content={t('admin.smiles.remove_file')}><button
                                type="button"
                                className="ui-btn ui-btn--danger ui-btn--icon smiles-admin-upload-remove"
                                onClick={() => handleRemovePendingFile(idx)}
                                disabled={uploading}
                                aria-label={t('admin.smiles.remove_file')}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button></TooltipTrigger>
                              <img src={previewUrl} alt="preview" />
                              <div className="ui-form__group smiles-admin-upload-code">
                                <label className="ui-form__label" htmlFor={`admin-smile-code-${idx}`}>
                                  {t('admin.smiles.code_label')} {idx + 1}
                                </label>
                                <input
                                  id={`admin-smile-code-${idx}`}
                                  type="text"
                                  className="ui-form__control"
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
                      </div>
                    )}

                    {pendingFiles.length > 0 && (
                      <div className="smiles-admin-upload-actions">
                        <button
                          type="submit"
                          className="ui-btn ui-btn--primary"
                          disabled={uploading}
                        >
                          <span>{uploading ? t('admin.smiles.uploading') : t('admin.smiles.upload_submit_btn')}</span>
                        </button>
                      </div>
                    )}
                  </form>
                </div>
              </section>

              <section className="ui-card">
                <div className="ui-card__header">
                  <h4 className="ui-subtitle">
                    {selectedGroup.name} ({selectedGroup.items?.length || 0})
                  </h4>
                </div>
                <div className="ui-card__body">
                  {!selectedGroup.items || selectedGroup.items.length === 0 ? (
                    <p className="ui-muted">{t('admin.smiles.empty_items')}</p>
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
                          <TooltipTrigger content={item.code}><span className="smiles-admin-item-code">
                            {item.code}
                          </span></TooltipTrigger>
                          <div className="smiles-admin-item-footer">
                            <label className="ui-switch" htmlFor={`smile-item-enabled-${item.id}`}>
                              <input
                                id={`smile-item-enabled-${item.id}`}
                                type="checkbox"
                                className="ui-switch__input"
                                checked={Boolean(item.enabled)}
                                onChange={() => handleToggleItemEnabled(item)}
                                aria-label={t('admin.smiles.enabled_label')}
                              />
                            </label>
                            <div className="ui-actions">
                              <TooltipTrigger content={t('admin.smiles.drag_to_reorder')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon smiles-drag-handle"
 draggable
 onDragStart={(e) => handleItemDragStart(e, item.id, selectedGroup.id)}
 onDragOver={(e) => handleItemDragOver(e, idx, selectedGroup.id)}
 onDragLeave={handleItemDragLeave}
 onDrop={(e) => handleItemDrop(e, idx, selectedGroup.id)}
 onDragEnd={handleItemDragEnd}
 aria-label={t('admin.smiles.drag_to_reorder')}>
                                <GripVertical size={16} aria-hidden="true" />
                              </button></TooltipTrigger>
                              <TooltipTrigger content={t('admin.smiles.edit_item_title')}><button
 type="button"
 className="ui-btn ui-btn--secondary ui-btn--icon"
 onClick={() => handleOpenEditItem(item)}
 aria-label={t('admin.smiles.edit_item_title')}>
                                <Pencil size={14} aria-hidden="true" />
                              </button></TooltipTrigger>
                              {onAddSmileToReactions && (
                                <TooltipTrigger content={t('admin.smiles.add_to_reactions')}><button
 type="button"
 className="ui-btn ui-btn--secondary ui-btn--icon"
 onClick={() => onAddSmileToReactions(item)}
 aria-label={t('admin.smiles.add_to_reactions')}>
                                  <SmilePlus size={14} aria-hidden="true" />
                                </button></TooltipTrigger>
                              )}
                              <TooltipTrigger content={t('admin.smiles.delete')}><button
 type="button"
 className="ui-btn ui-btn--danger ui-btn--icon"
 onClick={() => handleDeleteItem(item)}
 aria-label={t('admin.smiles.delete')}>
                                <Trash2 size={14} aria-hidden="true" />
                              </button></TooltipTrigger>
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
        <form className="ui-form" onSubmit={handleSaveGroupModal}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="smile-group-name">
              {t('admin.smiles.group_name_label')}
            </label>
            <input
              id="smile-group-name"
              type="text"
              className="ui-form__control"
              value={groupModal.name}
              onChange={(e) => setGroupModal((prev) => ({ ...prev, name: e.target.value }))}
              placeholder={t('admin.smiles.group_name_placeholder')}
              maxLength={64}
              required
              autoFocus
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="smile-group-slug">
              {t('admin.smiles.group_slug_label')}
            </label>
            <input
              id="smile-group-slug"
              type="text"
              className="ui-form__control"
              value={groupModal.slug}
              onChange={(e) => setGroupModal((prev) => ({ ...prev, slug: e.target.value }))}
              placeholder={t('admin.smiles.group_slug_placeholder')}
              maxLength={64}
            />
          </div>
          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setGroupModal((prev) => ({ ...prev, show: false }))}
            >
              {t('admin.smiles.cancel_btn')}
            </button>
            <button
              type="submit"
              className="ui-btn ui-btn--primary"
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
        title={t('admin.smiles.edit_item_title')}
      >
        <form className="ui-form" onSubmit={handleSaveItemModal}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="smile-item-code-edit">
              {t('admin.smiles.code_label')}
            </label>
            <input
              id="smile-item-code-edit"
              type="text"
              className="ui-form__control"
              value={itemModal.code}
              onChange={(e) => setItemModal((prev) => ({ ...prev, code: e.target.value }))}
              maxLength={64}
              required
              autoFocus
            />
          </div>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="smile-item-group-edit">
              {t('admin.smiles.group_label')}
            </label>
            <CustomSelect
              id="smile-item-group-edit"
              value={itemModal.groupId}
              onChange={(next) => setItemModal((prev) => ({ ...prev, groupId: next }))}
              ariaLabel={t('admin.smiles.group_label')}
              disabled={groups.length === 0}
              options={groups.map((g) => ({
                value: g.id,
                label: `${g.name} · ${g.slug}`,
              }))}
            />
          </div>
          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setItemModal((prev) => ({ ...prev, show: false }))}
            >
              {t('admin.smiles.cancel_btn')}
            </button>
            <button
              type="submit"
              className="ui-btn ui-btn--primary"
              disabled={busy || !itemModal.code.trim()}
            >
              {t('admin.smiles.save_btn')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Import Sticker Pack Modal */}
      <ForumModal
        show={packModal.show}
        onHide={() => {
          if (!busy) setPackModal((prev) => ({ ...prev, show: false }));
        }}
        title={t('admin.smiles.import_pack_title')}
      >
        <form className="ui-form" onSubmit={handleImportPackSubmit}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="smiles-pack-upload">
              {t('admin.smiles.pack_file_label')}
            </label>
            <input
              ref={packInputRef}
              id="smiles-pack-upload"
              type="file"
              accept=".zip,application/zip"
              className="ui-form__control"
              onChange={handlePickPackFile}
              disabled={busy}
              required
            />
            <span className="ui-form__hint">{t('admin.smiles.pack_file_hint')}</span>
            <span className="ui-form__hint">{t('admin.smiles.pack_docs_hint')}</span>
          </div>

          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              onClick={handleDownloadExampleConfig}
              disabled={busy}
            >
              <Download size={15} aria-hidden="true" />
              <span>{t('admin.smiles.download_example_config')}</span>
            </button>
          </div>

          {packModal.report && (
            <div className="ui-pack-report">
              <h5 className="ui-subtitle">
                {t('admin.smiles.pack_report_title')}
              </h5>
              <div className="ui-pack-report__stats">
                {packModal.report.pack && (
                  <span>{t('admin.smiles.pack_report_name', { name: packModal.report.pack })}</span>
                )}
                <span>
                  {t('admin.smiles.pack_report_imported', {
                    count: packModal.report.imported?.length || 0,
                  })}
                </span>
                <span>
                  {packModal.report.groups_created?.length > 0
                    ? t('admin.smiles.pack_report_groups_created', {
                        count: packModal.report.groups_created.length,
                        slugs: packModal.report.groups_created.join(', '),
                      })
                    : t('admin.smiles.pack_report_groups_created_none')}
                </span>
                <span>
                  {t('admin.smiles.pack_report_skipped', {
                    count: packModal.report.skipped?.length || 0,
                  })}
                </span>
                <span>
                  {t('admin.smiles.pack_report_unreferenced', {
                    count: packModal.report.unreferenced?.length || 0,
                  })}
                </span>
              </div>

              {packModal.report.skipped?.length > 0 && (
                <ul className="ui-pack-report__list">
                  {packModal.report.skipped.map((entry, idx) => (
                    <li
                      key={`${entry.file || 'skip'}-${entry.code || idx}-${idx}`}
                      className="ui-pack-report__skip-item"
                    >
                      <span className="ui-pack-report__file">
                        {entry.file}{entry.code ? ` (${entry.code})` : ''}
                      </span>
                      <span className="ui-muted">{entry.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              disabled={busy}
              onClick={() => setPackModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.close')}
            </button>
            <button
              type="submit"
              className="ui-btn ui-btn--primary"
              disabled={busy || !packModal.file}
            >
              {busy ? t('admin.smiles.import_pack_running') : t('admin.smiles.import_pack_submit')}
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
