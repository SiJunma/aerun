import React, { useState } from 'react';
import { Smile, SmilePlus } from 'lucide-react';
import { useI18n } from '../../contexts/I18nProvider';
import { useToast } from '../../contexts/ToastProvider';
import { useReactions } from '../../contexts/ReactionsProvider';
import { createReactionItem, fetchAdminReactions } from '../../api/reactions';
import { resolveSmileUrl } from '../../api/smiles';
import ForumModal from '../common/ForumModal';
import SmilesTab from './SmilesTab';
import ReactionsManager from './ReactionsManager';
import './ReactionsManager.css';

export default function SmilesReactionsTab({
  canManageSmiles = true,
  canManageReactions = true,
}) {
  const { t, lang } = useI18n();
  const { showToast } = useToast();
  const { refreshReactionsCatalog } = useReactions() || {};

  const [subTab, setSubTab] = useState(() => (canManageReactions ? 'reactions' : 'smiles'));
  const [quickAdd, setQuickAdd] = useState({
    show: false,
    smile: null,
    groups: [],
    groupId: '',
    nameEn: '',
    nameRu: '',
    keywords: '',
    submitting: false,
  });

  const handleOpenAddSmileToReactions = async (smileItem) => {
    const cleanCode = (smileItem?.code || '').replace(/^\[|\]$/g, '');
    try {
      const data = await fetchAdminReactions();
      const groups = data.groups || [];
      const defaultGroup = groups.find((g) => g.slug === 'custom') || groups[0];
      setQuickAdd({
        show: true,
        smile: smileItem,
        groups,
        groupId: defaultGroup?.id || '',
        nameEn: cleanCode,
        nameRu: cleanCode,
        keywords: cleanCode.toLowerCase(),
        submitting: false,
      });
    } catch (err) {
      showToast(err?.message || t('admin.reactions.error_load'), 'danger');
    }
  };

  const handleQuickAddSubmit = async (e) => {
    e.preventDefault();
    if (!quickAdd.smile || !quickAdd.groupId) return;
    setQuickAdd((prev) => ({ ...prev, submitting: true }));
    try {
      await createReactionItem({
        group_id: quickAdd.groupId,
        kind: 'smile_ref',
        smile_item_id: quickAdd.smile.id,
        image_url: quickAdd.smile.image_url,
        label: {
          en: quickAdd.nameEn.trim() || 'Sticker',
          ru: quickAdd.nameRu.trim() || quickAdd.nameEn.trim() || 'Стикер',
        },
        keywords: quickAdd.keywords.trim(),
      });
      await refreshReactionsCatalog?.();
      setQuickAdd((prev) => ({ ...prev, show: false, submitting: false }));
      showToast(t('admin.reactions.toast_item_created'), 'success');
    } catch (err) {
      setQuickAdd((prev) => ({ ...prev, submitting: false }));
      showToast(err?.message || t('admin.reactions.error_save'), 'danger');
    }
  };

  return (
    <div className="admin-stack">
      {canManageSmiles && canManageReactions && (
        <div className="reactions-admin-subtabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'reactions'}
            className={`reactions-admin-subtab${subTab === 'reactions' ? ' is-active' : ''}`}
            onClick={() => setSubTab('reactions')}
          >
            <SmilePlus size={16} aria-hidden="true" />
            <span>{t('admin.reactions.subtab_reactions')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'smiles'}
            className={`reactions-admin-subtab${subTab === 'smiles' ? ' is-active' : ''}`}
            onClick={() => setSubTab('smiles')}
          >
            <Smile size={16} aria-hidden="true" />
            <span>{t('admin.reactions.subtab_smiles')}</span>
          </button>
        </div>
      )}

      {subTab === 'reactions' && canManageReactions && (
        <ReactionsManager canManageSmiles={canManageSmiles} />
      )}

      {subTab === 'smiles' && canManageSmiles && (
        <SmilesTab
          onAddSmileToReactions={canManageReactions ? handleOpenAddSmileToReactions : undefined}
        />
      )}

      <ForumModal
        show={quickAdd.show}
        onHide={() => setQuickAdd((prev) => ({ ...prev, show: false }))}
        title={t('admin.smiles.add_to_reactions')}
      >
        <form className="admin-form" onSubmit={handleQuickAddSubmit}>
          {quickAdd.smile && (
            <div className="admin-actions">
              <div className="smiles-admin-upload-preview">
                <img src={resolveSmileUrl(quickAdd.smile.image_url)} alt={quickAdd.smile.code} />
              </div>
              <span className="smiles-admin-item-code">{quickAdd.smile.code}</span>
            </div>
          )}

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="quick-rx-group">
              {t('admin.reactions.group_label')}
            </label>
            <select
              id="quick-rx-group"
              className="admin-form__select"
              value={quickAdd.groupId}
              onChange={(e) => setQuickAdd((prev) => ({ ...prev, groupId: e.target.value }))}
              required
            >
              {quickAdd.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name?.[lang] || g.name?.en || g.name?.ru || g.slug}
                </option>
              ))}
            </select>
          </div>

          <div className="reactions-admin-two-col">
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="quick-rx-en">
                {t('admin.reactions.label_en')}
              </label>
              <input
                id="quick-rx-en"
                type="text"
                className="admin-form__control"
                value={quickAdd.nameEn}
                onChange={(e) => setQuickAdd((prev) => ({ ...prev, nameEn: e.target.value }))}
              />
            </div>
            <div className="admin-form__group">
              <label className="admin-form__label" htmlFor="quick-rx-ru">
                {t('admin.reactions.label_ru')}
              </label>
              <input
                id="quick-rx-ru"
                type="text"
                className="admin-form__control"
                value={quickAdd.nameRu}
                onChange={(e) => setQuickAdd((prev) => ({ ...prev, nameRu: e.target.value }))}
              />
            </div>
          </div>

          <div className="admin-form__group">
            <label className="admin-form__label" htmlFor="quick-rx-kw">
              {t('admin.reactions.keywords_label')}
            </label>
            <input
              id="quick-rx-kw"
              type="text"
              className="admin-form__control"
              value={quickAdd.keywords}
              onChange={(e) => setQuickAdd((prev) => ({ ...prev, keywords: e.target.value }))}
            />
          </div>

          <div className="smiles-admin-modal-actions">
            <button
              type="button"
              className="admin-btn admin-btn--secondary"
              onClick={() => setQuickAdd((prev) => ({ ...prev, show: false }))}
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
              disabled={quickAdd.submitting || !quickAdd.groupId}
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ForumModal>
    </div>
  );
}
