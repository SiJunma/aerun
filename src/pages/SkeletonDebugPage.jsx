import React, { useState, useEffect } from 'react';
import { useAuth } from '../contexts/AuthProvider';
import TopicPostCard from '../components/topic/TopicPostCard';
import TopicRow from '../components/common/TopicRow';
import MembersRowSkeleton from '../components/common/MembersRowSkeleton';
import CategoryHeaderSkeleton from '../components/common/CategoryHeaderSkeleton';
import ProfileSkeleton from '../components/profile/ProfileSkeleton';

/**
 * /_debug/skeletons — дебаг-страница скелетонов (только root-админ / dev).
 *
 * Рендерит все скелетоны через живые компоненты в режиме `skeleton`, без
 * запросов к API (данные не подгружаются). Контролы на лету: количество
 * постов/строк, число строк текста в посте, тема. Роут не в навигации и
 * не индексируется.
 *
 * Пресетов viewport здесь НЕТ — специально: медиазапросы считаются от
 * реального окна браузера, а не от ширины дива, поэтому фиксированная
 * ширина + scale показывали десктопную раскладку под видом мобильной
 * (а 1280px вообще не влезали в контейнер). Скелетоны идут во всю ширину
 * страницы: мобильную версию смотрят ресайзом окна или device-режимом
 * DevTools. Секции, у которых в живом приложении узкая колонка
 * (шапка профиля — сайдбар, About — контентная колонка), ограничены
 * той же шириной, что и в живом приложении.
 */
const THEMES = [
  { value: 'dark', label: 'Тёмная' },
  { value: 'light', label: 'Светлая' },
  { value: 'neutral', label: 'Нейтральная' },
];

const section = (title, source, children) => (
  <section className="sk-debug-section">
    <div className="sk-debug-section__head">
      <strong className="sk-debug-section__title">{title}</strong>
      <span className="sk-debug-section__source">{source}</span>
    </div>
    <div className="sk-debug-section__body">{children}</div>
  </section>
);

export const SkeletonDebugPage = () => {
  const { profile, settings } = useAuth();
  const isRoot = profile?.role === 'root';

  const [postsCount, setPostsCount] = useState(3);
  const [rowsCount, setRowsCount] = useState(5);
  const [linesCount, setLinesCount] = useState(3);
  const [viewTheme, setViewTheme] = useState(() =>
    document.body.dataset.theme || 'dark'
  );

  // Тема превью применяется напрямую к data-theme — без запросов к API.
  useEffect(() => {
    document.body.dataset.theme = viewTheme;
  }, [viewTheme]);

  if (!isRoot) {
    return null;
  }

  return (
    <div className="sk-debug-page">
      <h1 className="sk-debug-page__title">Скелетоны — отладка</h1>
      <p className="sk-debug-page__desc">
        Живые компоненты в режиме `skeleton`. Без запросов к API, без id/якорей,
        без живых ссылок и кнопок. Роут только для админа, не в навигации.
        Мобильную версию — ресайзом окна или device-режимом DevTools.
      </p>

      {/* Controls */}
      <div className="sk-debug-controls">
        <div className="sk-debug-control">
          <label className="sk-debug-control__label" htmlFor="sk-posts-range">
            Постов в скелетоне темы
          </label>
          <input
            id="sk-posts-range"
            type="range"
            min="1"
            max="8"
            value={postsCount}
            onChange={(e) => setPostsCount(Number(e.target.value))}
            className="sk-debug-control__range"
          />
          <span className="sk-debug-control__value">{postsCount}</span>
        </div>
        <div className="sk-debug-control">
          <label className="sk-debug-control__label" htmlFor="sk-rows-range">
            Строк топиков
          </label>
          <input
            id="sk-rows-range"
            type="range"
            min="1"
            max="12"
            value={rowsCount}
            onChange={(e) => setRowsCount(Number(e.target.value))}
            className="sk-debug-control__range"
          />
          <span className="sk-debug-control__value">{rowsCount}</span>
        </div>
        <div className="sk-debug-control">
          <label className="sk-debug-control__label" htmlFor="sk-lines-range">
            Строк текста в посте
          </label>
          <input
            id="sk-lines-range"
            type="range"
            min="1"
            max="10"
            value={linesCount}
            onChange={(e) => setLinesCount(Number(e.target.value))}
            className="sk-debug-control__range"
          />
          <span className="sk-debug-control__value">{linesCount}</span>
        </div>
        <div className="sk-debug-control sk-debug-control--themes">
          <span className="sk-debug-control__label">Тема превью</span>
          {THEMES.map((theme) => (
            <button
              key={theme.value}
              type="button"
              onClick={() => setViewTheme(theme.value)}
              className={`ui-btn sk-debug-theme-btn${viewTheme === theme.value ? ' is-active' : ''}`}
              aria-pressed={viewTheme === theme.value}
            >
              {theme.label}
            </button>
          ))}
        </div>
      </div>

      <div className="sk-debug-sections">
        {section(
          'Пост темы — скелетон',
          'TopicPostCard.jsx (components/topic)',
          (
            <>
              {Array.from({ length: postsCount }, (_, i) => (
                <div key={i} className="sk-debug-item sk-debug-item--post">
                  <TopicPostCard skeleton skeletonLines={linesCount} />
                </div>
              ))}
            </>
          )
        )}

        {section(
          'Строка топика — скелетон',
          'TopicRow.jsx (components/common)',
          (
            <>
              {Array.from({ length: rowsCount }, (_, i) => (
                <div key={i} className="sk-debug-item sk-debug-item--row">
                  <TopicRow skeleton showCategoryInColumn />
                </div>
              ))}
            </>
          )
        )}

        {section(
          'Шапка категории — скелетон',
          'CategoryHeaderSkeleton.jsx (components/common)',
          <CategoryHeaderSkeleton />
        )}

        {section(
          'Шапка профиля — скелетон',
          'ProfileSkeleton.jsx (components/profile)',
          (
            // Живая шапка — узкая колонка-сайдбар (Col lg={3}), а не вся
            // ширина страницы: иначе все полоски в % разъезжаются.
            <div className="sk-debug-narrow sk-debug-narrow--profile">
              <ProfileSkeleton section="header" />
            </div>
          )
        )}

        {section(
          'Участники — строка скелетона',
          'MembersRowSkeleton.jsx (components/common)',
          (
            <div className="members-page" data-view="list">
              <div className="members-list">
                {Array.from({ length: rowsCount }, (_, i) => (
                  <MembersRowSkeleton
                    key={i}
                    showRep={settings?.enableReputation}
                    showGamePosts
                  />
                ))}
              </div>
            </div>
          )
        )}

        {section(
          'Вкладка About профиля — скелетон',
          'ProfileSkeleton.jsx (components/profile, section="about")',
          (
            // Живой About — контентная колонка (Col lg={9}).
            <div className="sk-debug-narrow sk-debug-narrow--about">
              <ProfileSkeleton section="about" />
            </div>
          )
        )}
      </div>
    </div>
  );
};

export default SkeletonDebugPage;
