# Остатки realtime-аудита

Ветка `main`. Продолжение раздела «Находки за рамками исправлений» из [предыдущего отчёта](REPORT_Realtime_Audience_And_Polling.md).

## Что изменилось

### Keepalive

В PocketBase v0.40.4 цикл `realtimeConnect` в `apis/realtime.go` ждёт сообщений в канале клиента и закрывает простаивающий поток. Периодического heartbeat в этом цикле нет. В `backend/internal/platform/pocketbase/realtime_signals.go` таймер раз в 25 секунд вызывает `Send` только у клиента текущего соединения. Записью и сбросом буфера SSE занимается сам PocketBase. При выходе из обработчика таймер останавливается. Из `run.go` убрано устаревшее объяснение зависимости от миграций, при регистрации передаётся рабочий интервал.

Имя SSE-события `realtime_signals/*` совпадает с существующей подпиской SDK. Кадр содержит только `{"record":{"topic":"presence.heartbeat-keepalive"}}`. В нём нет действия над записью, адресата или контента. За 25 секунд при N активных соединениях получается N локальных кадров и 0 записей в коллекции. Клиент обновляет время последнего трафика и завершает обработку до уведомления подписчиков. Порог тишины остался 90 секунд.

### Личные сообщения

В `backend/internal/platform/pocketbase/dms.go` первый пост, последующие отправки, правки и удаления передают в `dm.post.entity_id` ID диалога. Раньше там был ID сообщения, по которому открытый диалог не мог распознать даже новое сообщение до запроса. Адресаты прежние. Сигнал получают остальные участники, а `dm.read` получает только читатель. При раздельном обновлении сначала следует выкатить сервер. Новый клиент со старым сервером пропустит обновление открытой переписки по ID сообщения.

В `src/api/realtime-signals.js` общий обработчик отсеивает кадры с явным адресатом другого аккаунта. Серверные правила доступа остаются в силе. В `src/api/dms.js` подписки используют общий `signalRefresh`.

| Ресурс | Когда перечитывается при рабочем SSE |
| --- | --- |
| Список диалогов | Свои `dm.post` и `dm.read`, включая новый диалог вне загруженной страницы |
| Сообщения | Только `dm.post` с ID открытого диалога |
| Общие счётчики | Свои события ЛС, а также прежние `notification.new`, `notification.update`, `forum.category` и `topic.read` |
| Карточка собеседника | При открытии и каждые 120 секунд в видимой вкладке |

Ник, аватар, статус и удаление аккаунта влияют на карточку и доступность отправки. Общий `presence.update` не содержит ID собеседника и не покрывает все изменения карточки. Отдельного события нет. Пока карточка открыта, её потребители разделяют один таймер и запрос.

### Гостевой /me

В `src/api/auth-resources.js` интервал для гостя равен нулю. Сохранились начальное чтение и обновление при возврате во вкладку. Участник по-прежнему получает свежие права, роль и статус раз в 30 секунд, поскольку события охватывают не все действия администратора. Существующий эффект `AuthProvider` снимает предыдущую подписку и создаёт новую при смене UID. В модулях ЛС и прав добавлены расширения импортов для запуска в Node без сборщика.

Различение `deleted` и `restricted` в статистике темы, минутный опрос открытого журнала и правила доставки содержимого тем и списков не менялись.

## Проверки

- `backend/internal/platform/pocketbase/realtime_signals_test.go` открывает два HTTP-потока PocketBase с ускоренным интервалом 100 мс. Оба получили ожидаемый кадр. Третий подписчик брокера без собственного таймера не получил ничего. Число строк keepalive в `realtime_signals` равно нулю. Чтение SSE-кадра общее с проверкой доставки темы.
- `backend/internal/platform/pocketbase/dm_inbox_participants_test.go` проверяет ID диалога у получателя при создании, правке, удалении и повторной отправке. В `dm_read_signal_test.go` исправлен устаревший комментарий.
- `scripts/test-realtime-hub.mjs` использует имитацию SDK и тестовые часы. Восемь пингов за 200 секунд не вызвали дополнительных GET или переподключения. При прекращении трафика резервный опрос включился. Проверены чужой получатель, другой диалог, чтение, отправка, таймер карточки и смена гость → участник → гость с двумя интервалами по 30 секунд между входом и выходом.
- Отдельная проверка в Node с установленным SDK PocketBase и подставленным EventSource подтвердила, что подписка принимает кадр без поля `action`. Вывод среды — `SDK received: [{"record":{"topic":"presence.heartbeat-keepalive"}}]`. Проверки в браузере на развёрнутом форуме не было.

### Фактический вывод

`npm.cmd test` завершился с кодом 0. Выдержки из разделов shared-poll, realtime-hub и ESLint приведены в порядке запуска. Все предупреждения относятся к неизменённым файлам.

```text
ℹ tests 25
ℹ suites 0
ℹ pass 25
ℹ fail 0

✔ private keepalives keep the idle stream live without any fallback reads (0.7148ms)
✔ filters DMs by recipient, conversation and mutation, polling only the peer card (1.2273ms)
✔ reads /me once for guests and every 30s for members across login and logout (0.5315ms)
ℹ tests 13
ℹ suites 1
ℹ pass 13
ℹ fail 0

✖ 9 problems (0 errors, 9 warnings)
```

Целевой запуск из `backend` с отдельным доступным для записи кэшем Go в каталоге временных файлов. Полный Go-сьют не запускался.

```powershell
go test ./internal/platform/pocketbase -run 'Test(Realtime|TopicPostSignal|TopicWithNoCategory|PostVotePublishesTopicReputationSignal|PostReactionsTogglePermissionsAndAntiSpam|DMPostSignal|DMReadSignal|DMEditAndDeleteSignal)' -count=1 -timeout 5m -v
```

Прошли 19 тестов верхнего уровня. Вывод без строк запуска и вложенных случаев.

```text
--- PASS: TestDMEditAndDeleteSignalTheOtherSide (2.82s)
--- PASS: TestDMReadSignalWakesOnlyTheReader (3.08s)
--- PASS: TestPostReactionsTogglePermissionsAndAntiSpam (2.77s)
--- PASS: TestRealtimeKeepaliveIsLocal (2.92s)
--- PASS: TestRealtimeSignalIsDeliveredToItsRecipient (2.50s)
--- PASS: TestRealtimeSignalIsNotDeliveredToAStranger (2.88s)
--- PASS: TestRealtimeSignalIsNotDeliveredToAGuest (2.85s)
--- PASS: TestRealtimeSignalsRuleAdmitsOnlyTheRecipient (2.32s)
--- PASS: TestRealtimeSignalRowCarriesNoForumContent (2.34s)
--- PASS: TestDMPostSignalReachesOnlyItsRecipient (2.88s)
--- PASS: TestTopicPostSignalReachesSignedInMembersInAGuestReadableCategory (2.76s)
--- PASS: TestTopicPostSignalIsSilentForARestrictedCategory (3.66s)
--- PASS: TestRealtimeHiddenOpenerAndRollback (2.80s)
--- PASS: TestTopicWithNoCategoryCannotBeCreated (2.39s)
--- PASS: TestRealtimeForumStatsIdenticalAndReadSignalsPrivate (2.61s)
--- PASS: TestRealtimePresenceJoinAndRenew (6.43s)
--- PASS: TestRealtimeTopicSSE (2.40s)
--- PASS: TestRealtimeForumIndexLastReply (2.91s)
--- PASS: TestPostVotePublishesTopicReputationSignal (2.39s)
PASS
ok  	github.com/SiJunma/aerun/backend/internal/platform/pocketbase	56.306s
```

`git diff --check` и `gofmt -l` для изменённых Go-файлов завершились без вывода.
