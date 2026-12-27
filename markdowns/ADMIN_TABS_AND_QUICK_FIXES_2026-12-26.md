# Вкладки администрирования и точечные исправления

Основа — `new-features`, `d5f57cfb`. Команда `git pull --ff-only origin new-features` вернула `Already up to date.`. Изменения локальные. Коммитов и отправки в origin не было.

## Часть 1. Доступ в панель

`ADMIN_NAV_GROUPS` в `src/config/adminNavigation.js` задаёт права разделов. Фильтр меню, выбор первой доступной вкладки, обработка прямой ссылки и `canOpenAdmin` опираются на это дерево. При смене пользователя учитывается только ответ /me с его UID. Пустой ответ с правами означает отсутствие прав. Узел резервных копий открывается по роли root. `view_raw_ip` относится к статистике.

В Go список `auth.AdminTabPermissions` зеркалирует верхний уровень. Ветка `users` используется непосредственно при регистрации маршрутов. В `npm test` проверка `check-admin-nav-config.mjs` сопоставляет все 20 разделов с именами ключей из Go, проверяет одиночные права, отсутствие прав, вход root и исключение `view_raw_ip`.

### Замены старого права

В исходной ревизии поиск `git grep -il -E 'admin_?access' d5f57cfb -- ':!markdowns'` нашёл 45 файлов. Все 45 затронуты. В текущих исходниках удалено использование `admin_access` как права, его Go- и JS-констант больше нет. Единственное буквальное имя в коде нужно миграции, чтобы распознать старые значения. Предыдущие исторические отчёты сохранены.

| Где было | Что теперь |
|---|---|
| `permission.go`, `permissions.js`, словарь выбора, потолки, дефолты и подписи редактора ролей | Ключ удалён. Миграция `1801100000` сначала очищает системные и пользовательские роли, затем словарь поля и MaxSelect. Роль только с этим ключом становится пустой. Автоматическое восстановление привилегий при откате не предусмотрено. |
| `ProtectedRoute`, `Navbar`, `SandboxHeader`, `AuthProvider` | Вход и ссылки зависят от доступных разделов. Прямой вход ожидает актуального ответа о правах. |
| `AdminPage`, `AdminSidebar` и старый модуль навигации | Удалены параллельные списки, старый модуль перенаправляет к общей конфигурации. Закрытый раздел не выбирается через параметры URL. |
| Список, действия над аккаунтами, bulk, content-counts и чистка постов | Первый фильтр — любой из `approve_users`, `ban_users`, `change_roles`, `delete_users`. Внутри сохранены проверки действий, статуса заявки и ранга. |
| Профиль, навигация модерации и управление пользователем | У каждого действия собственное право. Для просмотра служебных сведений на вкладке репутации оставлено `delete_others_reputation`. |
| Бэкапы, облачные назначения, передача root | `requireRoot` проверяет активного root. Гость получает 401, остальные роли 403. Для передачи сохранены дополнительные проверки подлинности и состояния. |
| Favicon, логотип, спиннер, плейсхолдеры, изображения страниц входа, PWA | `manage_forum` на маршруте и внутри каждого из шести обработчиков. |
| Техработы в `gate.go`, `gate.js`, AuthProvider, GlobalModals, ProtectedRoute, LoginPage и RegisterPage | Для аккаунтов пропуск по роли admin или root. Бан и удаление имеют приоритет. Гости видят публичную часть при выключенной стене. В обычном режиме белой стены проходят активные аккаунты. |
| Баланс, карточки постов, рейтинги и служебные данные розыгрыша | `manage_economy` или `economy_grant`. При `owner_staff` участник получает отдельное поле `mine` с личным результатом при пустом `entries`, без расстояния до следующего места. В двух путях выдачи постов передаётся UID для проверки владельца. |
| Спецификация, API, README, комментарии, импорт и тестовые роли | Формулировки и фикстуры обновлены для конкретных прав. Прежние документы аудита не переписывались. |

### Регрессии

- До правки `TestUserTabAndUploadPermissions` фиксировал 403 на списке и подсчёте с каждым из четырёх прав по отдельности и 403 у делегата с `manage_forum` на загрузках. После исправления тест различает запрет доступа и ожидаемую ошибку формата пустой загрузки.
- `TestMaintenanceUsesRoleOnly` первоначально не пропускал admin и root без старого ключа. Матрица Go и сценарии в `check-gated-pages.mjs` охватывают гостя, модератора, делегата и обе привилегированные роли.
- `TestTopsPageMatrix` первоначально не находил личного результата. Дополнительно проверены видимость владельца и отличия двух экономических ключей от прав модерации и настройки форума.
- `TestRetirePanelPermission` проверяет чистую базу, роль с одним старым ключом, смешанный набор, удаление значения из словаря и повторный запуск миграции.

## Часть 2. Исправления

| Пункт | Что упало до исправления | Изменение и контроль соседних мест |
|---|---|---|
| M6 | `TestAdminDeleteUserPostsNoRankCheck` получил 200 и потерял тему root | Роль цели читается в транзакции чистки. Root и сам вызывающий защищены, равный и младший допустимы. Сохранены проверки черновиков и ранее удалённых аккаунтов. |
| M7 | `TestRootCannotDemoteSelf` получил 200 на понижение root | Общий `checkRoleChange` защищает текущее и новое значение root. Проверены простой и смешанный PATCH, массовая обработка, передача и её аудит. Интерфейс не предлагает смену роли root. |
| M8 | `TestOutboxRetryPermissionAndProjection` видел содержимое, модератор мог повторять доставку, pending и sent возвращали 200, аудит был пуст | Для чтения оставлен `view_audit_log`. Из обоих ответов исключены payload, сырой текст ошибки и ключ дедупликации. Выбран предложенный `manage_forum` для повтора. Переход failed → pending и аудит `outbox_retry` выполняются в одной транзакции через стандартную команду с `Idempotency-Key`. Для разных ключей повтор даёт 409. Добавлены подписи действия и полей на двух языках. |
| M12 | `check-mass-mailing.mjs` обнаружил отсутствие sandbox у рассылки | Оба srcDoc-фрейма допускают только `allow-same-origin`. Скрипты не разрешены. |
| M13 | `check-code-preview.mjs` зафиксировал сохранение данных при смене аккаунта, потере сессии и чтении из второй вкладки | У хранилища появился UID. Старый формат без UID не применяется. Сверка выполняется при синхронизации авторизации, очистке хранилища, событии другой вкладки и возврате к странице. Проверены две независимые копии модуля с общим хранилищем и сохранение превью своего аккаунта. |
| M16 | `TestPairExcludesGroups` выбрал группу при отсутствии пары и более свежую группу вместо старой пары | Единый запрос поиска и создания требует двух разных участников без третьего. Пройдена также существующая проверка одновременных первых сообщений. |
| M20 | `TestAnonymousGiftOrders` видел покупателя у получателя и пустое поле у покупателя | Маска перенесена в общую проекцию заказа. Проверены покупатель, получатель, посторонний и ответ обратной продажи. Эта же проекция используется при покупке и административном возврате. В уведомлении анонимный отправитель уже был скрыт. |
| M23 | `TestRedeemCountsDistinctMembers` повторно расходовал лимит у A, затем B получал 409 | Повтор по паре код–участник возвращает существующую проводку внутри той же транзакции до расхода лимита. Проверены A, повтор A с новым ключом, B, повтор B после заполнения и оба баланса. |
| M27 | До обновления на Go 1.27.0 сканер показал 21 бюллетень, npm — четыре high и четыре moderate | В `backend/go.mod` закреплены Go 1.27.5 и x/net v0.64.0, обновлены связанные Go-модули и npm lock-файл. Перечень оставшихся зависимостей и фактический вывод приведены ниже. |

## M27. Вывод после обновления

Первый запуск `govulncheck` с системным Go 1.27.0 завершился сообщением `Your code is affected by 21 vulnerabilities from 1 module and the Go standard library.`. На Go 1.27.4 в предыдущем отчёте использовалась другая версия инструментария. Первый `npm.cmd audit --omit=dev --json` показал `{"info":0,"low":0,"moderate":4,"high":4,"critical":0,"total":8}`.

Обновление Go выполнялось из `backend` с `GOTOOLCHAIN=go1.27.5` командой `go get go@1.27.5 golang.org/x/net@v0.64.0`. В CI версия читается из go.mod. Фактический повторный запуск из `backend` завершился с кодом 0.

```text
> go version
> go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 -scan=symbol ./cmd/aerun
go version go1.27.5 windows/amd64
No vulnerabilities found.
```

Для npm выполнен `npm.cmd audit fix --ignore-scripts --no-fund` без `--force`. Обновились react-router и react-router-dom с 7.13.1 до 7.18.8, hast-util-raw с 9.1.0 до 9.2.2, parse5 с 7.3.0 до 8.1.1, entities с 6.0.1 до 9.0.0. Версии двух последних транзитивных зависимостей сменили мажор. Проверки парсинга HTML, сопоставления маршрута /admin и форматтера прошли. Прямые зависимости в package.json не менялись. При установке npm предупредил о требуемой версии Node для abbrev@5.0.0 и nopt@10.0.1. Локально установлен Node 24.14.0, минимальная версия их ветки 24 — 24.15.0.

**Обновление npm остановлено перед несовместимой операцией.** Осталось четыре позиции moderate. Предложенное npm принудительное понижение js-beautify с 2.0.3 до 1.15.4 не выполнялось. Пакет остаётся в редакторе, транзитивные пакеты glob, editorconfig и minimatch в контрольную браузерную сборку не вошли. Это ограничивает вывод о достижимости, сами находки остаются в зависимостях.

Вывод `npm.cmd audit` и `npm.cmd audit --omit=dev` совпал. Обе команды вернули код 1.

```text
# npm audit report

glob  9.0.0 - 14.0.5
Severity: moderate
Glob : `ignore` patterns lack the braceExpandMax limit applied to `pattern` - https://github.com/advisories/GHSA-qxr8-q827-836c
Depends on vulnerable versions of minimatch
fix available via `npm audit fix --force`
Will install js-beautify@1.15.4, which is a breaking change
node_modules/glob
  js-beautify  >=1.14.9
  Depends on vulnerable versions of editorconfig
  Depends on vulnerable versions of glob
  node_modules/js-beautify

minimatch  7.0.0 - 11.0.7
Severity: moderate
minimatch has potential denial of service via globparts amplification - https://github.com/advisories/GHSA-g3hv-75wg-m249
minimatch: minimatch.escape() output matches more or less than the literal input - https://github.com/advisories/GHSA-c859-jr93-m5j4
fix available via `npm audit fix --force`
Will install js-beautify@1.15.4, which is a breaking change
node_modules/editorconfig/node_modules/minimatch
node_modules/glob/node_modules/minimatch
  editorconfig  1.0.3 - 3.0.2
  Depends on vulnerable versions of minimatch
  node_modules/editorconfig

4 moderate severity vulnerabilities

To address all issues (including breaking changes), run:
  npm audit fix --force
```

Контрольная сборка esbuild из `src/main.jsx` выполнялась в памяти с `platform=browser`, `write=false`, `metafile=true`. Ниже для каждого пакета указаны количество исходных модулей и их суммарный вклад в байтах.

```text
editorconfig 0 0
glob 0 0
hast-util-raw 0 0
js-beautify 24 195795
minimatch 0 0
parse5 0 0
react-router 2 107970
react-router-dom 1 119
browser bundle and parser, route, formatter checks passed
```

## Команды и результаты

Команды Go ниже запускаются из `backend`. Полный набор Go не запускался. Для обеих частей использованы временные базы. База проекта не изменялась.

### Часть 1

```powershell
go test ./internal/auth ./internal/migrations ./internal/platform/pocketbase ./tools/migration/importer -count=1 -run '^Test(UserTabAndUploadPermissions|MaintenanceUsesRoleOnly|TopsPageMatrix|IsAdmittedMatrix|AdminActionPermissions|AdminSingleUserRequiresActionPermission|AdminUsersListAccessMatrix|AdminUsersContentCounts|AdminBulkAccessMatrix|MeReportsRoleUnderMaintenance|EconomyVisibilityAndReverse|RootTransfer.*|Backup.*(Gate|Access|Only).*|Upload(Settings|Identity|Gate|PWA).*|RoleAssignmentCeiling|MeMatrix|GateRoutesMatrix|GateBlocksWritesBehindWall|GateStatusDegradesBehindWall|SystemRoleEditors|RoleDelegationCeiling|AdminEmailTemplates(GetAccessMatrix|TestEndpointAccessMatrix|PutAccessForbidden)|GamificationSplitGateMatrix|CloudDestinationsGateAndCRUD|BackupCreateListDownloadDelete|AllPermissionsMatchLegacyRegistrySize|RoleSpecsAreRankedAndConsistent|DefaultPermissionMatrixMirrorsLegacyRoles|EffectivePermissionsNarrowedByStatus|Rehearse_TwoRunsAgree|RetirePanelPermission|GamificationSplitMigration|AdminUserTargetAuthority|AdminDeleteWithDeletePostsPurgesContent|GetPostHidesAPostInARestrictedCategory)$'
```

```text
ok  	github.com/SiJunma/aerun/backend/internal/auth	1.675s
ok  	github.com/SiJunma/aerun/backend/internal/migrations	7.392s
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	164.521s
ok  	github.com/SiJunma/aerun/backend/tools/migration/importer	0.362s
```

### Часть 2

До правок все шесть Go-тестов ниже завершились с `FAIL`. Также до правок упали `node scripts/check-mass-mailing.mjs` и `node scripts/check-code-preview.mjs`. После исправлений те же проверки прошли.

```powershell
go test ./internal/platform/pocketbase -count=1 -run '^Test(AdminDeleteUserPostsNoRankCheck|RootCannotDemoteSelf|OutboxRetryPermissionAndProjection|PairExcludesGroups|AnonymousGiftOrders|RedeemCountsDistinctMembers)$'
```

После правок запущены новые регрессии и контрольные тесты соседних действий.

```powershell
go test ./internal/platform/pocketbase -count=1 -run '^Test(AdminDeleteUserPostsNoRankCheck|RootCannotDemoteSelf|OutboxRetryPermissionAndProjection|PairExcludesGroups|AnonymousGiftOrders|RedeemCountsDistinctMembers|AdminDeleteUserPosts.*|RootTransfer.*|Sprint5AdminOutboxVisibilityAndRetry|OutboxWorker.*|TopicReplyEmail.*|FindConversationWithPeerDoesNotDuplicate|DMRaceTwoFirstSendsShareOneConversation|Economy(Phase1Core|ShopPhase3|WidgetsPhase2)|RoleChangeRankMatrix|AdminBulkRankGuard)$'
```

```text
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	106.332s
```

После добавления проверок двух одновременных повторов, обратной продажи подарка, повторного зачёта кода после лимита и карточек пользователей повторно выполнены следующие тесты.

```powershell
go test ./internal/platform/pocketbase -count=1 -run '^Test(AnonymousGiftOrders|OutboxRetryPermissionAndProjection|RedeemCountsDistinctMembers|TopsPageMatrix)$'
```

```text
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	10.998s
```

### Общие проверки

- `go vet ./internal/auth ./internal/migrations ./internal/platform/pocketbase ./tools/migration/importer` — код 0, вывода нет.
- Из корня проекта для 40 изменённых и новых Go-файлов выполнены `gofmt -w` и `gofmt -l`. Список неотформатированных файлов пуст. `git diff --check` прошёл.
- `npm.cmd test` — код 0. Изменённые проверки навигации, доступа, превью и подписей аудита вошли в этот запуск. ESLint завершился с `9 problems (0 errors, 9 warnings)`. По ходу работы проверка аудита выявила недостающие подписи события и полей, проверка навигации требовала старого второго перенаправления. Переводы добавлены. Теперь проверяется единая нормализация URL на первую видимую вкладку.
- Миграция проверена на временной базе с искусственно восстановленными устаревшими значениями. Поведение нескольких вкладок проверялось двумя экземплярами JS-модуля с общим хранилищем, без ручного запуска двух окон браузера. Отправка реальной почты не требовалась.

## Границы пакета

Учтены M6, M7, M8, M12, M13, M16, M20, M23, M24, M27. Из M27 остались четыре moderate в дереве js-beautify. Не менялись решения для M9–M11, M14–M15, M17–M19, M21–M22, M25–M26 и M28–M36. В частности, этот пакет не меняет модель доверия к коду дизайнеров, доступ к источникам уведомлений и правила истории кошелька.

## Изменённые файлы

Всего 75 файлов проекта плюс этот отчёт (`markdowns/ADMIN_TABS_AND_QUICK_FIXES_2026-12-26.md`). Путь каждого файла указан относительно корня репозитория. Общие файлы перечислены один раз.

### Часть 1 (50)

```text
API.md
backend/internal/auth/admin_tabs.go
backend/internal/auth/permission.go
backend/internal/migrations/1801100000_retire_panel_permission.go
backend/internal/migrations/1801100000_retire_panel_permission_test.go
backend/internal/platform/pocketbase/admin_email_templates_test.go
backend/internal/platform/pocketbase/admin_users_content_counts_test.go
backend/internal/platform/pocketbase/backups.go
backend/internal/platform/pocketbase/commands_test.go
backend/internal/platform/pocketbase/economy.go
backend/internal/platform/pocketbase/favicon_upload.go
backend/internal/platform/pocketbase/forum_posts.go
backend/internal/platform/pocketbase/gamification_split_test.go
backend/internal/platform/pocketbase/gate.go
backend/internal/platform/pocketbase/gate_pages.go
backend/internal/platform/pocketbase/gate_test.go
backend/internal/platform/pocketbase/http_test.go
backend/internal/platform/pocketbase/navbar_logo_upload.go
backend/internal/platform/pocketbase/placeholder_upload.go
backend/internal/platform/pocketbase/presence_member_test.go
backend/internal/platform/pocketbase/profile_commands.go
backend/internal/platform/pocketbase/profile_fields.go
backend/internal/platform/pocketbase/pwa_icons.go
backend/internal/platform/pocketbase/role_commands_test.go
backend/internal/platform/pocketbase/root_transfer.go
backend/internal/platform/pocketbase/spinner_upload.go
backend/internal/platform/pocketbase/tops.go
backend/internal/platform/pocketbase/tops_test.go
backend/tools/migration/importer/rehearse_test.go
scripts/check-admin-nav-config.mjs
scripts/check-admin-tab-routes.mjs
scripts/check-forum-read-contract.mjs
scripts/check-gated-pages.mjs
scripts/check-identity-refresh.mjs
scripts/check-profile-nav-config.mjs
src/api/auth-resources.js
src/api/forum.js
src/api/gate.js
src/components/admin/AdminSidebar.jsx
src/components/common/GlobalModals.jsx
src/components/common/ProtectedRoute.jsx
src/components/layout/Navbar.jsx
src/components/profile/preview/tabs/ProfileReputationTab.jsx
src/config/adminNavigation.js
src/config/profileNavigation.js
src/constants/permissions.js
src/features/sandbox/components/SandboxHeader.jsx
src/navigation/adminNavigationConfig.js
src/pages/LoginPage.jsx
src/pages/RegisterPage.jsx
```

### Часть 2 (16)

```text
backend/go.mod
backend/go.sum
backend/internal/platform/pocketbase/admin_users_delete_posts_test.go
backend/internal/platform/pocketbase/dm_inbox_participants_test.go
backend/internal/platform/pocketbase/dms.go
backend/internal/platform/pocketbase/economy_shop.go
backend/internal/platform/pocketbase/economy_shop_test.go
backend/internal/platform/pocketbase/economy_widgets_test.go
backend/internal/platform/pocketbase/outbox.go
backend/internal/platform/pocketbase/sprint5_test.go
package-lock.json
scripts/check-code-preview.mjs
scripts/check-mass-mailing.mjs
src/components/admin/MassMailingTab.jsx
src/i18n/dictionary.js
src/utils/codePreview.js
```

### Обе части (9)

```text
PROJECT_SPEC.md
backend/README.md
backend/internal/platform/pocketbase/admin_users.go
backend/internal/platform/pocketbase/admin_users_rank_test.go
backend/internal/platform/pocketbase/economy_widgets.go
backend/internal/platform/pocketbase/run.go
src/components/profile/hooks/useProfileData.js
src/contexts/AuthProvider.jsx
src/pages/AdminPage.jsx
```
