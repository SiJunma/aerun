import React from 'react';
import { User, Plus, Pencil, Trash2 } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { useAuth } from '../../../../contexts/AuthProvider';
import { resolveAvatarUrl } from '../../../../api/avatars';
import ForumEmptyState from '../../../common/ForumEmptyState';

/**
 * ProfileCharactersManager — full character/mask management card inside
 * the Edit Dashboard (create, edit, delete, quota counter).
 */
const ProfileCharactersManager = ({
  isOwn,
  viewedProfile,
  charactersState,
}) => {
  const { t } = useI18n();
  const { profile, hasPermission, PERMISSIONS } = useAuth();
  const { characters, handleOpenModal, handleDeleteCharacter } = charactersState;

  const effectiveLimit = viewedProfile?.character_limit ?? (isOwn ? profile?.character_limit : undefined);
  const canCreate = isOwn
    ? hasPermission(PERMISSIONS.CREATE_SELF_MASK)
    : hasPermission(PERMISSIONS.CREATE_OTHERS_MASK);
  const canEdit = isOwn
    ? hasPermission(PERMISSIONS.CREATE_SELF_MASK)
    : hasPermission(PERMISSIONS.EDIT_OTHERS_MASK);
  const canDelete = isOwn
    ? hasPermission(PERMISSIONS.DELETE_SELF_MASK)
    : hasPermission(PERMISSIONS.DELETE_OTHERS_MASK);

  return (
    <section className="ui-card profile-card">
      <header className="ui-card__header profile-card__header">
        <div className="profile-header-title-group">
          <h2 className="ui-card__title">
            {isOwn ? t('profile.characters') : t('profile.characters_other')}
          </h2>
          {typeof effectiveLimit === 'number' && (
            <span className="ui-muted">
              {characters.length} / {effectiveLimit}
            </span>
          )}
        </div>
        {canCreate && (
          <button
            type="button"
            className="ui-btn ui-btn--primary ui-btn--sm"
            onClick={() => handleOpenModal()}
          >
            <Plus size={15} />
            <span>{t('profile.add_character')}</span>
          </button>
        )}
      </header>
      <div className="ui-card__body">
        {characters.length === 0 ? (
          <ForumEmptyState
            icon={User}
            title={
              isOwn
                ? t('profile.no_characters', 'У вас пока нет масок')
                : t('profile.no_characters_other', 'У этого пользователя нет масок')
            }
          />
        ) : (
          <div className="profile-grid-2">
            {characters.map((char) => (
              <article key={char.id} className="profile-char-card" data-character-id={char.id}>
                <div className="profile-char-card__main">
                  <img
                    src={
                      resolveAvatarUrl(char.avatar_url)
                      || `https://ui-avatars.com/api/?name=${encodeURIComponent(char.name)}&background=random`
                    }
                    alt={char.name}
                    className="profile-char-card__avatar"
                    onError={(e) => {
                      e.target.onerror = null;
                      e.target.src = 'https://ui-avatars.com/api/?name=?&background=666&color=fff';
                    }}
                  />
                  <div className="profile-char-card__meta">
                    <h3 className="profile-char-card__name">{char.name}</h3>
                    <p className={`profile-char-card__status ${!char.status_line ? 'is-empty' : ''}`}>
                      {char.status_line || t('profile.no_status')}
                    </p>
                  </div>
                </div>
                {(canEdit || canDelete) && (
                  <div className="profile-char-card__actions">
                    {canEdit && (
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--sm"
                        onClick={() => handleOpenModal(char)}
                      >
                        <Pencil size={14} />
                        <span>{t('profile.edit_character')}</span>
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        className="ui-btn ui-btn--ghost ui-btn--danger ui-btn--sm"
                        onClick={() => handleDeleteCharacter(char.id)}
                      >
                        <Trash2 size={14} />
                        <span>{t('profile.delete_character')}</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default ProfileCharactersManager;
