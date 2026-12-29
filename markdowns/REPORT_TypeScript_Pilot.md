# Пилот TypeScript · Aerun · 29.12.2026

**Стоп по бюджету времени.** Последние `npm test`, сборка, целевые проверки и полная серия Go прошли. После повторного измерения медиана `npm test` выросла на 7,400 с (+6,01%) при лимитах +5 с и +15%. В повторе был один отказ `test:shared-poll`, за ним два успешных полных запуска. Все три ошибки проекции обнаружены компилятором. Семь прежних исключений, новых нет. Фаза 2 не начата.

## Условия

Исходный `main` и локальный `origin/main` — `bc0c4dd4b9bdbf33b0f2c094c36055dc6f46ab01`. Перед началом рабочее дерево чистое. Работа ограничена фазами 0–1. Владелец публикует изменения сам. Workflow не менялся. Измерения сделаны в Windows x64, Node 24.14.0, npm 10.2.4, Go 1.27.5 из `backend` (системный 1.27.0), TypeScript 7.1.2, `@babel/parser` 7.29.21.

Сначала пять успешных прогонов на исходном коде. Отдельный незаконченный запуск в стандартном кэше прерван, в статистику не включён. В рабочей среде стандартный каталог npm недоступен для записи. Для всех трёх серий использованы один каталог `%TEMP%\aerun-ts-pilot-npm` без очистки, `NO_COLOR=1`, `npm_config_update_notifier=false`, последовательные `npm.cmd test` из корня, захват stdout и stderr в памяти, `Stopwatch` на весь процесс. Наблюдаемый разброс между исходными запусками значительно превышает порог 5 с. Разница медиан даёт решение по бюджету, причинную стоимость новых шагов лучше показывает отдельный хронометраж.

Прямой доступ к npm registry в среде дал `EACCES`. Владелец заполнил временный кэш требуемыми версиями. Добавлены 333 имевшихся локально архива по integrity из lock. На отдельном зеркале `npm install --package-lock-only --offline --save-dev --save-exact --no-audit --no-fund typescript@7.1.2 @babel/parser@7.29.21` и `npm ci --offline --no-fund --no-audit` прошли. Чистая установка 335 пакетов заняла 23,325 с. В рабочем каталоге `npm install --offline --no-save --no-fund --no-audit` добавил два пакета. `npm ls typescript` и локальный `tsc --version` подтвердили 7.1.2. Остались предупреждения EBADENGINE от `abbrev@5.0.0` и `nopt@10.0.1`, для Node 24 они запрашивают ≥24.15.0. Пакеты не обновлялись. Чистая установка Linux и состояние VS Code владельца не проверялись.

## 0а. Исходные диагностики и исправление

Первый `npm run typecheck` за 1,377 с, exit 2. Все 12 сообщений воспроизведены на зеркале с исходными модулями навигации и опциями 0а.

```text
> aerun@0.0.0 typecheck
> tsc --noEmit --pretty false -p tsconfig.json

src/config/adminNavigation.js(268,9): error TS2353: Object literal may only specify known properties, and 'rootOnly' does not exist in type 'AdminNavItem'.
src/config/adminNavigation.js(389,32): error TS7006: Parameter 'item' implicitly has an 'any' type.
src/config/adminNavigation.js(389,38): error TS7006: Parameter 'hasPerm' implicitly has an 'any' type.
src/config/adminNavigation.js(390,46): error TS7006: Parameter 'key' implicitly has an 'any' type.
src/config/adminNavigation.js(392,30): error TS7006: Parameter 'hasPerm' implicitly has an 'any' type.
src/config/adminNavigation.js(462,41): error TS7006: Parameter 'groups' implicitly has an 'any' type.
src/config/adminNavigation.js(462,49): error TS7006: Parameter 'tab' implicitly has an 'any' type.
src/config/adminNavigation.js(462,54): error TS7006: Parameter 'sub' implicitly has an 'any' type.
src/config/adminNavigation.js(472,18): error TS7053: Element implicitly has an 'any' type because expression of type 'any' can't be used to index type '{ currency: { tab: string; sub: string; }; requests: { tab: string; sub: string; }; ledger: { tab: string; sub: string; }; shop: { tab: string; sub: null; }; rules: { tab: string; sub: null; }; awards: { tab: string; sub: string; }; items: ...; }'.
src/config/adminNavigation.js(474,40): error TS7006: Parameter 'group' implicitly has an 'any' type.
src/config/adminNavigation.js(475,34): error TS7006: Parameter 'child' implicitly has an 'any' type.
src/config/profileNavigation.js(362,20): error TS7053: Element implicitly has an 'any' type because expression of type 'string' can't be used to index type '{ overview: string; about: string; posts: string; settings: string; account: string; 'additional-fields': string; characters: string; reputation: string; preferences: string; 'filter-settings': string; ... 10 more ...; achievements: string; }'.
  No index signature with a parameter of type 'string' was found on type '{ overview: string; about: string; posts: string; settings: string; account: string; 'additional-fields': string; characters: string; reputation: string; preferences: string; 'filter-settings': string; ... 10 more ...; achievements: string; }'.
```

- TS2353 ×1. Подтверждённый пропуск `rootOnly` в описании элемента backups. Существующая логика доступа уже учитывала его.
- TS7006 ×9. `adminNavigation.js` на исходных позициях 389:32, 389:38, 390:46, 392:30, 462:41, 462:49, 462:54, 474:40, 475:34. Добавлены типы параметров функций доступа, документация резолвера снова относится к функции, а не к таблице перед ней.
- TS7053 ×2. `adminNavigation.js:472:18` и `profileNavigation.js:362:20`. Таблицы старых закладок допускают поиск произвольной строки и отсутствие соответствия. Описаны через `Partial<Record<…>>`. Исполняемая логика навигации не изменена.

Один цикл правок JSDoc. Повторный `typecheck` 0,684 с, exit 0. `--listFilesOnly` показал обе навигации, `--showConfig` — оба корня. `test:admin-nav-config` 0,518 с и `test:profile-nav-config` 0,517 с, оба exit 0.

## 0б. Контроль долга

Пакет разбит по функциям — анализатор с пробами, затем сверка Git, реестр, таблица и подключение к npm. В реестре четыре старых `any` и три `*`. Бюджет сравнивается с семью исходными местами и предыдущим реестром, перенос и дублирование запрещены. При локальных незакоммиченных изменениях на main база HEAD. Для ветки используется merge-base, для CI — событие GitHub. Если checkout неглубокий, скрипт запрашивает недостающий базовый коммит, не меняя workflow. Проверка не считает неявные типы SDK.

В первом запуске сверки Node отклонил сочетание строкового stdin и `encoding: 'buffer'` в `git cat-file --batch`. Один цикл исправления на `encoding: null`. Повторный гейт 2,569 с, exit 0. Синтетические пробы по очереди проходят через тот же анализатор в одном дочернем процессе. Ожидаемый отказ дочернего процесса — exit 1 с точным списком категорий. Ошибка загрузки не является успехом.

```text
rejected: any,*,?,JSDoc cast,double cast,non-null,ambient wildcard,@ts-ignore,@ts-nocheck,@ts-expect-error,increase,transfer
```

На зеркале `path: 100` вместо `'users'` дал `src/config/adminNavigation.js(75,9): error TS2322: Type 'number' is not assignable to type 'string'.` Выход 2, после восстановления 0. Проба `@typedef {any} Probe` в том же модуле дала `typecheck` 0, `test:type-budget` 1 и `npm test` 1 с `Error: type budget: src/config/adminNavigation.js:2 any`. После восстановления гейт вернул 0.
## 1а. Проверки до извлечения функции

Источник — `access_routes.go`, регистрация в `run.go`, гостевые значения из `access.go`, построение массива в `internal/auth/permission.go`. Временное наблюдение в тестовом приложении на зеркале ограничено статусом и полями проекции. В ветке нет логирования ответов. В `backend/internal/platform/pocketbase/testdata/contracts/me-poll.json` попали две выборки с тестовыми правами. Для каждой проверяются ровно `permissions`, `role`, `status`, `has_assigned_designs`. В HTTP допускаются дополнительные ключи. Сверка прав проверяет строки и членство каждого примера без привязки к порядку или полному списку.

| Сценарий TestDesignDesignerAssignmentGates | HTTP | role | status | Флаг | Пример права |
|---|---:|---|---|---|---|
| designer | 200 | player | active | true | create_topic |
| second assignee | 200 | player | active | true | create_topic |
| root | 200 | root | active | false | — |
| guest | 200 | guest | active | false | view_forum |

Из `backend` выполнен `go test ./internal/platform/pocketbase -run '^TestDesignDesignerAssignmentGates$' -count=1`. Исходный тест прошёл за 4,047 с по времени пакета, расширенный за 4,404 с (6,674 с весь процесс). Разница одного прогона +0,357 с, +8,82%. Наблюдений недостаточно для вывода о стабильной прибавке. После 1б тот же тест прошёл за 4,238 с (6,413 с весь процесс). `gofmt -d` пустой.

Проверка `subscribeToEffectivePermissions` отслеживает отсутствие досрочного ответа, точное содержимое callback без лишнего ключа, переход гость → назначенный → гость, строку `"true"`, ответ `null` и прекращение чтений. Существующий тест интервалов сохранён. До 1б с исходным inline-объектом прошли `test:realtime-hub` 14/14 за 0,998 с, `test:themes-hub` за 0,639 с, `typecheck` за 0,851 с, `test:type-budget` за 1,621 с, `npm test` за 132,899 с и `npm run build` за 16,986 с. Все exit 0. Этот одиночный запуск частично совпал с контрольным на зеркале и не входит в замеры бюджета.

## 1б. Контракт и перенос

Вход `MePollFields | null` описывает четыре потребляемых поля и пустой ответ транспорта. Обязательный выход `EffectivePermissionsView` проверяется независимо по полям, элементу массива, двум примерам и типам вызовов. `null` состояния загрузки остаётся в подписке. Включены `exactOptionalPropertyTypes` и `noUncheckedIndexedAccess`. Первый запуск за 1,014 с вернул exit 2.

```text
src/config/profileNavigation.js(370,3): error TS2322: Type 'string | undefined' is not assignable to type 'string'.
  Type 'undefined' is not assignable to type 'string'.
```

В `resolveDashboardTab` проверка длины не гарантирует существования элемента с индексом 0 в разреженном массиве. В JSDoc отражён возможный `undefined`. Нового fallback нет. Повторный `typecheck` за 0,941 с прошёл. `--showConfig` и `--listFilesOnly` подтвердили три JS-модуля, контракт, его тест и JSON. Транзитивный `src/constants/permissions.js` не засчитан. В графе проверки нет провайдера, словаря и всего `auth-resources.js`.

**Один корректирующий пакет проверок.** Первое удаление флага сразу дало TS2741, но `test:themes-hub` вернул 0. В исходном скрипте все вызовы передавали `check(условие, подпись)`, а функция проверяла непустую подпись. При исправлении порядка на зеркале получен exit 1 с `FAIL /themes admits signed-in accounts inside Layout, no designer permission`. Старая регулярка ожидала `><ProtectedRoute>` вместо реального `element={<ProtectedRoute>` в `src/App.jsx:227`. Условие теперь требует целую строку маршрута со всеми обёртками, запрет `EDIT_ASSIGNED_DESIGNS` сохранён. Исправленный скрипт прошёл, отказ на пропуске поля и разрыве вызова подтверждён отдельно. Другие условия сохранены. В этом же пакете усилена проверка явных выключателей строгого режима, первой строки JS и фактических категорий дочерних проб.

Обратная подстановка тела из `me-projection.js` с восстановлением отступов и удалением единственного нового импорта дала исходный `auth-resources.js` побайтно после чтения текста. Токены обеих навигаций без комментариев совпали с HEAD. Проверено равенство всех прежних npm-команд после удаления двух добавленных шагов из начала цепочки. Не менялись ключи, интервалы, ошибки, очистка, `Navbar`, `AuthProvider`, пользовательский JS, предпросмотр и sandbox.
## Отрицательные пробы и возврат к зелёному состоянию

Все подмены выполнялись только на отдельной копии, с восстановлением исходных байтов после каждого опыта. Для трёх проверок формы использован отдельный `npm run typecheck`. В столбцах приведены коды выхода. Themes означает исправленный `test:themes-hub`, Node — `test:realtime-hub` с проверкой точного результата подписки.

| Изменение в src/api/me-projection.js | tsc | Themes | Node | Что проверили |
|---|---:|---:|---:|---|
| Удалена строка результата с флагом | 2 | 1 | 1 | Исторический пропуск из `32ca0dc5^`, нет обязательного ключа |
| Чтение `me?.has_assigned_design` | 2 | 1 | 1 | Опечатка, назначенный получает false |
| Пустая строка вместо массива | 2 | 0 | 1 | Неверный тип при сохранённом флаге |
| Константа `false` | 0 | 1 | 1 | Назначенный получает false вместо true |

```text
src/api/me-projection.js(8,3): error TS2741: Property 'has_assigned_designs' is missing in type '{ permissions: string[]; role: string; status: string; }' but required in type 'EffectivePermissionsView'.
src/api/me-projection.js(15,31): error TS2551: Property 'has_assigned_design' does not exist on type 'MePollFields'. Did you mean 'has_assigned_designs'?
src/api/me-projection.js(9,5): error TS2322: Type 'string' is not assignable to type 'string[]'.
```

При отказе Themes выводил `FAIL /me poll projection carries has_assigned_designs to the navbar`. При отдельной подмене вызова на `return me` в `auth-resources.js` получен такой же отказ, exit 1. В Node падал только `projects /me for guest, assigned player and guest again without leaking extra fields`, `AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal`. Для постоянного false фактическое значение `+ has_assigned_designs: false`, ожидаемое `- has_assigned_designs: true`.

Контроль стоимости старых проверок. На зеркале со старой реализацией, тестом подписки и исходной цепочкой `package.json` из HEAD подмена массива на `''` прошла **весь прежний npm test**, exit 0 за 141,250 с. Зависимости установлены из пилотного lock. Это одна доказанная дополнительная причина отказа по сравнению со старым набором. После 1а это же нарушение ловит и Node. Уникальность находки исключительно для компилятора среди всех новых проверок не заявляется.

Удаление `has_assigned_designs` у `assigned` в общем JSON дало `typecheck` 2 и целевой Go-тест 1. После возврата JSON целевой Go-тест прошёл, exit 0.

```text
scripts/contracts/me.contract.ts(18,46): error TS2741: Property 'has_assigned_designs' is missing in type '{ permissions: string[]; role: string; status: string; }' but required in type 'MePollFields'.
scripts/contracts/me.contract.ts(22,10): error TS2344: Type 'false' does not satisfy the constraint 'true'.
--- FAIL: TestDesignDesignerAssignmentGates
    design_assignment_test.go:250: assigned /me missing has_assigned_designs
```

Дополнительные проверки в `src/contracts/me.ts` на строке 9 приведены ниже. После восстановления зеркала `typecheck` и `test:type-budget` вернули 0. Для 15 файлов кода, тестов, данных и конфигурации проверено совпадение байтов с рабочей копией.

| Подмена | Выход и диагностика |
|---|---|
| `export type Probe = any` | tsc 0, `test:type-budget` 1, `npm test` 1. Оба отказа по `Error: type budget: src/contracts/me.ts:9 any` |
| Параметр без типа | 2, (9,15) TS7006 Parameter 'x' implicitly has an 'any' type. |
| Чтение длины до сужения | 2, (9,43) TS18047 'x' is possibly 'null'. |
| `enabled: undefined` при `enabled?: boolean` | 2, (9,7) TS2375 Type '{ enabled: undefined; }' is not assignable to type '{ enabled?: boolean; }' with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined' to the types of the target's properties. |
| Первый элемент пустого массива строк | 2, (9,7) TS2322 Type 'string \| undefined' is not assignable to type 'string'. |
| Отдельная проба в `tsconfig.json` с `noImplicitAny: false` | `test:type-budget` 1, `AssertionError [ERR_ASSERTION]: noImplicitAny` |

Контрольное исправление двух уже известных ошибок вместе повторено отдельно на зеркале. Первая диагностика TS2322, exit 2. После возврата массива проявилась TS2741, exit 2. После возврата поля компилятор и Node прошли, exit 0. Два цикла, суммарно 3,687 с на автоматический повтор с заранее известными исправлениями. Это не измерение работы независимого исполнителя без подсказок. Критерий 30 минут для такого исполнителя остаётся непроверенным.

## Покрытие по stdout

`Type budget OK | base bc0c4dd4 | server reference: 339 routes`

| Метрика | HEAD | 0б | 1б | Δ к HEAD по числителю |
|---|---:|---:|---:|---:|
| Исполняемые файлы src | 0/347 | 2/347 | 3/348 | +3 |
| LOC | 0/92679 | 919/92691 | 936/92701 | +936 |
| Без dictionary.js | 0/346 | 2/346 | 3/347 | +3 |
| LOC без словаря | 0/84441 | 919/84453 | 936/84463 | +936 |
| Вспомогательные mjs | 0/2 | 0/2 | 0/2 | 0 |
| LOC mjs | 0/90 | 0/90 | 0/90 | 0 |
| Проекции | 0 | 0 | 1 | +1 |
| Варианты примера | 0 | 0 | 2 | +2 |
| Полные маршруты | 0 | 0 | 0 | 0 |
| Старые исключения | 7 | 7 | 7 | 0 |

Итого **1 проверенная проекция, 0 полностью проверенных маршрутов**. Go проверяет четыре ситуации, общий JSON содержит два образца. В HEAD у навигации уже были комментарии `@ts-check` без обязательной проверки npm. Вспомогательный счётчик LOC включает комментарии. Число 339 — ориентир плана для сервера. Доля клиентских маршрутов не вычислялась.
## Приёмка и время

Все перечисленные команды завершились с кодом 0. Время в секундах включает запуск процесса. Отдельные приёмочные команды и сборка частично совпали с фоновым Go-тестом. Серия после 1б началась по завершении backend.

| Команда после 1б | Секунды | Результат |
|---|---:|---|
| `npm run typecheck` | 0,994 | 0 ошибок |
| `npm run test:type-budget` | 1,979 | 7 прежних мест |
| `npm run test:realtime-hub` | 1,121 | 14/14 |
| `npm run test:themes-hub` | 0,710 | В том числе проводка до подписчика |
| `npm run test:shared-poll` | 26,782 | 25/25 |
| `npm run test:gate-network` | 0,697 | Доступ и отсутствие преждевременных запросов |
| `npm run test:code-preview` | 0,661 | Проверки механизма предпросмотра |
| `npm run test:admin-nav-config` | 0,629 | 5 групп, 20 разделов |
| `npm run test:profile-nav-config` | 0,608 | Владелец и модератор |
| `npm run build` | 12,826 | Vite 11,67 с, предупреждение о чанках >500 kB |
| `go test ./... -count=1 -timeout 50m` из `backend` | 181,092 | 10 пакетов с тестами, в том числе pocketbase 169,015 с |

Последний вывод отдельного `npm run typecheck`, exit 0, после строки команды нет диагностик.

```text
> aerun@0.0.0 typecheck
> tsc --noEmit --pretty false -p tsconfig.json
```

### Отдельные измерения новых шагов

Пять запусков каждого шага по очереди. Значения в миллисекундах. Для компилятора использован `npm run typecheck -- --extendedDiagnostics`. Первый запуск нового компилятора до исправлений и первый успешный запуск бюджета приведены в разделе 0. Кэш ОС принудительно не сбрасывался.

| Этап | Команда | Пять запусков | Медиана | Максимум |
|---|---|---|---:|---:|
| 0б | typecheck | 864, 848, 862, 890, 843 | 862 | 890 |
| 0б | test:type-budget | 1681, 1591, 1603, 1565, 1527 | 1591 | 1681 |
| 1б | typecheck | 970, 889, 889, 859, 952 | 889 | 970 |
| 1б | test:type-budget | 1799, 1759, 1647, 1678, 1675 | 1678 | 1799 |

Первая диагностика серии 0б — 73 файла, 66061K памяти, проверка 0,121 с, всего 0,165 с. В 1б — 77 файлов, 66580K, проверка 0,151 с, всего 0,196 с. Сумма медиан двух команд выросла с 2,453 до 2,567 с. Отдельная сборка после 0б заняла 48,088 с, из них Vite 44,43 с. Сборки не образуют сопоставимой серии.
### Полный npm test

Пять успешных запусков в каждой строке, секунды. Дельты относительно исходной серии.

| Этап | Запуски | Медиана | Δ медианы | Макс. | Δ максимума |
|---|---|---:|---:|---:|---:|
| HEAD | 143,940 · 123,372 · 123,163 · 120,739 · 87,884 | 123,163 | — | 143,940 | — |
| 0б | 123,038 · 108,597 · 122,026 · 126,372 · 126,839 | 123,038 | −0,125 (−0,10%) | 126,839 | −17,101 (−11,88%) |
| 1б | 128,275 · 127,779 · 126,627 · 129,230 · 131,070 | 128,275 | +5,112 (+4,15%) | 131,070 | −12,870 (−8,94%) |
| 1б, повтор | 130,563 · 131,150 · 130,160 · 132,083 · 128,511 | 130,563 | +7,400 (+6,01%) | 132,083 | −11,857 (−8,24%) |

Первая итоговая серия превысила лимит на 0,112 с. Перед повтором снова проверены `--listFilesOnly` и единственный вызов каждого добавленного шага. Повтор прошёл без параллельных задач агента и изменений кода. Нагрузка остальных процессов машины не контролировалась.

**Один отказ вне пяти успешных замеров.** В повторной серии после трёх успешных запусков процесс завершился за 35,010 с с exit 1. В `scripts/test-shared-poll.mjs`, тест `the loop stops when the last subscriber leaves`, контекст `:554`, получен `ERR_ASSERTION`, actual 2, expected 1, strictEqual. У теста реальный интервал 5 мс. Причина не доказана. Тест и `src/api/shared-poll.js` не изменялись. Два следующих полных запуска прошли без вмешательства. Итоговый ESLint выдал 0 ошибок и 9 прежних предупреждений.

Оба лимита должны соблюдаться одновременно. Для исходных 123,163 с предельная медиана — 128,163 с. Повтор выше неё на 2,400 с. Значительная часть разницы не объясняется суммой отдельных медиан новых команд. Приписывать все 7,400 с одному компилятору оснований нет. Независимо от причины критерий времени не выполнен.

## Рабочее дерево

`git diff --stat` для отслеживаемых путей до добавления в индекс.

```text
 .../platform/pocketbase/design_assignment_test.go  |  84 ++++-
 package-lock.json                                  | 373 +++++++++++++++++++++
 package.json                                       |   6 +-
 scripts/check-themes-hub.mjs                       |  10 +-
 scripts/test-realtime-hub.mjs                      |  39 +++
 src/api/auth-resources.js                          |  11 +-
 src/config/adminNavigation.js                      |  31 +-
 src/config/profileNavigation.js                    |   3 +-
 8 files changed, 520 insertions(+), 37 deletions(-)
```

Git не включает новые файлы в эту статистику. Отдельно добавлены следующие пути, включая сам отчёт.

| Новый путь | Строки |
|---|---:|
| `backend/internal/platform/pocketbase/testdata/contracts/me-poll.json` | 14 |
| `scripts/check-type-budget.mjs` | 265 |
| `scripts/contracts/me.contract.ts` | 34 |
| `scripts/type-coverage.json` | 34 |
| `src/api/me-projection.js` | 17 |
| `src/contracts/me.ts` | 8 |
| `tsconfig.json` | 23 |
| `markdowns/REPORT_TypeScript_Pilot.md` | этот документ |

`git diff --check` вернул 0. Предупреждения Git о будущем преобразовании LF → CRLF относятся к настройке рабочей копии. Для новых файлов дополнительно проверены пробельные хвосты и конец файла. Индекс, коммиты, удалённые ветки и workflows не изменялись.

## Оценка и граница остановки

- На исходной навигации подтверждён пропуск `rootOnly` в JSDoc. На исходной проверке тем подтверждён неправильный порядок аргументов, скрывавший в том числе устаревшую проверку маршрута. Новых доказанных ошибок исполнения в данных `/me` — 0. Исторический пропуск поля воспроизведён один раз как отдельный вид дефекта. Остальные мутации искусственные.
- Четыре цикла по первопричинам при реализации — описания навигации, ввод Git в Node, индексирование массива, корректировка гейта тем. В последнем цикле было два последовательных диагностических шага на зеркале. Два цикла контрольного исправления посчитаны отдельно. Владелец обеспечил доступ к пакетам, ручных правок типов от владельца не было. От начала измерений в 13:59:57 до последнего замера в 14:59:44 по Торонто прошло около 60 минут вместе с установкой и ожиданием тестов. Чистое время набора кода не измерялось.
- **CI не измерен.** Нет трёх сопоставимых запусков на SHA до и после, данных cache hit/miss и оценки лимита +10 с. Сценарий получения базы Git в неглубоком checkout не проверялся в Actions. По заданию фильтры CI не менялись. Изолированное изменение только `tsconfig.json` или только backend-фикстуры не входит в текущий фильтр frontend. Этот пакет затрагивает также `src/**`, `scripts/**` и npm-файлы.
- **Стенд не проверялся.** Для назначенного участника, обычного участника и гостя визуальная проверка ссылки `/themes`, смены аккаунта и числа чтений в браузере остаётся открытой. Root в HTTP-тесте не заменяет обычного участника. Время ревью владельцем и критерий 20 минут не измерялись.
- **Остановка после 1б.** Результат оставлен в рабочем дереве для переоценки. Расширения на следующую вертикаль нет. Если принято решение об откате 1б, вернуть исходную inline-проекцию, связанный путь в проверке тем, реестр и флаги 0б, убрать контракт, модуль и типовой тест. Сохранить проверенный отдельно пакет 1а. Исправление порядка параметров и условия маршрута в гейте тем можно сохранить независимо. При полном откате инструментов сначала снять 0б, затем 0а.
