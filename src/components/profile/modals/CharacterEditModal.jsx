import React from 'react';
import { useI18n } from '../../../contexts/I18nProvider';
import { useAuth } from '../../../contexts/AuthProvider';
import { useDesign } from '../../../contexts/DesignProvider';
import ForumModal from '../../common/ForumModal';
import AvatarUploader from '../../common/AvatarUploader';
import { maskAvatarPath } from '../hooks/useProfileCharacters';

/**
 * CharacterEditModal — modal for creating or editing a character mask.
 * Uses ForumModal and isolated per-mask storage paths.
 */
const CharacterEditModal = ({
  show,
  onHide,
  uid,
  editingChar,
  formData,
  setFormData,
  charAvatarPreview,
  avatarSlot,
  onUploadAvatar,
  onAvatarChange,
  onSave,
}) => {
  const { t } = useI18n();
  const { settings } = useAuth();
  const { resolvedDesign } = useDesign();

  return (
    <ForumModal
      show={show}
      onHide={onHide}
      title={editingChar ? t('profile.edit_character') : t('profile.add_character')}
      footer={
        <div className="ui-actions">
          <button type="button" className="ui-btn ui-btn--outline-secondary" onClick={onHide}>
            {t('common.cancel')}
          </button>
          <button type="button" className="ui-btn ui-btn--primary" onClick={onSave}>
            {editingChar ? t('common.save') : t('profile.add_character')}
          </button>
        </div>
      }
    >
      <form className="ui-form" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
        <div className="ui-form__group">
          <label htmlFor="charName" className="ui-form__label">
            {t('profile.character_name')}
          </label>
          <input
            id="charName"
            type="text"
            className="ui-form__control"
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder="e.g. Aragorn"
          />
        </div>

        <div className="ui-form__group">
          <div className="profile-split">
            <label htmlFor="charStatus" className="ui-form__label">
              {t('profile.character_status')}
            </label>
            <span className="ui-muted">{(formData.status_line || '').length}/30</span>
          </div>
          <input
            id="charStatus"
            type="text"
            className="ui-form__control"
            value={formData.status_line}
            onChange={(e) => setFormData({ ...formData, status_line: e.target.value })}
            placeholder={t('profile.character_status_placeholder')}
            maxLength={30}
          />
        </div>

        <AvatarUploader
          label={<span className="ui-form__label">{t('profile.character_avatar')}</span>}
          value={charAvatarPreview || formData.avatar_url}
          name={formData.name}
          customPlaceholder={resolvedDesign?.placeholderNoAvatar}
          allowGifs={settings?.allowGifAvatars !== false}
          onUpload={(blob, filename) => onUploadAvatar(editingChar?.id, blob, filename)}
          onChange={onAvatarChange}
          storagePath={maskAvatarPath(uid, avatarSlot)}
          size={100}
        />

        <div className="ui-form__group">
          <label htmlFor="charSignature" className="ui-form__label">
            {t('profile.character_signature')}
          </label>
          <textarea
            id="charSignature"
            rows={3}
            className="ui-form__textarea"
            value={formData.signature}
            onChange={(e) => setFormData({ ...formData, signature: e.target.value })}
            placeholder={t('profile.character_signature_placeholder')}
          />
        </div>
      </form>
    </ForumModal>
  );
};

export default CharacterEditModal;
