# PLAN: Кастомные поля профиля — журнал реализации



> Спецификация: `markdowns/CONCEPT_CUSTOM_PROFILE_FIELDS.md` (§11 дефолты приняты,

> §12 — приёмка). Ветка: `feature/custom-profile-fields` (поверх merge

> `feature/theming` + `main`). Scope v2 (§10 концепта) не делается.



## Журнал



### 2026-12-12 — пустой таб Additional Fields скрывается



Вкладка Additional Fields показывалась всегда, даже когда у актора нет ни

одного редактируемого поля (нет определений, ни одно не видно, ни одно не

`owner_can_edit`): пустая форма и Save, отвечающий «нет изменений». Теперь

пункт — data-gated поверх permission-дерева: статический конфиг навигации

по-прежнему говорит, кому таб РАЗРЕШЁН (владелец / `edit_others_profile` у

staff), а видимость решает проекция. `useProfileForm` отдаёт

`customFieldsLoaded` (выставляется после ответа проекции, в том числе после

ошибки, и сбрасывается при смене uid); `ProfilePage` строит `navGroups` С

учётом settled-состояния и выкидывает пункт `additional-fields`, когда

проекция осела пустой. Пока запрос в полёте, пункт остаётся (без фликера), но

пустая карточка при этом ничего не рендерит (`ProfileAdditionalFieldsCard`

возвращает `null` при пустом наборе) — закрыт и bookmark-путь

`?tab=additional-fields`. Закладка на скрытый таб резолвится обычным

`resolveDashboardTab` в preview.



### 2026-12-12 — метадата в драфтах, как в постах



Карточка драфта в топике рендерится сквозь тот же `TopicPostCard`, что и

пост, но её локальный DTO автора собирался на клиенте (`decorateDraft` в

`TopicPage.jsx`) и потому не нёс `custom_fields` — метадата молча пропадала

до публикации, а после publish терялась ещё раз, на конвергенции

оптимистичного поста с ответом сервера.



Сервер: `draftPayload` теперь несёт `author_custom_fields` — post-проекцию

автора для читателя (active + `show_in_posts` + visible + непустое; deleted —

пусто), разрешённую новым `authorCustomFieldsForReader`, который переиспользует

батч `attachAuthorCustomFields`, чтобы проекции драфта и поста не могли

разъехаться. Это НЕ profile-проекция: поле без `show_in_posts` в драфт не

попадает, а visibility считается per-reader и для самого автора (§3.2 — владелец

не исключение; драфт приватна, читатель — автор, чужие значения не светятся).

Все чтения драфта обновлены: upsert-ответ, `GET /topics/{id}/draft`,

`GET /topics/{id}/context` и фид `/me/drafts` (там набор разрешается один раз

на весь фид — все строки свои).



Фронт: `decorateDraft` кладёт `author_custom_fields` в DTO карточки;

publish-путь прокидывает его в оптимистичный `buildAuthorDTO(charId,

customFields)`; `convergedAuthorDTO` предпочитает серверный набор ответа

публикации с фолбэком на драфтовый (тот же порядок, что у маски, F-18/F-22).

Обычный реплай без драфта оптимистичную метадату не показывает до ответа

сервера — клиентского источника post-проекции без нового эндпоинта нет, а

profile-проекцию на пост-карточку штамповать нельзя.



Тест `TestDraftCarriesPostCustomFields`: upsert/get/context/feed отдают набор

с `discord`, `profile_only` и `staff_secret` (вне роли автора) отсутствуют, их

значения не встречаются в payload вообще; publish-ответ декорированного поста

несёт тот же набор. Пины в `check-drafts-and-settings` (три клиентских хопа) и

`check-profile-fields` (серверный контракт + переиспользование батча).



### 2026-12-12 — Additional Fields вынесены в отдельный таб



Форма кастомных полей больше не является частью «Данных аккаунта»: добавлен

второй уровень сайдбара профиля `additional-fields` («Дополнительные поля»)

между Account Data и Masks. Для владельца пункт виден после Account; для staff

он находится в Moderation после account и требует именно

`edit_others_profile` — прав на ник/аватар/статус/подпись недостаточно, потому

что отдельный таб обещает форму чужих значений. Пункт скрывается для deleted-

профиля; переход по `?tab=additional-fields` резолвится живым navigation

config, а не отдельным роутером.



Секция из `ProfileAccountCard` удалена целиком и перенесена в

`ProfileAdditionalFieldsCard` с собственным заголовком, unsaved badge, кнопкой

Save и сохранением контракта `pf-<key>`/`data-profile-field` на каждой строке.

Серверная проекция значений не менялась. `saveCustomFieldsTab` теперь

полностью самостоятелен: сам показывает success/error/no-changes тосты и

перечитывает публичный DTO после успешной команды. `saveAccountTab` больше не

вызывает кастомный сейв и не считает кастомные правки причиной «есть что

сохранять» на аккаунтной вкладке.



Гейты: `check-profile-nav-config` пинит новый путь в owner/staff деревьях,

staff-доступ только через `edit_others_profile`, отсутствие формы в

`ProfileAccountCard` и наличие её в новой карточке; `check-profile-fields`

перенёс контракт на новую поверхность и сохраняет пины проекции/перечитывания;

`check-shared-ui-components` включил карточку в инвентарь `.ui-*` поверхностей.



### 2026-12-12 — доделки по брифу (P0/P1/P2)



**P0 — скрытое поле протекало владельцу через форму.** Проекция

`GET /users/{id}/profile-fields?mode=edit` отдавала владельцу ВСЕ активные поля

со значениями, помечая невидимые `can_edit: false` + `hidden_reason:

not_visible` — форма рендерила их disabled с замком, а значение лежало в ответе.

Прямое нарушение §3.2/§5. Фикс на сервере: для владельца проекция — allowlist:

поля, которые он не видит по `visibility` ИЛИ не может править

(`owner_can_edit = false`), в ответ не попадают вообще (ни определение, ни

значение). Видимое, но нередактируемое поле показывается в карточке под статами

как обычно (публичный DTO его отдаёт) — просто без контрола в форме. Staff-

проекция чужого профиля не изменена: админ-контекст по-прежнему получает всё.

На фронте удалены ветки `not_visible`/`owner_cannot_edit` из

`ProfileAccountCard` (единственный живой reason у staff — `deleted`, для него

заведён ключ `profile.custom_field_deleted`; мёртвые ключи словаря

`custom_field_not_visible`/`custom_field_owner_locked` заменены им). Fallback

сида в `useProfileForm` переписан: успешная проекция — единственный источник

(пустой ответ = «ничего редактируемого», не повод брать публичный DTO с

проставленным `can_edit: true`), упавший запрос сидит пустой набор.



**P1 — превью после сохранения показывало лишнее.** Зеркало в

`saveCustomFieldsTab` пересобирало `custom_fields` из всех редактируемых

определений без фильтра: поле с `show_in_profile = false` появлялось в карточке

до перезагрузки, а staff после правки скрытого поля чужого профиля видел его

значение в публичной карточке. Заменено перечитыванием публичного DTO

(`invalidateUserProfileCache` + `fetchUserProfile` + `setViewedProfile`) —

карточка показывает ровно то, что сервер отдаёт текущему читателю. Unsaved-

поведение не ломается: сид-эффект формы JSON-keyed (неизменившийся профиль

не пересевает форму), а `saveAccountTab` после чужого сейва перечитывает DTO

так же. Покрыто гейтом `check-profile-fields.mjs` (пины на отсутствие локальной

пересборки и на наличие перечитывания).



**P2 — мелочи.** Медиа-дефолт §7.1: `preload="none"` для `audio`/`video` без

авторского `preload` в обоих санитайзерах (`sanitizeHtml` ставит атрибут,

`safeHtmlToReact` — `attribs.preload`), явный авторский не перетирается; плюс

тот же дефолт на нативном `<video>` BBCode-тега `[video]`. Пин в гейте. Класс

`pf-<key>`/`data-profile-field` снят с `<code>` в админской вкладке — контракт

живёт только на строках значений (профиль, посты, форма); гейт теперь требует

отсутствия контракта в админке.



**Тесты:** новый `TestProfileFieldEditProjectionOwnerAllowlist` (owner вне

`visible_roles` не получает поле в `mode=edit` вообще, включая отсутствие

значения в payload; `owner_can_edit = false` отсутствует в форме, но есть в

публичном DTO; staff получает всё, неактивные исключены). Прогоны: `npm run

build`, `npm test` целиком (EXIT 0), `gofmt -l backend/`, `go build ./...`,

`go vet`, точечные `TestProfileField*` — все зелёные.



### 2026-12-12 — реализация v1



**Сверка концепта с живым кодом (ноябрьский текст устарел):**



- Префикса `frontend/` нет: фронт живёт в `src/`. Живой navigation config админки —

  `src/config/adminNavigation.js` (`src/navigation/*` — мёртвая копия).

- Профиль перестроен: `ProfilePage.jsx` — тонкая обёртка над

  `src/components/profile/*` (хуки `useProfileForm`/`useProfileData`, превью

  `ProfilePreviewLayout`, форма `ProfileAccountCard`). Редактирование — в

  существующей форме с её unsaved-хуками, как требовал бриф.

- Модалки нативные (`ForumModal` в `src/components/common/ForumModal.jsx`,

  `scripts/check-no-raw-modal.mjs`); `react-bootstrap` в `src/` — ноль импортов.

- Последняя живая миграция — `1798700000`, новая — `1798800000_profile_fields.go`

  (append-only, идемпотентная на повторном прогоне).

- Эффективная роль — `users.role` (ADR-2 в `category_access.go`), а НЕ

  `custom_role_id` из концепта §3.2: `custom_role_id` — строка реестра за

  производной ролью, membership-тесты проекта её сознательно не консультируют.

- Коллекции проекта — plain-text id, не `RelationField` (осознанная конвенция,

  `1766100000`/`1768300000`): существование и владение резолвит командный слой.

- `decoratePostAuthors` не знал читателя: reader (роль + авторизованность)

  проброшен параметром — видимость в постах считается на сервере per-reader,

  одним батч-запросом на страницу (`loadProfileFieldsForUsers`), как ник/аватар.

- `custom_fields` в DTO поста — JSON-объект по ключам полей (как репутация и

  число постов в том же DTO), каждая запись — `{key,label,type,value,sort_order}`:

  карточка рендерит по типам и сортирует по `sort_order` (JSON-объект порядок

  не хранит). В DTO профиля — массив в порядке определений (§4.2).

- Право `manage_profile_fields` по умолчанию у администраторов и root

  (решение владельца 2026-12-12: «по умолчанию админам дать» — отменяет

  root-only чтение §11.4; `view_raw_ip` остаётся единственным зарезервированным

  за root ключом). Первая итерация реализации ошибочно читала §11.4 строго

  root-only — исправлено в follow-up: снято исключение из

  `adminDefaultPermissions`, добавлен `PERMISSIONS.MANAGE_PROFILE_FIELDS` в

  фронтовый `DEFAULT_ROLES.admin`, и заведена ремонтная миграция

  `1798900000_profile_fields_admin_permission.go` (dictionary + reconcile,

  идемпотентна), чтобы дефолт доехал до баз, уже применивших `1798800000`.

  Пины обновлены в `TestDefaultPermissionMatrixMirrorsLegacyRoles`,

  `TestProfileFieldPermissionInMatrix`, `TestProfileFieldDefinitionLifecycle`,

  миграционных тестах `1798800000`/`1798900000`.

- Санитайзеру добавлен режим `sanitizeHtml(raw, { forbidStyle: true })`:

  у значений атрибут `style` запрещён полностью (§7.1), баннеры/maintenance

  сохраняют прежнее отфильтрованное поведение. В оба allowlist одновременно

  добавлены `audio`/`video`/`source` и медиа-атрибуты

  (`controls`/`loop`/`muted`/`preload`/`poster`); `autoplay` — нигде.

- Профиль: отдельная карточка `ProfileCustomFieldsCard` под статами

  (`ProfilePreviewLayout`), видна на любой вкладке; нет видимых заполненных

  полей — карточки нет вообще. Редактирование — собственный таб

  `additional-fields` с карточкой `ProfileAdditionalFieldsCard` (вынесен из

  формы аккаунта позже, см. запись «Additional Fields вынесены в отдельный

  таб»); чужой staff-контекст префиллится из

  `GET /users/{id}/profile-fields?mode=edit` (публичный DTO значения

  невидимого читателю не несёт), сейв — отдельной командой, независимой от

  profile PATCH. Таб data-gated: при пустой проекции пункт не виден вовсе

  (см. запись «пустой таб Additional Fields скрывается»).

- Посты: строки в существующей `<dl class="post-author__meta">` после

  репутации, класс `post-author__meta-row post-author__meta-row--custom-field

  pf-<key>` + `data-profile-field`; мобильный icon-only ряд не расширен.

  Драфты рендерят тот же блок: payload драфта несёт `author_custom_fields`

  (post-проекция для читателя), `decorateDraft` кладёт её в DTO карточки

  (см. запись «метадата в драфтах, как в постах»).

- Админка: отдельный компонент `ProfileFieldsTab` (грид вместо таблицы,

  `ForumModal` для формы, `CustomSelect` для селектов, `.ui-switch` для флагов,

  валидация только после попытки сохранения, подсказка с примером значения и

  классом `pf-<key>` — хинтом под формой, не плейсхолдером). Регистрация —

  navigation config (`profile-fields`, после roles) + `canAccessTab` +

  fallback-список табов + рендер-ветка; гейт `check-admin-nav-config` обновлён.

- Аудит: чужие правки — `profile_field_edit` со старыми/новыми значениями;

  подписи действия и полей добавлены в EN+RU (`check-audit-action-labels`

  зелёный; поля `old_value`/`new_value` уже существовали — не дублированы).



**Проверки:**



- `npm run build` — зелёный; `npm test` целиком — зелёный (включая новый

  `test:profile-fields` и ESLint).

- `go build ./...`, `go vet ./...`, `gofmt -l` — чисто.

- Полный `go test ./internal/platform/pocketbase/` на этой машине не укладывается в таймаут (25m): каждый тест платит ~4с инициализации TestApp, и на `TestGuestHeartbeatCreatesOneRowAndRefreshesIt` suite упирается в стек-дамп — сам тест проходит за 3с отдельно, а релевантные пакеты (profile/recompute/topic) все зелёные. Это пре-существующая характеристика окружения, не регрессия фичи; точечные прогоны по §12 — зелёные.

- Go-тесты (пакет pocketbase): `TestProfileFieldDefinitionLifecycle`,

  `TestProfileFieldValuesOwnerRules`, `TestProfileFieldVisibilityInProfileDTO`,

  `TestProfileFieldStaffEditAudited`, `TestProfileFieldInPostDTO`,

  `TestProfileFieldPermissionInMatrix`; позже добавлены

  `TestProfileFieldEditProjectionOwnerAllowlist` (P0-allowlist) и

  `TestDraftCarriesPostCustomFields` (drafts_test.go — метадата в драфтах и

  в publish-ответе). Миграции:

  `TestProfileFieldsMigrationRestoresDictionaryRolesAndSchema` (1798800000),

  `TestProfileFieldsAdminPermissionRepair` (1798900000).



**Гейт** `scripts/check-profile-fields.mjs` (`npm run test:profile-fields`,

включён в `npm test`): пинит отсутствие react-bootstrap импортов,

Bootstrap-утилит и инлайн-стилей (кроме динамических CSS-переменных) в новых

файлах, контракт `pf-<key>`/`data-profile-field` на всех поверхностях,

нерасширение мобильного ряда, паритет allowlist обоих санитайзеров

(включая запрет `autoplay`) и отсутствие `[data-theme]`/hex в новой CSS.
