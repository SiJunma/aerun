# TESTING.md — как тестирован Aerun

> **Статус:** актуально (2026-11-02). Правило: тест должен **исполнять** поведение, а не грепать текст (см. `.agent/rules/AGENTS.md`).

## Два слоя

### Фронтенд (Node, без браузера)
- `npm test` — цепочка из ~30 check-скриптов + `lint:js` (ESLint 9). Каждый скрипт — узкая регрессия конкретного инцидента/контракта.
- Скрипты: `scripts/check-*.mjs` (статические проверки исходников) и `scripts/test-*.mjs` (исполняемые, `node --test`).
- Запуск одного: `npm run test:<name>` (все имена — в `package.json`), например `npm run test:shared-poll`.
- Примеры контрактов под тестом: `first-post-guard`, `topic-delete-cleanup`, `shared-poll` (счёт запросов!), `dm-mutation-state`, `no-firebase-deps`, `no-firebase-storage`, `endpoints` (аудит эндпоинтов), `forum-read-contract`, `admin-role-authority`.
- Новая проверка: создать `scripts/check-<topic>.mjs` / `scripts/test-<topic>.mjs`, добавить `test:<name>` в `package.json` **и** в цепочку `npm test`.

### Бэкенд (Go)
- `cd backend && go test ./... -count=1` запускает юнит- и интеграционные тесты. Для воспроизведения CI добавьте `-timeout 50m`.
- В `internal/platform/pocketbase` и `internal/migrations` используйте `testDB.NewApp(t)` для отдельной копии базы с миграциями. Освобождайте её через `defer app.Cleanup()`, `t.Cleanup(app.Cleanup)` или штатную очистку `tests.ApiScenario`. Для HTTP-сценариев с маршрутами Aerun используйте `newAerunTestApp(t)`.
- Если тест проверяет запуск с пустым каталогом или перенос демоданных, вызывайте `tests.NewTestApp(t.TempDir())` или `tests.NewTestApp()` напрямую. Изоляция базы не распространяется на глобальные переменные и таймеры. Проверки параллельных сценариев и результаты замеров приведены в [отчёте](markdowns/REPORT_Test_Suite_Speed.md).
- Локально перед пушем: `gofmt -l .` (должно быть пусто), `go build ./...`, `go vet ./...`. На Windows-ворккрипте следить за CRLF — см. `.agent/rules/commands.md` §Local gofmt must see LF.

## CI — внешний арбитр

`.github/workflows/backend.yml` на каждый push в `backend/**`: gofmt → build → vet → test на чистом Linux-раннере (Go из `go.mod`), отчёт — ветка `ci-report`:

```
git fetch origin ci-report
git show origin/ci-report:report.json
```

Красный отчёт блокирует дальнейшую работу. Фронтенд-цепочка `npm test` в CI не крутится — её гоняют локально перед пушем.
