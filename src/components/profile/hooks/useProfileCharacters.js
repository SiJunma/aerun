import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../../contexts/AuthProvider';
import { useI18n } from '../../../contexts/I18nProvider';
import { useToast } from '../../../contexts/ToastProvider';
import {
  subscribeToCharacters,
  addCharacter,
  updateCharacter,
  deleteCharacter,
  uploadCharacterAvatar,
} from '../../../api/character';

/**
 * Mints a throwaway Storage slot for a mask that has not been saved yet.
 */
export const newAvatarSlot = () =>
  `draft_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

/**
 * Storage object that holds one mask's avatar, isolated per owner and slot.
 */
export const maskAvatarPath = (ownerUid, slot) =>
  `users/${ownerUid}/characters/${slot}_avatar`;

/**
 * useProfileCharacters — subscribes to an account's masks/characters and owns
 * the character create/edit/delete flow with isolated avatar slots.
 */
export const useProfileCharacters = ({ uid, isOwn, onRequestConfirm }) => {
  const { t } = useI18n();
  const { recordActivity, scheduleForumStateRefresh } = useAuth();
  const { showToast } = useToast();

  const [characters, setCharacters] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editingChar, setEditingChar] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    status_line: '',
    avatar_url: '',
    signature: '',
  });
  const [avatarSlot, setAvatarSlot] = useState(() => newAvatarSlot());
  const [pendingCharAvatar, setPendingCharAvatar] = useState(null);
  const [charAvatarPreview, setCharAvatarPreview] = useState('');

  useEffect(() => {
    const unsubscribe = subscribeToCharacters(uid, setCharacters);
    return () => {
      unsubscribe();
    };
  }, [uid]);

  const clearPreview = useCallback(() => {
    setCharAvatarPreview((prev) => {
      if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return '';
    });
  }, []);

  const handleOpenModal = useCallback((char = null) => {
    clearPreview();
    setPendingCharAvatar(null);
    if (char) {
      setEditingChar(char);
      setAvatarSlot(char.id);
      setFormData({
        name: char.name,
        status_line: char.status_line || '',
        avatar_url: char.avatar_url,
        signature: char.signature || '',
      });
    } else {
      setEditingChar(null);
      setAvatarSlot(newAvatarSlot());
      setFormData({
        name: '',
        status_line: '',
        avatar_url: '',
        signature: '',
      });
    }
    setShowModal(true);
  }, [clearPreview]);

  const handleCloseModal = useCallback(() => {
    setShowModal(false);
    setPendingCharAvatar(null);
    clearPreview();
  }, [clearPreview]);

  const handleCharacterAvatarUpload = useCallback(async (charId, blob, filename) => {
    try {
      if (!charId) {
        setPendingCharAvatar({ blob, filename });
        return URL.createObjectURL(blob);
      }
      const url = await uploadCharacterAvatar(charId, blob, uid);
      setPendingCharAvatar(null);
      return url;
    } catch (err) {
      console.error('[characterAvatar]', err);
      showToast(t('profile.avatar_upload_error'), 'danger');
      throw err;
    }
  }, [uid, showToast, t]);

  const handleCharacterAvatarChange = useCallback((url) => {
    if (editingChar?.id) {
      setFormData((prev) => ({ ...prev, avatar_url: url }));
    } else {
      setCharAvatarPreview((prev) => {
        if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
        return url;
      });
    }
  }, [editingChar?.id]);

  const handleSaveCharacter = useCallback(async () => {
    if (!formData.name) return;
    recordActivity();
    setShowModal(false);
    try {
      let savedId = editingChar?.id;
      if (editingChar) {
        await updateCharacter(uid, editingChar.id, formData);
      } else {
        savedId = await addCharacter(uid, formData, { asStaff: !isOwn });
      }
      if (pendingCharAvatar) {
        const { blob, filename } = pendingCharAvatar;
        setPendingCharAvatar(null);
        await uploadCharacterAvatar(
          savedId,
          filename ? new File([blob], filename, { type: blob.type }) : blob,
          uid
        );
      }
      clearPreview();
      scheduleForumStateRefresh();
    } catch (err) {
      console.error(err);
      const limit = err?.data?.character_limit;
      if (typeof limit === 'number') {
        const key = err?.data?.limit_subject === 'owner'
          ? 'profile.character_limit_reached_owner'
          : 'profile.character_limit_reached';
        showToast(t(key, { limit }), 'danger');
      } else {
        showToast(t('profile.character_save_error'), 'danger');
      }
    }
  }, [
    formData,
    recordActivity,
    editingChar,
    uid,
    isOwn,
    pendingCharAvatar,
    clearPreview,
    scheduleForumStateRefresh,
    showToast,
    t,
  ]);

  const handleDeleteCharacter = useCallback((id) => {
    const char = characters.find((c) => c.id === id);
    const performDelete = async () => {
      try {
        await deleteCharacter(uid, id);
        scheduleForumStateRefresh();
      } catch (err) {
        console.error(err);
      }
    };
    if (onRequestConfirm) {
      onRequestConfirm({
        title: t('profile.delete_character'),
        message: `${t('profile.delete_character_confirm', { name: char?.name || '?' })} ${t('profile.delete_character_irreversible')}`,
        onConfirm: performDelete,
      });
    } else {
      performDelete();
    }
  }, [characters, uid, scheduleForumStateRefresh, t, onRequestConfirm]);

  return {
    characters,
    showModal,
    editingChar,
    formData,
    setFormData,
    avatarSlot,
    charAvatarPreview,
    storagePath: maskAvatarPath(uid, avatarSlot),
    handleOpenModal,
    handleCloseModal,
    handleCharacterAvatarUpload,
    handleCharacterAvatarChange,
    handleSaveCharacter,
    handleDeleteCharacter,
  };
};
