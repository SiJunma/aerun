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

## Фаза 2. Топы · 29.12.2026

**Решение владельца.** Пилот 0–1 принят. Для `npm test` действует ограничение роста медианы 15%. В этой поставке проверены только топы по пункту 1 раздела 5.3. Медиана `npm test` составила 106,737 с против 108,602 с до изменений (−1,72%). Оптимизаций времени и изменений CI нет.

**Что пропускали прежние проверки.** Появилась защита двух мест в JSX. При замене `period.from` на `period.form` в условии показа недели на исходном коде весь старый `npm test` прошёл за 111,000 с. После подключения страницы отдельный компилятор отказал на самой опечатке. Подмена `groups` на `entries` у персонала также прошла прежний `test:top-page` и остановилась в `tsc`. Обе ошибки внесены специально. В исходной выдаче Go и отрисовке топов новых подтверждённых пользовательских дефектов не найдено. Обнаружены два неверных описания props в JSDoc и два случая, где вывод типов ошибочно требовал необязательные свойства.

### База и порядок работ

Рабочая ветка `main`, исходно чистая. Замеры и итоговый diff привязаны к `fd7d491f64b81bc413fc355cb2efd6d7f43a7ee8`. До паузы на `820f31e4` прошли пять исходных запусков с медианой 112,138 с и максимумом 132,706 с. Во время паузы ветка обновилась до `6ffe6cf1`, затем во время первого повторного запуска до `fd7d491f`. Раннюю серию и пересекающий обновление запуск 111,079 с исключил. В финальной базе учтены изменения общей подписки. До редактирования кода собрано пять успешных запусков этой базы. Пробы выполнялись на отдельном зеркале с прежним набором зависимостей и обновлёнными исходниками. В рабочее дерево подмены не вносились.

Windows x64, Node 24.14.0, npm 10.2.4, TypeScript 7.1.2, Go 1.27.5. Для всех серий тот же `%TEMP%\aerun-ts-pilot-npm` без очистки, `NO_COLOR=1` и выключенные уведомления npm. `Stopwatch` измерял весь процесс с захватом вывода в памяти.

1. **HTTP и данные.** Отдельный пакет из `tops_test.go` и двух JSON. На тестовом сервере наблюдались реальные ответы. Образцы содержат синтетические идентификаторы. Проверки расширяют `TestTopsPageMatrix`, исходные проверки сохранены. Этот пакет прошёл до изменений клиентского кода.
2. **Контракт и адаптер.** `src/contracts/tops.ts`, `src/api/tops.js` и подключение `projectTops` на странице. Выражение `({ blocks: res?.blocks || [] })` перенесено из `.then` без изменения. Путь импорта транспорта теперь явно заканчивается на `.js` для Node. Типовой и Node-тесты, реестр и конфигурация добавлены отдельно от HTTP-пакета. Прежний `check-top-page.mjs` запускается первым. Включён `noPropertyAccessFromIndexSignature`.
3. **Описания props.** Для `ForumBreadcrumbs` и `ForumEmptyState` исправлено описание деструктурированного объекта. У `ForumRoleBadge` и `ErrorCard` отражены необязательные параметры. У каждого компонента менялся только JSDoc, каждый diff проверяем отдельно. Исполняемые токены четырёх модулей совпадают с HEAD. Эти компоненты не засчитаны в покрытие.
4. **Потребитель.** `src/pages/TopsPage.jsx` проверяется вместе с `src/api/tops.js` через `files` и `// @ts-check`. Начальные значения остались `null, null, false, {}`. Карточка создаётся сразу с первым вариантом. Семейство содержит от одного до четырёх диапазонов, одиночная карточка всегда один элемент. Сортируются только семейства. У непустого массива `length !== 1` эквивалентно прежнему `length > 1`. Существующий `blocks || []` используется и для цикла, и для пустого состояния. Откат в обратном порядке с соответствующими изменениями реестра. Пакет HTTP может оставаться самостоятельным.

### Проверенный контракт GET /api/aerun/tops

`backend/internal/platform/pocketbase/tops.go` задаёт 16 пар ID/система в `topCatalog`, метки в `topPeriodBounds`, рейтинг в `rankTopValues`, группы в `staffShowcase` и условную догрузку имён в `topsHandler`. Список `tops-catalog.json` сверяется с Go по позиции и по обоим значениям. Шесть пустых строк системы в Go преобразуются в `null` только при сравнении с JS. У включившего все системы участника проверен также порядок всех 16 блоков. Образцам `tops.json` соответствуют следующие реальные HTTP-вызовы.

| Случай | HTTP | Что проверено до применения клиентских значений по умолчанию |
|---|---:|---|
| guest | 200 | week-all и month-all с `entries: []` без `mine`, персонал с группами admins и moderators, без entries |
| member | 200 | reputation, непустой массив, ранг 1, значение 42, своё место, имя и пустой avatar_url |
| zero | 200 | reputation, пустой массив, `mine.rank` и `mine.value` равны числу 0 |
| private | 200 | money-balance, `entries: []`, личное место 1 и 500, нет `to_next` |
| absent | 200 | Гостю недоступен единственный настроенный денежный блок, ответ `blocks: []` |
| disabled | 404 | Гость и участник, статус в JSON 404, ключа blocks нет |

Неделя имеет `from/to`, месяц — `month/year`. Часы сервера не заморожены. Для HTTP сверяются текущие границы, для образца — календарь на 29 декабря 2026 года. Рейтинг без периода не содержит его ключа. В `tops.go:581–590` имя и аватар рейтинга добавляются только при наличии данных аккаунта. Их отсутствие разрешено типом, отдельный HTTP-ответ с пропуском догрузки не получен. Поле `role` у рейтинговой строки не используется страницей. У персонала роль обязательна. Node запускает настоящий `fetchTops().then(projectTops)` с mock транспорта и проверяет путь, отсутствие дополнительных аргументов, данные, ответ `null` и отказ 404.

**Граница доверия.** `fetchTops` всё ещё получает непроверенный JSON через `sendApi`. Компилятор проверяет преобразование и потребителя, структура ответа подтверждена только для тестовых вариантов. Декларации универсального транспорта, runtime-валидатора и приведений ответа нет. `--listFilesOnly` показал также словарь и провайдеры через импорты страницы. Они не засчитываются в покрытие.

### Диагностики и отрицательные пробы

Первый исходный `npm run typecheck` и последний успешный самостоятельный запуск имели одинаковый вывод, без диагностик. Время 0,689 и 0,779 с соответственно, exit 0.

```text
> aerun@0.0.0 typecheck
> tsc --noEmit --pretty false -p tsconfig.json
```

После включения страницы до аннотаций получено 29 диагностик. Основные причины — параметры без контекста, выведенное состояние только `null`, индексация таблиц, необязательные свойства компонентов. Примеры первого запуска страницы приведены ниже.

```text
src/pages/TopsPage.jsx(41,46): error TS7031: Binding element 'next' implicitly has an 'any' type.
src/pages/TopsPage.jsx(48,17): error TS2345: Argument of type 'never[]' is not assignable to parameter of type 'SetStateAction<null>'.
src/pages/TopsPage.jsx(68,24): error TS7006: Parameter 'period' implicitly has an 'any' type.
src/pages/TopsPage.jsx(162,27): error TS2322: Type '{ items: { label: any; active: boolean; }[]; }' is not assignable to type 'IntrinsicAttributes & any[]'.
src/pages/TopsPage.jsx(180,11): error TS18047: 'blocks' is possibly 'null'.
```

Пять циклов правка → проверка после первого включения JSX. Сначала исправлены props и добавлены типы страницы. Затем исправлен вывод `useState` и непустой карточки. Два варианта описания предиката для переключателя отвергнуты проверкой JSDoc (`unsupported JSDoc`) и компилятором (TS2322). Следующая попытка с открытым кортежем оставила TS18048 для `periodKey`. Конечная модель использует четыре реальные длины из каталога. Бюджет и его анализатор остались без изменений. Для каждой контрольной ошибки достаточно одного восстановления исходного текста.

| Изолированная подмена | Результат |
|---|---|
| `block.entries.map` в ветке персонала | `npm run typecheck` exit 2, TS2339 на 249:27 и две вторичные TS7006. Старый и расширенный `test:top-page` вернули 0 |
| `period.form` вместо `period.from` | `npm run typecheck` exit 2, TS2339 на 91:42. Оба `test:top-page` и прежний полный `npm test` вернули 0 |
| `null` вместо пустой строки системы week-all в JSON каталога | Целевой Go exit 1, `tops_test.go:295: catalog[3] = ["week-all", null], want "week-all"/""` |
| Удалён `value` из нулевого места в JSON | `typecheck` exit 2, TS2344 на 23:10 и 38:10. Go exit 1, `tops_test.go:308: zero: /tops contract mismatch` |

```text
src/pages/TopsPage.jsx(249,27): error TS2339: Property 'entries' does not exist on type '(StaffBlock & { periodKey: RangeKey; }) | (StaffBlock & { periodKey?: never; })'.
src/pages/TopsPage.jsx(249,40): error TS7006: Parameter 'group' implicitly has an 'any' type.
src/pages/TopsPage.jsx(252,47): error TS7006: Parameter 'member' implicitly has an 'any' type.
src/pages/TopsPage.jsx(91,42): error TS2339: Property 'form' does not exist on type 'WeekPeriod'.
scripts/contracts/tops.contract.ts(23,10): error TS2344: Type 'false' does not satisfy the constraint 'true'.
scripts/contracts/tops.contract.ts(38,10): error TS2344: Type 'false' does not satisfy the constraint 'true'.
```

Каждая подмена возвращена до следующей. Повторные `typecheck`, `test:type-budget` и `TestTopsPageMatrix` на восстановленном зеркале прошли. Все 15 файлов кода, конфигурации и тестов сверены побайтно с рабочей копией.

### Приёмка

| Команда | До | После | Итог |
|---|---:|---:|---|
| `go test ./internal/platform/pocketbase -run '^TestTopsPageMatrix$' -count=1` из backend | 3,203 с | 3,280 с | exit 0, время пакета +0,077 с (+2,40%). Весь процесс 14,552 и 12,783 с |
| `npm run test:top-page` | 0,546 с | 1,347 с | exit 0, прежний скрипт и 2 новых теста |
| `npm run typecheck` | 0,689 с | 0,779 с | exit 0 |
| `npm run test:type-budget` | 7 мест | 7 мест | exit 0, итоговый отдельный запуск 1,454 с |
| `npm run build` | — | 14,563 с | exit 0, Vite 12,39 с, предупреждение о размере чанков |
| `go test ./... -count=1 -timeout 50m` из backend | — | 164,806 с | exit 0, все 10 пакетов с тестами, pocketbase 156,716 с |

В отдельной локальной проверке через установленный esbuild и React сравнил статическую разметку HEAD и изменённой страницы с подставными хуками и дочерними компонентами. Совпали 112 пар для RU/EN, гостя и участника, загрузки, ошибки, выключенной и пустой страницы, групп, личного места и семейств из 1–4 диапазонов с разным выбором. Проверены CSS-классы медалей 1–3 и отсутствие медали для 4. Файлы стилей и нижней ссылки не изменялись.

### Покрытие и стоимость

| Показатель | До | После | Δ числителя |
|---|---:|---:|---:|
| Исполняемые файлы | 3/348 | 5/348 | +2 |
| LOC | 936/92699 | 1272/92753 | +336 |
| Без словаря | 3/347 | 5/347 | +2 |
| LOC без словаря | 936/84453 | 1272/84507 | +336 |
| Вспомогательные mjs | 0/2 | 0/2 | 0 |
| LOC mjs | 0/90 | 0/90 | 0 |
| Проекции | 1 | 2 | +1 |
| Варианты ответов (`role variants` в stdout) | 2 | 8 | +6 |
| Полные маршруты | 0 | 0 | 0 |
| Прежние исключения | 7 | 7 | 0 |

Пять пар `npm run typecheck -- --extendedDiagnostics` и `npm run test:type-budget`, миллисекунды. Первая исходная серия этих отдельных команд частично совпала с запуском целевого Go-теста. Полные итоговые измерения npm шли отдельно от Go.

| Шаг | Пять запусков | Медиана | Макс. |
|---|---|---:|---:|
| typecheck до | 713, 1899, 671, 726, 681 | 713 | 1899 |
| typecheck после | 671, 612, 703, 670, 697 | 671 | 703 |
| бюджет до | 2505, 1497, 1556, 1299, 1315 | 1497 | 2505 |
| бюджет после | 1240, 1273, 1273, 1278, 1352 | 1273 | 1352 |

По первому `--extendedDiagnostics` в каждой серии граф вырос с 77 до 133 файлов, память с 66411K до 96895K. Внутреннее время проверки 0,119 → 0,113 с, общее время компилятора в обоих случаях 0,159 с. Эти наблюдения не доказывают ускорение.

### Полный npm test

| Серия на fd7d491f | Пять успешных запусков, с | Медиана, с | Максимум, с |
|---|---|---:|---:|
| До | 110,177 · 109,203 · 105,784 · 108,188 · 108,602 | 108,602 | 110,177 |
| После | 106,737 · 110,537 · 106,727 · 110,710 · 96,166 | 106,737 | 110,710 |
| Изменение | | −1,865 (−1,72%) | +0,533 (+0,48%) |

**Лимит 15% соблюдён.** До изменений был дополнительный неуспешный запуск между вторым и третьим зачтёнными результатами. За 32,718 с `scripts/test-shared-poll.mjs:559:14` вернул `ERR_ASSERTION: 2 !== 1`, exit 1. Аналогичный отказ описан в пилоте. Причина не установлена. Эти файлы не менялись в рамках фазы 2. После изменений все пять запусков подряд прошли, ESLint 0 ошибок и 9 прежних предупреждений.

### Итоговый diff и ограничения

`git diff --stat` для отслеживаемых файлов, включая это дополнение.

```text
 backend/internal/platform/pocketbase/tops_test.go | 108 +++++++++++++++
 markdowns/REPORT_TypeScript_Pilot.md              | 155 ++++++++++++++++++++++
 package.json                                      |   2 +-
 scripts/type-coverage.json                        |  22 ++-
 src/api/tops.js                                   |  12 +-
 src/components/common/ErrorCard.jsx               |  10 ++
 src/components/common/ForumBreadcrumbs.jsx        |   4 +-
 src/components/common/ForumEmptyState.jsx         |  11 +-
 src/components/common/ForumRoleBadge.jsx          |   6 +
 src/pages/TopsPage.jsx                            |  51 +++++--
 tsconfig.json                                     |   3 +-
 11 files changed, 360 insertions(+), 24 deletions(-)
```

Новые файлы вне индекса считаются отдельно.

| Путь | Строки |
|---|---:|
| `backend/internal/platform/pocketbase/testdata/contracts/tops-catalog.json` | 18 |
| `backend/internal/platform/pocketbase/testdata/contracts/tops.json` | 52 |
| `scripts/contracts/tops.contract.ts` | 43 |
| `scripts/test-top-page.mjs` | 54 |
| `src/contracts/tops.ts` | 45 |

`git diff --check` вернул 0, предупреждения Git касаются будущей замены LF на CRLF. Новые файлы отдельно проверены на хвостовые пробелы и конец файла. Изменений в индексе нет. С начала повторной серии в 18:49:55 до последнего замера в 19:17:23 по Торонто прошло около 27,5 минуты. До перерыва исходная серия заняла ещё около 10 минут. Ручных подсказок по типам не потребовалось. Время ревью владельца и отдельного независимого исправления на незнакомом коде не измерялось.

**Не проверено.** Удалённый CI для нового diff не запускался. Данных для сравнения трёх запусков CI нет. Workflow по заданию сохранён, изолированное изменение только примера в backend или только `tsconfig.json` не попадает в существующие фильтры frontend. Проверки на стенде и в реальном браузере, включая визуальное закрепление футера, не проводились. Статическая разметка не проверяет расположение элементов в окне. Соседние вертикали фазы 2 не начаты. Коммита и отправки в удалённый репозиторий нет.
