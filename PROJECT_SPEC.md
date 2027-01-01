# PROJECT_SPEC.md — функциональная спецификация Aerun

> **Статус:** актуально (создан 2026-11-02, обновлено 2026-12-31, ветка `main`). Источник истины по полям коллекций — Go-миграции `backend/internal/migrations/` (append-only); по маршрутам — `backend/internal/platform/pocketbase/run.go`.
> При изменении схемы, API или модели доступа обновляйте этот файл в том же коммите (правила: `.agent/rules/documentation_maintenance.md`).

---

## 1. Модель данных (PocketBase / SQLite)

Общие принципы:
- **Браузеру прямой доступ к коллекциям закрыт** (rules = superuser-only); всё общение — через `/api/aerun/*`.
- Миграции append-only: новая миграция = новый timestamped-файл; применённый файл не редактируется.

| Коллекция | Назначение | Ключевые поля (не исчерпывающе) |
|-----------|-----------|--------------------------------|
| `users` | аккаунты | `nickname` (без CRLF), `nickname_normalized` (уник.), `role_id`, `status` (`pending`/`active`/`banned`), `is_deleted` (soft-delete), `avatar`, `avatar_url`, `settings`, `post_count`, `game_post_count` (ответы в игровых темах, кроме заглавного поста), `topics_count`, `reputation`, `last_seen`, `email` (опц.), `legacy_firebase_uid` (историч.); чтение superuser-only (`ViewRule=nil`, `ListRule=nil`) |
| `roles` | роли и права | `role_id`, `name`, `rank` (ранг-матрица), `permissions` (JSON-список ключей), `is_system`, `color` |
| `categories` | категории форума | `name`, `slug` (уник.), `description`, `sort_order`, `allowed_roles`, права по постам/темам, bilingual-названия, `default_game_topic`, `show_special_settings` |
| `category_groups` | группы категорий | `name`, `sort_order` |
| `topics` | темы | `category_id`, `author_id`, `title` (без CRLF), `slug`, `description`, `locked`, `pinned`, `first_post_pinned`, `posts_count`, `last_post_id`, `last_post_created`, `last_post_author_id`, настройки отображения (`show_char_count_chips`, `show_edited_note`, `show_profile_fields`, `forbid_mask_posts`, `forbid_dice`) и особые настройки (`allowed_posters_enabled`, `allowed_posters`, `is_game_topic`, `reply_min_chars`, `reply_max_chars`, `forbid_delete_posts`) |
| `posts` | посты И черновики | `topic_id`, `author_id`, `content`, `sequence` (порядковый номер в теме), `is_draft` (черновик = пост с этим флагом), `publish_at`/`scheduled_status`/`scheduled_error` (отложенный пост = драфт с непустым `publish_at`), `edited`, `editor_id`, автор-маска (`author_ref`), `rolls`, гостевой `nickname` |
| `characters` | маски/персонажи | владелец, имя, аватар, статус/подпись; лимит масок — настройка |
| `designs` | темы оформления | настройки, CSS, JS, HTML, `default_design_id`, список `assigned_user_ids`, флаги `is_active` и `show_in_list` |
| `economy_ledger` | журнал движений кошельков | `owner_id` определяет кошелёк для `amount`, `balance_after` и `earned_after`. Участники операции записаны в `sender_id` и `recipient_id`, ссылка на отменённую проводку в `reverses_id` |
| `topic_subscriptions` | подписки на темы | `user_id`, `topic_id` (уник.) |
| `topic_read_states` | прочитанность | `user_id`, `topic_id`, `last_read_post_id`, курсор |
| `reputation_votes` | голоса репутации | `voter_id`, цель (post/profile), guest-цель поддержана |
| `audit_logs` | журнал действий | `actor`, `actor_role`, `action_type`, payload, `request_id` |
| `notifications` | in-app уведомления | получатель, `type` (topic_reply и др.), `read`, `archived`, payload |
| `outbox_events` | очередь исходящих email | `event_type`, `audience_id`, `next_attempt_at`, `last_error`, retry-крон |
| `mail_campaigns` | кампании массовой рассылки | `subject`, `body` (BBCode), `audience` (правила JSON), `status` (draft/queued/sending/paused/done/cancelled), `recipient_ids` (снапшот при запуске); письма — `outbox_events` с `event_type=mail:campaign` и `campaign_id`, прогресс считается по outbox |
| `dm_conversations` | диалоги ЛС | участники через `dm_members` |
| `dm_members` | членство в диалоге | `conversation_id`, `user_id`, `sequence`, `cleared_at`, `erased_sequence`, папки/флаги |
| `dm_messages` | сообщения ЛС | `conversation_id`, отправитель, `content`, tombstone-удаление |
| `guest_principals` | cookie-идентичность гостей | гостевой ID, аватар/имя |
| `guest_presence` | присутствие гостей | `first_seen`, `last_seen` = момент последнего клика (15-мин окно онлайна), TTL, чистится кроном |
| `forum_settings` | глобальные настройки | название, темы/дизайн, `email_templates`, `topics_per_page`, флаги dice/reputation/characters/masks/reactions (`enable_reactions`)/game topics (`enable_game_topics`, default `false`), админские секреты (`maxmind_license_key`, `geoip_updated_at`, `google_client_id`, `google_client_secret`, `ip_hash_salt`; правила закрыты, не отдаются в публичный `/settings`) |
| `idempotency_keys` | идемпотентность | `actor`, `key`, `request_hash`, `response_json`, `status`; UNIQUE(actor, key); автоочистка кроном (старше 48ч) |
| `visits` | сессии/визиты | `occurred_at`, `user_id`, `guest_id`, `session_id`, `ip` (90 дней retention), `ip_hash`, `country`, `city`, `device`, `browser`, `os`, `entry_path`, `referrer`, `is_bot`; правила закрыты |
| `topic_visits` | просмотры тем | `topic_id`, `occurred_at`, `user_id`, `guest_id`, `session_id`; правила закрыты |
| `ip_bans` | блокировки IP/подсетей | `ip_or_subnet`, `ip_start`, `ip_end` (16-байтный hex), `reason`, `banned_by`, `created_at`, `expires_at`, `is_active`; правила закрыты |
| `daily_visits_summary` | суточные агрегаты | `date` (PK), `total_visits`, `unique_visitors`, `unique_members`, `unique_guests`, `bot_visits`, `new_registrations`, `posts_count`, `countries_json`, `devices_json`, `entry_paths_json`; правила закрыты |
| `smile_groups` | группы стандартных смайлов | `name`, `slug` (уник.), `sort_order`, `enabled`; правила закрыты |
| `smile_items` | стандартные смайлы | `group` (relation → `smile_groups`, cascade), `code` (уник.), `image` (FileField, до 5 МБ), `image_url`, `sort_order`, `enabled`; правила закрыты |
| `user_smiles` | пользовательские смайлы (ссылки) | `owner` (relation → `users`, cascade), `group_name`, `image_url`, `code` (`UNIQUE(owner, code)`), `sort_order`; правила закрыты |
| `reaction_groups` | группы реакций на посты | `slug` (уник.), `name` (JSON `{en,ru}`), `icon`, `sort_order`, `enabled`; правила закрыты |
| `reaction_items` | доступные реакции на посты | `group_id` (relation → `reaction_groups`, cascade), `key` (уник.), `kind` (`unicode`\|`image`\|`smile_ref`), `emoji`, `image` (FileField, до 5 МБ), `image_url`, `smile_item_id`, `label` (JSON), `keywords`, `sort_order`, `enabled`; правила закрыты |
| `post_reactions` | поставленные реакции | `post_id`, `topic_id`, `user_id`, `reaction_key`, `created`; `UNIQUE(post_id, user_id, reaction_key)`; правила закрыты |
| `post_reaction_notifications` | анти-спам журнал уведомлений о реакциях | `post_id`, `topic_id`, `actor_id`, `reaction_key`, `created`; `UNIQUE(post_id, actor_id, reaction_key)`; правила закрыты |

> Полные списки полей и правила индексов — в соответствующих файлах миграций (`1765900000_domain_foundation.go` … `1797100000_enable_game_topics_setting.go`).

> **Поле `favicon_url` и файл `favicon`** в коллекции `designs` (`1781000006`, `1781000008`) и в `forum_settings` (`1781000007`, `1781000008`) заменяют упразднённый `logo_url`. Загруженный файл хранится в FileField `favicon` (до 2 МБ на эндпоинте, PNG/JPEG/WebP/GIF/ICO/SVG, `Protected=false`), а `favicon_url` получает `/api/files/...`-путь. Новые дизайны создаются неактивными (`is_active: false`, `show_in_list: false`).

> **Единый спиннер загрузки (`ForumSpinner`, `src/components/common/ForumSpinner.jsx`).** Компонент имеет две формы: инлайн (дефолт; размеры `sm`/`md`/`lg` — для кнопок и инлайн-рядов внутри контролов) и **блочная** (`variant="block"`) — единственное универсальное состояние загрузки страницы/секции/модалки: центрированная колонка, кастомный спиннер дизайна (или CSS-кольцо) фиксированно **56px**, подпись (`labelKey` через словарь или `label`) строго под ним. Страничные ветки загрузки рендерят только блок-вариант — самодельные пары «крошечный спиннер + текст рядом» запрещены (гейт в `scripts/check-forum-empty-state.mjs`).

> **Непрерывность темы при разлогине (`resolveGuestThemeAfterSignOut`, `src/utils/designForce.js`; применение — `ThemeProvider`).** Разлогин тему не меняет: только что разлогинившийся гость — тот же юзер, и его гостевая тема равна теме завершённой сессии (при переходе member → guest она усыновляется как `guest_theme` со штампом текущей версии форса). Тема меняется только вручную (`changeTheme`), при логине юзером с другой темой (`serverTheme`) или форсом/no-choice перезаписью в `DesignProvider` — палитра следует за этими перезаписями через `GUEST_THEME_CHANGED_EVENT`, без перезагрузки. Воскрешение старого гостевого выбора из localStorage при логауте запрещено (белый всполох поверх форсированного дизайна).

> **Мастер-тоггл выбора темы (`allow_user_custom_design`, клиент — `isThemeChoiceAllowed` в `src/utils/designForce.js`, зеркало на сервере в `active_design.go`).** Тоггл управляет выбором дизайна целиком, а не только кастомными дизайнами: включён — юзеры пикают любой дизайн (встроенный или кастомный) в профиле и в гостевом меню; выключен — пикеры не рендерятся вовсе, а сохранённая тема юзера (любая) игнорируется резолвом и перезаписывается на админский дефолт (`default_design_id`), т.е. все видят дизайн, определённый в админке. До прихода снапшота настроек флаг отсутствует и читается как «выбор разрешён».

> **Кэш редактирования дизайна (`loadDesignForEdit`, `src/api/designs.js`).** Редактор своего дизайна при каждом открытии запрашивает полную запись с сервера (`fresh: true`) и обновляет сессионный кэш. При сохранении он отправляет только изменённые поля кода и их изменённые переключатели. Встроенные дизайны по-прежнему используют сессионный кэш. Флаги `is_active`/`show_in_list` также едут в свежих list-summary, которые перечитываются после каждой мутации, — поэтому они **сверяются со summary при открытии** (`reconcileDesignCacheFlags`: расходящиеся флаги перезаписываются из summary и кэш переписывается; тело записи не трогается), а гейты detail-поверхности («показывать в списке выбора», кнопки применения) читают активацию из **живой карточки списка**, не из формы. Иначе карточка показывала «Active», а форма по устаревшей копии кэша блокировала тумблер показа в списке.

> **Матрица режимов допуска (`isAdmitted` сервер / `isAdmittedClient` клиент; interstitial — `enforceSignInInterstitial` в `AuthProvider`).** Решение владельца 2026-12-10. Предикат один на сервере (`gate.go`) и зеркалится на клиенте (`src/api/gate.js`); клиентский interstitial вызывает `/me` ОДИН раз в тике логина, до любой отрисовки форума под новой идентичностью.
>
> | Режим | Гость | Залогиненный не-админ | Админ (`admin` или `root`) | Забаненный (любой) |
> |---|---|---|---|---|
> | Открыт (`whitelist` OFF, maintenance OFF) | Публичный форум | Форум | Форум | Разлогин в тике логина; без стены — модалка с причиной/сроком (`ban_details`), за стеной — `/banned` |
> | Белая стена (`whitelist` ON) | `/login` (форма доступна) | Форум (active) / `/pending` (pending) | Форум | `/banned` с причиной/сроком + ссылки login/register |
> | maintenance, стена OFF | **Публичный форум с баннером** (текст «Show Maintenance Message» из настроек сразу под навбаром); попытка логина не-админа — разлогин + одноразовая maintenance-модалка | Разлогин в тике логина + одноразовая модалка; mid-session — то же при включении maintenance | Вход и пребывание разрешены; баннер виден | Как в открытой строке |
> | maintenance + стена ON | `/maintenance` (страница с maintenance-текстом и ссылкой на логин для админов; роут `/login` достижим, залогиненный не-админ редиректится обратно на `/maintenance`) | `/maintenance` + одноразовая модалка при попытке входа | Вход разрешён | `/banned` (приоритет выше maintenance) |
>
> **Gate-страницы при выключенной стене.** При `whitelist` OFF статус-страницы `/maintenance`, `/pending`, `/banned` не существуют как посадочные: любое попадание на них (прямая ссылка, закладка, устаревшая вкладка) редиректит на главную (`ProtectedRoute`, до гостевой ветки; `/login` и `/register` при стене OFF и так уходят на главную в самих страницах, `/auth/*` остаётся без гварда). За стеной эти страницы работают как в матрице выше.
>
> Регистрация при maintenance запрещена на сервере (`/gate` и снапшот: `registrationEnabled=false`), ссылки на регистрацию не рендерятся. Модалки interstitial одноразовые: флаги (`maintenance_logout`/`maintenance_wall`/`banned_logout`) снимаются при первом показе и переживают только редиректы, не перезагрузку страницы. Гость без стены при maintenance видит публичную часть — сервер допускает гостевые чтения (`gate.go`: guest admitted iff `!whitelist`), данные только свои права гостя.
>
> Причина/срок бана аккаунта (`ban_reason`/`ban_until`, миграция `1798200000`) пишутся админ-командами бана (single PATCH + bulk; разбан чистит), отдаются ТОЛЬКО в собственном `/me` и только когда `status=banned`. Срок обязательности не имеет: пустой = бессрочно («Эта блокировка бессрочная» в модалке/`/banned`).

## 2. RBAC — модель доступа

- Права задаются **ключами-строками** (см. `backend/internal/auth/permission.go`, реестр `allPermissions`). Каждая роль несёт список ключей; проверка — `RequirePermission(...)` на маршруте или в хендлере.
- **Ранг-матрица:** операции над другой ролью разрешены, только если ранг вызывающего выше; проверяется в хендлерах (например, смена никнейма).
- **Статус аккаунта** сужает права: `pending`/`banned`/`is_deleted` ограничены (гейт `requireLiveAccount` на всей группе `/api/aerun`), pending может писать только в guest-зоны.
- **Корневая роль (`root`)** передаётся только через команду `POST /admin/transfer-root` (требует root-роль + пароль вызывающего); право `view_raw_ip` (просмотр незамаскированных IP) закреплено исключительно за Chief Admin (Root).
- **Категории:** `allowed_roles` ограничивает видимость; отдельные права на посты/темы категории (split permissions).

Полный список ключей прав (по `permission.go`): `manage_forum`, `manage_designs`, `manage_reactions`, `manage_roles`, `manage_categories`, `manage_ip_bans`, `approve_users`, `ban_users`, `delete_users`, `change_roles`, `view_audit_log`, `view_visits_dashboard`, `view_raw_ip`, `moderate_content`, `move_topics`, `close_topics`, `pin_topics`, `edit_self_nickname`, `edit_others_nicknames`, `edit_self_avatar`, `edit_others_avatars`, `edit_self_status`, `edit_others_statuses`, `edit_self_signature`, `edit_others_signatures`, `edit_self_profile`, `edit_others_profile`, `edit_self_post`, `edit_others_posts`, `delete_self_post`, `delete_others_posts`, `edit_self_topic`, `edit_others_topics`, `delete_self_topic`, `delete_others_topics`, `delete_own_topic_with_replies`, `view_forum`, `post_reply`, `create_topic`, `create_scheduled_posts`, `use_reactions`, `use_reputation`, `edit_self_reputation`, `delete_self_reputation`, `edit_others_reputation`, `delete_others_reputation`, `use_masks`, `create_self_mask`, `delete_self_mask`, `create_others_mask`, `edit_others_mask`, `delete_others_mask`, `use_dice`, `view_master_dice`, `use_direct_messages`, `bypass_hide_tags`, `mention_all`, `manage_economy`, `economy_grant` (пара геймификации: управление конфигурацией всех разделов и выдача; журнал экономики читается любым из двух, отдельного права «только смотреть логи» нет).

---

## 3. API — маршруты `/api/aerun/*`

Источник истины: `backend/internal/platform/pocketbase/run.go` (функция `registerRoutes`). Все маршруты проходят middleware: `errorContractMiddleware` → `AccessResolver` → `requireLiveAccount`. Мутации обычно требуют `Idempotency-Key` (кроме multipart-загрузок).

### 3.1 Служебные
- `GET /health` — liveness; `GET /status` — статус + статистика presence.
- `GET /settings` возвращает публичный снимок без секретов. Для `PATCH|PUT /admin/settings` и загрузок `PUT /admin/settings/*` нужен `manage_forum`. С `manage_economy` можно менять только переключатели enableEconomy, enableRewards и enableAchievements. Принудительная смена дизайна через `POST /settings/design-force` требует `manage_designs`.
- `GET /admin/secrets`, `PATCH /admin/secrets` (`manage_forum`) — чтение (маскировано) и запись секретов интеграций в БД (MaxMind license key, Google OAuth2, SMTP, IP hash salt); `POST /admin/geoip/download` (`manage_forum`) — скачивание и hot-reload `GeoLite2-City.mmdb` по ключу из БД.

### 3.2 Аккаунт и профиль
- `GET /me`; `PUT /me/settings`; `PUT /me/avatar` (multipart); `PATCH /me/nickname`; `PATCH /me/profile`.
- `GET /me/auth`; `PUT /me/password`; `PATCH /me/email`; `DELETE /me/auth/{provider}` — отвязка OAuth-провайдера.
- `PATCH /users/{id}/nickname`, `PATCH /users/{id}/profile` — редактирование других (права + ранг-матрица).

### 3.3 Аутентификация и админ-управление
- `POST /auth/register` (rate-limited token bucket 20/мин); `POST /auth/resend-verification`.
- Публичные SPA-маршруты: `/auth/confirm-verification/:token` и `/auth/confirm-password-reset/:token` (панель `/_/*` PocketBase изолирована в Caddy для loopback/admin IP).
- При техработах из аккаунтов допускаются только admin и root, гостевой просмотр сохраняется при выключенной белой стене. В обычном режиме белая стена пропускает активные аккаунты.
- При `owner_staff` чужие балансы доступны с `manage_economy` или `economy_grant`. Владелец видит своё место без чужих записей и расстояния до них.
- Доступ в `/admin` определяется видимыми вкладками из `src/config/adminNavigation.js`. Зеркало на сервере хранится в `internal/auth/admin_tabs.go`. Бэкапы доступны только root. Для `GET|PATCH|DELETE /admin/users[...]`, массовых команд и подсчёта контента достаточно одного из `approve_users`, `ban_users`, `change_roles`, `delete_users` для входа во вкладку. Смена роли дополнительно требует `change_roles`, бан и разбан — `ban_users`, удаление — `delete_users`. Одобрение заявки требует `approve_users`. С этим правом также можно отклонить одиночную заявку через DELETE, пока у аккаунта статус pending и не запрошена чистка постов. Только регистрация выставляет pending. Одиночный и массовый PATCH принимают active и banned.
- `POST /admin/transfer-root` — передача root-роли (root-роль + пароль вызывающего).

### 3.4 Справочники
- `GET /roles` публикует данные бейджей. Для `GET /admin/roles` и `POST|PATCH|DELETE /roles[...]` нужен `manage_roles`. Системные роли редактирует root или admin в пределах своего ранга. Для всех, кроме root, текущая и новая роли должны быть строго ниже по рангу, выдавать можно только собственные права. При удалении роли проверяется и роль, которую получат её участники. Назначать root таким образом нельзя.
- **Доверие в песочнице дизайнов.** Назначенный дизайнер — доверенный автор исполняемого кода своей карточки. Он может публиковать `js`, `header_html` и `custom_footer_html`, активировать дизайн и показывать его в списке. Код исполняется в браузерах пользователей этого дизайна. Предпросмотр работает на том же origin. Отдельного согласования публикации нет.
- `GET /designs` и `GET /designs/{id}` отдают карточки. Создание, удаление и назначение дизайнеров требуют `manage_designs`. Для `PATCH /designs/{id}` и вложенных загрузок favicon, спиннера, логотипа, фона и заглушек достаточно назначения на эту карточку или `manage_designs`. Бан блокирует оба пути и снимает все назначения в транзакции бана. После разбана назначить дизайнера можно вручную.
- При сохранении изменения карточки в той же транзакции пишется `design_updated`. Аудит хранит исполнителя, карточку, признак назначения, названия изменённых полей кода и итоговые флаги активности и показа. Исходный код в журнал не копируется.
- Группы категорий: `GET|POST|PATCH|DELETE /category-groups[...]` (manage_categories на запись).
- Смайлы: `GET /smiles` (публично, только `enabled`), `GET /admin/smiles`, `POST|PATCH|DELETE /admin/smiles/groups[...]`, `PUT /admin/smiles/groups/reorder`, `POST /admin/smiles/items` (multipart, до 5 МБ, без idempotency), `PATCH|DELETE /admin/smiles/items/{id}`, `PUT /admin/smiles/items/reorder` (`manage_forum`); пользовательские смайлы по URL (до 10000 всего / 10000 в группе): `GET|POST /me/smiles`, `PATCH|DELETE /me/smiles/{id}`, `PATCH /me/smiles/groups/rename`, `DELETE /me/smiles/groups`.
- Реакции на посты: `GET /reactions/catalog` (публично: активные группы/элементы + `recent_keys` пользователя), `GET /admin/reactions` (`manage_reactions`, с `usage_count`), `POST|PATCH|DELETE /admin/reaction-groups[...]`, `POST /admin/reaction-groups/reorder`, `POST|PATCH /admin/reaction-items[...]` (поддерживает JSON и multipart до 5 МБ без idempotency), `POST /admin/reaction-items/import` (multipart ZIP-пак до 100 МБ с `reactions.json` в корне, до 500 элементов, без idempotency; спецификация: `markdowns/REACTIONS_PACK_FORMAT.md`), `DELETE /admin/reaction-items/{id}`, `POST /admin/reaction-items/reorder` (`manage_reactions`, все мутации с `audit_logs`).

### 3.5 Категории и форум-обзор
- `GET /categories` (публично), `GET /admin/categories` (с `allowed_roles`), `POST|PATCH|DELETE /categories[...]` (manage_categories), `POST /categories/{id}/make-game-topics` (`manage_categories`, массово переводит существующие темы категории в `is_game_topic=true` и пересчитывает `game_post_count`).
- `GET /forum-index` — категории + группы одним ответом; `GET /forum-stats` — единые суммы по всем категориям для каждого допущенного посетителя, включая гостя. При включённом `enableGameTopics` включают `totalGamePosts`. Видимость отдельных категорий влияет на индекс, но не на общую сумму.

### 3.6 Пользователи и маски
- `GET /users`, `GET /users/search`, `GET /nicknames/check`, `GET /users/{id}`. В профиле другим читателям доступны только публичные настройки подписи и репутации. Допущенные авторизованные читатели, включая `pending`, видят личные поля. Гостю эти ключи не передаются.
- При одиночном и массовом удалении аккаунта сервер очищает в записи `bio`, `location`, `birthday`, `occupation`, `interests` и `contacts`. Статус `pending` поля не очищает. Публичные активность, роль и статистика сохраняют прежние правила отображения.
- `GET /users/{id}/characters`, `GET /users/{id}/posts` — вкладки профиля.
- Маски: `GET /characters/{id}`, `POST /me/characters`, `POST /users/{id}/characters` (create_others_mask), `PATCH|DELETE /characters/{id}`, `PUT /characters/{id}/avatar` (multipart).

### 3.7 Presence и гости
- `POST /presence/heartbeat` (передаёт `last_active_at` последнего действия или `0` до первого ввода, `active_character` — строковый ID или `null`, см. `API.md` §3.5), `POST /presence/leave`, `POST /presence/guest/leave` (явный leave при логине/разлогине; закрытие вкладки не удаляет гостя — строка живёт 15 минут от последнего клика), `GET /presence/guests`, `GET /presence/online-users`, `GET /status` (консолидированный снапшот присутствия; перечитывается по SSE `presence.update`).
- `POST /guest/principal` — выдача/подтверждение гостевой cookie-идентичности (`aerun_guest_cap`, с флагом `Secure` при HTTPS).

### 3.8 Темы и посты
- `GET /search` применяет полное выражение FTS5 к доступному тексту в выбранной области (`content`, `title` или обе). Поиск учитывает текущую категорию и видимость темы. Содержимое закрытых для читателя блоков `[hide]` исключается до вычисления релевантности, ограничения в 500 совпадений, группировки по темам и подсчёта `total`.
- `POST|GET /topics`, `GET /topics/{id}`, `GET /topics/{id}/stats`, `GET /topics/{id}/context`, `PATCH|DELETE /topics/{id}`, `POST /topics/{id}/move` (move_topics). Расширенные настройки темы (`show_char_count_chips`, `show_edited_note`, `show_profile_fields`, `forbid_mask_posts`, `forbid_dice`, а также особые: `allowed_posters_enabled`, `allowed_posters`, `is_game_topic`, `reply_min_chars`, `reply_max_chars`, `forbid_delete_posts`) редактируются через `PATCH /topics/{id}`: display-поля доступны любому с правом редактирования первого поста (`edit_self_topic`/`edit_others_topics`/`moderate_content`), special-поля — модераторам/админам всегда и автору темы при `category.show_special_settings=true` (кроме `reply_min_chars`/`reply_max_chars` для первого поста).
- `GET /topics?unread=1` фильтрует темы по состоянию чтения участника. Для гостя возвращается HTTP 200 с пустой страницей (`items: []`, `total: 0`, `next_cursor: ""`, обычные `page` и `per_page`). Проверка доступа к запрошенной категории предшествует фильтру и сохраняет ответ `restricted`.
- `POST|GET /topics/{id}/posts`, `GET|PATCH|DELETE /posts/{id}`, `POST /topics/{id}/posts/move` (move_topics).
- `getPostHandler` проверяет `canViewTopic`, возвращая 404 для недоступных постов; `listUserPostsHandler` фильтрует сообщения по `allowedCategoryIDs`. Все read/return-пути постов прогоняют тело поста через серверное редактирование `[hide]`/`[hide_secured]` (`redactPostHides` по текущему читателю), а адресация `@uid1,@uid2` рассылает уведомления `post_hide_addressed` (при создании и при первом добавлении адресата в редактировании).
- Серверная генерация кубиков (`crypto/rand`) при публикации по тегам `[dice=N]` при активном `enable_dice` и отсутствии запрета `topic.forbid_dice` (при нарушении теги `[dice]` не бросаются, а при `!enable_dice` также блокируются в черновиках и ЛС); заморозка существующих бросков при редактировании (`ValidateRollsFreeze`), отказ при конфликте `roll_id`. Ролевой AST-санитизатор HTML: админам разрешены script/style/iframe, обычным пользователям — строгий whitelist тегов/атрибутов без внешних зависимостей.

### 3.9 Черновики
- `GET /me/drafts`, `GET|PUT /topics/{id}/draft`, `DELETE /drafts/{id}`, `POST /drafts/{id}/publish`.
- Права решаются в хендлере (`categoryWriteAllowed`): pending/unverified могут писать в guest-зоны.

### 3.9a Отложенные посты
- `POST|GET /topics/{id}/scheduled-posts`, `GET /me/scheduled-posts`, `POST /drafts/{id}/schedule`, `PATCH|DELETE /scheduled-posts/{id}`.
- Хранение: строка `posts` с `is_draft=true` и непустым `publish_at` (+ `scheduled_status` pending/stale/failed, `scheduled_error` — код причины); невидимость для всех, кроме автора, следует из исключения драфтов во всех read-путях. Публикация — тот же переход, что ручная публикация драфта (`publishDraftRowTx`), включая премодерацию и экономику.
- Право `create_scheduled_posts` (по умолчанию player и выше) гейтит создание/конвертацию/перенос и перепроверяется воркером в момент публикации; гейт категория-осведомлён (`categoryWriteAllowed`, как у дайсов): оверрайд категории может выдать или удержать право для роли. Редактирование текста, отмена расписания и удаление доступны автору без права (custody).
- Воркер: тик каждую минуту, grace period 15 минут; позже — stale без автопубликации. Залоченная/удалённая/скрытая тема, лимит сообщений, отозванное право — пост остаётся отложенным с флагом причины, автор получает уведомление (`scheduled_post_failed`); успех — `scheduled_post_published` со ссылкой на пост.

### 3.10 Подписки, прочитанность, репутация, аудит
- В `GET /users/{id}/reputation` голос за недоступный пост сохраняет значение, строку в журнале, место при `seek` и вклад в итог. Ответ содержит `is_allowed=false`, пустое название, `null` вместо ссылок на тему и пост, без номера поста. Профильный голос остаётся самостоятельной записью. Действуют настройки истории и комментариев владельца профиля, приватность голосующего и прежние исключения для владельца и персонала. Для списка голосовавших нужен доступ к посту, действуют те же настройки. В `GET /me/votes` недоступные ссылки скрыты, при фильтрации по теме такие голоса пропускаются.
- `POST /topics/{id}/subscribe`, `POST|DELETE /topics/{id}/unsubscribe` (+ `DELETE /topics/{id}/subscription`), `GET /topics/{id}/subscription`, `GET /me/subscriptions`.
- `POST /topics/{id}/read`, `POST /me/topics/read-all` (без idempotency — идемпотентны по построению).
- Голоса: `POST|DELETE /posts/{id}/vote`, `POST|DELETE /users/{id}/vote`, `PUT|DELETE /reputation/{id}` (use_reputation; владелец записи проверяется в хендлере), `GET /posts/{id}/voters`, `GET /users/{id}/reputation`, `GET /me/votes`.
- Реакции на посты: `GET /posts/{id}/reactions` (участники с аватарками для модалки), `POST /posts/{id}/reactions` (toggle; `use_reactions` — активные пользователи и `spectator`, запрещено на своих постах и черновиках, разрешено на гостевых постах; публикует SSE-сигнал `topic.reaction` с проверкой публичности категории и уведомление `post_reaction` exactly-once через `post_reaction_notifications`; при переносе постов/тем `topic_id` синхронизируется без уведомлений, при hard-удалении поста/темы/аккаунта реакции и журнал зачищаются в той же транзакции).
- `GET /admin/audit-logs` (view_audit_log).

### 3.11 ЛС
- `POST|GET /dms`; `GET /conversations/peer/{peerId}`; `GET /peers/{id}` (карточка корреспондента).
- `POST|GET /dms/{id}/messages`; `POST /dms/{id}/read`; `POST /dms/{id}/clear` (скрыть у себя); `DELETE /dms/{id}` (папка «Удалённые» → полное стирание, когда не видно никому).
- `PATCH|DELETE /dm-messages/{id}` — авторство/membership проверяются в хендлере.

### 3.12 Уведомления и outbox
- Сервер проверяет активный статус получателя и текущую доступность источника при создании, чтении, подсчёте непрочитанных и доставке push. Для поста проверяются также категория и видимость темы. Уведомление о возврате в черновики доступно автору при сохранении доступа к теме. Уведомления без темы, например о профильном голосе, требуют только допустимого получателя. Фильтрация предшествует вычислению курсора и `has_more`. Воркер находит исходное уведомление по `push:notification:<id>` и пропускает отправку, если проверка невозможна.
- `GET /me/notifications`; `PATCH /me/notifications/{id}/read`; `POST /me/notifications/read-all`; `POST /me/notifications/archive-all`; `PATCH /me/notifications/{id}/archive`; `GET /me/unread-counts`.
- `GET /admin/outbox-events` требует `view_audit_log`. Список и ответ на повтор не содержат payload, текста ошибки и ключа дедупликации. `POST /admin/outbox-events/{id}/retry` требует `manage_forum` и `Idempotency-Key`. Допускается только переход failed → pending с записью в аудит.
- Чтение и запись `/admin/email-templates` и отправка пробы через `POST /admin/email-templates/test` требуют `manage_forum`.
- Массовая рассылка (фаза 1 концепта): `POST /admin/mailing/audience/preview`, `GET|POST /admin/mailing/campaigns`, `PATCH /admin/mailing/campaigns/{id}`, `POST /admin/mailing/campaigns/{id}/launch|pause|resume|cancel`, `POST /admin/mailing/preview-email`, `POST /admin/mailing/test`, `GET|PATCH /admin/mailing/settings` — все под правом `manage_mass_mailing` (потолок admin/root, по умолчанию у admin и root, снимается с admin, ниже admin не выдаётся, включая кастомные роли). Аудитория разрешается сервером, жёсткие исключения (opt-out анонсов, banned, pending, soft-deleted, неподтверждённый email при включённом правиле, `email_undeliverable`) чекбоксами не перекрываются; preview не отдаёт email-адреса. Воркер: транзакционные события первыми, письма кампании добирают батч в пределах часового/суточного лимитов из `forum_settings`; opt-out и бан перепроверяются при отправке. Отписка: `GET|POST /mailing/unsubscribe?u=&t=` без логина, HMAC-токен от userId, заголовки `List-Unsubscribe` + `List-Unsubscribe-Post`. Настройка получателя — `settings.email_notifications.announcements` (по умолчанию включена).

### 3.13 Аналитика посещений и IP-контроль
- `POST /telemetry/visit`: сбор визитов и сессий (30 мин окно durable touch-дедупликации в памяти + БД, GeoIP, User-Agent, боты).
- `GET /admin/analytics/dashboard?period=today|7d|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD`: сводка KPI (сравнение с равным по длине предыдущим периодом), почасовая гистограмма, динамика по дням, топы стран/устройств/путей (без `/admin*`) (`view_visits_dashboard`).
- `GET /admin/analytics/topics?period=today|7d|30d|custom&from=YYYY-MM-DD&to=YYYY-MM-DD`: статистика просмотров и уникальных читателей тем (`view_visits_dashboard`).
- `GET /admin/analytics/visits`: постраничный лог визитов с фильтрами (вкл. `period`/`from`/`to`) и поиском; маскирование IP при отсутствии `view_raw_ip` (`view_visits_dashboard`).
- `GET /admin/analytics/ip-dossier`: досье IP-адреса с историей, привязанными аккаунтами и статусом бана (`view_visits_dashboard`).
- `GET /admin/analytics/suspicious`: детекция мультиаккаунтов, всплесков регистраций (24ч), частой смены IP и наплывов гостей (`view_visits_dashboard`).
- `GET /admin/users/{id}/ips`: последние 10 IP-адресов активности участника для карточки пользователя (`view_visits_dashboard`, маскируется без `view_raw_ip`).
- `POST /admin/ip-bans`, `POST /admin/ip-bans/{id}/unban`, `GET /admin/ip-bans`: управление банами по IP/подсети (`manage_ip_bans`, запись в `audit_logs`).

### 3.14 Геймификация: экономика, магазин, награды, достижения
- `GET /me/economy/history` выбирает строки и считает итог по `owner_id` текущего пользователя при любом режиме видимости баланса. Отмена проводки действует на кошелёк её владельца. Миграция `1801200000` восстанавливает владельцев старых строк по виду операции, направлению движения и исходной записи возврата, сохраняя исторические балансы.
- Создание, отмена и ответы на виджеты, пожертвования, билеты розыгрыша, выдача валюты и награды по посту, а также `GET /posts/{id}/economy-clawback-preview` проверяют доступ к категории, теме и посту внутри транзакции. При отказе ответ совпадает с отсутствующим объектом (404), экономическое состояние не меняется.
- Независимые переключатели в `forum_settings` управляют экономикой (`enable_economy`), инвентарём (`enable_inventory`), наградами (`enable_rewards`) и достижениями (`enable_achievements`). Выключение сохраняет данные и доступ администратора к конфигурации.
- `GET /shop` зависит от экономики и `economy_settings.enable_shop`. Для `item` нужен инвентарь, для `award` и товаров с `required_award_id` нужны награды. Отключение системы выдачи не блокирует sell-back и refund при включённых экономике и магазине.
- `POST /admin/shop/goods` и полная форма `PATCH /admin/shop/goods/{id}` проверяют `item_def_id` для `item` и `award_def_id` для `award` в транзакции. Пустая, чужая, отсутствующая или отключённая ссылка даёт 400. Товар с такой ссылкой исключается из витрины, а `GET /admin/shop/goods` помечает его `definition_unavailable: true`. Передача только соответствующего ID в PATCH восстанавливает связь. Если ссылка уже активна, ответ 409. Остальные поля сохраняются.
- `PATCH /admin/economy/awards/{id}` принимает полное определение с заголовком или единственное поле `enabled` типа boolean. Во втором случае меняется только флаг текущей записи, включая явное false. Обе формы возвращают актуальный `award_def`.
- Под-тогглы экономики: `enable_transfers`, `enable_shop`; `enable_automation` — общий движок правил геймификации: правило срабатывает при включённой автоматике, если хотя бы одна нога награды (валюта/предмет/награда) принадлежит включённой системе; ноги выключенных систем пропускаются без доплаты при включении, пропуск записан в гранте (`economy_rule_grants.skipped_legs`). Розыгрыш: приз-валюта и платный билет требуют экономики, приз-предмет — инвентаря, приз-награда — наград; создание с недоступной ногой запрещается валидацией, а розыгрыш, созданный до выключения системы, замораживается целиком (pull отклоняется до списания билета и слота).
- Права — пара на всю геймификацию, не по системам: `manage_economy` (конфигурация) и `economy_grant` (выдача валюты/предметов/наград, заявки, откат журнала); журнал и CSV — любое из двух. Внутренние имена таблиц и маршрутов `economy_*` сохранены.
- Достижения (`forum_settings.enable_achievements`/`enableAchievements`, миграция 1800900000, сид — выключены) работают при выключенных экономике и наградах. Родная награда — бейджик в профиле (не инвентарь, не дарится); необязательные добавки (предмет — инвентарь, награда — награды, валюта — экономика) при выключенной системе пропускаются без доплаты, пропуск записан в `achievement_unlocks.skipped_legs`. Режимы: одноразовое или уровни (пороги списком; добавки — на уровень, верхнеуровневые поля — для одноразового режима). Условия v1: регистрация, посты/игровые посты/темы, возраст аккаунта, стрик, пост в теме/разделе, репутация, заработанная валюта, первая покупка (любой заказ, где пользователь — покупатель, статус не фильтруется). Ретроактива нет: включение и создание определения ничего не выдают; `POST /me/achievements/check` выдаёт заслуженное по вызову (идемпотентно, одно сводное уведомление), новые события (публикация поста включая одобрение премодерации, репутация, заработок, покупка, визит нового дня, регистрация) разблокируют автоматически. Секретные не показываются до разблокировки (включая счётчики чужих профилей). Маршруты: `GET /me/achievements`, `POST /me/achievements/check`, `GET /users/{id}/achievements`, `GET|POST /admin/achievements/defs`, `PATCH /admin/achievements/defs/{id}`, `POST /admin/achievements/categories`, `POST /admin/achievements/grant|revoke` (список определений — любое из пары прав, конфигурация — `manage_economy`, ручная разблокировка/отзыв — `economy_grant`; отзыв удаляет запись разблокировки, добавки не откатываются). Выключение замораживает поверхности и мутации, админ-конфигурация доступна.

## 4. Жизненный цикл сущностей

- **Аккаунт:** register (pending) → верификация → active; ban / soft-delete (`is_deleted`); root передаётся только через transfer-root.
- **Тема/пост:** создание → редактирование (фиксируется `editor_id`) → HARD delete (audit_log — единственный след; денормализованные копии зачищаются в той же транзакции).
- **Черновик:** пост с `is_draft` → publish превращает в обычный пост.
- **ЛС:** clear (персональное скрытие) → delete (папка «Удалённые») → окончательное стирание только сообщений, невидимых всем участникам (tombstone-семантика).
- **Репутация:** голос → правка/отзыв владельцем записи; агрегаты пересчитываются (`RecomputeUserCounters`), exactly-once.
- **Outbox:** событие → доставка SMTP с retry (`next_attempt_at`) → ручной retry через admin-маршрут.

## 5. Контракты и соглашения

- **Ошибки:** единый error-contract (middleware `errorContractMiddleware`), в ответе присутствует `request_id`.
- **Идемпотентность:** `Idempotency-Key` + `request_hash`; повтор возвращает сохранённый ответ. Не применяется к multipart (`/me/avatar`, `/characters/{id}/avatar`, placeholder).
- **Аутентификация:** PocketBase auth (email/password + Google OAuth2); токен в `Authorization`.
- **Realtime.** Клиент использует одно SSE-соединение PocketBase. Подписка `realtime_signals/*` получает записи по `audience_id` (свой id или `*`, только с авторизацией). `forum.category` передаёт id категории для индекса, списков и непрочитанного. Для опубликованной темы в публичной категории допустима `*`. Закрытые категории получают по одной адресной записи на подключённый аккаунт с доступом. События `topic.read`, `notification.new`, `notification.update`, `dm.post`, `dm.read` адресны, `moderation.update` предназначено для модераторов с доступом. `presence.update` сообщает об изменении состава онлайна и данных участников.
- **Читатели темы.** Вкладка добавляет подписку `aerun.topic.<id>` в тот же поток. Брокер снимает её при отписке или разрыве. После проверки актуальных прав и видимости заглавного поста сервер доставляет `topic.post`, `topic.reaction`, `topic.reputation` и изменения очереди `topic.queue` прямо в эту вкладку. Для очереди дополнительно учитываются авторство и право модерации. В сообщении только тип и `entity_id`. Реестр и события читателей не сохраняются в таблицах. Для гостей и при недоступном транспорте работает `src/api/shared-poll.js`.

### Post author cards and custom designs

Migration `1801400000` adds `forum_settings.show_game_post_count_in_posts` (default false). Settings GET and admin PATCH use `showGamePostCountInPosts`. With this flag and `enableGameTopics`, post responses include `author.game_post_count` for existing accounts, including zero. Disabling game topics preserves the preference.

The shared Layout exposes `#forum-wrapper[data-page]` using the first route segment, with `home` for / and `new-topic` for the topic creation form. Both inbox and chat use `messages`, distinguished by `#dm-container[data-dm-mode]`. IDs and query strings are excluded.

Each visible post `image_url` field supplies `--pf-<key>` as a quoted CSS image on the author aside. The design chooses the target selector on the author or its descendants and the CSS property. No field key has built-in styling. For image fields, the optional css_only_in_posts flag suppresses the inline row in every design without changing access, profile display or variable delivery. It defaults to false. Missing, invalid and hidden fields leave the variable unset. Designs can listen for the bubbling `aerun:category-ready` event on category mount and `aerun:design-dispose` on their script element for cleanup.
