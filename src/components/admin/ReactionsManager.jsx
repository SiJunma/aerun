import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  ImagePlus,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Smile,
  Sparkles,
  Trash2,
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
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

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
      setSelectedGroupId((prev) => {
        if (prev && data.groups.some((g) => g.id === prev)) return prev;
        return data.groups[0]?.id || '';
      });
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

  const handleSaveGroupModal = async (e) => {
    e.preventDefault();
    const slug = groupModal.slug.trim().toLowerCase();
    const name = { en: groupModal.nameEn.trim(), ru: groupModal.nameRu.trim() };
    if (!slug || (!name.en && !name.ru)) {
      showToast(t('admin.reactions.error_group_fields'), 'danger');
      return;
    }
    setBusy(true);
    try {
      if (groupModal.mode === 'create') {
        const created = await createReactionGroup({
          slug,
          name,
          icon: groupModal.icon.trim() || '✨',
        });
        if (created?.id) setSelectedGroupId(created.id);
        showToast(t('admin.reactions.toast_group_created'), 'success');
      } else {
        await updateReactionGroup(groupModal.id, {
          slug,
          name,
          icon: groupModal.icon.trim() || '✨',
        });
        showToast(t('admin.reactions.toast_group_updated'), 'success');
      }
      setGroupModal((prev) => ({ ...prev, show: false }));
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleGroupEnabled = async (grp) => {
    setBusy(true);
    try {
      await updateReactionGroup(grp.id, { enabled: !grp.enabled });
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveGroup = async (idx, dir) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= groups.length) return;
    const reordered = [...groups];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);
    setBusy(true);
    try {
      await reorderReactionGroups(reordered.map((g) => g.id));
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteGroup = (grp) => {
    const count = grp.items?.length || 0;
    const grpTitle = localizedLabel(grp.name, lang) || grp.slug;
    setConfirmState({
      show: true,
      title: t('admin.reactions.delete_group_title'),
      message: t('admin.reactions.delete_group_confirm', { name: grpTitle, count }),
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, show: false }));
        setBusy(true);
        try {
          await deleteReactionGroup(grp.id);
          showToast(t('admin.reactions.toast_group_deleted'), 'success');
          await syncAfterMutation();
        } catch (err) {
          showToast(err?.message || t('admin.reactions.error_save'), 'danger');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  const handleCreateEmoji = async (e) => {
    e.preventDefault();
    if (!selectedGroup) return;
    const emoji = emojiModal.emoji.trim();
    if (!emoji) return;
    setBusy(true);
    try {
      await createReactionItem({
        group_id: selectedGroup.id,
        kind: 'unicode',
        emoji,
        label: {
          en: emojiModal.nameEn.trim() || emoji,
          ru: emojiModal.nameRu.trim() || emojiModal.nameEn.trim() || emoji,
        },
        keywords: emojiModal.keywords.trim(),
      });
      setEmojiModal((prev) => ({ ...prev, show: false }));
      showToast(t('admin.reactions.toast_item_created'), 'success');
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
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

  const handleUploadImageSubmit = async (e) => {
    e.preventDefault();
    if (!selectedGroup || !imageModal.file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', imageModal.file);
      fd.append('group_id', selectedGroup.id);
      fd.append('label_en', imageModal.nameEn.trim() || 'Custom');
      fd.append('label_ru', imageModal.nameRu.trim() || imageModal.nameEn.trim() || 'Кастомная');
      fd.append('keywords', imageModal.keywords.trim());
      await uploadReactionImage(fd);
      setImageModal({ show: false, file: null, previewUrl: '', nameEn: '', nameRu: '', keywords: '' });
      showToast(t('admin.reactions.toast_item_created'), 'success');
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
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

  const handleCreateSmileRef = async (e) => {
    e.preventDefault();
    if (!selectedGroup || !smileModal.selectedSmile) return;
    const sm = smileModal.selectedSmile;
    const cleanCode = (sm.code || '').replace(/^\[|\]$/g, '');
    setBusy(true);
    try {
      await createReactionItem({
        group_id: selectedGroup.id,
        kind: 'smile_ref',
        smile_item_id: sm.id,
        image_url: sm.image_url,
        label: {
          en: smileModal.nameEn.trim() || cleanCode,
          ru: smileModal.nameRu.trim() || smileModal.nameEn.trim() || cleanCode,
        },
        keywords: smileModal.keywords.trim() || cleanCode.toLowerCase(),
      });
      setSmileModal((prev) => ({ ...prev, show: false }));
      showToast(t('admin.reactions.toast_item_created'), 'success');
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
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

  const handleSaveEditItem = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editItemModal.replaceFile) {
        const fd = new FormData();
        fd.append('image', editItemModal.replaceFile);
        fd.append('label', JSON.stringify({
          en: editItemModal.nameEn.trim(),
          ru: editItemModal.nameRu.trim(),
        }));
        fd.append('keywords', editItemModal.keywords.trim());
        await updateReactionItem(editItemModal.id, fd);
      } else {
        await updateReactionItem(editItemModal.id, {
          group_id: editItemModal.groupId,
          emoji: editItemModal.kind === 'unicode' ? editItemModal.emoji.trim() : undefined,
          label: {
            en: editItemModal.nameEn.trim(),
            ru: editItemModal.nameRu.trim(),
          },
          keywords: editItemModal.keywords.trim(),
        });
      }
      setEditItemModal((prev) => ({ ...prev, show: false }));
      showToast(t('admin.reactions.toast_item_updated'), 'success');
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleItemEnabled = async (item) => {
    setBusy(true);
    try {
      await updateReactionItem(item.id, { enabled: !item.enabled });
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleMoveItem = async (idx, dir) => {
    if (!selectedGroup) return;
    const list = selectedGroup.items || [];
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const reordered = [...list];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);
    setBusy(true);
    try {
      await reorderReactionItems(selectedGroup.id, reordered.map((it) => it.id));
      await syncAfterMutation();
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteItem = (item) => {
    const label = localizedLabel(item.label, lang) || item.key;
    setConfirmState({
      show: true,
      title: t('admin.reactions.delete_item_title'),
      message: t('admin.reactions.delete_item_confirm', {
        label,
        count: item.usage_count || 0,
      }),
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, show: false }));
        setBusy(true);
        try {
          await deleteReactionItem(item.id);
          showToast(t('admin.reactions.toast_item_deleted'), 'success');
          await syncAfterMutation();
        } catch (err) {
          showToast(err?.message || t('admin.reactions.error_save'), 'danger');
        } finally {
          setBusy(false);
        }
      },
    });
  };

  if (loading && groups.length === 0) {
    return (
      <div className="admin-card">
        <div className="admin-card__body admin-actions">
          <ForumSpinner size="sm" />
          <span className="admin-muted">{t('common.loading')}</span>
        </div>
      </div>
    );
  }

  if (error && groups.length === 0) {
    return (
      <div className="admin-card">
        <div className="admin-card__body admin-stack admin-stack--xs">
          <div className="admin-notice admin-notice--danger">{error}</div>
          <div className="admin-actions">
            <button type="button" className="admin-btn admin-btn--secondary" onClick={loadAll}>
              <RefreshCw size={15} aria-hidden="true" />
              <span>{t('post_voters.retry')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-stack smiles-admin-tab">
      <div className="admin-actions smiles-admin-header">
        <h3 className="admin-title">{t('admin.reactions.title')}</h3>
        <button
          type="button"
          className="admin-btn admin-btn--primary"
          onClick={openCreateGroup}
          disabled={busy}
        >
          <Plus size={16} aria-hidden="true" />
          <span>{t('admin.reactions.create_group_btn')}</span>
        </button>
      </div>

      <div className="smiles-admin-layout">
        <section className="admin-card">
          <div className="admin-card__header">
            <h4 className="admin-subtitle">{t('admin.reactions.groups_title')}</h4>
          </div>
          <div className="admin-card__body">
            <div className="smiles-admin-groups">
              {groups.map((grp, idx) => {
                const isSelected = selectedGroup?.id === grp.id;
                const grpTitle = localizedLabel(grp.name, lang) || grp.slug;
                return (
                  <div
                    key={grp.id}
                    className={`smiles-admin-group-row${isSelected ? ' is-selected' : ''}${!grp.enabled ? ' is-disabled' : ''}`}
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
                        <span className="admin-muted">
                          {grp.slug} · {grp.items?.length || 0}
                        </span>
                      </button>
                    </div>

                    <div className="admin-actions smiles-admin-group-controls">
                      <label className="admin-switch">
                        <input
                          type="checkbox"
                          className="admin-switch__input"
                          checked={Boolean(grp.enabled)}
                          onChange={() => handleToggleGroupEnabled(grp)}
                          disabled={busy}
                          aria-label={t('admin.reactions.enabled_label')}
                        />
                      </label>
                      <div className="admin-actions">
                        <button
                          type="button"
                          className="admin-btn admin-btn--ghost admin-btn--icon"
                          disabled={busy || idx === 0}
                          onClick={() => handleMoveGroup(idx, -1)}
                          title={t('admin.reactions.move_up')}
                          aria-label={t('admin.reactions.move_up')}
                        >
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--ghost admin-btn--icon"
                          disabled={busy || idx === groups.length - 1}
                          onClick={() => handleMoveGroup(idx, 1)}
                          title={t('admin.reactions.move_down')}
                          aria-label={t('admin.reactions.move_down')}
                        >
                          <ArrowDown size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--secondary admin-btn--icon"
                          disabled={busy}
                          onClick={() => openEditGroup(grp)}
                          title={t('common.edit')}
                          aria-label={t('common.edit')}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className="admin-btn admin-btn--danger admin-btn--icon"
                          disabled={busy}
                          onClick={() => handleDeleteGroup(grp)}
                          title={t('common.delete')}
                          aria-label={t('common.delete')}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {selectedGroup && (
          <section className="admin-card">
            <div className="admin-card__header">
              <div className="admin-actions smiles-admin-header">
                <h4 className="admin-subtitle">
                  {selectedGroup.icon || '✨'} {localizedLabel(selectedGroup.name, lang) || selectedGroup.slug} ({selectedGroup.items?.length || 0})
                </h4>
                <div className="admin-actions">
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary admin-btn--sm"
                    onClick={() => setEmojiModal((prev) => ({ ...prev, show: true }))}
                    disabled={busy}
                  >
                    <Smile size={15} aria-hidden="true" />
                    <span>{t('admin.reactions.add_emoji_btn')}</span>
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary admin-btn--sm"
                    onClick={() => setImageModal({ show: true, file: null, previewUrl: '', nameEn: '', nameRu: '', keywords: '' })}
                    disabled={busy}
                  >
                    <ImagePlus size={15} aria-hidden="true" />
                    <span>{t('admin.reactions.add_image_btn')}</span>
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary admin-btn--sm"
                    onClick={openPackModal}
                    disabled={busy}
                  >
                    <PackagePlus size={15} aria-hidden="true" />
                    <span>{t('admin.reactions.import_pack_btn')}</span>
                  </button>
                  <button
                    type="button"
                    className="admin-btn admin-btn--secondary admin-btn--sm"
                    onClick={openSmilePackModal}
                    disabled={busy}
                  >
                    <Sparkles size={15} aria-hidden="true" />
                    <span>{t('admin.reactions.add_from_smiles_btn')}</span>
                  </button>
                </div>
              </div>
            </div>

            <div className="admin-card__body">
              {!selectedGroup.items || selectedGroup.items.length === 0 ? (
                <p className="admin-muted">{t('admin.reactions.empty_items')}</p>
              ) : (
                <>
                  <div className="smiles-admin-grid">
                    {selectedGroup.items.slice(0, visibleAdminItemsCount).map((item, idx) => {
                      const label = localizedLabel(item.label, lang) || item.key;
                      const imgUrl = resolveReactionUrl(item.image_url);
                      return (
                        <article
                          key={item.id}
                          className={`smiles-admin-item-card${!item.enabled ? ' is-disabled' : ''}`}
                        >
                          <div className="smiles-admin-item-thumb">
                            {imgUrl ? (
                              <img src={imgUrl} alt={label} loading="lazy" decoding="async" />
                            ) : (
                              <span className="reactions-admin-emoji-thumb">{item.emoji || item.key}</span>
                            )}
                          </div>
                          <div className="reactions-admin-item-meta">
                            <span className="reactions-admin-item-label" title={label}>{label}</span>
                            <span className="smiles-admin-item-code" title={item.key}>{item.key}</span>
                            <span className="admin-muted">
                              {t('admin.reactions.usage_count', { count: item.usage_count || 0 })}
                            </span>
                          </div>
                          <div className="smiles-admin-item-footer">
                            <label className="admin-switch">
                              <input
                                type="checkbox"
                                className="admin-switch__input"
                                checked={Boolean(item.enabled)}
                                onChange={() => handleToggleItemEnabled(item)}
                                disabled={busy}
                                aria-label={t('admin.reactions.enabled_label')}
                              />
                            </label>
                            <div className="admin-actions">
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--icon"
                                disabled={busy || idx === 0}
                                onClick={() => handleMoveItem(idx, -1)}
                                title={t('admin.reactions.move_up')}
                                aria-label={t('admin.reactions.move_up')}
                              >
                                <ArrowUp size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--ghost admin-btn--icon"
                                disabled={busy || idx === selectedGroup.items.length - 1}
                                onClick={() => handleMoveItem(idx, 1)}
                                title={t('admin.reactions.move_down')}
                                aria-label={t('admin.reactions.move_down')}
                              >
                                <ArrowDown size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--secondary admin-btn--icon"
                                disabled={busy}
                                onClick={() => openEditItem(item)}
                                title={t('common.edit')}
                                aria-label={t('common.edit')}
                              >
                                <Pencil size={14} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="admin-btn admin-btn--danger admin-btn--icon"
                                disabled={busy}
                                onClick={() => handleDeleteItem(item)}
                                title={t('common.delete')}
                                aria-label={t('common.delete')}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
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
                        className="admin-btn admin-btn--secondary"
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
        )}
      </div>

      {/* Group Create/Edit Modal */}
      <ForumModal
        show={groupModal.show}
        onHide={() => setGroupModal((prev) => ({ ...prev, show: false }))}
        title={groupModal.mode === 'create' ? t('admin.reactions.create_group_btn') : t('admin.reactions.edit_group_title')}
      >
        <form className="admin-form" onSubmit={handleSaveGroupModal}>
          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-group-slug">
                {t('admin.reactions.group_slug_label')}
              </label>
              <input
                id="rx-group-slug"
                type="text"
                className="admin-form__control"
                value={groupModal.slug}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, slug: e.target.value }))}
                placeholder="emotions"
                maxLength={64}
                required
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-group-icon">
                {t('admin.reactions.group_icon_label')}
              </label>
              <input
                id="rx-group-icon"
                type="text"
                className="admin-form__control"
                value={groupModal.icon}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, icon: e.target.value }))}
                maxLength={16}
              />
            </div>
          </div>

          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-group-name-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-group-name-en"
                type="text"
                className="admin-form__control"
                value={groupModal.nameEn}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, nameEn: e.target.value }))}
                required
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-group-name-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-group-name-ru"
                type="text"
                className="admin-form__control"
                value={groupModal.nameRu}
                onChange={(e) => setGroupModal((prev) => ({ ...prev, nameRu: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setGroupModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={busy}>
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
        <form className="admin-form" onSubmit={handleCreateEmoji}>
          <div className="admin-form__group">
            <span className="admin-form__label">{t('admin.reactions.emoji_presets')}</span>
            <div className="reactions-admin-preset-grid">
              {PRESET_UNICODE_EMOJIS.map((preset) => (
                <button
                  key={preset.emoji}
                  type="button"
                  className={`reactions-admin-preset-btn${emojiModal.emoji === preset.emoji ? ' is-selected' : ''}`}
                  onClick={() => setEmojiModal((prev) => ({
                    ...prev,
                    emoji: preset.emoji,
                    nameEn: preset.en,
                    nameRu: preset.ru,
                    keywords: preset.keywords,
                  }))}
                  title={preset[lang] || preset.en}
                >
                  {preset.emoji}
                </button>
              ))}
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-emoji-char">
              {t('admin.reactions.emoji_char_label')}
            </label>
            <input
              id="rx-emoji-char"
              type="text"
              className="admin-form__control"
              value={emojiModal.emoji}
              onChange={(e) => setEmojiModal((prev) => ({ ...prev, emoji: e.target.value }))}
              maxLength={16}
              required
            />
          </div>

          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-emoji-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-emoji-en"
                type="text"
                className="admin-form__control"
                value={emojiModal.nameEn}
                onChange={(e) => setEmojiModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-emoji-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-emoji-ru"
                type="text"
                className="admin-form__control"
                value={emojiModal.nameRu}
                onChange={(e) => setEmojiModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-emoji-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-emoji-kw"
              type="text"
              className="admin-form__control"
              value={emojiModal.keywords}
              onChange={(e) => setEmojiModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setEmojiModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={busy || !emojiModal.emoji.trim()}>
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
        <form className="admin-form" onSubmit={handleUploadImageSubmit}>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-img-upload">
              {t('admin.reactions.image_file_label')}
            </label>
            <input
              id="rx-img-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="admin-form__control"
              onChange={handlePickImageFile}
              required
            />
            <span className="admin-form__hint">{t('admin.reactions.image_file_hint')}</span>
          </div>

          {imageModal.previewUrl && (
            <div className="smiles-admin-upload-preview">
              <img src={imageModal.previewUrl} alt="preview" />
            </div>
          )}

          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-img-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-img-en"
                type="text"
                className="admin-form__control"
                value={imageModal.nameEn}
                onChange={(e) => setImageModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-img-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-img-ru"
                type="text"
                className="admin-form__control"
                value={imageModal.nameRu}
                onChange={(e) => setImageModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-img-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-img-kw"
              type="text"
              className="admin-form__control"
              value={imageModal.keywords}
              onChange={(e) => setImageModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setImageModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={busy || !imageModal.file}>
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
        <form className="admin-form" onSubmit={handleImportPackSubmit}>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-pack-upload">
              {t('admin.reactions.pack_file_label')}
            </label>
            <input
              ref={packInputRef}
              id="rx-pack-upload"
              type="file"
              accept=".zip,application/zip"
              className="admin-form__control"
              onChange={handlePickPackFile}
              disabled={busy}
              required
            />
            <span className="admin-form__hint">{t('admin.reactions.pack_file_hint')}</span>
            <span className="admin-form__hint">{t('admin.reactions.pack_docs_hint')}</span>
          </div>

          <div className="admin-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary admin-btn--sm"
              onClick={handleDownloadExampleConfig}
              disabled={busy}
            >
              <Download size={15} aria-hidden="true" />
              <span>{t('admin.reactions.download_example_config')}</span>
            </button>
          </div>

          {packModal.report && (
            <div className="reactions-admin-pack-report">
              <h5 className="admin-subtitle">
                {t('admin.reactions.pack_report_title')}
              </h5>
              <div className="reactions-admin-pack-report__stats">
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
                <ul className="reactions-admin-pack-report__list">
                  {packModal.report.skipped.map((entry, idx) => (
                    <li
                      key={`${entry.file || 'skip'}-${entry.key || idx}-${idx}`}
                      className="reactions-admin-pack-report__skip-item"
                    >
                      <span className="reactions-admin-pack-report__file">
                        {entry.file}{entry.key ? ` (${entry.key})` : ''}
                      </span>
                      <span className="admin-muted">{entry.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              disabled={busy}
              onClick={() => setPackModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.close')}
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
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
        <form className="admin-form" onSubmit={handleCreateSmileRef}>
          <div className="admin-form__group">
            <span className="admin-form__label">{t('admin.reactions.pick_smile_label')}</span>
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
                      <span className="admin-truncate">{cleanCode}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-smile-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-smile-en"
                type="text"
                className="admin-form__control"
                value={smileModal.nameEn}
                onChange={(e) => setSmileModal((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-smile-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-smile-ru"
                type="text"
                className="admin-form__control"
                value={smileModal.nameRu}
                onChange={(e) => setSmileModal((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-smile-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-smile-kw"
              type="text"
              className="admin-form__control"
              value={smileModal.keywords}
              onChange={(e) => setSmileModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setSmileModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={busy || !smileModal.selectedSmile}>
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
        <form className="admin-form" onSubmit={handleSaveEditItem}>
          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-edit-group">
              {t('admin.reactions.group_label')}
            </label>
            <select
              id="rx-edit-group"
              className="admin-form__select"
              value={editItemModal.groupId}
              onChange={(e) => setEditItemModal((prev) => ({ ...prev, groupId: e.target.value }))}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {localizedLabel(g.name, lang) || g.slug}
                </option>
              ))}
            </select>
          </div>

          {editItemModal.kind === 'unicode' ? (
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-edit-emoji">
                {t('admin.reactions.emoji_char_label')}
              </label>
              <input
                id="rx-edit-emoji"
                type="text"
                className="admin-form__control"
                value={editItemModal.emoji}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, emoji: e.target.value }))}
                maxLength={16}
                required
              />
            </div>
          ) : (
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-edit-img">
                {t('admin.reactions.replace_image_label')}
              </label>
              <input
                id="rx-edit-img"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="admin-form__control"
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
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-edit-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="rx-edit-en"
                type="text"
                className="admin-form__control"
                value={editItemModal.nameEn}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, nameEn: e.target.value }))}
                required
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="rx-edit-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="rx-edit-ru"
                type="text"
                className="admin-form__control"
                value={editItemModal.nameRu}
                onChange={(e) => setEditItemModal((prev) => ({ ...prev, nameRu: e.target.value }))}
                required
              />
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="rx-edit-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="rx-edit-kw"
              type="text"
              className="admin-form__control"
              value={editItemModal.keywords}
              onChange={(e) => setEditItemModal((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setEditItemModal((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="admin-btn admin-btn--primary" disabled={busy}>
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
