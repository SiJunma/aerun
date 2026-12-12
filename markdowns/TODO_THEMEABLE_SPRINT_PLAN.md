# Themeable DOM Refactoring — рабочий план миграции

> **Актуальный стек**: Go 1.27 + PocketBase (SQLite) + React 19 (обновлено: Ноябрь 2026).
> **Ветка**: `main`, база HEAD `0024c1ab` (2026-12-12; спринт H ведётся на ветке темизации и мержится в `main`). Источник правды — ветка на GitHub, а не локальные копии.
> **Спецификации DOM**: `markdowns/SPEC_forum-index-theme-dom.md`, `markdowns/SPEC_forum-and-members-theme-dom.md`, `markdowns/SPEC_forum-topic-view-theme-dom.md`, `markdowns/SPEC_REFACTOR_ADMIN_PAGE_ARCHITECTURE.md`, `markdowns/SPEC_REFACTOR_PROFILE_PAGE_ARCHITECTURE.md`.
>
> **⚠️ Статус на 2026-12-11 (актуализация ниже): темизация НЕ закончена, но вся не-админская поверхность теперь на `.ui-*`, а Спринт H (админка) выполнен.** Спринты A (включая п.5 — пагинация категории, закрыт 2026-12-12), C, E, I выполнены целиком; B закрыт (`ForumModal` — нативный портал, бейджи на `.role-badge`); D закрыт (Notifications + DraftsPage — последний `[data-theme]` в `drafts.css` ушёл в токен `--drafts-back-hover-text`); F закрыт (`ForgotPasswordForm` + `AuthModal` + logout-модалки); G — точечно закрыт (RichEditor/SmilesPicker `.form-*` → `.editor-input/.editor-select`, BBCode инлайн-данные пользователя остались по дизайну спринта). **H закрыт 2026-12-11**: все 5 таблиц `AdminPage` → CSS-grid (`.admin-grid*`), `TransferRootModal`/`AuditDetailsModal`/`AdminSecretsSettings`/`EmailTemplatesSettings`/`AdminSidebar` (нативный drawer)/`SkeletonDebugPage` ушли с react-bootstrap и инлайн-стилей; **реальных `react-bootstrap` импортов в `src/` не осталось** (только упоминания в комментариях). **Остался только J (снятие Bootstrap).** Гейт `check-shared-surfaces` пинит модальное ядро/баннеры/ErrorCard/Toast (усилен 2026-12-12: токен-anchored проверка Bootstrap-утилит по `className`); `check-shared-ui-components` распространён на AdminPage (контекстные классы с базой `.ui-btn.`/`.ui-switch.`); `check-admin-empty-state`/`check-admin-form-validation` обновлены под грид и `--invalid`-классы. Актуализация 2026-12-11 — подраздел «Актуализация 2026-12-11» в «Журнале» ниже; статусы также проставлены на месте в разделах спринтов A–J. Аудиты 2026-11-17/18 и актуализация 2026-12-09 сохранены как история и supersede-ятся актуализацией от 2026-12-11. (Историческая запись от 2026-11-25: в `main` влито промежуточное состояние, мерж `588f511`.)
>
> **⚠️ Честный пред-J хвост (2026-12-11, сверено с кодом перед Спринтом H) — это НЕ «только админка»:**
> - `RealtimeStatusBanner` — был на 8 Bootstrap-утилитах (рендерится на каждой не-gate странице) → **закрыт 2026-12-11** (`.realtime-status-banner` в `shared-surfaces.css`).
> - `BBCode.jsx` — было 20 `style={{`: **статика вынесена в классы** (`bbcode-media-wrapper` cap, `bbcode-content` pre-wrap, `bbcode-align-justify`, дайсы, ссылка цитаты) → осталось **2** инлайна по дизайну: `[color]` и `[size]` — данные пользователя поста.
> - A-микрохвост → **закрыт 2026-12-12**: пагинация категории на `ForumPagination className="forum-pagination-view forum-pagination-view--card"` (п.5 Спринта A; карточная дельта — разделитель и паддинг модификатором), мёртвый CSS `.forum-item--topic` удалён (0 JSX), спейсер скелетона поста, `opacity-25` иконок закрытой темы и `text-nowrap` в шапке темы — на собственных классах.
> - `visually-hidden` ×7 в `ForumPagination` без своего правила → **закрыт 2026-12-11** (`.forum-pagination__sr-only`; на J молча показал бы лейблы на экране).
> - `form-control` в `DirectMessages` (textarea редактирования) → **закрыт 2026-12-11** (`.ui-form__textarea`; блок `.form-control` в `index.css` ещё жив ради админки/J).
> - sub-14px шрифты в `shared-surfaces.css` → **в основном закрыт 2026-12-12**: обычный текст/подписи/кнопки подняты до `0.875rem` (14px). Осознанные компактные исключения: бейдж переноса постов (`0.7rem`), метка первого поста в списке переноса (`0.72rem`), процент прогресса загрузки аватара (`0.7rem`).
> - Вложенные модалки: стек + Escape-только-верхняя + счётчик scroll-lock + фокус-ловушка верхней → **закрыт 2026-12-11**, зависимость эффекта стека от идентичности inline-`onHide` (перестановка стека и кража фокуса из полей формы при ре-рендере родителя) → **закрыт 2026-12-12** (ref на `onHide`/`backdrop`, эффект только по `[show, stackEntry]`, пин в `check-shared-surfaces`).
> - `gofmt`: `user_profile.go` (CRLF против `eol=lf`) + `user_profile_test.go` (1 строка doc-комментария) → **закрыт 2026-12-11**, `gofmt -l backend/` чист.
> - Гейт `check-shared-surfaces` → **усилен 2026-12-12**: токен-anchored проверка Bootstrap-утилит по `className` (раньше широкий regex не запускался, `text-center` в `ForgotPasswordForm` проходил), список файлов дополнен `PostVotersModal` и `RealtimeStatusBanner`, `text-center` заменён собственным `.forgot-password`.
> - Live code preview: сброс всех превью при разлогине и сброс потраченного превью, когда сохранённый код его догнал → **закрыт 2026-12-12** (сохранение текста, который не применялся через Apply, превью не сбрасывает — это рабочая копия до разлогина).
> - `SkeletonDebugPage` (32 инлайн, RB `Table`) — scope Спринта H, до J обязан быть закрыт или явно исключён как дев-страница.
> Перед Sprint J хвост обязан быть пустым по этому списку + админка H; ничего сверх перечисленного на J всплыть не должно.

---

## Как пользоваться этим планом (прочти первым)

Этот документ — инструкция для агента-исполнителя (например, Nemotron в Cline). Он устроен так:

1. **Плейбук** — как мигрировать ОДИН компонент, шаг за шагом, чтобы вид не изменился. Прочти его целиком, прежде чем трогать код.
2. **Спринты A–J** — порядок работы. Бери спринты строго по порядку, внутри спринта — компоненты по одному, сверху вниз.
3. **Статус и карта повторяющихся элементов** — что уже чисто, что осталось, где элементы повторяются и чем отличаются.
4. **Справочные мини-спецификации** — целевые DOM для страниц, у которых нет отдельного SPEC-файла.
5. **Журнал ключевых решений** — почему принято так, а не иначе. Подробный журнал правок 2026-11-05…09 вынесен в `markdowns/Archive/THEME_JOURNAL_2026-11-06.md` — в рабочем плане ему не место, но он сохранён.

Правила, которые нельзя нарушать (подробнее — в «Правилах для агентов» в конце):

- **Один компонент за раз.** Закончил компонент — `npm run build` + `npm test`, отчёт, только потом следующий.
- **Вид не меняется.** Миграция — это переезд стилей, а не редизайн. Любое визуальное отличие от состояния до изменений — баг, а не «улучшение».
- **Никаких `isThemeable`-веток.** Семантический DOM — всегда, для всех тем.
- **Bootstrap и инлайн-стили — в именные классы, 1:1.** Значение берётся из оригинала, а не «похожее».
- **Новые токены — только цвета.** Паддинги, размеры, радиусы — литералами в классе.
- **Не трогай бизнес-логику.** Только DOM-атрибуты, классы, теги и CSS.

---
## 📌 Журнал реализации и ключевые решения

### Архитектурное решение (Ноябрь 2026)
1. **Полный уход от Bootstrap-классов с `!important`**:
   - Любой элемент должен переопределяться кастомными темами и CSS без специфических войн и необходимости вешать `!important`.
   - Никаких инлайн-стилей: ни `style={{ ... }}`, ни Bootstrap-утилитных классов. Только семантический класс в `src/styles/*.css`, а размер/тень/цвет/зазор — через токены в `src/styles/theme-variables.css`. JSX хранит только данные и state.

2. **Аватар и ник — неделимая единица**:
   -`.author-meta` — `flex-wrap: wrap`: дата может переноситься отдельной строкой.
   - `.author-meta__identity` держит «аватар + ник» как единый flex-блок и сам не разрывается.
   - Ломается только сам ник (`white-space: normal`, `overflow-wrap: anywhere`, `min-width: 0`); аватар всегда на строке, с которой начинается ник (в начале flex-строки, `align-self: flex-start`).
   - Декоративный разделитель (`·`) не рисуется.
   - Размер аватара задаётся CSS-токеном `--author-meta-avatar-size: 20px`, а не магической константой в JSX. HTML-атрибуты `width`/`height` у `<img>` — только для placeholder/CLS, визуальный размер даёт CSS.
   - `ForumAuthorAvatar` больше не рендерит инлайн-стили
   - Compass: не удалять Bootstrap-импорт глобально пока не мигрированы все страницы — другие экраны (TopicPage, Admin, DM, Profile…) ещё на `react-bootstrap`. Удаление `bootstrap.min.css` / `react-bootstrap` — финальный шаг, только после Этапов 3–7.
2. **Семантический DOM первого класса**:
   - Вместо дублирования веток JSX (`isThemeable ? new_markup : old_bootstrap`), компоненты напрямую переводятся на семантический HTML5 (`<main id="forum-main">`, `<section id="forum-category-{id}" class="forum-category">`, `<article id="forum-item-{id}" class="forum-item">`, `<section id="forum-statistics">`), сохраняя точный визуальный вид для стандартных тем (`dark`, `light`, `neutral`).
   - Итоговый вид страниц на этом этапе **не меняется**: Grid заменяет Table, Flex — утилиты, карточки — семантические секции; десктоп и мобильный (≤768px) брейкпоинты повторены 1:1.
3. **Покомпонентный план миграции**:
   - Начинаем с крупных сущностей и переходим к атомарным.
   - Этап 1: Главная страница (`home` / `MainPage`), каркас `Layout`, `Navbar`, `ForumStats`, `LastPostInfo`.
   - Этап 2: Страница категории (`CategoryPage`) + общие атомы списков (`TopicRow`, `ForumPagination`, `ForumEmptyState`-вызовы, management toolbar) + 3 страницы-списка, которые их потребляют (`ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage`). См. «Расхождения» — фактический DOM отличается от исходного Спринта 3/7 в нескольких именах.

### Единая схема хедеров и сабтайтлов (Ноябрь 2026 — ревизия, supersede старых имён)
> В этом разделе — фактическая схема после ревизии. Где ниже по журналу встречаются старые
> имена (`.category-header` как полоса группы, `.category-head`, `.topic-list-head`,
> `.forum-view-header` и т.п.) — они переименованы этим разделом; исторические записи
> журнала не правятся, но правильные имена теперь только эти.

Сущности «группа» и «список тем» внешне похожи, но это разные блоки. Один класс = разметка,
различия = модификаторы (только состояния), визуальные варианты = отдельные именованные блоки
(не модификаторы), размеры/паддинги/шрифты — литерально в классах, токены — только цветовые.

| Сущность | Класс | Где | Что это |
|---|---|---|---|
| Хедер группы (главная) | `.category-group-header` + `.category-group-title` (h2) | forum-index.css | цветная полоса с названием группы |
| Хедер колонок (главная) | `.category-group-subtitle` | forum-index.css | полоса forum/topics/posts/lastpost, small-caps |
| Хедер страницы (категория + active/new/subs) | `.category-header`, элементы `-heading/-title/-description/-meta/-actions` | forum-view.css | название + описание + контролы (id остаётся `#forum-view-header`) |
| Хедер колонок (категория + active/new/subs) | `.category-subtitle` | forum-view.css | полоса topic/[category]/replies/lastpost; **дизайн = хедер группы** |
| Ячейки колонок (общие атомы) | `.category-col--{forum,topic,topics,posts,replies,category,lastpost}` | forum-index.css | выравнивание/nowrap; используются обоими сабтайтлами |
| Мобильная полоса LAST POST | `.last-post-strip` (единый класс) | topic-row.css | ОДИН класс для `.forum-last-post` (главная + категория) и `.topic-last-post` (списки). Хром полосы (паддинги, компенсирующие margins, фон, бордер, метка, ховер-подсветка) правится только в topic-row.css — страница-файлы его не дублируют. В author-meta.css мета-блок главной скоуплен на `#forum-index` — не убирать скоуп, иначе форс-stretch ссылки снова перебьёт ховер-подсветку на категории/списках |
| Строка категории | `.forum-item--topic` | forum-index.css | вариант `.forum-item`: 3 колонки, без counts-topics |
| Состояние manage | `.has-check` (хедер), `.is-managing` (строка) | — | +фиксированная колонка чекбокса **40px** |

Правила, выверенные со скриншотами деплоя (2026-11-14):
- **Чекбокс-колонка** — константные **32px** + обычный 10px gap и в хедере (`.category-subtitle-check`),
  и в строках (`.forum-item--topic.is-managing`, `.topic-item.is-managing`); `.topic-select` —
  `padding: 0`, ширина колонки и есть визуальная ширина. Ломать «растягивается с колонкой»
  легаси-Table не воспроизводим. Чекбокс — полностью кастомный нативный input
  (`.topic-select-input`: рамка/фон из токенов `--topic-check-*`, белая галка на `--primary-color`).
  На мобильных — «чип» в правом верхнем углу карточки: absolute top/right с подложкой
  `--topic-check-chip-bg` (сильнее в dark).
- **Иконки pinned/locked** — inline в flex-строке заголовка (`.forum-title` — flex+wrap),
  по поведению как буллет: никогда не переносятся на строку выше тайтла.
- **Last Post**: главная — тайтл темы + таймштамп/автор; категория и списки —
  только таймштамп + автор (+ unread dot), тайтл уже в первой колонке
  (`.last-topic-link` на категории не рендерится).
- **Врапается всё, кроме цифр**: тайтл (длинные названия + мини-пагинация), колонка категории
  (`.topic-category a` — `white-space: normal; overflow-wrap: anywhere`), last-post
  (длинные ники/таймштампы). Только counters (`.forum-topics/.forum-posts/.topic-replies`) — nowrap.
- **Название категории в строках списков — без дублей**: на десктопе оно живёт ТОЛЬКО в
  колонке `.topic-category`; на мобильных (колонка скрыта) — в строке статов
  `.topic-mobile-stats`: счётчик слева, категория справа (`.topic-mobile-category`).
  Инлайн-вариант под тайтлом удалён как мёртвый код.
- **Типографика строк категории = TopicRow**: `.forum-item--topic .forum-title` —
  `--topic-title-*` (1rem/700), мини-пагинация регулярного веса, под тайтлом мета
  создания `дата · автор` (`.topic-author`, AuthorMeta `showAvatar={false}`).
- **Мобильные ≤768px**: `.category-subtitle` и `.category-group-subtitle` — `display:none`
  (строки перестраиваются в колонку); хедеры страниц остаются.
- **Средний диапазон ≤993px**: все сетки сужаются согласованно — счётчики 100px→80px,
  первая колонка 260px→220px; чекбокс-колонка остаётся 32px. Варианты: `.forum-item`,
  `.forum-item--topic(.is-managing)`, `.category-group-subtitle`, `.category-subtitle`
  (`+.has-category`, `+.has-check`), `.topic-item` (те же модификаторы). Media-блоки
  стоят ПОСЛЕ базовых правил (та же специфичность — решает порядок в файле).
- **Мини-пагинация** строк — общий компонент `TopicMiniPagination` (TopicRow + строки категории).
- **Токены**: `--category-group-header-*` (полоса группы), `--category-header-*`
  (хедер страницы; description-color по темам), `--category-subtitle-bg/-text` —
  алиасы цветов хедера группы (тема, перекрашивающая полосу, красит и сабтайтл),
  `--forum-view-btn-danger-*` (Delete в toolbar). `--topic-list-head-*` удалены —
  геометрия сабтайтла литерально в классе.
- Обёртки без Bootstrap: `#forum-view` корень категории (`data-forum-id`),
  `#forum-topic-list` > `.topic-list`, `#forum-pagination-bottom` + `.forum-view-pagination`
  (border-top внутри карточки), `.forum-view-error`, `.forum-view-empty-actions`,
  `.forum-view-footer/.forum-view-back`; toolbar — `.management-toolbar-count/-divider/-hint`,
  кнопки `.forum-view-action-btn--secondary/--danger` + `.forum-view-action-label`
  (иконка < 992px, иконка+текст ≥ 992px).

### Структура стилей (куда что класть)

| Файл | Зона ответственности |
|---|---|
| `src/styles/theme-variables.css` | Все семантические токены (`--*`), значения по умолчанию на `body` + переопределения `body[data-theme='dark'/'light'/'neutral']`. Никаких правил layout здесь — только переменные. `body`, а не `:root`: см. «Фикс тёмной темы Категории» в статусе Этапа 2. |
| `src/styles/layout.css` | Каркас: `#forum-wrapper`, `#forum`, `#forum-header`, `#forum-title`, `#forum-nav`, `#forum-user-links`, `#forum-status`, `#forum-announcement`, `#forum-about`, футер. |
| `src/styles/forum-index.css` | Главная: `#forum-index`, `#forum-main`, `.forum-category`, `.category-group-header/.category-group-title`, `.category-group-subtitle`, общие ячейки `.category-col--*` (главная + сабтайтлы списков), `.forum-item` (+`.forum-item--topic` для строк категории), `.forum-last-post`, скелетоны главной. |
| `src/styles/forum-stats.css` | `ForumStats`: `#forum-statistics`, `.forum-stats-card`, `.stats-*`, `.online-*`. |
| `src/styles/forum-view.css` | Страница категории + списки тем: `#forum-view`, `#forum-view-header` + `.category-header(-title/-description/-actions)`, `#forum-actions-top`, `#forum-pagination-*`, `#forum-topic-list`, `.category-subtitle` (+`.has-check/.has-category`), `.forum-view-empty`, `.forum-view-back`, `.management-toolbar*`, `.forum-view-spinner`, `.topic-select-input`, классы скелетонов списка. |
| `src/styles/topic-row.css` | `TopicRow` (общий атом списков): `.topic-item`, `.topic-main/head/title/description/meta`, `.topic-category`, `.topic-replies`, `.topic-last-post`, `.mini-pagination`, `.unread-dot`. |
| `src/styles/author-meta.css` | `AuthorMeta` + `LastPostInfo`: `.author-meta`, `.author-meta__date`, `.author-meta__identity`, `.author-meta__avatar`, `.author-meta__name`, `.last-post-link-meta`, `.last-post-meta`, `.last-post-empty`. |
| `src/styles/forum-pagination.css` | `ForumPagination` (общий атом): `.forum-pagination`, `.page-item/.page-link` состояния. Импортируется только из `main.jsx`; локальный `ForumPagination.css` удалён (был `@import`-редирект). |
| `src/styles/ui.css` | Общие примитивы `.ui-*` (карточки `.ui-card`, сайдбар `.ui-sidebar`, дашборд, офканвас, кнопки `.ui-btn`, state-страницы `.ui-state-page`, пустое состояние `.ui-empty-state*` и таб-стрип `.ui-tabs*` — с 2026-12-10). База админки, профиля (Edit Dashboard) и gate/auth-страниц; второй карточной/кнопочной системы не изобретать. |
| `src/styles/profile.css` | Профиль после реорга 2026-12-05: Preview + Edit Dashboard (`.profile-*`), в т.ч. репутация гридом (`.profile-rep-grid`). |
| `src/styles/notifications.css` | `NotificationsPage` (мигрирована 2026-12-03, Спринт D). |
| `src/styles/auth-pages.css` | Auth и gate/state-страницы (логин/регистрация/pending/banned/confirm-*, maintenance, gate shell). |
| `src/styles/topic-view.css` | Страница топика: `.topic-post`, `.topic-text-*`-утилиты топика, редактор постов; сюда же переехали классы композера при Спринте A. |
| `src/styles/topic-reply-composer.css` | `TopicReplyComposer` (Спринт A): `.topic-reply*`. |
| `src/styles/utilities.css` | Остаточные глобальные утилиты (`.cursor-pointer`, `.user-select-none`, `.spin`, `.topic-pinned/.topic-locked` через токены). Management toolbar здесь больше не живёт — переехал в `forum-view.css`. |
| `src/index.css` | Глобальные темы/база + ещё не мигрированные страницы. Новые семантические правила сюда не добавлять. |
| `src/main.jsx` | Порядок импортов: `theme-variables.css` → модульные `src/styles/*.css`. Bootstrap CSS остаётся подключённым до конца миграции. |

### Аудит 2026-11-17: остаток миграции (сверено с `feature/theming`, HEAD `2e574979`)

#### Что уже чисто (0 инлайн-стилей, 0 Bootstrap-утилит, 0 react-bootstrap)
`MainPage`, `CategoryPage`, `TopicPage`, `TopicPostCard`, `TopicHeader`, `TopicActionsBar`, `TopicRow`, `TopicMiniPagination`, `ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage`, `AuthorMeta`, `ForumStats`, `LastPostInfo`, `App.jsx`, `main.jsx` (+ не-UI: `api/`, `hooks/`, `contexts/` кроме `ToastProvider`, `utils/`, `config/`, `i18n/`). Это Этапы 1–2 и ядро Этапа 3.

#### Хвост внутри уже переведённых мест (добить до снятия Bootstrap)
- `ForumPagination.jsx` — `Pagination` из react-bootstrap (6 тегов), утилит 0.
- `ForumBreadcrumbs.jsx` — `Breadcrumb` из react-bootstrap (3 тега).
- `Layout.jsx` — `Container` (2 тега) + 5 утилит. Full-width для `/admin` (CP-1.1) готов; остаток (футер и неадминские страницы) — Спринт B.
- `ForumRoleBadge` / `ForumCharacterBadge` / `ForumAuthorAvatar` — `Badge` / `Image` (1–4 тега).
- `ForumTabs.jsx` — 3 утилиты, `LastPostInfo.jsx` — 3 (`text-muted`, `small`, `me-1`), `ForumStats.jsx` — 2 (`mt-5`, `mb-4`), `TopicHeader.jsx` — 1 (`text-nowrap`), `NewRepliesPage.jsx` — 1.
- `ForumEmptyState.jsx` — ещё на Bootstrap `Card` (Этап 7). `ForumModal.jsx` — обёртка над react-bootstrap `Modal` (9 тегов).
- `Navbar.jsx` — вопреки записи Этапа 1 («устранены инлайн-стили»): 11 `style={{…}}` (бейдж статуса, точка-индикатор, аватар 32px, плейсхолдеры `width: 16` под галочку темы, `cursor: pointer`) + 94 Bootstrap (75 утилит + 19 RB-тегов). Добить отдельным заходом.
- `ScrollButtons.jsx` — мёртвый импорт `Button` из react-bootstrap (не используется).

#### Не начато: полный остаток
Всего: `style={` — 277 в 37 файлах (из них `style={{` — 266; остальное — одиночные `style={…}` с динамикой). Точных Bootstrap-утилит + RB-тегов — 4 596. React-bootstrap импортируют 52 файла. `bootstrap.min.css` всё ещё подключён в `main.jsx:4` — снимать нельзя, пока эти файлы на нём. `index.css` до сих пор несёт 288 hex-значений и Bootstrap-переопределения (живые, не только закомментированные).

| Файл | Inline `style={` | Bootstrap (утилиты + RB-теги) | Таблицы | Статус |
|---|---|---|---|---|
| `pages/AdminPage.jsx` | 52 | 875 | 5 таблиц (81 тег) | не начато |
| `pages/ProfilePage.jsx` (+ `components/profile/**`, `styles/profile.css`) | 0 | 0 | 0 (история репутации → CSS Grid) | готово (реорг + темизация) |
| `components/common/RichEditor.jsx` | 20 | 510 | 1 (хоткеи, 4) | не начато, особый случай |
| `pages/NotificationsPage.jsx` | 0 | 0 | — | готово |
| `components/dm/DirectMessages.jsx` | 33 | 169 | — | не начато |
| `components/profile/SecurityTab.jsx` | 0 | 0 | — | готово |
| `pages/MembersPage.jsx` | 11 | 149 | 1 (список участников, 20) | не начато |
| `components/common/BBCode.jsx` | 28 | 92 | 1 (пользовательские `[table]`, 10) | особый случай |
| `components/admin/EmailTemplatesSettings.jsx` | 4 | 114 | — | не начато |
| `components/layout/Navbar.jsx` | 11 | 94 | — | хвост Этапа 1 |
| `components/admin/DesignsTab.jsx` | 0 | 102 | — | не начато |
| `pages/DraftsPage.jsx` | 3 | 91 | — | не начато |
| `components/topic/TopicReplyComposer.jsx` | 5 | 89 | — | хвост Этапа 3 |
| `pages/TopicFormPage.jsx` | 0 | 86 | — | не начато |
| `components/auth/RegisterForm.jsx` | 2 | 84 | — | не начато |
| `pages/ConfirmPasswordResetPage.jsx` | 1 | 72 | — | не начато |
| `components/auth/LoginForm.jsx` | 2 | 63 | — | не начато |
| `components/common/ErrorCard.jsx` | 7 | 61 | — | не начато |
| `components/topic/TopicModalsContainer.jsx` | 1 | 61 | — | хвост Этапа 3 |
| `components/modals/TransferRootModal.jsx` | 0 | 55 | — | не начато |
| `components/common/EmailVerificationBanner.jsx` | 0 | 52 | — | не начато |
| `pages/ConfirmVerificationPage.jsx` | 1 | 52 | — | не начато |
| `components/topic/PostInlineEditor.jsx` | 1 | 40 | — | хвост Этапа 3 |
| `components/modals/MovePostsModal.jsx` | 9 | 37 | — | не начато |
| `components/modals/UnsentReplyModal.jsx` | 4 | 36 | — | не начато |
| `components/common/AvatarUploader.jsx` | 6 | 35 | — | не начато |
| `components/common/PostVotersModal.jsx` | 0 | 34 | — | не начато |
| `components/auth/ForgotPasswordForm.jsx` | 0 | 32 | — | не начато |
| `components/common/ReputationHoverPreview.jsx` | 0 | 29 | — | не начато |
| `pages/LoginPage.jsx` | 1 | 29 | — | не начато |
| `components/common/ConnectionStatusBanner.jsx` | 2 | 26 | — | не начато |
| `pages/PendingPage.jsx` | 2 | 25 | — | не начато |
| `components/modals/AuthModal.jsx` | 0 | 24 | — | не начато |
| `pages/RegisterPage.jsx` | 1 | 20 | — | не начато |
| `components/modals/BannedLogoutModal.jsx` | 1 | 19 | — | не начато |
| `components/modals/DeletedLogoutModal.jsx` | 1 | 19 | — | не начато |
| `components/modals/MaintenanceLogoutModal.jsx` | 1 | 19 | — | не начато |
| `pages/BannedPage.jsx` | 2 | 16 | — | не начато |
| `contexts/ToastProvider.jsx` | 4 | 15 | — | не начато |
| `components/common/ConfirmModal.jsx` | 0 | 11 | — | не начато |
| `components/common/ScrollButtons.jsx` | 0 | 10 | — | не начато (+ мёртвый импорт) |
| `components/common/SmilesPicker.jsx` | 3 | 10 | — | не начато |
| `pages/MessagesPage.jsx` | 0 | 10 | — | не начато |
| `components/common/ForumEmptyState.jsx` | 0 | 9 | — | хвост, Этап 7 |
| `components/common/ForumModal.jsx` | 0 | 9 | — | хвост |
| `components/common/RealtimeStatusBanner.jsx` | 0 | 9 | — | не начато |
| `components/common/UnsentReplyNotice.jsx` | 1 | 9 | — | не начато |
| `components/layout/Layout.jsx` | 0 | 7 | — | хвост Этапа 1 |
| `components/modals/MoveTopicsModal.jsx` | 0 | 7 | — | не начато |
| `components/common/ForumPagination.jsx` | 0 | 6 | — | хвост |
| `components/common/ForumRoleBadge.jsx` | 0 | 4 | — | хвост |
| `components/common/ForumBreadcrumbs.jsx` | 0 | 3 | — | хвост |
| `components/common/ForumCharacterBadge.jsx` | 1 | 3 | — | хвост |
| `components/common/ForumTabs.jsx` | 0 | 3 | — | хвост |
| `components/common/LastPostInfo.jsx` | 0 | 3 | — | хвост |
| `components/layout/ForumStats.jsx` | 0 | 2 | — | хвост |
| `components/common/ForumAuthorAvatar.jsx` | 0 | 1 | — | хвост |
| `components/topic/TopicHeader.jsx` | 0 | 1 | — | хвост |
| `pages/NewRepliesPage.jsx` | 0 | 1 | — | хвост |
| `components/common/ForumAuthorName.jsx` | 1 | 0 | — | хвост |
| `components/common/Skeleton.jsx` | 1 | 0 | — | хвост (динамика через пропс) |
| `components/layout/ForumBackground.jsx` | 3 | 0 | — | динамика (opacity), не переводить в статику |

#### Пересчёт админки 2026-11-18 (реорг влит, HEAD `68bb9bc`)

Метод пересчёта (повторить той же логикой): `style={` — буквальный подсчёт вхождений; Bootstrap — токены классов из `className` по префиксам утилит Bootstrap 5 (`d-*`, `flex-*`, `gap-*`, `m-*/p-*`, `text-*`, `bg-*`, `border*`, `rounded*`, `fw-*`, `fs-*`, `btn*`, `form-*`, `table*`, `card*`, `modal*`, `nav*`, `row`/`col`, `container*` и т.п.) плюс JSX-теги, импортированные из `react-bootstrap` в том же файле. Прямое сравнение с числами 2026-11-17 некорректно (там был ручной список токенов); инлайн-счётчики совпали (52/0/4) — реорг инлайн-стили не трогал, только обёртку.

| Файл | Inline `style={` | Bootstrap (утилиты + RB-теги) | Таблицы | Статус |
|---|---|---|---|---|
| `pages/AdminPage.jsx` | 52 | 701 (591 + 110) | 5 (`<Table hover responsive>`, 81 тег) | реорг влит; внутренности не начаты |
| `components/admin/DesignsTab.jsx` | 0 | 67 (49 + 18) | — | реорг влит; сетка на Bootstrap `Row`/`Col`/`Card` |
| `components/admin/EmailTemplatesSettings.jsx` | 4 | 109 (93 + 16) | — | реорг влит; не начато |
| `components/admin/AdminSidebar.jsx` | 0 | 3 (только `Offcanvas`/`OverlayTrigger`/`Tooltip`, утилит 0) | — | обёртка готова |
| `components/layout/Layout.jsx` | 0 | 7 (2 `Container` + 5 утилит футера) | — | full-width для `/admin` готов (CP-1.1); остаток — хвост Этапа 1 (Спринт B) |
| `components/modals/TransferRootModal.jsx` | 0 | 43 (38 + 5) | — | не начато (модалка админки) |

Готово после реорга: сайдбар и навигация (`AdminSidebar`, конфиг навигации, тест `test:admin-nav-config`), полноширинный лейаут (`Layout.jsx`, CP-1.1), система `.ui-card` на переменных темы (0 hex в `src/styles/ui.css`). Не начато: все 5 таблиц и внутренности табов — см. Спринт H.

#### Два бага из аудита — ИСПРАВЛЕНО в `2e574979`

- **Баг A — список дополнительных BBCode подчёркивался при редактировании.** Причина: пункты overflow-меню RichEditor — это `<a class="dropdown-item">`, а `.post-content a` их подчёркивает, когда редактор стоит внутри поста. Исправлено скоупленными правилами `.editor-overflow-dropdown-menu .dropdown-item` и `.post-content .editor-overflow-dropdown-menu .dropdown-item` в `src/index.css` (без `!important`). Глобальное правило `.post-content a` не тронуто.
- **Баг B — линия цитаты в тёмной теме слишком светлая.** Причина: `.bbcode-quote` брал `var(--primary-color)`, а в тёмной теме это почти белый `#f1f5f9`. Исправлен новым цветовым токеном `--quote-border-color` (светлая `#1e293b` / тёмная `#334155` / нейтральная `#666`) в `src/styles/theme-variables.css`; нейтральный оверрайд `border-left-color` удалён как лишний.

#### Правило 1. Уход от жёстких HTML-таблиц к гибким гридам
Layout-таблицы (`<Table>` из react-bootstrap и голые `<table>`) больше не используются для раскладки страниц. Паттерн замены — тот же, что уже применён на главной/категории/топике: CSS grid с колонками (`forum-index.css`, `forum-view.css`, `topic-row.css`), на ≤768px — перестройка в карточки, а не горизонтальный скролл таблицы. Инвентарь таблиц (всего 131 тег в 5 файлах):
- `AdminPage.jsx` — 5 таблиц (81 тег): пользователи, роли, группы категорий, категории (с инлайн-редактированием строк), аудит-лог. Все — в гриды/карточки, по одной таблице за заход; `table-active` у редактируемой строки → state-класс `.is-editing`. Таблицы — `<Table hover responsive>` (это горизонтальный скролл на мобильных, а не адаптив); лежат внутри `.ui-card` (обёртка уже готова, мигрировать таблицу, а не карточку). Пересчитано 2026-11-18 — без изменений.
- `MembersPage.jsx` — 1 таблица (20 тегов): список участников. В грид; `data-label` для мобильной вёрстки сохранить как есть (он уже есть и работает как подписи ячеек в карточном виде); `.members-table-*` (`index.css:507–566`) переезжает в новый модуль стилей.
- `ProfilePage.jsx` — 1 таблица (16 тегов): история репутации. В грид/список.
- `RichEditor.jsx:1546–1553` — таблица хоткеев в модалке (4 тега). В `<dl>`/грид, не в `<table>`.
- `BBCode.jsx:1080–1124` — единственное место, где `<table>` остаётся: рендер пользовательских `[table]/[tr]/[td]` из постов. Это не layout, а контент пользователя — таблицу не убирать, а переводить её классы (`bbcode-tr`, `bbcode-td`) с Bootstrap-утилит на свои и убирать инлайн `tableStyle`/`tdStyle` (параметры из поста — через CSS-переменные/санитизацию, отдельным подходом, не 1:1 в классы).

#### Правило 2. В токены — только цвета (обязательно для новых токенов)
Уже записано в «Единой схеме хедеров» («токены — только цветовые», размеры/паддинги — литерально в классах), но файл этому не следует. Факт на 2026-11-17: `theme-variables.css` — 380 определений, 298 уникальных имён; из них цветовых — 144, геометрии (паддинги/зазоры/размеры/радиусы/тени/opacity/font-size/weight/line-height/letter-spacing) — 154. То есть почти половина токенов — геометрия, которую по правилу там быть не должно. Базовые токены (`--primary-color`, `--border-color`, `--link-color` и др.) вообще живут не здесь, а в `index.css:1–115` — при переносе цветов это учитывать.
- Новые токены — только цвета (включая цвет текста/фона/бордера; тень — цветовая часть через токен, геометрия тени — литерально в правиле). Новые `--*-size`, `--*-padding`, `--*-radius`, `--*-gap` не заводить.
- Существующие геометрические токены — заморозить: не удалять одним махом (сломается рендер), новые не добавлять, при касании файла переводить значение литерально в класс и удалять токен.
- Дефекты токенов к исправлению при следующем касании файла: дубль `--topic-post-skeleton-footer-border` (строки 316–317, идентичные); `--forum-view-btn-ghost-hover-text` дважды внутри `[data-theme='dark']` с конфликтующими значениями (`#f1f5f9`, затем `#0f172a` — работает только за счёт порядка, первое значение равно цвету hover-фона, т.е. невидимый текст при перестановке); нет базового определения у `--last-post-name-color` (только dark `:415` и neutral `:477`) и `--author-date-color` (только dark `:416`); 7 цветовых токенов названы не как цвета (`--category-head-text`, `--category-subtitle-text`, `--forum-footer-text`, `--forum-view-btn-ghost-text`, `--forum-view-btn-primary-text`, `--stats-item-muted`, `--stats-item-text`).
- Хардкод hex/rgb вне `theme-variables.css` (в `src/styles/*.css`): `author-meta.css` — 8 (`:161–162` `#edeef0`/`#1e293b`, `:168`, `:178` `#ffffff` — живые), `topic-view.css` — 3 (`:513` `#6c757d`, `:515` `#fff`, `:1196` `#198754`) + 17 `rgba()/rgb()` (в основном тени `rgba(0,0,0,…)`, но и нейтральные литералы `:448,452,1060–1062`), `layout.css` — 4 (`:120` `#f59e0b`, `:141` `#ffc107`, `:142`, `:150` `#000000`), `forum-stats.css` — 1 (`:196` `#b91c1c`), `utilities.css` — только fallback в `var()` (безопасно). Чистые (0 hex): `forum-breadcrumbs.css`, `forum-index.css`, `forum-pagination.css`, `forum-view.css`, `topic-row.css`.

#### Карта повторяющихся элементов: где повторяется, чем отличается
Один элемент — один владелец (компонент + один CSS-модуль). Модификатор — только расположение/состояние, не новый вид. Различия между страницами — в данных и модификаторах, а не в дублировании разметки.

| Элемент | Владелец | Где повторяется | Отличия по страницам |
|---|---|---|---|
| Хлебные крошки | `ForumBreadcrumbs.jsx` + `forum-breadcrumbs.css` (`.forum-breadcrumbs`) | `TopicHeader`, `CategoryPage`, `ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage`, `TopicPage`, `AdminPage`, `DraftsPage`, `MembersPage`, `NotificationsPage`, `ProfilePage`, `TopicFormPage` | Только на странице топика — обёртка `.forum-breadcrumbs__wrapper` + модификатор `.forum-breadcrumbs--topic`; везде иначе — голый `.forum-breadcrumbs`. Внутри — всё ещё react-bootstrap `Breadcrumb` (хвост). |
| Пагинация | `ForumPagination.jsx` + `forum-pagination.css` (`.forum-pagination`) | Списки (`CategoryPage`, `ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage`), топик (`TopicHeader`, `TopicActionsBar`), `AdminPage`, `MembersPage`, `NotificationsPage`, `ProfilePage` | Внутри — **нативные `ul/button`** с 2026-12-08 (`5beeca27`); прежний RB `Pagination` убран. Классы `.page-item/.page-link` — собственные (стили в `forum-pagination.css`), не Bootstrap. Остаток: `CategoryPage` всё ещё обёрнута в `<nav id="forum-pagination-bottom" class="forum-view-pagination">` (`CategoryPage.jsx:317`) вместо модификатора `.forum-pagination-view` — п.5 Спринта A не сделан. `.forum-pagination-topic` — компактная строка внутри хедера топика. |
| Хедер страницы | `.category-header` (+ `#forum-view-header`) в `forum-view.css` | `CategoryPage` + 3 списка тем (один и тот же корень `#forum-view`, различие — `data-forum-id`: id категории vs `active-topics`/`new-replies`/`subscriptions`) | Actions внутри хедера — только на `CategoryPage`; описание — только у категории; у списков — только заголовок. Не путать с `.category-group-header` главной — это другая сущность (полоса группы, см. «Единую схему хедеров»). |
| Хлебные крошки (верхние) | обёртка `<nav id="topic-breadcrumbs-top" aria-label="breadcrumb">` вокруг `ForumBreadcrumbs` | каждая страница с крошками: CategoryPage + списки (`.forum-view-breadcrumbs`), TopicPage (`TopicHeader`, id в topic-view.css), TopicFormPage и MembersPage (id без класса), DraftsPage (`.drafts-page__breadcrumbs`), NotificationsPage (`.notifications-breadcrumbs`) | **Отступ снизу крошек — `margin-bottom: 1rem` — несёт ТОЛЬКО эта обёртка** (id задаёт 1rem в topic-view.css; страница со своим классом дублирует то же значение в своём модуле). Сам компонент `ForumBreadcrumbs` по контракту (`forum-breadcrumbs.css`) имеет `margin: 0` — «spacing is the page's business». Голый `<ForumBreadcrumbs/>` без обёртки = крошки вплотную к контенту; так уже случалось на `/notifications` (2026-12-11) и на TopicFormPage. Деталь: нижние крошки топика — `#topic-breadcrumbs-bottom` (margin-top/bottom через `--topic-reply-margin-top`), не путать с верхними. Для `/notifications` пинит `check-notifications-page`; остальные страницы — по этому правилу при касании. |
| Радиус кнопок | `--btn-radius: 6px` (theme-variables.css, рядом с `--card-radius`) | `.ui-btn` база + все модификаторы (`--sm/--lg/--regular`, outline-варианты) в `ui.css` | **ОДНА переменная на все кнопки приложения** — как `--card-radius` для карточек, это осознанное геометрическое исключение из «токены — только цвета»: работа токена — быть единственным общим значением. Модификаторы радиус не перебивают (было: база 6px vs `--regular/--lg` 0.75rem — сведено 2026-12-11; `.ui-btn--pill` 50rem удалён там же — пилюльных кнопок нет). Новая кнопка = `.ui-btn` + вариант, радиус не задаётся. Кастомная тема переопределяет `--btn-radius` один раз — и все кнопки перекраиваются разом. |
| Сабтайтл (шапка колонок) | `.category-subtitle` (`forum-view.css`) / `.category-group-subtitle` (`forum-index.css`) | Списки + категория / главная | Один дизайн (алиасы `--category-subtitle-bg/-text` на цвета хедера группы), но два класса: `.category-subtitle` — для страниц списков, `.category-group-subtitle` — для групп главной. На ≤768px оба `display:none`. |
| Строка топика | `TopicRow.jsx` (`.topic-item`, `topic-row.css`) — **единственный владелец** (сведено в Спринте A, 2026-11-20) | `CategoryPage` (включая скелетоны `:248–252`), `ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage` | Различия — только пропсами: на категории колонка категории скрыта (`showCategoryInColumn={false}`-семантика), чекбокс — только в manage-режиме. Остаток долга: мёртвый CSS `.forum-item--topic` в `forum-index.css` ещё не удалён (JSX его не использует) — убрать при следующем касании категории. Историческая справка о двух владельцах — аудит 2026-11-17 ниже по журналу. |
| Строка форума (главная) | `.forum-item` (`forum-index.css`) | Только `MainPage` | Похожа на строку топика внешне (заголовок + счётчики + last post), но другая сущность: форум, а не топик. Есть описание, счётчики topics/posts, нет мини-пагинации и unread-логики топиков. С `.forum-item--topic` не объединять — вариант `--topic` это строка топика, а не форума. |
| Last Post / AuthorMeta | `AuthorMeta.jsx` + `LastPostInfo.jsx` + `author-meta.css` (`.author-meta`, `.last-post-strip`) | `MainPage`, `CategoryPage` (через обе строки топиков), `TopicRow` | Главная: тайтл темы + дата/автор. Категория и списки: только дата + автор (`.last-topic-link` не рендерится, тайтл уже в первой колонке). Мобильная полоса — единый класс `.last-post-strip`; хром правится только в `topic-row.css`. |
| Management toolbar | `.management-toolbar-*` (`forum-view.css`) | `CategoryPage` + 3 списка | Один компонент; чекбокс-колонка — константа 32px + 10px gap в хедере и строках; на мобильных — «чип» в правом верхнем углу карточки. |
| Карточка поста | `.topic-post` (`topic-view.css`) | Только `TopicPage` (`TopicPostCard.jsx`) | Повторов нет. Остаток Этапа 3 — не карточка, а `TopicReplyComposer` / `PostInlineEditor` / `TopicModalsContainer` (контракты `.topic-reply*` / `.topic-post-editor*` уже готовы в CSS). |
| Пустое состояние | `ForumEmptyState.jsx` → `.ui-empty-state*` (`ui.css`, с 2026-12-10) | 10 страниц-потребителей (`MainPage`, `CategoryPage`, `ActiveTopicsPage`, `NewRepliesPage`, `SubscriptionsPage`, `DraftsPage`, `NotificationsPage`, `ProfilePage` + профильные табы) | Нативная разметка, 0 react-bootstrap / 0 утилит (пинит `check-shared-ui-components` + `check-forum-empty-state`); списочные страницы передают `className="forum-view-empty-state"`. |
| BBCode / RichEditor | `BBCode.jsx`, `RichEditor.jsx` | Посты, композер ответа, редактор поста, форма новой темы | Отдельный воркстрим, не «перевести в классы 1:1»: часть инлайн-стилей — данные пользователя (`[color]`, `[size]`, параметры `[table]`/`[td]`, свотчи палитры, динамическая ширина), часть Bootstrap-утилит (92 в `BBCode.jsx`) — в рендере пользовательского контента, снятие `bootstrap.min.css` сломает посты, пока они не заменены. |

#### Порядок следующих шагов (обновлено 2026-12-11)

> **⚠️ supersede**: порядок ниже заменяет список от 2026-12-10. Фактическое состояние — «Актуализация 2026-12-11» ниже.

1. **Спринт H** — AdminPage: 5 таблиц → гриды по одной, табы-users/roles/categories/audit/settings/email-templates, `EmailTemplatesSettings`, `TransferRootModal`, `AdminSidebar` RB-`Offcanvas/Tooltip` — в конце; заодно новые долги `AdminSecretsSettings`, `AuditDetailsModal`, `SkeletonDebugPage`. **Админка — последняя по решению владельца.**
2. **Спринт J** — снятие Bootstrap (`bootstrap.min.css` из `main.jsx`, `bootstrap`/`react-bootstrap` из зависимостей) + финальная проверка. До J не снимать: админка ещё на react-bootstrap, а `BBCode` рендерит пользовательский контент.

Спринты A, B, C, D, E, F, G (точечно) и I закрыты; I был выполнен вне очереди 2026-12-05, DesignsTab внутри H — тоже вне очереди. Не-админский остаток на 2026-12-12 — по честному пред-J списку в шапке: легитимные динамики (BBCode инлайн-данные пользователя, `ForumBackground` opacity, `Skeleton` размер, `AvatarUploader` CSS-var размера аватара, якорь поповера репутации), компактные sub-14px исключения бейджей/прогресса и `SkeletonDebugPage` в scope H.

Цифры остатка выше (аудиты 2026-11-17/18) — история. Актуальный пересчёт — «Актуализация 2026-12-09» (HEAD `4f4b2ffd`).

### Расхождения с исходными спринтами (факт vs план)
> Ветвления `isThemeable ? new : old` нет — семантический DOM всегда (решение Этапа 1). Имена ниже — фактические.

- `CategoryPage`: корень `<main id="forum-view">`; header `#forum-view-header` (не `#forum-header`), title `.category-header-title`, список `<section id="forum-topic-list">`, шапка `.category-subtitle` + `.category-col--topic/.category-col--category/.category-col--replies/.category-col--lastpost` (не `.topic-list-header/.topic-column`); пагинация `#forum-pagination-bottom` + `ForumPagination` с модификатором `.forum-pagination-view--card`; `#forum-actions-bottom`/`#forum-breadcrumbs-bottom` нет — только `.forum-view-footer/.forum-view-back`.
- `TopicRow`: pinned → `.is-pinned` (не `.is-sticky`); `data-category-id` на article; колонки views нет; mini-pagination — `.mini-pagination` внутри `.topic-head`.
- Списки тем: отдельных `#*-page/#*-list` нет — общий `#forum-view/#forum-topic-list`, различие только `data-forum-id`.

### Как продолжать в следующей сессии

1. Источник правды — ветка `main` на GitHub (база актуализации 2026-12-12 — HEAD `0024c1ab`; спринт H ведётся на ветке темизации и мержится в `main`). Работай из настоящего клона ветки (`git pull` перед началом); локальные копии и zip-снимки без git-контроля — не источник правды, не верить им.
2. Node (машина Алины, Git Bash): `export PATH="$PATH:/c/nvm4w/nodejs:/c/Users/Alina/AppData/Local/nvm"` → `node v24.14.0`, `npm 11.9.0`. PowerShell-строка с `%NVM_HOME%` в Git Bash не работает.
3. Статус тестов: на момент актуализации 2026-12-09 полный прогон НЕ выполнялся (только статический пересчёт остатка) — первый шаг следующей сессии: `npm run build` + `npm test` и зафиксировать результат здесь. Последняя зафиксированная в документе точка — HEAD `68bb9bc`: build OK, 88 OK, lint 0 ошибок / 15 предсуществующих предупреждений. Учти: в `npm test` с тех пор добавлены проверки `check-shared-ui-components.mjs` (запрет react-bootstrap/инлайн-стилей/Bootstrap-утилит в новом UI) и `check-no-raw-modal.mjs`.
4. Перед чисткой `index.css` — `grep` по `src --include='*.jsx'`: `.forum-table*` и `.empty-state-*` пересекаются с немигрированными страницами; файл до сих пор ~4981 строка, ~283 строки с hex.
5. Новые токены — только `theme-variables.css`, новые правила — только `src/styles/*.css`; `grep -n '!important' src/styles/*.css` должен давать только комментарии.

#### Актуализация 2026-12-11 (HEAD `1fa2aab4` + незакоммиченная работа спринта)

Сверено с кодом (аудит `scripts/audit-theme-debt.mjs` — разовый, ложные срабатывания на своих классах вида `.page-link`/`.ui-*` вычитаются вручную). Реальных не-админских react-bootstrap импортов **не осталось** (кроме комментариев); `style={{` в не-админке — только BBCode данные пользователя + легитимные динамики. `bootstrap.min.css` по-прежнему в `main.jsx` — до Спринта J не снимать.

| Спринт | Статус 2026-12-11 | Что сделано |
|---|---|---|
| **A** (топик) | **ВЫПОЛНЕН** | как в актуализации 2026-12-09 |
| **B** (общие атомы) | **ВЫПОЛНЕН** | `ForumModal` переписан на нативный портал (`.ui-modal*`, `shared-surfaces.css`, тот же публичный API; admin-потребители не тронуты); `ForumRoleBadge`/`ForumCharacterBadge` на `.role-badge` + CSS-тултип `.ui-tooltip`; `ToastProvider` — нативный стек `.ui-toast*`; `ErrorCard` — `.error-card*` без `Card/Collapse`; баннеры (connection/email) и `AvatarUploader` — нативные на токенах. Гейт `check-shared-surfaces`. |
| **C** (MembersPage) | **ВЫПОЛНЕН** | грид + `check-members-page` (был сделан раньше актуализации 2026-12-09) |
| **D** (Notifications/Drafts/TopicForm) | **ВЫПОЛНЕН** | Notifications — `d70351bf`; DraftsPage — на `.drafts-*`, последний `[data-theme='dark']` оверрайд кнопки ушёл в токен `--drafts-back-hover-text` |
| **E** (DM) | **ВЫПОЛНЕН** | `1fa2aab4` (Sprint E) + мобильное/ui правки |
| **F** (Auth + служебные) | **ВЫПОЛНЕН** | `ForgotPasswordForm` на `.ui-form`/`.ui-notice`; `AuthModal` без RB `Button`; logout-модалки (Banned/Deleted/Maintenance) на `.logout-modal*`; `ConfirmModal` на `.ui-btn` |
| **G** (BBCode/RichEditor) | **ТОЧЕЧНО ВЫПОЛНЕН** | RichEditor/SmilesPicker: `.form-control/.form-select` → `.editor-input/.editor-select` (+ `.editor-input--sm`); BBCode инлайн-стили `[color]/[size]/[table]` — данные пользователя, по дизайну спринта остаются |
| **H** (Admin) | **НЕ НАЧАТ**, кроме DesignsTab | осознанно последним (решение владельца). `ForumModal` уже нативный — админка получает его бесплатно; остаток внутри админки прежний |
| **I** (Profile) | **ВЫПОЛНЕН ВНЕ ОЧЕРЕДИ** | как в актуализации 2026-12-09 |
| **J** (снятие Bootstrap) | **НЕ НАЧАТ** | после H |

#### Журнал: пред-H остатки (2026-12-12, база `0024c1ab` в `main`)

Закрыто одним заходом поверх пред-J списка из шапки, админские файлы не тронуты (спринт H идёт на ветке темизации):

- `ForumModal`: `onHide`/`backdrop` через ref, эффект регистрации в стеке только по `[show, stackEntry]` — ре-рендер родителя с inline-`onHide` больше не переставляет стек и не крадёт фокус из полей формы; убран дублирующий React `onKeyDown` на обёртке (Escape владеет document-обработчик с проверкой верхней модалки), Shift+Tab с контейнера диалога уходит на последний элемент, скрытые focusable в ловушке пропускаются. Пины в `check-shared-surfaces`.
- Гейт `check-shared-surfaces`: токен-anchored проверка Bootstrap-утилит по статическим токенам `className` без ложных срабатываний на собственных именах; список файлов дополнен `PostVotersModal`/`RealtimeStatusBanner`; `text-center` в `ForgotPasswordForm` заменён `.forgot-password`.
- A-микрохвост: пагинация категории на `.forum-pagination-view--card`, мёртвый `.forum-item--topic` удалён, спейсер скелетона поста / `opacity-25` / `text-nowrap` — на собственных классах.
- Live code preview: `clearAllCodePreviews()` при разлогине; потраченное превью сбрасывается, когда сохранённый код догнал его текст. Сохранение неприменённого текста превью не сбрасывает (рабочая копия до разлогина).
- Тултип: `aria-describedby` перенесён с хост-span (`display: contents`) на ребёнка через `cloneElement` с сохранением его пропсов.
- Шрифты `shared-surfaces.css`: обычный текст поднят до `0.875rem`; исключения — бейдж переноса, метка первого поста, процент прогресса аватара (см. пред-J список).

#### Актуализация 2026-12-09 (HEAD `4f4b2ffd`)

Пересчёт — той же методикой, что в аудите 2026-11-17/18 (`style={` буквально; Bootstrap-токены в `className` + теги компонентов из `react-bootstrap`; таблицы — `<table>/<Table>/<thead>/<tr>/<th>/<td>`). Дерево на момент пересчёта чистое. **Ложные срабатывания**: счётчик ловит собственные классы с Bootstrap-именами — `.page-item/.page-link` в `ForumPagination` (свои, в `forum-pagination.css`, RB-тегов 0), `nav/nav-tabs/nav-item` в `ForumTabs`, `.form-control/.form-select` в `RichEditor`/`SmilesPicker` (свои правила в `index.css:392+`). Пять файлов упоминают `react-bootstrap` только в комментариях (`AdminAuthProvidersSettings`, `AssetsTab`, `PushSettingsTab`, `CustomSelect`, `MaskPicker`) — реального импорта нет.

Итог: `style={` **277 → 206**; Bootstrap+RB **4596 → 2257** (сырой счётчик, без вычета ложных срабатываний); файлов с реальным импортом `react-bootstrap` **52 → 30**. `bootstrap.min.css` всё ещё в `main.jsx:4`, зависимости не сняты — Спринт J не начат.

| Спринт | Статус | Было → стало / доказательство |
|---|---|---|
| **A** (хвост топика) | **ВЫПОЛНЕН** (2026-11-20), кроме п.5 | `e497e260`…`2b8c36de`. `TopicReplyComposer`/`PostInlineEditor`/`TopicModalsContainer`: 0 `style={{`, 0 RB (по ~2 утилиты-токена осталось). Строки категории сведены к `TopicRow` (`CategoryPage.jsx:301`, скелетоны `:248–252`). **НЕ сделан п.5**: пагинация категории — всё ещё `<nav id="forum-pagination-bottom" class="forum-view-pagination">` (`:317`). Мёртвый CSS `.forum-item--topic` остался в `forum-index.css` — удалить при следующем касании. |
| **B** (общие атомы) | **ПОЧТИ ВЫПОЛНЕН** (2026-12-10) | `5beeca27` Pagination → нативные `ul/button`; `fba47d30` Breadcrumbs → нативный `ol` (+`7c194bdd` единый landmark); `68342f40` Navbar — 0 RB, 0 `style={{`; `55769e79` Layout → свой `.ui-container`. Мёртвый импорт в `ScrollButtons` убран. `ForumEmptyState` → нативная `.ui-empty-state` и `ForumTabs` → `.ui-tabs*` в `ui.css` (2026-12-10, см. журнал ниже; пп.5–6 Спринта B закрыты, робот `check-shared-ui-components` пинит оба). **Осталось**: `ForumModal` (RB `Modal`, 9 тегов — единственный санкционированный), `ForumRoleBadge`/`ForumCharacterBadge` (`Badge`, 0/6 и 1/3), утилиты-токены в `LastPostInfo`/`ForumStats`/`TopicHeader` (по 1–3). |
| **C** (MembersPage) | **НЕ НАЧАТ** | 11 / 164, таблица на месте. Заодно `MembersRowSkeleton` (1 / 35) — скелетон той же таблицы. |
| **D** (Notifications/Drafts/TopicForm) | **ЧАСТИЧНО** | NotificationsPage **готово** (`d00eb575`, 2026-12-03). TopicFormPage **готово** внутри A (`34ab2c5d`; 1 утилита-токен). DraftsPage **не начата** (3 / 93). |
| **E** (DM) | **НЕ НАЧАТ** | `DirectMessages` 33 / 187; `MessagesPage` 0 / 6 — почти готова, добить вместе с E. |
| **F** (Auth + служебные) | **В ОСНОВНОМ ВЫПОЛНЕН** | `00382751` (2026-12-08): login/register/pending/banned/confirm-* на `.ui-state-page`, без `vh-100`. `LoginForm`/`RegisterForm`/`ConfirmPasswordResetPage`/`ConfirmVerificationPage`/`BannedPage` в пересчёте отсутствуют (чисты). Gate-воркстрим 2026-12-09 (ниже) перекрыл white-wall часть. **Осталось**: `ForgotPasswordForm` (0 / 35), `AuthModal` (0 / 24; внутри RB `Button`), logout-модалки `Banned/Deleted/MaintenanceLogoutModal` (по 1 / 19), `ProviderButtons` (только динамический `style={}`). |
| **G** (BBCode/RichEditor) | **ЧАСТИЧНО** | BBCode: утилит **92 → 0** (`aae9d156`, `d5d5abd2`), осталось 24 `style={` — в основном данные пользователя, по дизайну спринта. RichEditor: **20/510 → 5/18** (18 — `.form-control/.form-select` в модалках; переименовать в свои классы или формально принять). Таблица хоткеев: тегов `<table>` нет. Остаток G — точечная проверка overflow-меню/mask-picker и инлайн-данные BBCode, не массовая миграция. |
| **H** (Admin) | **НЕ НАЧАТ**, кроме DesignsTab | `AdminPage` 33 / **751**, все **5 таблиц `<Table hover responsive>` на месте**. `DesignsTab` **готово** вне очереди (свой грид, `DesignsTab.css`, 0 RB; ZIP export/import — HEAD `4f4b2ffd`). Осталось: `EmailTemplatesSettings` 3 / 105, `TransferRootModal` 0 / 55, `AdminSidebar` RB `Offcanvas/OverlayTrigger/Tooltip` (6 тегов; по плану — в конце H). Новые долги админки: `AdminSecretsSettings` (0 / 113), `AuditDetailsModal` (20 / 159). |
| **I** (Profile) | **ВЫПОЛНЕН ВНЕ ОЧЕРЕДИ** (2026-12-05) | `cd914e92` Preview/Edit Dashboard + темизация по финальному DOM, `65b7dd09`. `ProfilePage` и `SecurityTab` в пересчёте отсутствуют; мини-спецификация Спринта 6 уже описывает новый DOM. |
| **J** (снятие Bootstrap) | **НЕ НАЧАТ** | `bootstrap.min.css` в `main.jsx:4`; `bootstrap ^5.3.8`, `react-bootstrap ^2.10.10` в `package.json`; 30 файлов импортируют RB. Уточнение критерия: динамические `style={...}` (`ForumBackground`, `Skeleton`, `GateFormShell`, `ProviderButtons`) — легитимные исключения; считать надо `style={{`. |

**Сделано вне плана (существенно).** Вне спринтов A–J за 2026-11-18…12-09 (289 коммитов) добавлены целые воркстримы, повлиявшие на остаток миграции:

- **Live surface audit F-01…F-23** (`AUDIT_LIVE_SURFACE.md`, `PLAN_LIVE_AUDIT_FIXES.md`, `AUDIT_LIVE_UPDATE_BUGS.md`): скелетоны, AuthorRef DTO как единый источник автора, живые обновления B-01…B-06, goLast-скролл, underline-скоупинг. Часть темы — мигрировались скелетоны по ходу.
- **Инлайн-форма ответа** (`DONE_INLINE_FLOATING_REPLY_FORM.md`, 2026-11-23…Dec): портал-инлайн composer, тосты вместо навигации — это развитие Спринта A, не отдельный спринт.
- **Рост админки** (основная масса коммитов ноября–декабря): Visits & Activity Dashboard + IP dossier/bans (`DONE_ADMIN_VISITS_AND_ACTIVITY_DASHBOARD.md`), Web Push + PWA (`DONE_Web Push.md`), Forum Assets tab, Custom HTML footer, audit-log реорг полностью (CP-1…CP-5, `SPEC_REFACTOR_AUDIT_LOGS.md` → Archive), Smiles/Stickers + Post Reactions (`PLAN_POST_REACTIONS_AND_SMILES_ADMIN.md`), Admin Backups (план, `PLAN_Admin_Backups.md`), Default Settings и design surfaces. Новые табы в основном рождены чистыми на `.ui-*` (VisitsTab, AssetsTab, PushSettingsTab, GatePagesSettings, SmilesTab, ReactionsManager), но дали **новый долг**: `AdminSecretsSettings` (0/113), `AuditDetailsModal` (20/159), `SkeletonDebugPage` (32/21, дев-страница с таблицей).
- **Topic/post extended settings** (`DONE_TOPIC_AND_POST_EXTENDED_SETTINGS.md`, 2026-12-07…08): per-topic/per-post настройки, спойлеры, game-режим, dice-enforcement в BBCode/редакторах.
- **Gate pages + OAuth providers** (`PLAN_Gate_Pages_Whitelist_Leak.md`, 2026-12-09, спринты 1–7 gate-плана): server-side admission, `/gate` bootstrap, `GateShell`/`GateFormShell`, кастомизация gate-страниц в админке, каталог auth-провайдеров (Telegram и др.), no-flash boot, preloader. Перекрывает white-wall часть старого Спринта F; новые файлы — на `.ui-*`, чисты, кроме динамического `style={}` в `GateFormShell`.
- **Прочее мимо плана**: ConfirmEmailChange flow (2026-12-06), RawHtml с исполнением скриптов (`fe76e68d`), Cross-tab sync (BroadcastChannel), motion polish (токены анимации, 2026-12-01), custom spinner с загрузкой в админку (замена Bootstrap-спиннеров), общий `Button` и `CustomSelect` как первые нативные примитивы, enforcement-проверки в `npm test` (shared-ui, no-raw-modal, eslint-запрет сырого `<Modal>`).

**Что осталось (приоритетный остаток на 2026-12-09).** Спринт C (Members + скелетон), Спринт E (DM), Спринт H (AdminPage: 5 таблиц + табы; EmailTemplates, TransferRootModal, `AdminSidebar`-RB в конце), DraftsPage из D, хвосты B (ForumModal, бейджи), хвосты F (ForgotPasswordForm, AuthModal, logout-модалки), точечный остаток G (BBCode инлайн-данные, RichEditor-имена классов), п.5 Спринта A (пагинация категории) + мёртвый `.forum-item--topic`, новые долги вне исходного списка (`AdminSecretsSettings`, `AuditDetailsModal`, `SkeletonDebugPage`, `ErrorCard` 7/61 и `EmailVerificationBanner` 0/52 — в аудите 2026-11-17 были «не начато», прогресса нет). Спринт J — последним, после всего выше.

#### Журнал: NewRepliesPage — ForumEmptyState + ForumTabs (2026-12-10, Спринт B, пп.5–6)

> Триггер — страница «Новые ответы» (`/new-replies`): сама `NewRepliesPage.jsx` по аудиту 2026-12-09 уже чистая (0 инлайн-стилей, 1 утилита-токен), Bootstrap остался только в двух её общих компонентах. Оба мигрированы по плейбуку (один компонент — build+тест — следующий), вид — 1:1 из текущих computed-стилей (Bootstrap CSS + проектные оверрайды сняты как спецификация). Бизнес-логика не тронута.

- **`ForumEmptyState.jsx`** — убраны `Card`/`Card.Body` из react-bootstrap и утилиты `mb-4/mb-2/mb-0/small/mt-4/d-flex/justify-content-center`. Нативная разметка `.ui-empty-state` / `__body` / `__icon` / `__title` / `__desc` / `__actions` (правила — `src/styles/ui.css`, рядом с `.ui-card`): геометрия Bootstrap `.card`/`.card-body` (flex-column, `padding: 1rem`, `flex: 1 1 auto`, `min-width: 0`, `word-wrap: break-word`, `background-clip: border-box`), цвета/радиус — проектные `.card`-оверрайды (`--card-bg`, `--text-color`, `1rem`), `border: none` от бывшего `.empty-state-card`; h4 — reboot-размер `calc(1.275rem + 0.3vw)` → `1.5rem` с 1200px, вес 300 — дельта панели; `.small` — `0.875em` литерально; все `!important` сняты. Старые `.empty-state-*` из `index.css` удалены. Заодно чинит пустые состояния всех 10 страниц-потребителей.
- **`ForumTabs.jsx`** — убраны Bootstrap-имена `nav/nav-tabs/nav-item/nav-link/active` и утилита `mb-3`. Нативные `.ui-tabs-wrap` / `.ui-tabs` / `.ui-tabs__item` / `.ui-tabs__tab.is-active` / `.ui-tabs__badge` (правила — `src/styles/ui.css`): прежние значения из `index.css` перенесены без изменений, включая три темы и пины цветов `!important` (кастомный дизайн больше не может перекрасить лейблы — теперь имена не Bootstrap); добавлены недостающие веса Bootstrap reboot/`.nav-link` (button-reset: `font-family/margin/line-height/text-transform`, `cursor: pointer`, `text-decoration: none`) и `margin-bottom: 1rem` вместо `mb-3`. Старые `.forum-tabs*` и каскад `.nav-tabs .nav-link` из `index.css` удалены.
- **Enforcement**: `check-shared-ui-components.mjs` — оба компонента добавлены в покрытые check'и 1–3 (react-bootstrap/инлайн/`style={{`/утилиты запрещены), в запрещённые утилиты добавлены `nav/nav-tabs/nav-item/nav-link/active`; `check-forum-empty-state.mjs` — правила ищет в `ui.css`, пинит `.ui-empty-state*` и запрет возврата `Card`/утилит; `check-scrollbar-theme.mjs` — `.ui-tabs-wrap` теперь в `ui.css` (в белом списке скрытых поверхностей рядом с `index.css`).
- **Проверка**: `npm run build` OK; полный `npm test` (все контрактные скрипты + ESLint) — exit 0. Остаток по странице: 0 Bootstrap-классов, 0 react-bootstrap, 0 инлайн-стилей. Визуальная сверка на живом стенде — за владельцем (значения сняты статически).

#### Журнал: MembersPage — новый DOM по макету владельца (2026-12-10, Спринт C)

> Триггер — макет владельца (скрины «Список»/«Карточки»): это НЕ миграция 1:1 из плейбука, а осознанный редизайн оболочки страницы по SPEC §17–37. Правила плейбука при этом соблюдены: один DOM без `isThemeable`-веток, только семантические классы в `src/styles/members.css`, цвета — токены, геометрия — литералы, ни одного текста ниже 14px, Bootstrap не тронут глобально. Бизнес-логика не тронута, кроме контракта чтения ниже.

- **Страница и скелетон** (`MembersPage.jsx` 11/164 → 0/0, `MembersRowSkeleton.jsx` 1/35 → 0/0): таблица → один семантический DOM — `<main id="members-page" data-view="list|cards">`, `<header id="members-header">`, `<form id="members-filters">` (`.members-search-input`, `.members-sort-select`), пилюли ролей, `<section id="members-list">` + сортировочный хедер, `<article id="member-{id}" class="member-item" data-user-id data-group-id>`, пагинация снизу. Оба лейаута («Список» и «Карточки») — один DOM, переключение через `data-view` на корне; ≤768px перестраивает любой режим в одну колонку, ≤993px список врапается в две строки. Вид-стор: прежний свитч `member_view_style` (`table`/`stacked`) сохранён как персист (`stacked`→карточки, `table`→список) — сохранённое предпочтение переживает редизайн. Онлайн — живой presence-map страницы: зелёная точка на аватаре + «Online now» вместо времени в обоих лейаутах; явный UI-гейт DM повторяет `ProfileHeaderActions` (пермишен + не pending + не себе + не забаненному). Валюта из макета НЕ добавлена — в модели данных её нет (будущее изменение); счётчик игровых постов рендерится только при `enableGameTopics`, как в профиле. `.members-table-*` в `index.css` оставлены живыми: их последний потребитель — `SkeletonDebugPage` (Спринт H).
- **Бэкенд-контракт** (`GET /api/aerun/users`): строка несёт `game_post_count` (тот же счётчик, что в профиле); добавлен фильтр `?role=` по хранимому id роли (ДО нарезки страницы, конверт считает отфильтрованный борд); в конверт добавлен `roleCounts` — итоги по ролям по поисковому сужению БЕЗ ролевого фильтра (пилюля не должна схлопывать счётчики остальных). Тесты: `TestPublicMembersListRoleFilter` (4 сценария), whitelist-пин (11→12 полей) в `user_profile_test.go`.
- **Размер страницы — 36** (решение владельца, 2026-12-10): в режиме «Карточки» четыре карточки в ряд на десктопной ширине, и при прежних 30 последняя строка каждой страницы оставалась с двумя карточками и двухкарточным гэпом. Публичный борд получил СВОЮ константу `membersListPerPage = 36` + `parseMembersPagination` (тот же clamp-контракт: дефолт и потолок — 36, запрос большего клампится, не уважается) в `user_profile.go`; staff-список остался на своих 30 (`adminListDefaultPerPage`/`adminListMaxPerPage` в `admin_users.go`) — конверты одинаковые по дизайну, но размеры страниц отвечают разным лейаутам и не должны тащить друг друга. Фронт размер не шлёт (`fetchMembers` только `page`), поэтому правка серво-онли. Пин: `TestPublicMembersListPageSize` (default/clamp/garbage/explicit-10). Попутно по плейбуку: hex-литералы `members.css` (`#22c55e/#16a34a/#4ade80/#0f172a`) → токены `--member-online-dot/--member-online-text/--members-chip-active-text` в `theme-variables.css` (значения те же; dark-оверрайды — в dark-блоке токенов), мобильные пилюли ролей `0.8rem` → `0.875rem` (пол страницы 14px); `!important` на пилюлях оставлен осознанно — база `.ui-tabs__tab` в `ui.css` сама запинена `!important` (санкционированно), обычным способом не перебить. Enforcement в `check-members-page.mjs` усилен пинами токенов + запретом hex и суб-14px шрифтов в `members.css`.
- **Enforcement**: новый `check-members-page.mjs` (`test:members-page` в `npm test`) — запрет react-bootstrap/инлайн-стилей/Bootstrap-утилит/табличной разметки в странице и скелетоне, пины id/классов оболочки, `fetchMembers({…, role})` и `roleCounts`, `game_post_count` в маппере, `.member-item` у скелетона.
- **Проверка**: `npm run build` OK; `go test ./internal/platform/pocketbase/ -run TestPublicMembersList|TestMemberListOrder` OK; полный `npm test` — см. коммит. Визуальная сверка на живом стенде (три темы × три ширины × оба лейаута) — за владельцем.

---

## Исполнительный плейбук: как мигрировать ОДИН компонент

> Этот раздел — главный. Если спринт и плейбук расходятся, прав плейбук.

### Шаг 0. Возьми ровно один компонент

- Один компонент = один JSX-файл (+ его CSS-модуль, если он есть) или один логический блок внутри большого файла (например, один таб админки).
- Не бери два компонента за раз, не «заодно» правишь соседние файлы. Контекст теряется именно так.
- Прочти спринт целиком, потом SPEC этой страницы (если есть), потом сам файл.

### Шаг 1. Зафиксируй, как выглядит «до»

- Открой страницу в трёх темах (`dark` / `light` / `neutral`) и на трёх ширинах (десктоп, ≤993px, ≤768px), если есть живой стенд. Нет стенда — читай CSS как спецификацию: итоговые computed-стили элемента = истина.
- Выпиши для компонента: что видно, какие состояния есть (hover, focus, disabled, active, unread, empty, loading, error), какие элементы прячутся на мобиле.
- Если сомневаешься, как выглядит элемент, — не гадай: напиши в отчёте, что не удалось сверить. Угаданный стиль — это переделка глазами Алины.

### Шаг 2. Составь инвентарь: что именно переезжает

В файле компонента выполни `grep` и выпиши в отчёт (короткой таблицей, не прозой):

- `style={{...}}` — каждый инлайн-стиль с его значениями;
- Bootstrap-утилиты в `className` — каждый класс;
- `react-bootstrap` — каждый импортированный компонент и каждый его JSX-тег;
- `<table>` / `<Table>` — каждая таблица;
- `id` и `className`, которые уже есть и используются в JS или CSS (их нельзя молча удалять).

### Шаг 3. Переведи Bootstrap-правила в значения

Bootstrap-класс — это не магия, а готовое CSS-правило. Бери значение из `bootstrap.min.css` / `src/index.css` и переноси литерально. Опорная таблица (самое частое):

| Было | Становится (значение — в класс, литерально) |
|---|---|
| `m-0..5`, `mt-*/mb-*/ms-*/me-*/mx-*/my-*` | `margin[-*]`: `0 / 0.25rem / 0.5rem / 1rem / 1.5rem / 3rem` |
| `p-0..5`, `pt-*/pb-*/ps-*/pe-*/px-*/py-*` | `padding[-*]`: та же шкала |
| `d-none / d-block / d-flex / d-grid / d-inline-flex` | `display: none / block / flex / grid / inline-flex` |
| `flex-row / flex-column`, `flex-wrap`, `flex-grow-1 / flex-shrink-0` | `flex-direction / flex-wrap / flex` — теми же значениями |
| `justify-content-start/center/end/between/around` | `justify-content: flex-start / center / flex-end / space-between / space-around` |
| `align-items-start/center/end/baseline/stretch` | `align-items` — теми же значениями |
| `gap-0..5` | `gap`: шкала отступов |
| `text-start / text-center / text-end` | `text-align: left / center / right` |
| `text-muted` | `color: var(--secondary-color)` (в этом проекте muted — secondary, см. журнал) |
| `text-decoration-none` | `text-decoration: none` |
| `fw-light / fw-normal / fw-medium / fw-semibold / fw-bold` | `font-weight: 300 / 400 / 500 / 600 / 700` |
| `fs-6..1` | `font-size`: `1rem / 1.25rem / 1.5rem / 1.75rem / 2rem / 2.5rem` |
| `small` | `font-size: 0.875rem` |
| `rounded / rounded-1/2/3 / rounded-circle / rounded-pill` | `border-radius: 0.375rem / 0.25rem / 0.5rem / 1rem / 50% / 50rem` |
| `border / border-top/...` | `border[-*]: 1px solid var(--border-color)` — цвет сверяй с оригиналом, не гадай |
| `shadow-sm / shadow` | `box-shadow`: значение из Bootstrap (`0 .125rem .25rem rgba(0,0,0,.075)` / `0 .5rem 1rem rgba(0,0,0,.15)`) |
| `w-100 / h-100` | `width / height: 100%` |
| `text-truncate` | `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` |
| `visually-hidden` | полный набор правил visually-hidden, а не `display: none` |
| `btn / btn-primary / btn-outline-primary / btn-outline-secondary / btn-danger / btn-sm / btn-lg` | именной класс кнопки: цвета — из `index.css` (`.btn-primary` и др.) через токены; размеры — литерально (`padding`, `font-size`, `border-radius`) |
| `Card / Card.Body / Card.Header` | `section`/`div` с тем же `border / border-radius / background / padding` |
| `Form.Control / Form.Select / Form.Check` | нативный `input`/`select`/кастомный чекбокс по образцу `.topic-select-input` |
| `Modal` | `ForumModal` (обёртка; сам `ForumModal` мигрируется в спринте B) |
| `Badge` | именной класс бейджа с цветом по роли/состоянию через токены |
| `Table` | см. шаг 6 — таблицы не переводятся 1:1 |

Если класса нет в таблице — открой `bootstrap.min.css`, найди его правило и скопируй значения. Не подбирай «на глаз».

### Шаг 4. Вынеси в именной класс

- Один элемент — один именной класс в духе готовых модулей (`forum-view.css`, `topic-row.css`, `author-meta.css`): `.members-search-input`, `.notification-item`, `.dm-message-content`. Не `.item1`, не `.custom-1`.
- Все значения — литерально из шага 3. Не округляй, не «улучшай».
- Специфичность — плоская: один-два класса, `(0,1,0)`–`(0,2,0)`. Без `!important` в нативных модулях — никогда, даже в медиа-запросах (каскад решается порядком правил, см. журнал).
- Состояния — модификаторами: `.is-active`, `.is-unread`, `.is-read`, `.is-managing`, `.is-editing`. Состояние — это класс, а не новый элемент.
- JSX-структуру не меняй без нужды. Теги меняются только если этого требует концепт: `<table>` → grid-разметка (шаг 6), `Card` → `section`/`article`, `Button` → `<button class="...">`. Поведение (обработчики, state, API) не трогается вообще.
- Класс, который уже используется в JS (`document.querySelector`, `getElementById`) или в другом CSS, — не удаляй и не переименовывай молча. Добавь новый рядом, старый убери только когда убедился, что его никто не ищет.
- Новый CSS — в модуль своей страницы (`src/styles/*.css`), а не в `src/index.css`. В `index.css` новые семантические правила не добавляются.

### Шаг 5. Цвета — через токены, и сверь все три темы

- Каждый цвет в новом классе — через токен (`var(--...)`). Hex напрямую в правиле — нельзя (кроме случаев, где hex — само значение токена).
- Новый токен — только цвет. Паддинги, размеры, радиусы, тени, шрифты — литералами в классе, не токенами. Существующие геометрические токены заморожены: новые не создавать.
- Токены живут на `body`, не на `:root` (алиасы на `:root` запекаются в светлые значения — см. журнал, «Фикс тёмной темы Категории»). Дефолт — в `body { ... }` в `theme-variables.css`, переопределения — в `body[data-theme='dark'/'light'/'neutral']`.
- Сверь каждый цвет в трёх темах: значение в `light` — дефолт, в `dark` и `neutral` — переопределение. Оригинал — в `index.css` (`:root` и `[data-theme]`-блоки) и в Bootstrap-правилах. Если в одной теме цвет «поплыл» — ищи, какой токен не переопределён, а не добавляй локальный hex.
- Проверь состояния: `hover`, `focus`, `disabled`, `active` — у каждого цвета есть своё значение в оригинале, и оно тоже переезжает в токен/класс.

### Шаг 6. Таблицы — в гриды, а не 1:1

- `<table>`/`<Table>` для раскладки — не переводится класс-в-класс. Она заменяется grid-разметкой по образцу `forum-index.css` / `forum-view.css` / `topic-row.css`:
  - колонки таблицы → `grid-template-columns` с теми же ширинами (фиксированные колонки — фиксированными значениями, как чекбокс-колонка 32px);
  - `thead` → полоса заголовков колонок в духе `.category-subtitle` (тот же дизайн — цветная полоса, small-caps);
  - состояние редактирования строки (`table-active` и подобные) → state-класс, например `.is-editing`;
  - на ≤768px таблица не скроллится горизонтально — она перестраивается в карточки (каждая строка — карточка, подписи полей — через `data-label` или отдельные лейблы).
- Исключение — единственное: `[table]` в BBCode — это контент пользователя, а не раскладка. Там `<table>` остаётся, а инлайн-стили ячеек переводятся на CSS-переменные (см. спринт G).

### Шаг 7. Адаптив — три ширины, без «потом»

- Проверяй каждую мигрированную страницу на трёх ширинах: десктоп (>993px), планшет (≤993px), мобильный (≤768px).
- Что прячется на мобиле — `display: none` в мобильном блоке того же файла (пример: `.category-subtitle` на ≤768px). Что перестраивается — grid → одна колонка; что становится чипом — как чекбокс manage-режима в правом верхнем углу карточки.
- Длинные строки (ники, названия тем, даты) — `overflow-wrap: anywhere` + `min-width: 0` у flex-детей, иначе текст выдавит карточку. Цифры и счётчики — `white-space: nowrap`.
- Media-блоки — ПОСЛЕ базовых правил в том же файле (та же специфичность — решает порядок).
- Сетки на ≤993px сужаются согласованно (образец: счётчики 100px→80px, первая колонка 260px→220px, чекбокс-колонка остаётся 32px).

### Шаг 8. Проверка компонента — что значит «готово»

После каждого компонента, до перехода к следующему:

1. `npm run build` — обязательно, exit 0.
2. `npm test` — цепочка до конца. Если падает проверка, которой не было в списке известных падений (см. «Как продолжать»), — это твоё, чини. Падение в уже известном месте — не твоё, зафиксируй в отчёте.
3. `grep` по изменённым файлам: не осталось `style={{`, Bootstrap-утилит из шага 3 и `react-bootstrap`-импорта (если спринт требует их убрать).
4. `git diff --stat` — только файлы этого компонента (+ его CSS-модуль, + токены, если добавлял). Соседние файлы в diff — признак, что ты взял лишнего.
5. Отчёт (коротко): что сделано, по каким правилам сверялся, что не проверено глазами. Визуальная сверка глазами — за Алиной после аудита, не за тобой.

Компонент НЕ готов, если: build красный; остался инлайн/Bootstrap там, где спринт требует убрать; цвет в одной из тем «поплыл»; на мобиле что-то вылезает за карточку; diff задел соседний компонент.

### Шаг 9. Ловушки — прочитай до начала работы

- **`.post-content a` подчёркивает всё.** Правило `.post-content a { text-decoration: underline }` бьёт и по ссылкам в тексте поста, и по любым `<a>` внутри редактора (см. баг с overflow-меню BBCode, починен в `2e574979`). Элементы внутри `.post-content`, которые не ссылки, — только скоупленными селекторами, без ослабления глобального правила.
- **React-bootstrap рендерит `<a>`.** `Dropdown.Item`, `Nav.Link`, `Pagination.Item` по умолчанию — это `<a>`. Проверяй, во что рендерится компонент, прежде чем стилизовать его как кнопку.
- **Глобальные `a` в `index.css`.** `a { text-decoration: none }` и `a:hover` действуют на всё. Новый класс ссылки должен явно задавать своё `text-decoration` и `color`, иначе его перебьёт глобальное правило.
- **Порядок импортов в `main.jsx`.** Модуль, импортированный позже, выигрывает при равной специфичности. Новый CSS — в конец списка компонентных импортов, если он должен перебивать дубликаты.
- **Токены на `body`.** См. шаг 5: `:root` запекает светлые значения.
- **Мёртвые импорты.** `ScrollButtons.jsx` импортировал `Button` из react-bootstrap и не использовал. После миграции проверяй `grep react-bootstrap` — пустой импорт тоже считается остатком.
- **Legacy-блок `.forum-table*` в `index.css`.** Закомментирован, но частично жив для немигрированных страниц. Не удаляй и не раскомментируй без отдельного аудита.
- **Чекбокс-колонка — 32px + 10px gap.** Константа, см. журнал. Не «резиновая».
- **Мини-пагинация — общий компонент.** `TopicMiniPagination` один на всех; не изобретай вторую.
- **Маски и аватары.** `ForumAuthorAvatar` / маски рендерятся в нескольких местах; меняешь класс — проверь все места.

---
## Спринты: порядок и шаги

> Цифры в скобках — остаток на 2026-11-17 (инлайн `style={` / Bootstrap-утилиты + react-bootstrap-теги, по аудиту; инлайн перепроверены на HEAD `2e574979`). Админка пересчитана 2026-11-18 (HEAD `68bb9bc`) — цифры в Спринте H свежие, метод в подразделе «Пересчёт админки 2026-11-18». Утилиты для страниц авторизации — приближённые, перепроверь `grep` перед работой.
> Соответствие старой нумерации: Этап 1 (главная+каркас) — готов, кроме хвоста (спринт B). Этап 2 (категория+списки) — готов. Этап 3 (топик) — готов, кроме хвоста (спринт A). Этап 4 Members — спринт C. Этап 5 Profile — спринт I (последним). Этап 6 списки — готовы. Этап 7 (уведомления/сообщения/auth/админка + снятие Bootstrap) — спринты D, E, F, H, J.

### Спринт A — Хвост Этапа 3: редактор топика — ✅ ВЫПОЛНЕН (2026-11-20), кроме п.5

> **Факт**: `e497e260`, `978f6548`, `34ab2c5d`, `2b8c36de`; строки категории сведены к `TopicRow`. Осталось: п.5 (пагинация категории — всё ещё `<nav id="forum-pagination-bottom" class="forum-view-pagination">`, `CategoryPage.jsx:317`) и мёртвый CSS `.forum-item--topic` в `forum-index.css`. Подробности — «Актуализация 2026-12-09» в журнале.

Файлы: `src/components/topic/TopicReplyComposer.jsx` (5 / 89), `src/components/topic/PostInlineEditor.jsx` (1 / 40), `src/components/topic/TopicModalsContainer.jsx` (1 / 61). Плюс сведение строк категории и пагинации (ниже).
SPEC: `markdowns/SPEC_forum-topic-view-theme-dom.md`. Контракты `.topic-reply*` / `.topic-post-editor*` уже готовы в CSS.

Шаги — строго по одному:
1. **TopicReplyComposer** — редактор ответа под постом: инлайн и утилиты в именные классы; тулбар и кнопки — по шагу 3 плейбука. Сам `RichEditor` внутри не трогать (спринт G).
2. **PostInlineEditor** — редактор внутри `.post-content`. Ловушка: overflow-меню и mask-picker внутри поста (см. шаг 9 плейбука — баг уже починен, не сломай его своими правилами).
3. **TopicModalsContainer** — модалки топика на `ForumModal` (сам `ForumModal` мигрируется в спринте B — здесь только замена вызовов).
4. **Сведение строк категории к одному `TopicRow`.** `CategoryPage.jsx:344` рендерит строки топиков инлайн как `.forum-item--topic`, а `TopicRow.jsx` (`.topic-item`) — эталон (см. карту повторяющихся элементов). Переведи `CategoryPage` на `TopicRow`, скелетон `:250` — тоже. Комментарий `:387` «same as the TopicRow reference render» после сведения удалить вместе с дублем.
5. **Пагинация категории.** `<nav id="forum-pagination-bottom" class="forum-view-pagination">` → `ForumPagination className="forum-pagination-view"` (модификатор уже есть, см. карту).

Критерий готовности: в трёх файлах — 0 `style={{`, 0 `react-bootstrap`; строки категории — один компонент; `npm run build` + `npm test` без новых падений.

### Спринт B — Хвост Этапа 1: общие атомы — ⚠️ ПОЧТИ ВЫПОЛНЕН (2026-12-10)

> **Факт**: пп.1, 2, 3, 5, 6, 8, 9 закрыты (`5beeca27`, `fba47d30`, `68342f40`, `55769e79`; пп.5–6 — 2026-12-10, см. журнал «NewRepliesPage» выше: `ForumTabs` → `.ui-tabs*`, `ForumEmptyState` → `.ui-empty-state*` в `ui.css`). Осталось: п.4 (`ForumRoleBadge`/`ForumCharacterBadge`/`ForumAuthorAvatar` — RB `Badge`/`Image` местами), п.7 (`ForumModal` — обёртка над RB `Modal`; санкционированный единственный остаток, ESLint это фиксирует).

Порядок внутри спринта — сверху вниз, не перемешивать:
1. **ForumPagination.jsx** — react-bootstrap `Pagination` (6 тегов) → нативные `button`/`a` с `.forum-pagination` (CSS уже есть в `forum-pagination.css`). Модификаторы `.forum-pagination-view` / `.forum-pagination-topic` не трогать — это только расположение.
2. **ForumBreadcrumbs.jsx** — react-bootstrap `Breadcrumb` (3 тега) → `nav` + `ol`/`li` с `.forum-breadcrumbs` (CSS уже есть). Модификатор `--topic` — только расположение.
3. **Layout.jsx** — `Container` (2 тега) + 5 утилит (`small`, `fw-medium`, `py-2`, `text-center`, `mb-0`) → семантические `div`.
4. **ForumRoleBadge / ForumCharacterBadge / ForumAuthorAvatar** — `Badge` / `Image` (1–4 тега) → `span`/`img` с классами; цвета ролей — через токены.
5. **ForumTabs.jsx** — 3 утилиты → класс. ✅ Готово 2026-12-10 (`.ui-tabs*` в `ui.css`).
6. **ForumEmptyState.jsx** — Bootstrap `Card` → `section` с классом. Используется на 8 страницах — проверь все места вызова. ✅ Готово 2026-12-10 (`.ui-empty-state*` в `ui.css`).
7. **ForumModal.jsx** — обёртка над react-bootstrap `Modal` (9 тегов) → нативный `<dialog>` или `div`-модалка с тем же видом (оверлей, центрирование, закрытие по Esc и клику вне). Проверь все вызовы (мобильное меню RichEditor, TopicModalsContainer).
8. **Navbar.jsx** (11 / 94) — самый большой атом, делать последним в спринте: status badge, индикатор, аватар 32px, плейсхолдеры `width: 16`, `cursor: pointer`; цвета ссылок — через токены `--nav-*`.
9. **ScrollButtons.jsx** — убрать мёртвый импорт `Button` из react-bootstrap (логики — 0 строк).

Критерий готовности: `grep -r "react-bootstrap" src/components/common src/components/layout` — 0; в `Navbar.jsx` — 0 `style={{`.

### Спринт C — MembersPage — ✅ ВЫПОЛНЕН (2026-12-10)

> **Факт**: страница переведена на семантический DOM по макету владельца (осознанный редизайн, не 1:1): один DOM, `data-view` переключает «Список»/«Карточки»; пилюли ролей со серверными счётчиками (`?role=` + `roleCounts`), `game_post_count` в строке; валюты в модели нет — не добавлена. Enforcement — `check-members-page.mjs` (`test:members-page`). Подробности — журнал «MembersPage» (2026-12-10) ниже. Старые `.members-table-*` в `index.css` живы ради `SkeletonDebugPage` (Спринт H).

Файл: `src/pages/MembersPage.jsx` (11 / 149, 1 таблица).
SPEC: `markdowns/SPEC_forum-and-members-theme-dom.md`, разделы 17–37 + мини-спецификация в приложении.

Шаги:
1. Фильтры (поиск / сортировка / направление) — `form` с именными классами (`.members-search-input`, `.members-sort-select`, ...).
2. Таблица участников → grid (`.member-item` как `article`, `data-user-id` / `data-group-id`, `.is-online` / `.is-offline`). Образец — шаг 6 плейбука.
3. Пагинация сверху/снизу — `ForumPagination`; breadcrumbs — `ForumBreadcrumbs`.
4. Мобильная версия — карточки, а не скролл.

Ловушки: `.members-table-*` в `index.css:507–566` живёт для этой страницы — переносить в модуль, а не удалять молча; `data-label` для мобильных подписей.

### Спринт D — NotificationsPage + DraftsPage + TopicFormPage (по одной) — ⚠️ ЧАСТИЧНО

> **Факт**: NotificationsPage — готово (`d00eb575`, 2026-12-03); TopicFormPage — готово внутри Спринта A (`34ab2c5d`); DraftsPage — не начата (3 / 93).

1. **NotificationsPage.jsx** (0 / 0 — готово): `Container`/`Card`/`Badge`/`Button`/`Row`/`Col` из react-bootstrap → нативные элементы + именные классы в `notifications.css`; все цвета — через токены `--notif-*` в `theme-variables.css` (три темы). Отклонения от мини-спецификации приложения (она описывает старый DOM): вкладок `user`/`admin` на странице больше нет; имена классов сохранены (`.notification-card`, `.unread-notif`/`.read-notif`), а не `.notification-item` + `.is-read`/`.is-unread`. Общие компоненты (`ForumBreadcrumbs`, `ForumPagination`, `ForumEmptyState`) не трогались — их внутренности на Bootstrap остаются хвостом спринта B.
2. **DraftsPage.jsx** (3 / 91): карточки черновиков (Bootstrap `Card` → `section`; legacy `.forum-group-card` — проверить, прежде чем трогать). Поведение не трогать: Guest-автор никогда, маска сохраняется при публикации.
3. **TopicFormPage.jsx** (0 / 86): форма создания темы; `RichEditor` внутри — не трогать сам редактор (спринт G); submit/cancel.

### Спринт E — DirectMessages + MessagesPage — ✅ ГОТОВО (2026-12-11)

> **Факт**: `DirectMessages` 0 / 0, `MessagesPage` 0 / 0 — оба файла убраны с Bootstrap и инлайн-стилей.

Файлы: `src/components/dm/DirectMessages.jsx`, `src/pages/MessagesPage.jsx`, `src/styles/messages.css` (новый, загружается после `ui.css` в `main.jsx`).

Шаги: `.dm-container`, режимы inbox/chat; список диалогов (`.is-unread`, unread-badge); сообщения sent/received; ввод + отправка; мобильный переход sidebar↔chat.

Итог миграции:
- Семантика: `<main id="messages-page">`, `<section id="dm-container" data-dm-mode>`, `<header id="dm-inbox-header">` / `<header id="dm-chat-header">`, `<section id="dm-chat-messages">`, `<section id="dm-conversation-list">`, строки — `<article id="dm-conversation-{id}" data-conversation-id data-user-id>`, пузыри — `<article id="dm-message-{id}" data-message-id data-message-sender>`.
- Примитивы: карточка — `.ui-card`; отправка — `.ui-btn--primary` в полный размер (была Bootstrap `sm`); удаление в шапке и «загрузить старше» — `.ui-btn--link`; оба счётчика непрочитанных — `.ui-badge--inline` компактно (0.68rem).
- Контраст: корзинка в списке и Edit/Delete в пузыре — без `opacity` (было 0.6/0.5), цвет через `--dm-trash-color` / `--dm-bubble-me-action`.
- Токены: все `[data-theme=…]`-правила пузыря/ссылок/действий из `index.css` переехали в `--dm-*` (`theme-variables.css`, значения по темам те же литералы).
- Десктоп: поле ответа — `rows={4}` + CSS-пол `min-height: 6.5rem` (~4 строки); `autoResize` оставлен, но пол перебивает его инлайн-высоту для короткого текста. На мобильной ширине пол заменён компактным `38px !important`.
- Мобайл: контракт сохранён 1:1 — полноэкранный мессенджер (`100dvh − 56px`, без радиуса, футер скрыт, композер у нижнего края); панель BBCode на мобиле ещё компактнее (иконки 12px, минимальные паддинги).
- Гейт: `scripts/check-messages-page.mjs` (`test:messages-page`, в `npm test`).

Отклонения от мини-спецификации приложения: пузыри путёвок `is-active` у строки нет (активный диалог — отдельное представление `dm-mode=chat`, не строка списка); `dm-message-sent/received` заменены на `data-message-sender` + `.dm-bubble-me/.dm-bubble-peer` (сохранены имена пузырей из `index.css`).

### Спринт F — Auth + служебные страницы — ⚠️ В ОСНОВНОМ ВЫПОЛНЕН

> **Факт**: state pages на `.ui-state-page` (`00382751`, 2026-12-08); формы Login/Register/Confirm* чисты. White-wall часть перекрыта gate-воркстримом 2026-12-09 (`PLAN_Gate_Pages_Whitelist_Leak.md`). Осталось: `ForgotPasswordForm` (0 / 35), `AuthModal` (0 / 24), logout-модалки (по 1 / 19).

Файлы: `src/pages/LoginPage.jsx` (1 / ~21), `src/pages/RegisterPage.jsx` (1 / ~17), `src/pages/PendingPage.jsx` (2 / ~16), `src/pages/BannedPage.jsx` (2 / ~13), `src/components/auth/LoginForm.jsx` (2 / ~51), `src/components/auth/RegisterForm.jsx` (2 / ~61).
Мини-спецификации в приложении.

Шаги: `.auth-card` / `.auth-form` / `.auth-field` / `.auth-submit` / `.auth-link`; white wall (`whitelistMode` + `maintenance-message`); `.system-page` / `.system-card` / `.system-title` / `.system-message` / `.system-actions`.

### Спринт G — BBCode + RichEditor (отдельный воркстрим) — ⚠️ ЧАСТИЧНО

> **Факт**: BBCode — утилит 0 (было 92; `aae9d156`, `d5d5abd2`), осталось 24 `style={` пользовательских данных; RichEditor — 5 / 18 (было 20 / 510), остаток — имена `.form-control/.form-select` в модалках и точечные инлайн-данные. Таблица хоткеев переведена (`<table>` нет).

Файлы: `src/components/common/BBCode.jsx` (28 / 92, 4 raw `<table>`), `src/components/common/RichEditor.jsx` (20 / 510, 1 таблица hotkeys).

Правило спринта: это рендер пользовательского контента, а не раскладка. Здесь нет 1:1-конверсии — менять только то, что не меняет вид постов.

Шаги:
1. `[table]` в BBCode: `<table>` остаётся (контент!), инлайн `tableStyle`/`tdStyle` — на CSS-переменные/санитизацию.
2. `[quote]` уже на токене `--quote-border-color`; инлайн-стиль цвета заголовка цитаты (`BBCode.jsx:694`, `style={{ color: 'var(--primary-color)' }}`) — в токен.
3. Таблица хоткеев в RichEditor → `<dl>`/grid (шаг 6 плейбука).
4. Overflow-меню (56 пунктов) — `<a>` против `as="button"`: решить, не сломав `.post-content a` (см. шаг 9). То же — для mask-picker.
5. Тулбар, кнопки форматирования, состояния disabled/active — по плейбуку.

### Спринт H — AdminPage (ПОСЛЕДНИМ) — ✅ ВЫПОЛНЕН (2026-12-11)

> **Факт**: `AdminPage` — 0 `style={{`, 0 react-bootstrap, 0 `<Table>` (5 таблиц → `.admin-grid*` в `admin-settings.css`, импорт после `ui.css`); все 5 таблиц на гридах (users/roles/groups/categories/audit), формы settings/users/roles/categories — на `.ui-form`/`.ui-switch`/`.admin-check` + `CustomSelect` вместо RB-`Dropdown`; модалки (role/category/user/bulk/confirm-children) и role-radio карточки — на классы `.admin-rolecard*` (JS-hover заменён `.is-selected`/`:hover` CSS). Отдельные файлы: `TransferRootModal` (RB→нативный form/ui-btn), `AuditDetailsModal` (20 инлайнов→`.audit-details-*` в `shared-surfaces.css`, sub-14px подняты до 0.875rem), `AdminSecretsSettings` (Row/Col→CSS-grid, свитчи→`.ui-switch`), `EmailTemplatesSettings` (Card→`.ui-card`, превью iframe→класс; 540px кадр — литерал в классе), `AdminSidebar` (RB `Offcanvas`→нативный drawer с Escape+scroll-lock, `OverlayTrigger`→`TooltipTrigger`), `SkeletonDebugPage` (32 инлайна→`.sk-debug-*`; members-секция рендерит живой `.members-page[data-view='list']` shell, мёртвый блок `.members-table-*` из `index.css` удалён). Новых примитивов: `.ui-btn--danger-solid`, `.ui-btn--success`. Гейты: `check-shared-ui-components` (AdminPage в UI_JSX_FILES + правило базы для `.admin-btn--*`/`.admin-switch--*`, `.ui-form__check` в PURE_HOOK), `check-admin-empty-state` (`.admin-grid` вместо `<Table>`), `check-admin-form-validation` (`--invalid` вместо `isInvalid`). Полный `npm test` exit=0, build OK. Остался только Спринт J.
>
> **Дополнительно (2026-12-11, по скриншоту владельца)**: фикс наезжания в Feature Toggles/Security — общий паттерн `.ui-settings-list`/`.ui-setting` (блочная группа свитч+хинт+поле, разделители `border-top`, без отрицательных отступов) в `ui.css`; применён в features/security и в spoiler-списках топика/поста (`TopicExtendedSettingsSpoilers`, `PostSettingsSpoiler`). Аудит ассоциаций лейбл↔контрол по всему `src/` (136 находок → 0): каждому нативному контролу добавлен `id`, каждому лейблу — `htmlFor` (групповые подписи-списки переведены в `<span>` + `role=group/radiogroup` с `aria-labelledby`); пинит новый гейт `scripts/check-label-input-association.mjs` (`test:label-input-association`, в `npm test`).

Файлы: `src/pages/AdminPage.jsx` (52 / 701, 5 таблиц, 81 тег), `src/components/admin/DesignsTab.jsx` (0 / 67), `src/components/admin/EmailTemplatesSettings.jsx` (4 / 109), `src/components/modals/TransferRootModal.jsx` (0 / 43, модалка передачи рута, вызывается из админки).
SPEC: `markdowns/SPEC_REFACTOR_ADMIN_PAGE_ARCHITECTURE.md` + мини-спецификация в приложении (целевой DOM — Спринт 12). Свежие цифры и метод пересчёта — подраздел «Пересчёт админки 2026-11-18».

Реорг ВЛИТ в `feature/theming` (HEAD `68bb9bc`, мерж `68bb9bc`). Ветка `feature/admin-reorg` больше не направление работы — сверяться не с чем, работать только здесь. Отчёт о том, что построено, — `markdowns/DONE_ADMIN_PAGE_REORGANIZATION.md`; структура и Этапы 2–4 — `markdowns/SPEC_REFACTOR_ADMIN_PAGE_ARCHITECTURE.md`.

Что уже готово (не трогать, не переделывать):
- Обёртка: двухколоночный лейаут `#admin-page.ui-dashboard-layout`, `AdminSidebar` (десктопный collapsible-сайдбар + мобильный Offcanvas), конфиг навигации (`src/config/adminNavigation.js`, `src/navigation/adminNavigationConfig.js`), тест `test:admin-nav-config`.
- Полноширинный лейаут: `Layout.jsx` — для `/admin` рендерит `.admin-main-fullwidth` + `.admin-viewport-wrapper`, футер скрыт (CP-1.1, проверено).
- Карточки: общая система `.ui-card` (`__header`/`__body`/`__footer`/`__title`, модификатор `--spacing`) в `src/styles/ui.css` — на переменных темы (`var(--card-bg)` и т.д.), hex нет. Поверхности уже лежат внутри `.ui-card` — мигрировать содержимое, а не карточку. Вторую карточную систему не изобретать.
- `AdminSidebar.jsx`: 0 инлайн-стилей, 0 Bootstrap-утилит. Остались только 3 RB-тега (`Offcanvas`, `OverlayTrigger`, `Tooltip`) — их замена на свои компоненты входит в этот спринт, в конце, а не в начале.

Что осталось (этот спринт, по одному табу за раз):
- 5 таблиц `<Table hover responsive>` → гриды/карточки (шаг 6 плейбука): users, roles, category groups, categories (с инлайн-редактированием строк), audit log. `responsive` у `<Table>` — это горизонтальный скролл на мобильных, а не адаптив: цель — перестройка в карточки на ≤768px, без скролла таблицы. `table-active` у редактируемой строки → state-класс `.is-editing`. Audit log — только разметка таблицы; поведение (пагинация, обновление, детали) — отдельный документ `markdowns/SPEC_REFACTOR_AUDIT_LOGS.md`, до темизации таба.
- Табы по одному: users (массовое выделение чекбоксами — поведение сохранить), roles (редактор ролей), categories (группы + категории, инлайн-редактирование), audit log, settings, designs, email templates.
- `DesignsTab`: сетка дизайнов сейчас на Bootstrap `Row`/`Col`/`Card` (`Row className="g-4"`, `Col md={6} lg={4}`, `Card shadow-sm h-100`) → свой грид + `.ui-card`. Целевой DOM в приложении исправлен: `.design-card` там больше нет.
- `EmailTemplatesSettings`: формы шаблонов (`Card`/`Alert`/`Form` из react-bootstrap) → свои классы.
- Модалки админки (`TransferRootModal` и диалоги удаления/передачи из `AdminPage`) — в конце спринта, вместе с заменой `Offcanvas`/`Tooltip` в сайдбаре.

Ловушки (не сломать):
- Проверки authority в `AdminPage.jsx` (`canChangeRoleOf`, перепроверка цели при сохранении, `assignableRoles`) — это зеркало серверной матрицы из `admin_users.go`; при переписывании разметки редактора ролей логику не трогать, только классы. Тест `test:admin-role-authority` должен оставаться зелёным после каждого таба.
- `fetchAdminUsers` — вызовы чтения персонала оставить как есть (тест `test:forum-read-contract`).
- Табы переключаются через конфиг навигации (`adminNavigation.js`); не возвращать табы в `AdminPage` (старый `Nav` удалён реоргом).
- После каждого таба: `npm run build` + `npm test` + визуальная проверка таба (десктоп + ≤768px).

### Спринт I — ProfilePage (ПОСЛЕДНИМ) — ✅ ВЫПОЛНЕН ВНЕ ОЧЕРЕДИ (2026-12-05)

> **Факт**: `cd914e92` — Preview/Edit Dashboard + темизация по финальному DOM, `65b7dd09` — фиксы. Цифры ниже — по СТАРОМУ DOM, страница и `SecurityTab` в пересчёте 2026-12-09 отсутствуют.

Файлы: `src/pages/ProfilePage.jsx` (35 / 763, 1 таблица), `src/components/profile/SecurityTab.jsx` (3 / 171) — цифры по СТАРОМУ DOM.
SPEC: `markdowns/SPEC_REFACTOR_PROFILE_PAGE_ARCHITECTURE.md` — governing document for the new DOM. Мини-спецификация в приложении (Спринт 6) описывает старый DOM и переписывается после реорга.

Сначала — реорг профиля по SPEC (Preview + Edit Dashboard, диспетчер ~120 строк, табы по §5.2, атомарное сохранение по §5.3), потом — темизация по финальному DOM. Не темизировать старый DOM: табы overview / reputation / characters / posts / settings / security после реорга не существуют в прежнем виде (соответствие старых табов новым — §5.2 SPEC).

Полноширинный дашборд профиля — на общем механизме с админкой: классы `.admin-main-fullwidth` / `.admin-viewport-wrapper`, условие `isAdminRoute || isProfileEditDashboard` в `Layout.jsx`; новых full-width классов не заводить.

Темизация (по финальному DOM): предпросмотр — карточка + табы about / characters / reputation / posts; дашборд — сайдбар + атомарные карточки (account, characters, preferences, notifications, security, moderation). Reputation history → grid. Формы настроек: поведение сида по серверным значениям не трогать. Аватар — загрузка отдельным эндпоинтом (не смешивать с профилем).

### Спринт J — Снятие Bootstrap — ⏳ НЕ НАЧАТ

> **Факт**: `bootstrap.min.css` в `main.jsx:4`; обе зависимости в `package.json`; 30 файлов импортируют `react-bootstrap`. Критерий уточнён: динамические `style={...}` (`ForumBackground`, `Skeleton`, `GateFormShell`, `ProviderButtons`) — легитимные исключения, считать надо `style={{`.

Только когда `grep` даёт 0 по всем трём проверкам:

- `grep -r "react-bootstrap" src/` — 0;
- `grep -r "style={{" src/` — 0;
- Bootstrap-утилиты из шага 3 плейбука в `className` — 0.

Шаги:
1. Убрать `bootstrap.min.css` из `src/main.jsx`.
2. Убрать `bootstrap` и `react-bootstrap` из `package.json` (`package-lock.json` — пересобрать через `npm install` на машине Алины, не руками).
3. Прогон: `npm test` + `npm run build`; финальный чек-лист (раздел ниже).

---
## Зависимости между спринтами

```
Спринт A (хвост топика)
    ↓
Спринт B (общие атомы)
    ↓
Спринт C (Members)
    ↓
Спринт D (Notifications / Drafts / TopicForm)
    ↓
Спринт E (DM)
    ↓
Спринт F (Auth + служебные)
    ↓
Спринт G (BBCode / RichEditor — можно параллельно с C–F, не пересекается)
    ↓
Спринт H (Admin — реорг влит в feature/theming)
    ↓
Спринт I (Profile)
    ↓
Спринт J (снятие Bootstrap)
```

---
# 4. Спецификации по страницам — что уже есть

Существуют 3 подробные спецификации в `markdowns/`:

| Спецификация | Покрывает |
|-------------|----------|
| `SPEC_forum-index-theme-dom.md` | **Forum Index** — главная страница (`/`). Категории, форумы, статистика |
| `SPEC_forum-and-members-theme-dom.md` | **Forum View** — страница категории (`/category/:id`) + **Members View** — участники (`/members`) |
| `SPEC_forum-topic-view-theme-dom.md` | **Topic View** — просмотр темы (`/topic/:id`) |

Эти спецификации являются **основным источником истины** для DOM-контракта. Агент ОБЯЗАН прочитать соответствующую спецификацию перед началом работы над компонентом.

---

# 5. Спецификации по страницам — что нужно создать

Для страниц, **не** покрытых существующими спецификациями, агент должен следовать общим принципам из раздела 1 файла `SPEC_forum-index-theme-dom.md` и нижеприведённым мини-спецификациям в этом документе.

Страницы, для которых нужны DOM-спецификации (мини-спецификации приведены в приложении «Справочные мини-спецификации»):

1. **Profile** (`/profile/:uid`) — профиль пользователя
2. **Active Topics** (`/active-topics`) — активные темы
3. **New Replies** (`/new-replies`) — новые ответы / непрочитанные
4. **Subscriptions** (`/subscriptions`) — подписки
5. **Notifications** (`/notifications`) — уведомления
6. **Topic Form** (`/category/:id/new-topic`) — создание темы
7. **Messages** (`/messages`, `/messages/:uid`) — личные сообщения
8. **Login** (`/login`) — вход (также «белая стена для гостей» при `whitelistMode`)
9. **Register** (`/register`) — регистрация
10. **Pending** (`/pending`) — ожидание подтверждения
11. **Banned** (`/banned`) — заблокирован
12. **Admin** (`/admin`) — панель администратора
13. **Members** (`/members`) — список участников
14. **Drafts** (`/drafts`) — список черновиков 

---

---

## Справочные мини-спецификации (целевые DOM)

Целевые DOM из исходных спринтов 5–12. Рамка `isThemeable` в них — устаревшая: семантический DOM теперь всегда, веток нет. Имена классов — фактические, сверены с журналом; где мини-спецификация расходится с кодом, прав код и карта повторяющихся элементов в аудите.

# Спринт 5 — Members View (MembersPage)

## Спецификация
**Основной источник:** `markdowns/forum-and-members-theme-dom-spec.md`, разделы 17-37

## Файлы

### [ИЗМЕНИТЬ] `src/pages/MembersPage.jsx`

**Целевой DOM при `isThemeable`:**
```
<div id="members-page" class="members-page">
  <nav id="members-breadcrumbs-top">...</nav>
  <header id="members-header">
    <h1 class="members-title">{t('nav.members')}</h1>
  </header>
  <nav id="members-pagination-top" class="members-pagination is-top">...</nav>
  <form id="members-filters">
    <div class="members-search">
      <label class="members-filter-label" for="members-search-input">...</label>
      <input id="members-search-input" class="members-search-input" ...>
    </div>
    <div class="members-sort">
      <label class="members-filter-label">...</label>
      <select class="members-sort-select">...</select>
    </div>
    <div class="members-sort-direction">
      <label class="members-filter-label">...</label>
      <select class="members-sort-direction-select">...</select>
    </div>
    <div class="members-filter-actions">
      <button class="members-filter-submit">...</button>
    </div>
  </form>
  <div id="members-list">
    <div class="members-list-header">...</div>
    <div class="member-list">
      <article id="member-{userId}" 
               class="member-item member-{userId} group-{groupId} [is-online] [is-offline]"
               data-user-id="{userId}" data-group-id="{roleId}">
        <div class="member-user">
          <a class="member-avatar" href="/profile/{uid}"><img ...></a>
          <span class="member-online-indicator" aria-label="Online"></span>
          <a class="member-name" href="/profile/{uid}">{nickname}</a>
        </div>
        <div class="member-title">{role name}</div>
        <div class="member-reputation">{N}</div>
        <div class="member-posts">{N}</div>
        <div class="member-registered"><time>...</time></div>
        <div class="member-last-visit"><time>...</time></div>
      </article>
    </div>
  </div>
  <nav id="members-pagination-bottom" class="members-pagination is-bottom">...</nav>
  <nav id="members-breadcrumbs-bottom">...</nav>
</div>
```

**Примечание:** MembersPage поддерживает два вида: table и stacked (карточки). При `isThemeable` оба варианта должны использовать одинаковые семантические классы. Тема сама решает через CSS как отображать.

## Критерий готовности
- Чек-лист из раздела 48 `forum-and-members-theme-dom-spec.md` → Members View

---

# Спринт 6 — Profile (ProfilePage)

## Мини-спецификация (актуальный DOM после реорга и темизации)

Страница профиля (`src/pages/ProfilePage.jsx` — тонкий диспетчер) разделена на два режима (см. `SPEC_REFACTOR_PROFILE_PAGE_ARCHITECTURE.md`):
1. **Preview Mode (`ProfilePreviewLayout`)** — публичный предпросмотр (только чтение) внутри стандартного контейнера (`?mode=preview` или чужой профиль по умолчанию).
2. **Edit Dashboard Mode (`ProfileDashboardLayout`)** — полноширинный двухколоночный дашборд (`.admin-main-fullwidth` / `.admin-viewport-wrapper` в `Layout.jsx`) для владельца (по умолчанию) или модератора (`?mode=edit`), на общей базе `.ui-dashboard-layout` / `.ui-sidebar` / `.ui-card` + модификаторы `.profile-*` в `src/styles/profile.css`.

### Целевой DOM: Preview Mode

```html
<div class="profile-preview-page [profile-preview-page--embedded]">
  <nav class="forum-breadcrumbs">...</nav>
  <h1 class="profile-page-heading">...</h1>
  <div class="profile-preview-grid [profile-preview-grid--centered]">
    <div class="profile-preview-grid__sidebar">
      <section class="ui-card profile-card">
        <header class="ui-card__header profile-card__header">
          <h2 class="ui-card__title">...</h2>
        </header>
        <div class="profile-user-card__body">
          <div class="profile-user-card__avatar-wrap">
            <img class="profile-user-card__avatar" ... />
          </div>
          <div class="profile-user-card__info">
            <div class="profile-user-card__identity">
              <h3 class="profile-user-card__nickname">...</h3>
              <p class="profile-user-card__status">...</p>
            </div>
            <div class="profile-header-actions">...</div>
            <div class="profile-user-card__stats">
              <div class="profile-user-card__stat">...</div>
              <div class="profile-user-card__stat profile-user-card__stat--end">
                <div class="profile-user-card__rep-row">...</div>
              </div>
            </div>
            <div class="profile-user-card__role">...</div>
          </div>
        </div>
      </section>
    </div>

    <div class="profile-preview-grid__main">
      <div class="profile-tabs" role="tablist">
        <button class="profile-tabs__tab [is-active]" role="tab">...</button>
      </div>
      <!-- Активный таб: About / Characters (.profile-characters-grid > .profile-char-card)
           / Reputation (.profile-rep-grid > .profile-rep-head + .profile-rep-row[.is-highlighted])
           / Posts (.posts-history-list > .profile-post-item) -->
    </div>
  </div>
</div>
```

### Целевой DOM: Edit Dashboard Mode

```html
<div id="profile-dashboard" class="ui-dashboard-layout profile-dashboard">
  <aside id="profile-sidebar" class="ui-sidebar profile-sidebar [ui-sidebar--collapsed | ui-sidebar--expanded]">
    <div class="ui-sidebar__header">...</div>
    <nav class="ui-sidebar__nav">
      <div class="ui-sidebar__group [is-collapsed | is-open]" data-group="{groupId}">
        <button class="ui-sidebar__group-header">...</button>
        <div class="ui-sidebar__group-items">
          <button class="ui-nav-item [ui-nav-item--active is-active]" data-tab="{tabPath}">...</button>
        </div>
      </div>
    </nav>
  </aside>

  <!-- Мобильный drawer (<992px): .profile-offcanvas-backdrop + .ui-offcanvas.profile-offcanvas -->
  <div class="ui-dashboard-content profile-dashboard__content">
    <div class="ui-mobile-toggle-bar">...</div>
    <div class="ui-dashboard-body">
      <header class="profile-dashboard-header">...</header>
      <div class="profile-tab" data-tab="{activeTab}">
        <!-- Встроенный Preview (.profile-preview-embedded) либо атомарная карточка .ui-card.profile-card -->
      </div>
    </div>
  </div>
</div>
```

### Публичный Theme API (`src/styles/profile.css`)

```
#profile-dashboard, #profile-sidebar
.profile-preview-page, .profile-preview-grid, .profile-page-heading
.profile-card, .profile-card__header, .profile-dirty-badge
.profile-user-card__body, .profile-user-card__avatar, .profile-user-card__nickname,
.profile-user-card__status, .profile-user-card__stats, .profile-user-card__rep-row,
.profile-user-card__role, .profile-header-actions
.profile-tabs, .profile-tabs__tab.is-active
.profile-characters-grid, .profile-char-card[data-character-id]
.profile-rep-grid, .profile-rep-head, .profile-rep-row.is-highlighted, .profile-rep-value-badge
.profile-post-item, .profile-posts-filter
.profile-dashboard, .profile-sidebar, .profile-offcanvas, .profile-tab[data-tab]
.profile-security-providers, .profile-security-panel, .profile-device-row
```

---

# Спринт 8 — Уведомления (NotificationsPage)

## Мини-спецификация

```
<div id="notifications-page" class="notifications-page">
  <nav id="notifications-breadcrumbs-top">...</nav>
  <header id="notifications-header">
    <h1 class="page-title">...</h1>
    <div class="page-actions">
      <button class="mark-all-read-btn">...</button>
      <button class="delete-all-btn">...</button>
    </div>
  </header>
  <nav class="notifications-tabs">
    <button class="notification-tab [is-active]" data-tab="user">...</button>
    <button class="notification-tab [is-active]" data-tab="admin">...</button>
  </nav>
  <nav id="notifications-pagination-top">...</nav>
  <div id="notifications-list">
    <article class="notification-item notification-{type} [is-read] [is-unread]"
             data-notification-id="{id}">
      <div class="notification-icon">...</div>
      <div class="notification-content">
        <div class="notification-title">...</div>
        <div class="notification-message">...</div>
        <time class="notification-date">...</time>
      </div>
      <div class="notification-actions">
        <button class="notification-mark-read">...</button>
        <button class="notification-delete">...</button>
      </div>
    </article>
  </div>
  <nav id="notifications-pagination-bottom">...</nav>
</div>
```

### State-классы
- `.is-read` / `.is-unread` на `.notification-item`
- `.notification-{type}` — type класс: `notification-topic_reply`, `notification-reputation_change`, etc.

---

# Спринт 9 — Создание темы (TopicFormPage)

## Мини-спецификация

```
<div id="topic-form-page" class="topic-form-page">
  <nav id="topic-form-breadcrumbs-top">...</nav>
  <header id="topic-form-header">
    <h1 class="page-title">{t('topic.create_topic')}</h1>
  </header>
  <form id="topic-form" class="topic-form">
    <div class="topic-form-field topic-form-title">
      <label class="topic-form-label">...</label>
      <input class="topic-form-input">
    </div>
    <div class="topic-form-field topic-form-description">
      <label class="topic-form-label">...</label>
      <input class="topic-form-input">
    </div>
    <div class="topic-form-field topic-form-character">
      <!-- character selector -->
    </div>
    <div class="topic-form-editor">
      <!-- RichEditor -->
    </div>
    <div class="topic-form-actions">
      <button class="topic-form-submit">...</button>
      <button class="topic-form-cancel">...</button>
    </div>
  </form>
</div>
```

---

# Спринт 10 — Личные сообщения (MessagesPage + DirectMessages)

## Мини-спецификация

```
<div id="messages-page" class="messages-page">
  <div id="dm-container" class="dm-container [dm-mode-inbox] [dm-mode-chat]">
    <!-- Inbox mode -->
    <div class="dm-sidebar">
      <div class="dm-sidebar-header">...</div>
      <div class="dm-conversation-list">
        <div class="dm-conversation [is-active] [is-unread]" 
             data-conversation-id="{id}" data-user-id="{uid}">
          <div class="dm-conversation-avatar">...</div>
          <div class="dm-conversation-info">
            <span class="dm-conversation-name">...</span>
            <span class="dm-conversation-preview">...</span>
            <time class="dm-conversation-date">...</time>
          </div>
          <span class="dm-conversation-unread-badge">...</span>
        </div>
      </div>
    </div>
    
    <!-- Chat mode -->
    <div class="dm-chat">
      <div class="dm-chat-header">
        <div class="dm-chat-user">...</div>
      </div>
      <div class="dm-chat-messages">
        <div class="dm-message [dm-message-sent] [dm-message-received]" 
             data-message-id="{id}">
          <div class="dm-message-avatar">...</div>
          <div class="dm-message-content">...</div>
          <time class="dm-message-date">...</time>
        </div>
      </div>
      <div class="dm-chat-input">
        <div class="dm-chat-editor">...</div>
        <button class="dm-chat-send">...</button>
      </div>
    </div>
  </div>
</div>
```

---

# Спринт 11 — Аутентификация и служебные страницы

## Мини-спецификации

### LoginPage
```
<div id="login-page" class="login-page auth-page">
  <div class="auth-card">
    <form class="login-form auth-form">
      <div class="auth-field auth-email">...</div>
      <div class="auth-field auth-password">...</div>
      <button class="auth-submit login-submit">...</button>
      <a class="auth-link auth-forgot-password">...</a>
    </form>
    <div class="auth-footer">
      <a class="auth-link auth-register-link">...</a>
    </div>
  </div>
</div>
```

### RegisterPage
```
<div id="register-page" class="register-page auth-page">
  <div class="auth-card">
    <form class="register-form auth-form">
      <div class="auth-field auth-nickname">...</div>
      <div class="auth-field auth-email">...</div>
      <div class="auth-field auth-password">...</div>
      <button class="auth-submit register-submit">...</button>
    </form>
    <div class="auth-footer">
      <a class="auth-link auth-login-link">...</a>
    </div>
  </div>
</div>
```

### LoginPage — White Wall for Guests (`whitelistMode` + `showMaintenanceMessage`)
```
<div class="system-page">
  <div class="system-card">
    <div class="alert alert-warning maintenance-message">...сервисное сообщение техработ (опционально)...</div>
    <div class="login-form">...</div>
  </div>
</div>
```

### PendingPage
```
<div id="pending-page" class="pending-page system-page">
  <div class="system-card">
    <h2 class="system-title">...</h2>
    <p class="system-message">...</p>
    <div class="system-actions">...</div>
  </div>
</div>
```

### BannedPage
```
<div id="banned-page" class="banned-page system-page">
  <div class="system-card">
    <h2 class="system-title">...</h2>
    <p class="system-message">...</p>
    <div class="system-actions">...</div>
  </div>
</div>
```

---

# Спринт 12 — Админка (AdminPage + DesignsTab)

## Мини-спецификация

Админка менее приоритетна для кастомизации пользовательскими темами, но должна быть адресуемой через CSS (администратор может захотеть стилизовать её под свой форум).

Навигация панели построена на полноэкранном дашборде с двухколоночным лейаутом (`ui-dashboard-layout`), адаптивным сайдбаром (`AdminSidebar`: десктопный collapsible-сайдбар + мобильный Offcanvas drawer) и общими BEM-классами `.ui-*`.

Статус 2026-11-18 (реорг влит, HEAD `68bb9bc`): обёртка готова — сайдбар, навигация, full-width (`Layout.jsx`, CP-1.1), система `.ui-card`. Содержимое табов — ещё таблицы `<Table hover responsive>` (5 штук, 81 тег); целевые классы ниже (`.admin-user-item`, `.admin-category-item` и т.д.) пока НЕ существуют в коде — их создаёт этот спринт, не искать их в текущей разметке.

```html
<div id="admin-page" class="ui-dashboard-layout">
  <!-- Десктопный сайдбар (>=992px) -->
  <aside id="admin-sidebar" class="ui-sidebar [ui-sidebar--collapsed | ui-sidebar--expanded]">
    <div class="ui-sidebar__header">
      <button class="ui-sidebar__toggle-btn" aria-label="Toggle sidebar">...</button>
      <h2 class="ui-sidebar__title">...</h2>
    </div>
    <nav class="ui-sidebar__nav" aria-label="...">
      <div class="ui-sidebar__group [is-collapsed | is-open]" data-group="{groupId}">
        <button class="ui-sidebar__group-header" aria-expanded="[true|false]">
          <span class="ui-sidebar__group-title">
            <svg class="ui-sidebar__group-icon">...</svg>
            <span>...</span>
          </span>
          <svg class="ui-sidebar__group-chevron [ui-sidebar__group-chevron--collapsed]">...</svg>
        </button>
        <div class="ui-sidebar__group-items">
          <button class="ui-nav-item [ui-nav-item--active is-active]" data-tab="{tabPath}">
            <span class="ui-nav-item__icon"><svg>...</svg></span>
            <span class="ui-nav-item__label">...</span>
          </button>
        </div>
      </div>
    </nav>
  </aside>

  <!-- Мобильный Offcanvas drawer (<992px) -->
  <div class="offcanvas offcanvas-start ui-offcanvas">
    <div class="offcanvas-header ui-offcanvas__header">
      <div class="offcanvas-title ui-offcanvas__title">...</div>
      <button class="btn-close">...</button>
    </div>
    <div class="offcanvas-body ui-offcanvas__body">
      <nav class="ui-sidebar__nav">
        <!-- Та же структура групп и элементов .ui-sidebar__group -->
      </nav>
    </div>
  </div>

  <!-- Основная область контента -->
  <div class="ui-dashboard-content">
    <!-- Мобильная плашка переключения меню (<992px) -->
    <div class="ui-mobile-toggle-bar">
      <button class="admin-mobile-toggle-btn" aria-label="...">
        <svg class="ui-mobile-toggle-icon">...</svg>
        <span>...</span>
      </button>
      <span class="ui-mobile-toggle-current">...</span>
    </div>

    <div class="ui-dashboard-body">
      <nav id="admin-breadcrumbs" class="forum-breadcrumbs">...</nav>

      <!-- Active tab content -->

      <!-- Settings tab -->
      <div class="admin-settings-tab">...</div>

      <!-- Designs tab -->
      <div class="admin-designs-tab">
        <div class="admin-designs-settings">...</div>
        <div class="admin-designs-list">
          <div class="ui-card" data-design-id="{id}">
            <div class="ui-card__header">
              <div class="ui-card__title">...</div>
              <div class="ui-card__status">...</div>
            </div>
            <div class="ui-card__body">...</div>
            <div class="ui-card__footer">...</div>
          </div>
        </div>
      </div>

      <!-- Users tab -->
      <div class="admin-users-tab">
        <div class="admin-users-filters">...</div>
        <div class="admin-users-list">
          <div class="admin-user-item" data-user-id="{uid}">...</div>
        </div>
      </div>

      <!-- Roles tab -->
      <div class="admin-roles-tab">...</div>

      <!-- Categories tab -->
      <div class="admin-categories-tab">
        <div class="admin-category-groups">
          <div class="admin-category-group" data-group-id="{id}">...</div>
        </div>
        <div class="admin-categories-list">
          <div class="admin-category-item" data-category-id="{id}">...</div>
        </div>
      </div>

      <!-- Audit tab -->
      <div class="admin-audit-tab">
        <div class="audit-log-list">
          <div class="audit-log-item">...</div>
        </div>
      </div>
    </div>
  </div>
</div>
```

---

---

## Финальный чек-лист (бывший спринт 15)

## Чек-лист

### Стандартные темы (dark / light / neutral)
- [ ] Все 17 страниц визуально идентичны состоянию до рефакторинга
- [ ] Нет лишних `id` или семантических классов в DOM
- [ ] Нет CSS-конфликтов от `themeable.css`
- [ ] Bootstrap layout не нарушен

### Themeable с пустым CSS
- [ ] Все 17 страниц отображаются корректно
- [ ] Семантические `id` и `class` присутствуют в DOM
- [ ] `data-*` атрибуты присутствуют на сущностях
- [ ] State-классы переключаются корректно (`.is-pinned`, `.is-online`, etc.)

### Themeable с тестовым CSS
- [ ] Кастомный CSS успешно стилизует элементы по семантическим классам
- [ ] Кастомный JS может обращаться к элементам по `id` и `data-*`

### Функциональность
- [ ] Все ссылки работают
- [ ] Пагинация работает на всех страницах
- [ ] Breadcrumbs работают
- [ ] Real-time обновления работают (новые посты, уведомления)
- [ ] Подписки работают
- [ ] Реакции работают
- [ ] Цитирование работает
- [ ] Редактирование/удаление постов работает
- [ ] Модерация работает
- [ ] Создание темы работает
- [ ] Личные сообщения работают
- [ ] Профиль: все табы работают
- [ ] Админка: все табы работают
- [ ] Preview mode (`?preview_design=`) работает

### Мобильная вёрстка
- [ ] Все страницы корректно отображаются на мобильных устройствах
- [ ] Адаптивная навигация работает
- [ ] Таблицы/списки корректно скроллятся

### Accessibility
- [ ] `aria-label` на интерактивных элементах не ухудшен
- [ ] `alt` на аватарах сохранён
- [ ] Семантические HTML-элементы (`<nav>`, `<header>`, `<main>`, `<footer>`, `<article>`, `<section>`) используются корректно

---

---

## Правила для агентов

> Этот раздел заменяет старые «Общие правила» (isThemeable-ветки, «сохранять Bootstrap-классы», «не запускать build») — те правила устарели и противоречат журналу.

### Что ДЕЛАТЬ

1. **Читать плейбук, спринт и SPEC** перед началом работы над компонентом.
2. **Один компонент за раз.** После него — `npm run build` + `npm test` + короткий отчёт.
3. **Семантический DOM всегда.** `id` на структурных контейнерах, `data-*` на сущностях (`data-topic-id`, `data-post-id`, `data-user-id`, `data-group-id`, `data-category-id`, `data-forum-id`), state — классами `.is-*` по реальным данным из модели.
4. **Значения — литерально из оригинала** (Bootstrap / `index.css`). Не округлять, не «улучшать».
5. **Цвета — через токены; новые токены — только цвета.** Геометрия — литералами в классе.
6. **Проверять три темы и три ширины** (десктоп / ≤993px / ≤768px).
7. **Если не можешь сверить вид — напиши в отчёте**, что не сверено. Не гадай.

### Что НЕ делать

1. **НЕ менять бизнес-логику** — ноль изменений в state management, API-вызовах, useEffect, обработчиках событий, маршрутизации.
2. **НЕ использовать `!important`** в нативных модулях (`src/styles/*.css`) — никогда, даже в медиа-запросах.
3. **НЕ переписывать файл целиком и НЕ брать два компонента за раз.**
4. **НЕ удалять классы/`id`, которые ищет JS или CSS**, без проверки.
5. **НЕ добавлять новые правила в `src/index.css`** и новые токены геометрии.
6. **НЕ запускать `firebase deploy`** и подобные команды. `npm run build` и `npm test` — можно и нужно.
7. **НЕ придумывать новые состояния/классы** без данных из модели.
8. **НЕ привязывать тему к тексту** — подписи и лейблы бывают на разных языках; тема стилизует по классу, не по тексту.
9. **НЕ рендерить пустые контейнеры** — нет данных, нет элемента.
