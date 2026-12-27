# Блокеры слияния new-features в main

Рабочая ветка `new-features`, исходный коммит `8a05716f`. Перед правками `git pull --ff-only origin new-features` вернул `Already up to date.` Все изменения локальные. Полный Go-сьют не запускался. Рабочая база и внешние каналы доставки не использовались.

Источники — [аудит кода](AUDIT_Codex_2026-12-25.md), [проверка безопасности](VERIFY_Security_2026-12-25.md) и [аудит тем](AUDIT_Theming_2026-12-25.md).

Имена Go-файлов без пути относятся к `backend/internal/platform/pocketbase/`. Команды Go выполнялись из `backend/`, остальные из корня репозитория. Общие прогоны приведены один раз, с указанием всех пакетов, которые они проверяют.

## E · P1-09 уже закрыта в исходной ветке

В `search.go` на входе уже было условие `p.topic_id = {:scope_topic}`. Новый HTTP-тест `TestSearchTopicScopeHTTP` сразу прошёл для `q` и для одного `author`. В двух темах одинаковые автор и текст, запрос возвращает ровно ID целевого поста. Изменён только `search_fts_test.go`. Это единственная полностью закрытая на входе находка брифа. Оптимизация чтений поиска P2-01 вне пакета.

## F · P1-11 и P1-10

До исправления `TestRuleAvailability` показал восемь принятых недоступных триггеров и два разрешённых варианта с модерацией. Форма и сервер оставляют только создание поста и темы. Старые неподдерживаемые правила видны с объяснением, их автоматическое и ручное исполнение заблокировано. Новых источников событий и очереди согласования нет.

Сложные правила есть. HTTP-тест загрузил ограничения по категориям, ролям, теме, порогу и награды с предметами и знаком. До исправления изменение одного заголовка возвращало 400, устаревшая версия принималась с 200. Форма хранит исходную запись отдельно и отправляет изменённые поля. PATCH объединяет вложенные ключи с текущей записью и проверяет версию в транзакции. Устаревшая версия даёт 409, отсутствие версии даёт 400. После редактирования тест перечитывает и сравнивает всю модель, включая явное обнуление поля. Для внешних клиентов PATCH требуется передавать исходную `version`.

Файлы — `economy_rules.go`, `economy_rules_test.go`, `src/components/admin/gamification/RulesSection.jsx`, `src/components/admin/gamification/ruleForm.js`, `src/i18n/dictionary.js`, `scripts/check-economy-automation.mjs`.

## A · P1-01, P1-02, P1-03, P2-19

Тесты на временной SQLite-базе прерывают INSERT выдачи, проводки, предмета и награды. До исправления отказ записи выдачи не увеличивал счётчик, при следующих отказах оставались выдача, баланс или предмет. Для автоматического достижения при отказе каждой части сохранялась открытая ступень.

Обработчик очереди читает статус заново, проводит всё событие и завершает его в одной транзакции. После отката другая транзакция учитывает попытку только для ожидающей строки. Конфликт выдачи подтверждается чтением по ключу. Автоматические достижения откатываются вместе с выплатами до SQLite SAVEPOINT внутри исходной операции. Если выплата не прошла, остаётся явная проверка достижений. Исправление старых частичных выплат на рабочей базе в пакет не входило.

До исправления два запуска ретро вернули `paid:2 emission:74` при нулевом балансе. Превью и выполнение теперь используют один план, синтетический ключ хранится отдельно от пустого `event_id`. Тест проверяет итог 1 и 37, повтор 0 и 0, строки журнала, выдачу, проводку и баланс. Уже полученная одноразовая награда исключается на этапе планирования. В матричном тесте администратор уже выдал эту награду на предыдущем шаге. Для правила создана отдельная одноразовая награда, проверяется её фактическая связь с выдачей.

Файлы — `economy_rules.go`, `economy_rules_test.go`, `gamification_split_test.go`, `achievements.go`, `economy.go`, `economy_awards.go`. Соседние вызовы из публикации, магазина и репутации перечислены в B.

## B · P1-04, P1-05, P2-13, P2-14

Событие хранит доступные направления и версии включённых правил. При выплате остаются пересечение направлений и неизменённые версии. Изменённые и добавленные позже правила пропускаются. Когда автоматизация выключена, нет пересечения или у старого события нет снимка, воркер завершает его статусом `skipped`. Повторное включение не создаёт доплат. До исправления тест получил 432 вместо 17.

Режим best выбирает из применимых планов после условий, лимитов, периодичности и фильтрации частей. Счётчик тем меняется до формирования события с учётом одобрения. В тесте первой, второй и третьей теме соответствуют балансы 7, 25, 32. Третья проходит через модерацию.

Автоматическая проверка сравнивает значения до и после изменения, включая первую покупку и первое сообщение в указанном месте. Регистрация проверяется при создании аккаунта. На старом коде открывались все семь старых достижений. Теперь их открывает только явная проверка. Историческая массовая выдача не запускалась.

Файлы — `economy_rules.go`, `economy_rules_test.go`, `achievements.go`, `achievements_test.go`, `forum_topics.go`, `forum_posts.go`, `drafts.go`, `post_premoderation.go`, `reputation.go`, `economy.go`, `economy_shop.go`.

## C · P1-06

Все четыре подтеста `TestDeleteEconomyPost` падали. До воркера после удаления оставалось 18 единиц. После воркера ошибка отзыва награды не мешала удалению. Теперь общий путь закрывает виджеты, переводит ожидающие события поста в `cancelled`, проверяет проводку и отзывает все предметы и один уровень соответствующей награды. Ошибка откатывает удаление. Темы и административная очистка используют эту же операцию. Неподтверждённые старые выдачи не компенсируются наугад.

Файлы — `forum_posts.go`, `forum_topics.go`, `admin_user_delete_purge.go`, `admin_user_delete_votes.go`, `economy_rules.go`, `economy_rules_test.go`, `economy.go`, `economy_inventory.go`, `economy_awards.go`, `backend/internal/migrations/1801300000_delivery_receipts.go`, `scripts/check-topic-delete-cleanup.mjs`, `scripts/check-economy-widgets.mjs`.

## D · P1-07, P1-08, P2-11

До исправления GET записывал пополнение, после возврата у продавца оставалось 40 вместо 20, а отсутствие экземпляра давало 200. Заказ хранит получателя выручки, вторую проводку, тип, ограниченность запаса и идентификаторы поставки. Отзыв проверяет историю по `origin_id`, владельца, экземпляр или исходное право. При возврате проверяются обе исходные проводки. Повторная компенсация и отсутствие исходной поставки дают конфликт. Остаток вычисляется на чтении, при продаже пополнение и списание выполняются одним условным UPDATE.

Миграция добавляет необязательное поле `delivery` в заказы и выдачи. Обязательных полей базы не добавлено. Старые заказы без снимка требуют ручной сверки перед возвратом или обратной продажей. Автоматического восстановления этих данных из изменяемого каталога нет.

Ключ покупки привязан к покупателю и телу запроса, сохраняется в текущей вкладке до определённого исхода. При недоступном sessionStorage работает кэш в памяти. Проверены обрыв, 503, окончательный отказ, отсутствие корректного тела ответа и новая покупка. До правки каждая попытка получала отдельный ключ.

Файлы — `economy_shop.go`, `economy_shop_test.go`, `economy_inventory.go`, `economy_awards.go`, `economy.go`, `backend/internal/migrations/1801300000_delivery_receipts.go`, `src/api/economy.js`, `src/pages/ShopPage.jsx`, `scripts/test-shop-purchase.mjs`, `package.json`.

## G · P1-12, P2-12

При отказе фиксации sent тест до правки наблюдал две отправки, а при выключенном SMTP за 25 письмами обработано 0 push. Теперь перед отправкой фиксируются `sending` и номер попытки. Сбой фиксации, потерянное подтверждение, частичный push и зависшая попытка требуют сверки. Ошибки переходов возвращаются вызывающему коду. Фильтр push при отключённом SMTP применяется до LIMIT. Незавершённая сверка учитывается в счётчиках рассылки.

Для SMTP сохранены хуки PocketBase и MIME-библиотека, выставлен сетевой дедлайн. На локальном сервере, который не присылает приветствие, запрос с дедлайном 150 мс до правки ждал 2,002 с. В SMTP передаётся стабильный Message-ID, в Web Push — ID события и тег. В тесте локальный SMTP-сервер принял сообщение с ожидаемым Message-ID. При ответе 250 событие перешло в sent, при разрыве после DATA осталось в uncertain. Порядок разрешения `uncertain` через API описан в [RUNBOOK.md](../RUNBOOK.md). Гарантии однократного получения от внешнего SMTP нет. Реальная рассылка не проводилась.

Файлы — `outbox.go`, `outbox_dispatch.go`, `outbox_dispatch_test.go`, `outbox_smtp.go`, `push_notifications.go`, `mass_mailing.go`, `backend/go.mod`, `RUNBOOK.md`, `src/i18n/dictionary.js`.

## H · F1 и заливки прогресса

Импорт требовал точного совпадения размера за четыре прохода. Менялись цифры внутри gzip, длина сжатого потока могла колебаться при постоянной длине дополненного JSON. Первые образцы прошли и до исправления. Архив с фиксированной исторической версией схемы воспроизвёл `400 Backup rejected: backup size did not converge.` Импорт теперь применяет общий алгоритм создания и проверки с допуском 64 байта. Контроль содержимого сохранён.

Тест загружает 16 вариантов по HTTP, ставит восстановление в очередь, берёт именно поставленный в очередь файл, извлекает `data.db` в новый временный каталог и читает контрольную строку через SQLite. Системный скрипт остановки и подмены рабочей базы не запускался.

Проверка CSS до правки сообщила три ошибки. Заливка пожертвований и оба псевдоэлемента прогресса достижений используют существующий `--primary-color`. Проверка сопоставляет селекторы и объявления переменных темы, без визуального прогона браузеров.

Файлы — `backups_handlers.go`, `backups_test.go`, `src/styles/economy.css`, `scripts/check-economy-widgets.mjs`.

## Команды и фактический вывод

В блоках приведены команды и итоговые строки успешных прогонов. Сценарии падения до исправлений описаны в разделах пакетов.

### E и гейт F

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestSearchTopicScopeHTTP|TestRuleAvailability' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	3.131s
```

### A и B с соседними сценариями

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestRulePayoutRollback|TestAutoAchievementRollback|TestRetroActualPayment|TestEventSnapshotAndDisabledQueue|TestEligibleBestAndTopicOrdinal|TestAutoOnlyNewThresholds|TestEconomyAutomationPhase5|TestAchievements|TestGamificationSplit|TestEconomyPremoderationSeamAccrual' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	218.379s
```

### C и повторная проверка номера темы с одобрением

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestDeleteEconomyPost|TestEconomyAutomationPhase5|TestEconomyAwards|TestEligibleBestAndTopicOrdinal' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	103.472s
```

### D, подарки, инвентарь и смежные пути C

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestShopDeliveryOriginAndGuestRestock|TestEconomyShopPhase3|TestEconomyInventoryPhase4|TestEconomyAwardsPostMenuAndShop|TestAnonymousGiftOrders|TestAdminDeleteUserPostsPurgesSoftDeletedTarget|TestTopicDeleteIsAuditedForItsAuthor' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	77.467s
```

### G и повторная проверка обоих решений сверки

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestOutbox|TestSprint5Outbox|TestSprint5AdminOutbox|TestDispatchOutbox|TestCampaignWorker|TestPushBodyFits|TestNotificationSourceRechecked' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	191.120s
```

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestOutboxDurableAttempt|TestOutboxSMTPDeadline|TestSprint5AdminOutboxVisibilityAndRetry|TestOutboxRetryPermissionAndProjection' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	20.652s
```

### G · подтверждение доставки и обрыв после DATA на локальном SMTP-сервере

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestOutboxSMTPAcknowledgement|TestOutboxSMTPDeadline' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	6.835s
```

### H

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestBackupUpload|TestBackupRestoreQueuePreflight|TestWriteBackupArchiveConvergedNeverFails' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	73.720s
```

### Редактор F, повтор E и ретро A

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestRulePatchPreservesModelAndVersion|TestRuleAvailability|TestEconomyAutomationPhase5|TestSearchTopicScopeHTTP|TestRetroActualPayment' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	49.169s
```

### Миграции, включая создание и обновление базы

```text
go test ./internal/migrations -count=1 -run 'TestMigrationsProduceHealthyApp|TestMigrationsAdoptPopulatedDataDir|TestEconomyCoreSchema|TestLedgerOwnerBackfill|TestGamificationSplitMigration|TestAchievementsMigration' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/migrations	73.415s
```

### Финальная повторная проверка A, B, C, D, F

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestRulePayoutRollback|TestAutoAchievementRollback|TestRetroActualPayment|TestRetroSkipsOwnedAward|TestRuleAvailability|TestRulePatchPreservesModelAndVersion|TestEligibleBestAndTopicOrdinal|TestEventSnapshotAndDisabledQueue|TestAutoOnlyNewThresholds|TestEconomyAutomationPhase5|TestDeleteEconomyPost|TestShopDeliveryOriginAndGuestRestock|TestEconomyShopPhase3|TestGamificationSplitGateMatrix' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	133.656s
```

### Публикация, регистрация, репутация, посещение и удаление

```text
go test ./internal/platform/pocketbase -count=1 -run 'TestCreateTopicAndFirstPost|TestDraftsUpsertFeedPublishDelete|TestRegistrationPublishesPresenceUpdateAndStatsShowNewestUser|TestSprint4ReputationVotingAndScoreUpdates|TestRecordVisitDayCoreStreak|TestDeleteTopicRevertsReputationAndCleansResidue|TestDeletePostRevertsReputation' -timeout=10m
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	41.015s
```

### Общие проверки

- В `backend/` команда `go vet ./...` завершилась с кодом 0, вывод пустой.
- В корне `gofmt -l backend/` завершилась с кодом 0, список файлов пустой.
- `git diff --check` завершилась с кодом 0. Git предупредил о преобразовании LF в CRLF при следующей записи `backend/go.mod` и `src/i18n/dictionary.js`.
- В корне `npm.cmd test` завершилась с кодом 0. Это запуск `npm test` через Windows-обёртку, так как политика PowerShell блокирует `npm.ps1`. До успешного прогона исправлены подписи журнала. В одном промежуточном запуске при параллельной нагрузке проверка `shared-poll` получила `2 !== 1`. В итоговом прогоне она прошла без изменения этого теста. ESLint оставил девять предупреждений, включая зависимость `load` в существующем эффекте ShopPage.

Фрагменты вывода `npm.cmd test`

```text
✔ the loop stops when the last subscriber leaves (63.3878ms)
OK  audit labels: all 133 backend action types are translated in EN and RU
OK  economy core contract: ledger single-writer, toggle freeze, reason+force, server visibility, draft parity
OK  economy widgets contract: entities, holds, hidden pool, expiry, delete settlement, draft activation
OK  economy shop contract: atomic buy, gifts, sell-back/refund, entitlement validation, §13.17 seams
✔ buyGood keeps the same key across an uncertain response and resets on a final result (9.7982ms)
OK  economy inventory contract: defs/tiers, stacks+serials, gifts, equip+opt-in, trade reserved
OK  economy automation contract: outbox, rules, caps/chance/cooldown, retroactive, clawback, versions
OK  economy awards contract: defs, repeatables, secrets, manual+auto grants, revoke
OK  economy admin UI: card bodies carry the form gap, labels go through t(), select setters accept raw values
OK  gamification split: separate toggles/sections/surfaces, one permission pair, legacy bookmarks resolve
✖ 9 problems (0 errors, 9 warnings)
```
