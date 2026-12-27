import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TooltipTrigger } from '../common/Tooltip';
import { CustomSelect } from '../common/CustomSelect';
import {
  Download,
  GripVertical,
  ImagePlus,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Smile,
  SmilePlus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useReactions } from '../../contexts/ReactionsProvider';
import { useSmiles } from '../../contexts/SmilesProvider';
import {
  createReactionGroup,
  createReactionItem,
  deleteReactionGroup,
  deleteReactionItem,
  fetchAdminReactions,
  importReactionPack,
  reorderReactionGroups,
  reorderReactionItems,
  resolveReactionUrl,
  updateReactionGroup,
  updateReactionItem,
  uploadReactionImage,
} from '../../api/reactions';
import { adminFetchSmiles, resolveSmileUrl } from '../../api/smiles';
import ConfirmModal from '../common/ConfirmModal';
import ForumModal from '../common/ForumModal';
import ForumSpinner from '../common/ForumSpinner';
import UnsavedChangesActions from '../common/UnsavedChangesButton';
import AdminTabHeader from './AdminTabHeader';
import './ReactionsManager.css';

const PRESET_UNICODE_EMOJIS = [
  { emoji: '👍', en: 'Thumbs Up', ru: 'Класс', keywords: 'like yes ok лайк да' },
  { emoji: '👎', en: 'Thumbs Down', ru: 'Дизлайк', keywords: 'dislike no дизлайк нет' },
  { emoji: '❤️', en: 'Red Heart', ru: 'Сердце', keywords: 'heart love сердце любовь' },
  { emoji: '🔥', en: 'Fire', ru: 'Огонь', keywords: 'fire lit огонь жара' },
  { emoji: '😂', en: 'Joy', ru: 'Смех', keywords: 'lol haha смех хаха' },
  { emoji: '😭', en: 'Sob', ru: 'Рыдаю', keywords: 'cry sad плач грусть' },
  { emoji: '😍', en: 'Heart Eyes', ru: 'Восторг', keywords: 'love adore восторг' },
  { emoji: '🤯', en: 'Mind Blown', ru: 'Шок', keywords: 'wow shocked шок' },
  { emoji: '🤔', en: 'Thinking', ru: 'Задумался', keywords: 'think hmm думаю' },
  { emoji: '👀', en: 'Eyes', ru: 'Глаза', keywords: 'eyes watch смотрю' },
  { emoji: '🎉', en: 'Party', ru: 'Праздник', keywords: 'party ура праздник' },
  { emoji: '💯', en: '100', ru: 'Сотка', keywords: '100 perfect сотка' },
  { emoji: '🙏', en: 'Pray', ru: 'Спасибо', keywords: 'thanks please спасибо' },
  { emoji: '💀', en: 'Skull', ru: 'Череп', keywords: 'skull rip череп' },
  { emoji: '✨', en: 'Sparkles', ru: 'Искры', keywords: 'magic shine магия' },
  { emoji: '⚔️', en: 'Swords', ru: 'Мечи', keywords: 'fight battle бой мечи' },
  { emoji: '🎲', en: 'Dice', ru: 'Кубик', keywords: 'dice rpg кубик' },
  { emoji: '👑', en: 'Crown', ru: 'Корона', keywords: 'crown king корона' },
  { emoji: '🥶', en: 'Cold Face', ru: 'Мороз', keywords: 'cold freeze холод' },
  { emoji: '😈', en: 'Smiling Imp', ru: 'Чёртик', keywords: 'devil evil чёртик' },
  { emoji: '🫶', en: 'Heart Hands', ru: 'Сердечко руками', keywords: 'love care сердце' },
  { emoji: '🫡', en: 'Salute', ru: 'Честь', keywords: 'salute yes sir честь' },
  { emoji: '🤡', en: 'Clown', ru: 'Клоун', keywords: 'clown circus клоун' },
  { emoji: '☕', en: 'Coffee', ru: 'Кофе', keywords: 'coffee tea кофе' },
];

const MAX_REACTION_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_REACTION_PACK_BYTES = 100 * 1024 * 1024;
const ADMIN_ITEMS_PAGE_SIZE = 60;
const ALLOWED_EXT_RE = /\.(png|jpe?g|gif|webp)$/i;

const EXAMPLE_PACK_CONFIG = {
  pack: 'Fluent 3D — Animals',
  version: 1,
  groups: [
    {
      slug: 'animals',
      name: { en: 'Animals', ru: 'Животные' },
      icon: '🐱',
    },
  ],
  items: [
    {
      file: 'animals/cat.png',
      key: 'c_cat',
      group: 'animals',
      label: { en: 'Cat', ru: 'Кот' },
      keywords: 'cat kitty кот котик',
      sort_order: 0,
      enabled: true,
    },
    {
      file: 'animals/dog.png',
      group: 'animals',
      label: { en: 'Dog', ru: 'Собака' },
      keywords: 'dog puppy собака пёс',
    },
  ],
};

function localizedLabel(map, lang) {
  if (!map || typeof map !== 'object') return '';
  return map[lang] || map.en || map.ru || '';
}

export default function ReactionsManager({ canManageSmiles = false }) {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { refreshReactionsCatalog } = useReactions() || {};
  const { defaultGroups: publicSmileGroups = [] } = useSmiles() || {};

  const [groups, setGroups] = useState([]);
  const [originalGroups, setOriginalGroups] = useState([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingChanges, setPendingChanges] = useState(0);

  const [groupModal, setGroupModal] = useState({
    show: false,
    mode: 'create',
    id: '',
    slug: '',
    nameEn: '',
    nameRu: '',
    icon: '✨',
  });

  const [emojiModal, setEmojiModal] = useState({
    show: false,
    emoji: '🔥',
    nameEn: 'Fire',
    nameRu: 'Огонь',
    keywords: 'fire lit огонь',
  });

  const [imageModal, setImageModal] = useState({
    show: false,
    file: null,
    previewUrl: '',
    nameEn: '',
    nameRu: '',
    keywords: '',
  });

  const [packModal, setPackModal] = useState({
    show: false,
    file: null,
    report: null,
  });

  const packInputRef = useRef(null);
  const [visibleAdminItemsCount, setVisibleAdminItemsCount] = useState(ADMIN_ITEMS_PAGE_SIZE);

  // Drag & drop state (same pattern as SmilesTab)
  const [draggingGroupId, setDraggingGroupId] = useState(null);
  const [dragOverGroupIndex, setDragOverGroupIndex] = useState(null);
  const [draggingItemId, setDraggingItemId] = useState(null);
  const [dragOverItemIndex, setDragOverItemIndex] = useState(null);
  const [dragOverGroupId, setDragOverGroupId] = useState(null);

  // Bulk image upload state (same pattern as the SmilesTab upload box)
  const bulkFileInputRef = useRef(null);
  const [bulkFiles, setBulkFiles] = useState([]);
  const [bulkPreviews, setBulkPreviews] = useState([]);
  const [bulkNames, setBulkNames] = useState({});

  const [smileModal, setSmileModal] = useState({
    show: false,
    smileGroups: [],
    selectedSmile: null,
    nameEn: '',
    nameRu: '',
    keywords: '',
  });

  const [editItemModal, setEditItemModal] = useState({
    show: false,
    id: '',
    kind: 'unicode',
    groupId: '',
    emoji: '',
    nameEn: '',
    nameRu: '',
    keywords: '',
    replaceFile: null,
    replacePreviewUrl: '',
  });

  const [confirmState, setConfirmState] = useState({
    show: false,
    title: '',
    message: '',
    onConfirm: null,
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await fetchAdminReactions();
      setGroups(data.groups);
      setOriginalGroups(JSON.parse(JSON.stringify(data.groups)));
      setSelectedGroupId((prev) => {
        if (prev && data.groups.some((g) => g.id === prev)) return prev;
        return data.groups[0]?.id || '';
      });
      setError('');
      setPendingChanges(0);
    } catch (err) {
      console.error('[ReactionsManager] Failed to load reactions:', err);
      setError(t('admin.reactions.error_load'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      bulkPreviews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [bulkPreviews]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) || groups[0] || null,
    [groups, selectedGroupId]
  );

  const syncAfterMutation = useCallback(async () => {
    await loadAll();
    await refreshReactionsCatalog?.();
  }, [loadAll, refreshReactionsCatalog]);

  const openCreateGroup = () => {
    setGroupModal({
      show: true,
      mode: 'create',
      id: '',
      slug: '',
      nameEn: '',
      nameRu: '',
      icon: '✨',
    });
  };

  const openEditGroup = (grp) => {
    setGroupModal({
      show: true,
      mode: 'edit',
      id: grp.id,
      slug: grp.slug || '',
      nameEn: grp.name?.en || '',
      nameRu: grp.name?.ru || '',
      icon: grp.icon || '✨',
    });
  };

  // ── Deferred save (same principle as SmilesTab): every edit below only ──
  // changes local state and bumps pendingChanges; handleSaveAll persists it.

  const handleSaveGroupModal = (e) => {
    e.preventDefault();
    const slug = groupModal.slug.trim().toLowerCase();
    const name = { en: groupModal.nameEn.trim(), ru: groupModal.nameRu.trim() };
    if (!slug || (!name.en && !name.ru)) {
      showToast(t('admin.reactions.error_group_fields'), 'danger');
      return;
    }
    const icon = groupModal.icon.trim() || '✨';

    if (groupModal.mode === 'create') {
      const newGroup = {
        id: `local-${Date.now()}`,
        slug,
        name,
        icon,
        enabled: true,
        items: [],
        _local: true,
      };
      setGroups((prev) => [newGroup, ...prev]);
      setSelectedGroupId(newGroup.id);
      setPendingChanges((c) => c + 1);
    } else {
      setGroups((prev) =>
        prev.map((g) =>
          g.id === groupModal.id ? { ...g, slug, name, icon } : g
        )
      );
      setPendingChanges((c) => c + 1);
    }
    setGroupModal((prev) => ({ ...prev, show: false }));
    showToast(
      groupModal.mode === 'create'
        ? t('admin.reactions.toast_group_created')
        : t('admin.reactions.toast_group_updated'),
      'success'
    );
  };

  const handleToggleGroupEnabled = (grp) => {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === grp.id ? { ...g, enabled: !grp.enabled } : g
      )
    );
    setPendingChanges((c) => c + 1);
  };

  // ── Drag & drop for groups (same pattern as SmilesTab) ───────────────────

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

  const handleDeleteGroup = (grp) => {
    const count = grp.items?.length || 0;
    const grpTitle = localizedLabel(grp.name, lang) || grp.slug;
    setConfirmState({
      show: true,
      title: t('admin.reactions.delete_group_title'),
      message: t('admin.reactions.delete_group_confirm', { name: grpTitle, count }),
      onConfirm: () => {
        setConfirmState((prev) => ({ ...prev, show: false }));
        setGroups((prev) => {
          const next = prev.filter((g) => g.id !== grp.id);
          if (selectedGroupId === grp.id) {
            setSelectedGroupId(next[0]?.id || '');
          }
          return next;
        });
        setPendingChanges((c) => c + 1);
        showToast(t('admin.reactions.toast_group_deleted'), 'success');
      },
    });
  };

  const handleCreateEmoji = (e) => {
    e.preventDefault();
    if (!selectedGroup) return;
    const emoji = emojiModal.emoji.trim();
    if (!emoji) return;
    const newItem = {
      id: `local-item-${Date.now()}`,
      group_id: selectedGroup.id,
      kind: 'unicode',
      emoji,
      label: {
        en: emojiModal.nameEn.trim() || emoji,
        ru: emojiModal.nameRu.trim() || emojiModal.nameEn.trim() || emoji,
      },
      keywords: emojiModal.keywords.trim(),
      image_url: '',
      enabled: true,
      usage_count: 0,
      sort_order: (selectedGroup.items?.length || 0),
      _local: true,
    };
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id
          ? { ...g, items: [...(g.items || []), newItem] }
          : g
      )
    );
    setEmojiModal((prev) => ({ ...prev, show: false }));
    setPendingChanges((c) => c + 1);
    showToast(t('admin.reactions.toast_item_created'), 'success');
  };

  const handlePickImageFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_REACTION_IMAGE_BYTES || !ALLOWED_EXT_RE.test(file.name)) {
      showToast(t('admin.reactions.error_image_file'), 'danger');
      return;
    }
    const baseName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    setImageModal((prev) => ({
      ...prev,
      file,
      previewUrl: URL.createObjectURL(file),
      nameEn: prev.nameEn || baseName,
      nameRu: prev.nameRu || baseName,
      keywords: prev.keywords || baseName.toLowerCase(),
    }));
  };

  const handleUploadImageSubmit = (e) => {
    e.preventDefault();
    if (!selectedGroup || !imageModal.file) return;
    const file = imageModal.file;
    const newItem = {
      id: `local-item-${Date.now()}`,
      group_id: selectedGroup.id,
      kind: 'image',
      emoji: '',
      label: {
        en: imageModal.nameEn.trim() || 'Custom',
        ru: imageModal.nameRu.trim() || imageModal.nameEn.trim() || 'Кастомная',
      },
      keywords: imageModal.keywords.trim(),
      image_url: URL.createObjectURL(file),
      enabled: true,
      usage_count: 0,
      sort_order: (selectedGroup.items?.length || 0),
      _local: true,
      _file: file,
    };
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id
          ? { ...g, items: [...(g.items || []), newItem] }
          : g
      )
    );
    setImageModal({ show: false, file: null, previewUrl: '', nameEn: '', nameRu: '', keywords: '' });
    setPendingChanges((c) => c + 1);
    showToast(t('admin.reactions.toast_item_created'), 'success');
  };

  // ── Bulk image upload (same pattern as the SmilesTab upload box) ──────────

  const bulkNameFromFilename = (filename) =>
    (filename || '')
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim();

  const handleBulkFilePick = (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;

    const validFiles = [];
    const newPreviews = [];
    const newNames = { ...bulkNames };
    let skipped = 0;
    for (const file of files) {
      if (file.size > MAX_REACTION_IMAGE_BYTES || !ALLOWED_EXT_RE.test(file.name)) {
        skipped += 1;
        continue;
      }
      validFiles.push(file);
      newPreviews.push(URL.createObjectURL(file));
      if (!newNames[file.name]) {
        newNames[file.name] = bulkNameFromFilename(file.name);
      }
    }
    if (skipped > 0) {
      showToast(t('admin.reactions.error_image_file'), 'danger');
    }
    if (!validFiles.length) return;
    setBulkFiles((prev) => [...prev, ...validFiles]);
    setBulkPreviews((prev) => [...prev, ...newPreviews]);
    setBulkNames(newNames);
  };

  // Drop one picked file before it is staged (mirror of
  // SmilesTab.handleRemovePendingFile): files, previews and names are
  // parallel arrays keyed by index / filename, so all three must
  // shrink together or the surviving cards point at the wrong
  // previews. The preview URL is revoked here — the unmount cleanup
  // only revokes whatever is still in state.
  const handleRemoveBulkFile = (idx) => {
    const fileName = bulkFiles[idx]?.name;
    const previewUrl = bulkPreviews[idx];
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setBulkFiles((prev) => prev.filter((_, i) => i !== idx));
    setBulkPreviews((prev) => prev.filter((_, i) => i !== idx));
    if (fileName) {
      setBulkNames((prev) => {
        const next = { ...prev };
        delete next[fileName];
        return next;
      });
    }
  };

  const handleBulkUploadSubmit = (e) => {
    e.preventDefault();
    if (!selectedGroup || !bulkFiles.length) return;

    // Staging only, like SmilesTab: files are uploaded on Save. A separate
    // object URL per item, so revoking the pick previews cannot break thumbs.
    const newItems = bulkFiles.map((file, idx) => {
      const name = (bulkNames[file.name] || bulkNameFromFilename(file.name)).trim();
      return {
        id: `local-item-${Date.now()}-${idx}`,
        group_id: selectedGroup.id,
        kind: 'image',
        emoji: '',
        label: {
          en: name || 'Custom',
          ru: name || 'Кастомная',
        },
        keywords: name.toLowerCase(),
        image_url: URL.createObjectURL(file),
        enabled: true,
        usage_count: 0,
        sort_order: (selectedGroup.items?.length || 0) + idx,
        _local: true,
        _file: file,
      };
    });
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id
          ? { ...g, items: [...(g.items || []), ...newItems] }
          : g
      )
    );
    setBulkFiles([]);
    setBulkPreviews([]);
    setBulkNames({});
    setPendingChanges((c) => c + newItems.length);
    showToast(t('admin.reactions.toast_items_uploaded', { count: newItems.length }), 'success');
  };

  const openPackModal = () => {
    setPackModal({ show: true, file: null, report: null });
  };

  const handlePickPackFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_REACTION_PACK_BYTES || !/\.zip$/i.test(file.name)) {
      showToast(t('admin.reactions.error_pack_file'), 'danger');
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
    link.download = 'reactions.example.json';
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
      showToast(t('admin.reactions.error_unsaved_changes'), 'danger');
      return;
    }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('pack', packModal.file);
      const report = await importReactionPack(fd);
      setPackModal((prev) => ({ ...prev, file: null, report }));
      if (packInputRef.current) {
        packInputRef.current.value = '';
      }
      showToast(
        t('admin.reactions.toast_pack_imported', { count: report?.imported?.length || 0 }),
        'success'
      );
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const openSmilePackModal = async () => {
    let packs = publicSmileGroups;
    if (canManageSmiles) {
      try {
        packs = await adminFetchSmiles();
      } catch {
        packs = publicSmileGroups;
      }
    }
    setSmileModal({
      show: true,
      smileGroups: packs,
      selectedSmile: null,
      nameEn: '',
      nameRu: '',
      keywords: '',
    });
  };

  const handleCreateSmileRef = (e) => {
    e.preventDefault();
    if (!selectedGroup || !smileModal.selectedSmile) return;
    const sm = smileModal.selectedSmile;
    const cleanCode = (sm.code || '').replace(/^\[|\]$/g, '');
    const newItem = {
      id: `local-item-${Date.now()}`,
      group_id: selectedGroup.id,
      kind: 'smile_ref',
      emoji: '',
      smile_item_id: sm.id,
      image_url: sm.image_url,
      label: {
        en: smileModal.nameEn.trim() || cleanCode,
        ru: smileModal.nameRu.trim() || smileModal.nameEn.trim() || cleanCode,
      },
      keywords: smileModal.keywords.trim() || cleanCode.toLowerCase(),
      enabled: true,
      usage_count: 0,
      sort_order: (selectedGroup.items?.length || 0),
      _local: true,
    };
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup.id
          ? { ...g, items: [...(g.items || []), newItem] }
          : g
      )
    );
    setSmileModal((prev) => ({ ...prev, show: false }));
    setPendingChanges((c) => c + 1);
    showToast(t('admin.reactions.toast_item_created'), 'success');
  };

  const openEditItem = (item) => {
    setEditItemModal({
      show: true,
      id: item.id,
      kind: item.kind,
      groupId: item.group_id,
      emoji: item.emoji || '',
      nameEn: item.label?.en || '',
      nameRu: item.label?.ru || '',
      keywords: item.keywords || '',
      replaceFile: null,
      replacePreviewUrl: '',
    });
  };

  const handleSaveEditItem = (e) => {
    e.preventDefault();
    const targetGroupId = editItemModal.groupId;
    const updates = {
      label: {
        en: editItemModal.nameEn.trim(),
        ru: editItemModal.nameRu.trim(),
      },
      keywords: editItemModal.keywords.trim(),
    };
    if (editItemModal.kind === 'unicode') {
      updates.emoji = editItemModal.emoji.trim();
    }
    if (editItemModal.replaceFile) {
      updates._replaceFile = editItemModal.replaceFile;
      updates.image_url = editItemModal.replacePreviewUrl;
    }
    setGroups((prev) => {
      let currentGroupId = null;
      for (const g of prev) {
        if ((g.items || []).some((it) => it.id === editItemModal.id)) {
          currentGroupId = g.id;
          break;
        }
      }
      const moving =
        currentGroupId && currentGroupId !== targetGroupId
          ? (prev.find((g) => g.id === currentGroupId)?.items || []).find(
              (it) => it.id === editItemModal.id
            )
          : null;
      return prev.map((g) => {
        if (g.id === currentGroupId && g.id === targetGroupId) {
          return {
            ...g,
            items: (g.items || []).map((it) =>
              it.id === editItemModal.id ? { ...it, ...updates } : it
            ),
          };
        }
        if (g.id === currentGroupId) {
          return { ...g, items: (g.items || []).filter((it) => it.id !== editItemModal.id) };
        }
        if (g.id === targetGroupId && moving) {
          return {
            ...g,
            items: [...(g.items || []), { ...moving, ...updates, group_id: targetGroupId }],
          };
        }
        return g;
      });
    });
    setEditItemModal((prev) => ({ ...prev, show: false }));
    setPendingChanges((c) => c + 1);
    showToast(t('admin.reactions.toast_item_updated'), 'success');
  };

  const handleToggleItemEnabled = (item) => {
    setGroups((prev) =>
      prev.map((g) =>
        g.id === selectedGroup?.id
          ? {
              ...g,
              items: (g.items || []).map((it) =>
                it.id === item.id ? { ...it, enabled: !item.enabled } : it
              ),
            }
          : g
      )
    );
    setPendingChanges((c) => c + 1);
  };

  // ── Drag & drop for items (same pattern as SmilesTab) ─────────────────────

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

  const handleDeleteItem = (item) => {
    const label = localizedLabel(item.label, lang) || item.key;
    setConfirmState({
      show: true,
      title: t('admin.reactions.delete_item_title'),
      message: t('admin.reactions.delete_item_confirm', {
        label,
        count: item.usage_count || 0,
      }),
      onConfirm: () => {
        setConfirmState((prev) => ({ ...prev, show: false }));
        setGroups((prev) =>
          prev.map((g) =>
            g.id === selectedGroup?.id
              ? { ...g, items: (g.items || []).filter((it) => it.id !== item.id) }
              : g
          )
        );
        setPendingChanges((c) => c + 1);
        showToast(t('admin.reactions.toast_item_deleted'), 'success');
      },
    });
  };

  // ── Отложенное сохранение (batch) — зеркало SmilesTab.handleSaveAll ───────

  const handleDiscardAll = useCallback(() => {
    if (pendingChanges === 0) return;
    setGroups(JSON.parse(JSON.stringify(originalGroups)));
    setBulkFiles([]);
    setBulkPreviews([]);
    setBulkNames({});
    setPendingChanges(0);
  }, [pendingChanges, originalGroups]);

  const handleSaveAll = async () => {
    if (busy || pendingChanges === 0) return;

    setBusy(true);
    try {
      const origGroupsById = new Map(originalGroups.map((g) => [g.id, g]));
      const idMap = new Map();

      // 1. Удалённые группы
      for (const [gid, og] of origGroupsById) {
        if (!groups.some((g) => g.id === gid) && !og._local) {
          await deleteReactionGroup(gid);
        }
      }
      const deletedGroupIds = new Set(
        [...origGroupsById.keys()].filter((gid) => !groups.some((g) => g.id === gid))
      );

      // 2. Новые группы (запоминаем local id -> реальный id для связок ниже)
      for (const cg of groups) {
        if (cg._local) {
          const created = await createReactionGroup({
            slug: cg.slug,
            name: cg.name,
            icon: cg.icon,
            enabled: cg.enabled,
          });
          if (created?.id) idMap.set(cg.id, created.id);
        }
      }
      const realGroupId = (gid) => idMap.get(gid) || gid;

      // 3. Порядок групп (включая новые — с реальными id)
      const currGroupOrder = groups.map((g) => realGroupId(g.id));
      const origGroupOrder = originalGroups.map((g) => g.id);
      if (
        !currGroupOrder.some((id) => String(id).startsWith('local-')) &&
        JSON.stringify(currGroupOrder) !== JSON.stringify(origGroupOrder)
      ) {
        await reorderReactionGroups(currGroupOrder);
      }

      // 4. Изменения групп (slug / name / icon / enabled)
      for (const cg of groups) {
        if (cg._local) continue;
        const og = origGroupsById.get(cg.id);
        if (!og) continue;
        if (
          cg.slug !== og.slug ||
          cg.icon !== og.icon ||
          cg.enabled !== og.enabled ||
          JSON.stringify(cg.name) !== JSON.stringify(og.name)
        ) {
          await updateReactionGroup(cg.id, {
            slug: cg.slug,
            name: cg.name,
            icon: cg.icon,
            enabled: cg.enabled,
          });
        }
      }

      // 5. Items: общий diff по id (учитывает перенос между группами)
      const origItems = new Map();
      for (const og of originalGroups) {
        for (const it of og.items || []) {
          origItems.set(it.id, { item: it, groupId: og.id });
        }
      }
      const currItems = new Map();
      for (const cg of groups) {
        for (const it of cg.items || []) {
          currItems.set(it.id, { item: it, groupId: realGroupId(cg.id) });
        }
      }

      // 5a. Удалённые items (кроме items из удалённых групп — их уже нет)
      for (const [iid, { groupId }] of origItems) {
        if (!currItems.has(iid) && !deletedGroupIds.has(groupId)) {
          await deleteReactionItem(iid);
        }
      }

      // 5b. Новые items
      for (const [, { item, groupId }] of currItems) {
        if (!item._local) continue;
        if (item.kind === 'unicode') {
          await createReactionItem({
            group_id: groupId,
            kind: 'unicode',
            emoji: item.emoji,
            label: item.label,
            keywords: item.keywords || '',
          });
        } else if (item.kind === 'smile_ref') {
          await createReactionItem({
            group_id: groupId,
            kind: 'smile_ref',
            smile_item_id: item.smile_item_id,
            image_url: item.image_url,
            label: item.label,
            keywords: item.keywords || '',
          });
        } else if (item._file) {
          const fd = new FormData();
          fd.append('image', item._replaceFile || item._file);
          fd.append('group_id', groupId);
          fd.append('label_en', item.label?.en || 'Custom');
          fd.append('label_ru', item.label?.ru || item.label?.en || 'Кастомная');
          fd.append('keywords', item.keywords || '');
          await uploadReactionImage(fd);
        }
      }

      // 5c. Изменённые items (enabled / label / keywords / emoji / группа / файл)
      for (const [iid, { item, groupId }] of currItems) {
        if (item._local) continue;
        const orig = origItems.get(iid);
        if (!orig) continue;
        const oi = orig.item;
        if (item._replaceFile) {
          const fd = new FormData();
          fd.append('image', item._replaceFile);
          fd.append('label', JSON.stringify({
            en: item.label?.en || '',
            ru: item.label?.ru || '',
          }));
          fd.append('keywords', item.keywords || '');
          await updateReactionItem(iid, fd);
          if (groupId !== orig.groupId || item.enabled !== oi.enabled) {
            await updateReactionItem(iid, { group_id: groupId, enabled: item.enabled });
          }
        } else if (
          item.enabled !== oi.enabled ||
          groupId !== orig.groupId ||
          item.emoji !== oi.emoji ||
          JSON.stringify(item.label) !== JSON.stringify(oi.label) ||
          (item.keywords || '') !== (oi.keywords || '')
        ) {
          const payload = {
            group_id: groupId,
            label: item.label,
            keywords: item.keywords || '',
            enabled: item.enabled,
          };
          if (item.kind === 'unicode') payload.emoji = item.emoji || '';
          await updateReactionItem(iid, payload);
        }
      }

      // 5d. Порядок items в каждой группе (без локальных — их порядок задаёт
      // порядок загрузки)
      for (const cg of groups) {
        if (cg._local) continue;
        const og = origGroupsById.get(cg.id);
        if (!og) continue;
        const currItemOrder = (cg.items || [])
          .filter((it) => !it._local)
          .map((it) => it.id);
        const origItemOrder = (og.items || []).map((it) => it.id);
        if (JSON.stringify(currItemOrder) !== JSON.stringify(origItemOrder)) {
          await reorderReactionItems(cg.id, currItemOrder);
        }
      }

      const mappedSelectedId = realGroupId(selectedGroupId);
      // loadAll inside syncAfterMutation resets pendingChanges to 0 on success;
      // on failure it stays, so Save can be retried.
      await syncAfterMutation();
      if (mappedSelectedId) setSelectedGroupId(mappedSelectedId);
      showToast(t('admin.reactions.toast_saved'), 'success');
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  if (loading && groups.length === 0) {
    return (
      <div className="ui-stack ui-stack--md smiles-admin-tab">
        <AdminTabHeader icon={SmilePlus} title={t('admin.reactions.subtab_reactions')} />
        <div className="ui-card">
          <div className="ui-card__body">
            <ForumSpinner variant="block" labelKey="common.loading" />
          </div>
        </div>
      </div>
    );
  }

  if (error && groups.length === 0) {
    return (
      <div className="ui-stack ui-stack--md smiles-admin-tab">
        <AdminTabHeader icon={SmilePlus} title={t('admin.reactions.subtab_reactions')} />
        <div className="ui-card">
          <div className="ui-card__body ui-stack ui-stack--xs">
            <div className="ui-notice ui-notice--danger">{error}</div>
            <div className="ui-actions">
              <button type="button" className="ui-btn ui-btn--secondary" onClick={loadAll}>
                <RefreshCw size={15} aria-hidden="true" />
                <span>{t('post_voters.retry')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ui-stack ui-stack--md smiles-admin-tab">
      <AdminTabHeader
        icon={SmilePlus}
        title={t('admin.reactions.subtab_reactions')}
        actions={(
          <button
            type="button"
            className="ui-btn ui-btn--primary"
            onClick={openCreateGroup}
            disabled={busy}
          >
            <Plus size={16} aria-hidden="true" />
            <span>{t('admin.reactions.create_group_btn')}</span>
          </button>
        )}
      />
      {/* Staged whole-tab changes: save/discard is the tab form's submit
          row, not a header action, so it stays with the content (it only
          renders while changes are pending). */}
      <UnsavedChangesActions
        count={pendingChanges}
        onSave={handleSaveAll}
        onDiscard={handleDiscardAll}
        saving={busy}
      />

      <div className="smiles-admin-layout">
        <section className="ui-card">
          <div className="ui-card__header">
            <h4 className="ui-subtitle">{t('admin.reactions.groups_title')}</h4>
          </div>
          <div className="ui-card__body">
            <div className="smiles-admin-groups">
              {groups.map((grp, idx) => {
                const isSelected = selectedGroup?.id === grp.id;
                const grpTitle = localizedLabel(grp.name, lang) || grp.slug;
                return (
                  <div
                    key={grp.id}
                    className={`smiles-admin-group-row${isSelected ? ' is-selected' : ''}${!grp.enabled ? ' is-disabled' : ''}${dragOverGroupIndex === idx && draggingGroupId !== null ? ' drag-over' : ''}`}
                    onDragOver={(e) => handleGroupDragOver(e, idx)}
                    onDragLeave={handleGroupDragLeave}
                    onDrop={(e) => handleGroupDrop(e, idx)}
                  >
                    <div className="smiles-admin-group-main">
                      <button
                        type="button"
                        className="smiles-admin-group-select"
                        onClick={() => {
                          setSelectedGroupId(grp.id);
                          setVisibleAdminItemsCount(ADMIN_ITEMS_PAGE_SIZE);
                        }}
                      >
                        <span className="reactions-admin-group-title">
                          <span className="reactions-admin-group-icon">{grp.icon || '✨'}</span>
                          <span className="smiles-admin-group-name">{grpTitle}</span>
                        </span>
                        <span className="ui-muted">
                          {grp.slug} · {grp.items?.length || 0}
                        </span>
                      </button>
                      <div className="ui-actions">
                        <TooltipTrigger content={t('admin.reactions.drag_to_reorder')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon smiles-drag-handle"
 draggable
 onDragStart={(e) => handleGroupDragStart(e, grp.id)}
 onDragOver={(e) => handleGroupDragOver(e, idx)}
 onDragLeave={handleGroupDragLeave}
 onDrop={(e) => handleGroupDrop(e, idx)}
 onDragEnd={handleGroupDragEnd}
 disabled={busy}
 aria-label={t('admin.reactions.drag_to_reorder')}>
                          <GripVertical size={16} aria-hidden="true" />
                        </button></TooltipTrigger>
                      </div>
                    </div>

                    <div className="ui-actions smiles-admin-group-controls">
                      <label className="ui-switch" htmlFor={`reaction-group-enabled-${grp.id}`}>
                        <input
                          id={`reaction-group-enabled-${grp.id}`}
                          type="checkbox"
                          className="ui-switch__input"
                          checked={Boolean(grp.enabled)}
                          onChange={() => handleToggleGroupEnabled(grp)}
                          disabled={busy}
                          aria-label={t('admin.reactions.enabled_label')}
                        />
                      </label>
                      <div className="ui-actions">
                        <TooltipTrigger content={t('common.edit')}><button
 type="button"
 className="ui-btn ui-btn--secondary ui-btn--icon"
 disabled={busy}
 onClick={() => openEditGroup(grp)}
 aria-label={t('common.edit')}>
                          <Pencil size={14} aria-hidden="true" />
                        </button></TooltipTrigger>
                        <TooltipTrigger content={t('common.delete')}><button
 type="button"
 className="ui-btn ui-btn--danger ui-btn--icon"
 disabled={busy}
 onClick={() => handleDeleteGroup(grp)}
 aria-label={t('common.delete')}>
                          <Trash2 size={14} aria-hidden="true" />
                        </button></TooltipTrigger>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {selectedGroup && (
          <div className="ui-stack ui-stack--xs">
            <section className="ui-card">
              <div className="ui-card__header">
                <div className="ui-actions smiles-admin-header">
                  <h4 className="ui-subtitle">
                    {t('admin.reactions.upload_title')} — {localizedLabel(selectedGroup.name, lang) || selectedGroup.slug}
                  </h4>
                  <div className="ui-actions">
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => setEmojiModal((prev) => ({ ...prev, show: true }))}
                      disabled={busy}
                    >
                      <Smile size={15} aria-hidden="true" />
                      <span>{t('admin.reactions.add_emoji_btn')}</span>
                    </button>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={() => setImageModal({ show: true, file: null, previewUrl: '', nameEn: '', nameRu: '', keywords: '' })}
                      disabled={busy}
                    >
                      <ImagePlus size={15} aria-hidden="true" />
                      <span>{t('admin.reactions.add_image_btn')}</span>
                    </button>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={openPackModal}
                      disabled={busy}
                    >
                      <PackagePlus size={15} aria-hidden="true" />
                      <span>{t('admin.reactions.import_pack_btn')}</span>
                    </button>
                    <button
                      type="button"
                      className="ui-btn ui-btn--secondary ui-btn--sm"
                      onClick={openSmilePackModal}
                      disabled={busy}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      <span>{t('admin.reactions.add_from_smiles_btn')}</span>
                    </button>
                  </div>
                </div>
              </div>
              <div className="ui-card__body">
                <form className="smiles-admin-upload-box" onSubmit={handleBulkUploadSubmit}>
                  <input
                    id="reactions-bulk-file-input"
                    ref={bulkFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={handleBulkFilePick}
                  />
                  <button
                    type="button"
                    className="ui-btn ui-btn--secondary"
                    onClick={() => bulkFileInputRef.current?.click()}
                    disabled={busy}
                  >
                    <Upload size={16} aria-hidden="true" />
                    <span>{t('admin.reactions.upload_file_btn')}</span>
                  </button>

                  {bulkPreviews.length > 0 && (
                    <div className="smiles-admin-upload-selected">
                      <h5 className="ui-subtitle smiles-admin-upload-selected-title">
                        {t('admin.reactions.selected_title', { count: bulkFiles.length })}
                      </h5>
                      <div className="smiles-admin-upload-previews">
                        {bulkPreviews.map((previewUrl, idx) => (
                          <div key={idx} className="smiles-admin-upload-preview-wrapper">
                            <TooltipTrigger content={t('admin.reactions.remove_file')}><button
                              type="button"
                              className="ui-btn ui-btn--danger ui-btn--icon smiles-admin-upload-remove"
                              onClick={() => handleRemoveBulkFile(idx)}
                              disabled={busy}
                              aria-label={t('admin.reactions.remove_file')}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button></TooltipTrigger>
                            <img src={previewUrl} alt="preview" />
                            <div className="ui-form__group smiles-admin-upload-code">
                              <label className="ui-form__label" htmlFor={`admin-reaction-name-${idx}`}>
                                {t('admin.reactions.upload_name_label')} {idx + 1}
                              </label>
                              <input
                                id={`admin-reaction-name-${idx}`}
                                type="text"
                                className="ui-form__control"
                                value={bulkNames[bulkFiles[idx]?.name] || ''}
                                onChange={(e) => {
                                  const fileName = bulkFiles[idx]?.name;
                                  if (fileName) {
                                    setBulkNames((prev) => ({ ...prev, [fileName]: e.target.value }));
                                  }
                                }}
                                placeholder={t('admin.reactions.upload_name_placeholder')}
                                disabled={busy}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {bulkFiles.length > 0 && (
                    <div className="smiles-admin-upload-actions">
                      <button
                        type="submit"
                        className="ui-btn ui-btn--primary"
                        disabled={busy}
                      >
                        <span>{t('admin.reactions.upload_submit_btn')}</span>
                      </button>
                    </div>
                  )}
                </form>
              </div>
            </section>

            <section className="ui-card">
            <div className="ui-card__header">
              <h4 className="ui-subtitle">
                {selectedGroup.icon || '✨'} {localizedLabel(selectedGroup.name, lang) || selectedGroup.slug} ({selectedGroup.items?.length || 0})
              </h4>
            </div>

            <div className="ui-card__body">
              {!selectedGroup.items || selectedGroup.items.length === 0 ? (
                <p className="ui-muted">{t('admin.reactions.empty_items')}</p>
              ) : (
                <>
                  <div className="smiles-admin-grid">
                    {selectedGroup.items.slice(0, visibleAdminItemsCount).map((item, idx) => {
                      const label = localizedLabel(item.label, lang) || item.key;
                      const imgUrl = resolveReactionUrl(item.image_url);
                      return (
                        <article
                          key={item.id}
                          className={`smiles-admin-item-card${!item.enabled ? ' is-disabled' : ''}${dragOverItemIndex === idx && dragOverGroupId === selectedGroup?.id && draggingItemId !== null ? ' drag-over' : ''}`}
                          onDragOver={(e) => handleItemDragOver(e, idx, selectedGroup.id)}
                          onDragLeave={handleItemDragLeave}
                          onDrop={(e) => handleItemDrop(e, idx, selectedGroup.id)}
                        >
                          <div className="smiles-admin-item-thumb">
                            {imgUrl ? (
                              <img src={imgUrl} alt={label} loading="lazy" decoding="async" />
                            ) : (
                              <span className="reactions-admin-emoji-thumb">{item.emoji || item.key}</span>
                            )}
                          </div>
                          <div className="reactions-admin-item-meta">
                            <TooltipTrigger content={label}><span className="reactions-admin-item-label">{label}</span></TooltipTrigger>
                            <TooltipTrigger content={item.key}><span className="smiles-admin-item-code">{item.key}</span></TooltipTrigger>
                            <span className="ui-muted">
                              {t('admin.reactions.usage_count', { count: item.usage_count || 0 })}
                            </span>
                          </div>
                          <div className="smiles-admin-item-footer">
                            <label className="ui-switch" htmlFor={`reaction-item-enabled-${item.id}`}>
                              <input
                                id={`reaction-item-enabled-${item.id}`}
                                type="checkbox"
                                className="ui-switch__input"
                                checked={Boolean(item.enabled)}
                                onChange={() => handleToggleItemEnabled(item)}
                                disabled={busy}
                                aria-label={t('admin.reactions.enabled_label')}
                              />
                            </label>
                            <div className="ui-actions">
                              <TooltipTrigger content={t('admin.reactions.drag_to_reorder')}><button
 type="button"
 className="ui-btn ui-btn--ghost ui-btn--icon smiles-drag-handle"
 draggable
 onDragStart={(e) => handleItemDragStart(e, item.id, selectedGroup.id)}
 onDragOver={(e) => handleItemDragOver(e, idx, selectedGroup.id)}
 onDragLeave={handleItemDragLeave}
 onDrop={(e) => handleItemDrop(e, idx, selectedGroup.id)}
 onDragEnd={handleItemDragEnd}
 disabled={busy}
 aria-label={t('admin.reactions.drag_to_reorder')}>
                                <GripVertical size={16} aria-hidden="true" />
                              </button></TooltipTrigger>
                              <TooltipTrigger content={t('common.edit')}><button
 type="button"
 className="ui-btn ui-btn--secondary ui-btn--icon"
 disabled={busy}
 onClick={() => openEditItem(item)}
 aria-label={t('common.edit')}>
                                <Pencil size={14} aria-hidden="true" />
                              </button></TooltipTrigger>
                              <TooltipTrigger content={t('common.delete')}><button
 type="button"
 className="ui-btn ui-btn--danger ui-btn--icon"
 disabled={busy}
 onClick={() => handleDeleteItem(item)}
 aria-label={t('common.delete')}>
                                <Trash2 size={14} aria-hidden="true" />
                              </button></TooltipTrigger>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                  {selectedGroup.items.length > visibleAdminItemsCount && (
                    <div className="reactions-admin-show-more">
                      <button
                        type="button"
                        className="ui-btn ui-btn--secondary"
                        onClick={() => setVisibleAdminItemsCount((prev) => prev + ADMIN_ITEMS_PAGE_SIZE)}
                      >
                        {t('admin.reactions.show_more_items', {
                          shown: Math.min(visibleAdminItemsCount, selectedGroup.items.length),
                          total: selectedGroup.items.length,
                        })}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
            </section>
          </div>
        )}
      </div>

      {/* Group Create/Edit Modal */}
      <ForumModal
        show={groupModal.show}
        onHide={() => setGroupModal((prev) => ({ ...prev, show: false }))}
        title={groupModal.mode === 'create' ? t('admin.reactions.create_group_btn') : t('admin.reactions.edit_group_title')}
      >
        <form className="ui-form" onSubmit={handleSaveGroupModal}>
          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-group-slug">
                {t('admin.reactions.group_slug_label')}
              </label>
              <input
                id="rx-group-slug"
                type="text"
                className="ui-form__control"
                value={groupModal.slug}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, slug: e.target.value }))}
                placeholder="emotions"
                maxLength={64}
                required
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-group-icon">
                {t('admin.reactions.group_icon_label')}
              </label>
              <input
                id="rx-group-icon"
                type="text"
                className="ui-form__control"
                value={groupModal.icon}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, icon: e.target.value }))}
                maxLength={16}
              />
            </div>
          </div>

          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-group-name-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-group-name-en"
                type="text"
                className="ui-form__control"
                value={groupModal.nameEn}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, nameEn: e.target.value }))}
                required
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-group-name-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-group-name-ru"
                type="text"
                className="ui-form__control"
                value={groupModal.nameRu}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, nameRu: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setGroupModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>
              {t('common.save')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Add Unicode Emoji Modal */}
      <ForumModal
        show={emojiModal.show}
        onHide={() => setEmojiModal((prev) => ({ ...prev, show: false }))}
        title={t('admin.reactions.add_emoji_btn')}
      >
        <form className="ui-form" onSubmit={handleCreateEmoji}>
          <div className="ui-form__group">
            <span className="ui-form__label">{t('admin.reactions.emoji_presets')}</span>
            <div className="reactions-admin-preset-grid">
              {PRESET_UNICODE_EMOJIS.map((preset) => (
                <TooltipTrigger content={preset[lang] || preset.en}><button
 key={preset.emoji}
 type="button"
 className={`reactions-admin-preset-btn${emojiModal.emoji === preset.emoji ? ' is-selected' : ''}`}
 onClick={() => setEmojiModal((prev) => ({
 ...prev,
 emoji: preset.emoji,
 nameEn: preset.en,
 nameRu: preset.ru,
 keywords: preset.keywords,
 }))}>
                  {preset.emoji}
                </button></TooltipTrigger>
              ))}
            </div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-emoji-char">
              {t('admin.reactions.emoji_char_label')}
            </label>
            <input
              id="rx-emoji-char"
              type="text"
              className="ui-form__control"
              value={emojiModal.emoji}
              onChange={(e) => setEmojiModal((prev) => ({ ...prev, emoji: e.target.value }))}
              maxLength={16}
              required
            />
          </div>

          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-emoji-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-emoji-en"
                type="text"
                className="ui-form__control"
                value={emojiModal.nameEn}
                onChange={(e) => setEmojiModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-emoji-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-emoji-ru"
                type="text"
                className="ui-form__control"
                value={emojiModal.nameRu}
                onChange={(e) => setEmojiModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-emoji-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-emoji-kw"
              type="text"
              className="ui-form__control"
              value={emojiModal.keywords}
              onChange={(e) => setEmojiModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setEmojiModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || !emojiModal.emoji.trim()}>
              {t('common.save')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Upload Custom Image Modal */}
      <ForumModal
        show={imageModal.show}
        onHide={() => setImageModal((prev) => ({ ...prev, show: false }))}
        title={t('admin.reactions.add_image_btn')}
      >
        <form className="ui-form" onSubmit={handleUploadImageSubmit}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-img-upload">
              {t('admin.reactions.image_file_label')}
            </label>
            <input
              id="rx-img-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="ui-form__control"
              onChange={handlePickImageFile}
              required
            />
            <span className="ui-form__hint">{t('admin.reactions.image_file_hint')}</span>
          </div>

          {imageModal.previewUrl && (
            <div className="smiles-admin-upload-preview">
              <img src={imageModal.previewUrl} alt="preview" />
            </div>
          )}

          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-img-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-img-en"
                type="text"
                className="ui-form__control"
                value={imageModal.nameEn}
                onChange={(e) => setImageModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-img-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-img-ru"
                type="text"
                className="ui-form__control"
                value={imageModal.nameRu}
                onChange={(e) => setImageModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-img-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-img-kw"
              type="text"
              className="ui-form__control"
              value={imageModal.keywords}
              onChange={(e) => setImageModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setImageModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || !imageModal.file}>
              {t('common.save')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Import Reaction Pack Modal */}
      <ForumModal
        show={packModal.show}
        onHide={() => {
          if (!busy) setPackModal((prev) => ({ ...prev, show: false }));
        }}
        title={t('admin.reactions.import_pack_title')}
      >
        <form className="ui-form" onSubmit={handleImportPackSubmit}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-pack-upload">
              {t('admin.reactions.pack_file_label')}
            </label>
            <input
              ref={packInputRef}
              id="rx-pack-upload"
              type="file"
              accept=".zip,application/zip"
              className="ui-form__control"
              onChange={handlePickPackFile}
              disabled={busy}
              required
            />
            <span className="ui-form__hint">{t('admin.reactions.pack_file_hint')}</span>
            <span className="ui-form__hint">{t('admin.reactions.pack_docs_hint')}</span>
          </div>

          <div className="ui-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary ui-btn--sm"
              onClick={handleDownloadExampleConfig}
              disabled={busy}
            >
              <Download size={15} aria-hidden="true" />
              <span>{t('admin.reactions.download_example_config')}</span>
            </button>
          </div>

          {packModal.report && (
            <div className="ui-pack-report">
              <h5 className="ui-subtitle">
                {t('admin.reactions.pack_report_title')}
              </h5>
              <div className="ui-pack-report__stats">
                {packModal.report.pack && (
                  <span>{t('admin.reactions.pack_report_name', { name: packModal.report.pack })}</span>
                )}
                <span>
                  {t('admin.reactions.pack_report_imported', {
                    count: packModal.report.imported?.length || 0,
                  })}
                </span>
                <span>
                  {packModal.report.groups_created?.length > 0
                    ? t('admin.reactions.pack_report_groups_created', {
                        count: packModal.report.groups_created.length,
                        slugs: packModal.report.groups_created.join(', '),
                      })
                    : t('admin.reactions.pack_report_groups_created_none')}
                </span>
                <span>
                  {t('admin.reactions.pack_report_skipped', {
                    count: packModal.report.skipped?.length || 0,
                  })}
                </span>
                <span>
                  {t('admin.reactions.pack_report_unreferenced', {
                    count: packModal.report.unreferenced?.length || 0,
                  })}
                </span>
              </div>

              {packModal.report.skipped?.length > 0 && (
                <ul className="ui-pack-report__list">
                  {packModal.report.skipped.map((entry, idx) => (
                    <li
                      key={`${entry.file || 'skip'}-${entry.key || idx}-${idx}`}
                      className="ui-pack-report__skip-item"
                    >
                      <span className="ui-pack-report__file">
                        {entry.file}{entry.key ? ` (${entry.key})` : ''}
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
              {busy ? t('admin.reactions.import_pack_running') : t('admin.reactions.import_pack_submit')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Add From Smile Pack Modal */}
      <ForumModal
        show={smileModal.show}
        onHide={() => setSmileModal((prev) => ({ ...prev, show: false }))}
        title={t('admin.reactions.add_from_smiles_btn')}
        size="lg"
      >
        <form className="ui-form" onSubmit={handleCreateSmileRef}>
          <div className="ui-form__group">
            <span className="ui-form__label">{t('admin.reactions.pick_smile_label')}</span>
            <div className="reactions-admin-smile-pick-grid">
              {smileModal.smileGroups.flatMap((grp) =>
                (grp.items || []).map((sm) => {
                  const isSel = smileModal.selectedSmile?.id === sm.id;
                  const cleanCode = (sm.code || '').replace(/^\[|\]$/g, '');
                  return (
                    <button
                      key={sm.id}
                      type="button"
                      className={`reactions-admin-smile-pick-btn${isSel ? ' is-selected' : ''}`}
                      onClick={() => setSmileModal((prev) => ({
                        ...prev,
                        selectedSmile: sm,
                        nameEn: cleanCode,
                        nameRu: cleanCode,
                        keywords: cleanCode.toLowerCase(),
                      }))}
                    >
                      <img src={resolveSmileUrl(sm.image_url)} alt={sm.code} loading="lazy" />
                      <span className="ui-truncate">{cleanCode}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-smile-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-smile-en"
                type="text"
                className="ui-form__control"
                value={smileModal.nameEn}
                onChange={(e) => setSmileModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-smile-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-smile-ru"
                type="text"
                className="ui-form__control"
                value={smileModal.nameRu}
                onChange={(e) => setSmileModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-smile-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-smile-kw"
              type="text"
              className="ui-form__control"
              value={smileModal.keywords}
              onChange={(e) => setSmileModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setSmileModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy || !smileModal.selectedSmile}>
              {t('common.save')}
            </button>
          </div>
        </form>
      </ForumModal>

      {/* Edit Reaction Item Modal */}
      <ForumModal
        show={editItemModal.show}
        onHide={() => setEditItemModal((prev) => ({ ...prev, show: false }))}
        title={t('admin.reactions.edit_item_title')}
      >
        <form className="ui-form" onSubmit={handleSaveEditItem}>
          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-edit-group">
              {t('admin.reactions.group_label')}
            </label>
            <CustomSelect
              id="rx-edit-group"
              value={editItemModal.groupId}
              onChange={(next) => setEditItemModal((prev) => ({ ...prev, groupId: next }))}
              ariaLabel={t('admin.reactions.group_label')}
              options={groups.map((g) => ({
                value: g.id,
                label: localizedLabel(g.name, lang) || g.slug,
              }))}
            />
          </div>

          {editItemModal.kind === 'unicode' ? (
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-edit-emoji">
                {t('admin.reactions.emoji_char_label')}
              </label>
              <input
                id="rx-edit-emoji"
                type="text"
                className="ui-form__control"
                value={editItemModal.emoji}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, emoji: e.target.value }))}
                maxLength={16}
                required
              />
            </div>
          ) : (
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-edit-img">
                {t('admin.reactions.replace_image_label')}
              </label>
              <input
                id="rx-edit-img"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="ui-form__control"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > MAX_REACTION_IMAGE_BYTES || !ALLOWED_EXT_RE.test(f.name)) {
                    showToast(t('admin.reactions.error_image_file'), 'danger');
                    return;
                  }
                  setEditItemModal((prev) => ({
                    ...prev,
                    replaceFile: f,
                    replacePreviewUrl: URL.createObjectURL(f),
                  }));
                }}
              />
            </div>
          )}

          <div className="reactions-admin-two-col">
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-edit-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-edit-en"
                type="text"
                className="ui-form__control"
                value={editItemModal.nameEn}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, nameEn: e.target.value }))}
                required
              />
            </div>
            <div className="ui-form__group">
              <label className="ui-form__label" htmlFor="rx-edit-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-edit-ru"
                type="text"
                className="ui-form__control"
                value={editItemModal.nameRu}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, nameRu: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="ui-form__group">
            <label className="ui-form__label" htmlFor="rx-edit-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-edit-kw"
              type="text"
              className="ui-form__control"
              value={editItemModal.keywords}
              onChange={(e) => setEditItemModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="ui-btn ui-btn--secondary"
              onClick={() => setEditItemModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="ui-btn ui-btn--primary" disabled={busy}>
              {t('common.save')}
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
