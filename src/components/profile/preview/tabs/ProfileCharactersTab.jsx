import React from 'react';
import { User } from 'lucide-react';
import { useI18n } from '../../../../contexts/I18nProvider';
import { resolveAvatarUrl } from '../../../../api/avatars';
import ForumEmptyState from '../../../common/ForumEmptyState';

/**
 * ProfileCharactersTab — 100% read-only showcase of public character masks.
 */
const ProfileCharactersTab = ({ characters, isOwn }) => {
  const { t } = useI18n();

  return (
    <section className="ui-card profile-card profile-characters-card">
      <header className="ui-card__header profile-card__header">
        <h2 className="ui-card__title">
          {isOwn ? t('profile.characters') : t('profile.characters_other')}
        </h2>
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
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default ProfileCharactersTab;
