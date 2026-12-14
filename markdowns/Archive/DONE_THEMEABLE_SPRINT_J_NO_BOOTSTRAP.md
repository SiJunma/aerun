# Sprint J — снятие Bootstrap (feature/theming)

Дата: 2026-12-14. Ветка `feature/theming`, коммит слияния main `854e083`
(отдельный, до работ; theming оказалась предком main — merge без
конфликтов). Базовая зелень до правок: `npm test` exit 0, `npm run
build` exit 0 (CSS 605.46 KB), предсуществующий lint-warning в
SandboxCanvas.jsx:140 оставлен как есть.

## Аудит зависимостей от Bootstrap (найдено)

1. Импорт `bootstrap/dist/css/bootstrap.min.css` в `src/main.jsx:4` —
   единственный. Импортов react-bootstrap в `src/` не было (кроме
   `TopicPage.jsx.legacy_backup`).
2. Reboot-эффекты жили целиком на Bootstrap: глобального
   `box-sizing`, элементных reset'ов (margin заголовков/p/списков,
   шрифты форм, `img/svg vertical-align`, `hr`, table defaults) в
   своих стилях **не было** — измерено паритет-снимком (computed
   `boxSizing=content-box`, шрифт Arial/13.33px у кнопок без своих
   классов, `line-height: normal`).
3. Утилитарных/компонентных Bootstrap-классов в JSX-разметке **нет**
   (точная проверка по токенам className: вся разметка на `.ui-*`;
   `page-item/page-link`, `badge-*`, `modal-inner-card` —
   собственные имена проекта со своими CSS-правилами).
4. Собственные стили с Bootstrap-именами в `index.css` (легаси,
   не Bootstrap): `.btn/.btn-primary/.btn-outline-*`, `.card`,
   `.form-control/.form-select/.form-check-*/.form-range`,
   `.modal-content/.modal-header .btn-close`, `.dropdown-*`,
   `.input-group*`, `.text-muted/.text-primary/.text-secondary`,
   `.badge-theme`, `.navbar*`, `.breadcrumb*`, `.list-group-item`,
   `.gap-2` — в JSX ни один не используется (формы на `.ui-form__*`,
   кнопки на `.ui-btn*`); правила мертвы, оставлены как есть (вне
   scope спринта, кроме таблиц контента — см. ниже).
   `--bs-form-check-bg-image` переименован в `--form-check-bg-image`.
5. `var(--bs-*)`: `--bs-gray-700` без фолбэка (`index.css`, admin
   group badge) → литерал `#495057`; `--bs-success/--bs-danger/
   --bs-warning/--bs-info` с фолбэками → литералы тех же значений;
   `--bs-offcanvas-*` в `ui.css` — никто не читал, удалены.
6. Транзитивная зависимость: `Skeleton.jsx` импортировал
   `prop-types` (пришёл через react-bootstrap) → PropTypes убран,
   формы задокументированы в JSDoc. `vite.config.js` manualChunks
   `ui: ['react-bootstrap','bootstrap']` удалён.
7. Админский HTML баннера (`#forum-banner`, RawHtml из записи
   дизайна) несёт Bootstrap-классы `container mt-4 mb-2` и
   `d-none d-lg-block` — пользовательский контент владельца,
   реализован scoped-правилами `.forum-banner …` (см. паритет).
8. Токены: `index.css` держал 28 базовых токенов на
   `:root/[data-theme=dark]/[neutral]`; `theme-variables.css` —
   472 на `body/[data-theme=*]`. Пересечений по именам не было
   (кроме `--loading-spinner-color` в одном правиле) — все 26
   базовых токенов перенесены в `theme-variables.css` с теми же
   значениями по темам (body=light-значения, dark/light/neutral
   блоки), легаси-блоки из `index.css` удалены.
9. `TopicPage.jsx.legacy_backup` — мёртвый монолит; по решению
   владельца 2026-12-14 удалён, комментарии в `TopicPage.jsx`
   (строки 1654, 1711–1718) переписаны по смыслу без отсылки к

## Таблица контента постов

Парсер (`BBCode.jsx` ALLOWED_ATTRS включает `class`) и санитайзер
(`utils/text.js`) пропускают class-атрибут — Bootstrap-классы таблиц
в `[html]` доживают до рендера. Реализованы в `index.css` в области
`.bbcode-content` на токенах темы: `.table`, `.table-responsive`,
`.table-striped`, `.table-bordered`, `.table-hover`, `.table-sm`
(старые нескоупленные `.table*`-правила, которыми красились
когда-то табличные поверхности приложения, заменены — живые таблицы
приложения идут через `.hotkeys-table`/модульные CSS). Фикстура в
песочнице: `fixtures/bbcodePosts.js`, пост `table` (story
`bbcode/table`) — добавлены `[html]`-таблицы с этими классами.

## Паритет (Playwright, dev-стенд, Chromium)

Эталон до/после: главная + login × {dark, light, neutral} + mobile
dark (390px), computed 27 свойств у ключевых узлов (body,
заголовки, p, img, button, a), скриншоты.
Ограничения стенда: песочница `/sandbox/*` гостю недоступна
(редирект на главную, нужны права дизайнера и бэкенд) — истории
песочницы до/после не снимались; страницы темы/профиля/админки
требуют авторизации — не снимались.

- Сразу после снятия импорта: 17 диффов на снимок (reboot: box-sizing,
  шрифты форм, line-height body, vertical-align img) + mobile
  баннер (рейл `d-none d-lg-block` не скрывался).
- После точечного reboot-поднабора в `index.css` (элементные
  правила: box-sizing, margin=0 текстовым блокам, размеры/вес
  заголовков, шрифты форм inherit, img/svg middle, table/caption/th,
  hr) и scoped-правил баннера: **0 диффов по всем 7 снимкам,
  scrollHeight совпал до пикселя (desktop 1466, mobile 2513)**.
  Скриншоты после визуально идентичны эталону.

## Гейты

- `npm test` exit 0 до и после (полный набор + линтер; остался
  только предсуществующий warning SandboxCanvas).
- Новый гейт `scripts/check-no-bootstrap.mjs` (`npm run
  test:no-bootstrap`, встроен в `npm test`): нет импортов
  bootstrap/react-bootstrap в `src/`, нет `--bs-*`, нет Bootstrap
  классов в JSX className (явные паттерны; табличные классы в
  пользовательском HTML постов — allowlist `POST_CONTENT_TABLE_CLASSES`),
  нет пакетов в `package.json`. Проба: в `App.jsx` временно внесено
  `className="d-flex mt-3 text-center …"` → гейт FAILED exit 1
  (3 нарушения), после отката — OK exit 0.
- Существующие гейты с Bootstrap-инвариантами не менялись: они уже
  запрещали react-bootstrap/утилиты локально; общий гейт их покрывает.

## Числа

- Токены: `theme-variables.css` 472 → **498** уникальных; в
  `index.css` базовых токенов не осталось (2 формачек-токена —
  не тема). Панель Variables в dev и проде теперь считает по одному
  источнику (комментарий в SandboxVariablesPanel.jsx обновлён).
- CSS-бандл: 605.46 KB → **376.54 KB** (−228.92 KB, gzip 90.77 →
  60.42 KB).
- Пакеты `bootstrap`, `react-bootstrap` удалены из `package.json`
  и lock-файла (`npm uninstall`); grep по `package.json`/
  `package-lock.json`/`vite.config.js` чист.

## Что проверить глазами владельцу

1. Песочницу с правами дизайнера: story `bbcode/table` в трёх темах
   на desktop и mobile (фикстура с `[html]`-таблицами) + панель
   Variables (число токенов dev vs prod).
2. Страницы, недоступные гостю на стенде: тема с постами, профиль,
   участники, уведомления, ЛС, админка (вкладки, включая дизайны),
   модалки — reboot-поднабор элементный, классовые правила проекта
   специфичнее и должны выигрывать; риск только у мест, где раньше
   margin/headings давал UA+Bootstrap каскад иначе.
3. Кастомные дизайны: карточки с кастомным CSS, рассчитанным на
   Bootstrap-переменные (`--bs-*`) или утилиты в их собственном
   `customCss`, — больше не подхватятся; проверить сохранённые
   дизайны.
4. Админский HTML шапки (`#forum-banner`) в других дизайнах —
   scoped-правила покрывают только фактически используемые классы
   текущего баннера (`container`, `mt-4`, `mb-2`, `d-none`,
   `d-lg-block`).

   файлу; исключение в `scripts/audit-theme-debt.mjs` снято.
