# Как подключить провайдер входа (OAuth2 / OIDC / Telegram)

Внутренняя дока по Sprint 7. Описывает то, что реально сделано в коде:
админка форума — единственное место ввода ключей, PocketBase Admin UI для
этого не нужен.

## Общая картина

- Креды лежат в синглтоне `forum_settings`:
  - `auth_providers` (JSON) — запись на провайдера:
    `{enabled, clientId, clientSecret, displayName, authUrl, tokenUrl,
    userInfoUrl, extra{jwksURL, issuers[]}}`;
  - `telegram_bot_token` / `telegram_bot_username` — колонки Telegram;
  - `google_client_id` / `google_client_secret` — legacy-колонки,
    зеркалируются из записи google при каждом сохранении (старые читатели
    продолжают работать).
- Коллекция `users.OAuth2.Providers` — производное runtime-состояние:
  сервер пересобирает его из включённых+настроенных записей
  (`reconcileOAuth2Providers` в `oauth2.go`). Руками в PocketBase Admin UI
  его не правим.
- Если в БД нет вообще ни одной записи провайдеров и нет legacy-пары/env —
  коллекция не трогается (PocketBase Admin UI владеет ею).
- Каталог отдаёт сервер (`GET /admin/auth-providers`): поля карточек,
  доку, точный redirect URL. Клиент список провайдеров не захардкоживает.

## Путь А — провайдер поддерживает OIDC

Админка → Настройки → «Провайдеры входа» → «Добавить провайдера» →
«Другой провайдер (OIDC)».

Заполнить:

- Client ID, Client Secret (пусто при сохранении = оставить сохранённый);
- Authorization URL, Token URL, UserInfo URL — у generic OIDC в PocketBase
  дефолтных URL нет, карточка их требует;
- Display Name — необязательно (имя кнопки);
- Extra (необязательно): `jwksURL` — подпись id_token пропускается через
  этот JWKS; `issuers` — допустимые `iss`, несколько через запятую.

Проверка: карточка показывает Configured, переключатель Enabled доступен,
кнопка появляется на `/login` и шаге 2 регистрации.

## Путь Б — провайдер есть в реестре PocketBase, но не заведён в админке

Реестр сверяется с версией PocketBase из `go.mod`
(`tools/auth`, `NewProviderByName`). В каталоге уже есть: google, apple,
microsoft, discord, vk, yandex, github, facebook, instagram2, twitch,
twitter, spotify, gitlab, kakao + OIDC + Telegram.

Если провайдера из реестра в каталоге нет — правки разработчика:

1. `auth_providers.go` — запись в `providerCatalog` (id = имя из реестра,
   kind `oauth2`, поля карточки, docsUrl; для.providers с особыми полями —
   свои `Fields`);
2. ничего больше: reconcile, gate-список и админ-API работают от каталога;
3. `TestCatalogIDsExistInPocketBaseRegistry` упадёт, если id нет в реестре —
   это намеренно.

**Instagram**: в реестре id называется `instagram2` (старая версия
`instagram` помечена deprecated) — в каталоге и в консоли провайдера
используется именно `instagram2`.

**VK**: дефолтный PKCE у провайдера выключен — для именованных провайдеров
PKCE не переопределяем.

**Apple**: client secret — это готовый JWT, PocketBase его не генерирует.
Порядок: ключ .p8 из Apple Developer → header `kid` = Key ID, `alg` ES256;
claims: `iss` = Team ID, `aud` = `https://appleid.apple.com`,
`sub` = Services ID (= Client ID), `iat`/`exp` (≤ 6 мес.). В карточке есть
подсказка; подписанный JWT вставляется в поле Client Secret.

**Redirect URL**: в консоли провайдера регистрируется ровно тот URL, что
показывает карточка: `<публичный origin>/api/oauth2-redirect` (база —
`AERUN_PUBLIC_URL`).

## Путь В — провайдера нет в PocketBase (пример: Telegram)

Telegram в реестре PocketBase нет — это кастомный флоу (`telegram_auth.go`):

1. Создать бота у @BotFather; `/setdomain` — зарегистрировать домен форума
   (на localhost виджет не работает, проверять только на реальном домене);
2. Админка → «Провайдеры входа» → Telegram: Bot Token + Bot Username
   (без @), включить;
3. Сервер: `POST /api/aerun/auth/telegram` принимает payload виджета,
   проверяет `data_check_string` (HMAC-SHA256, secret = SHA256(bot_token))
   и свежесть `auth_date` (≤ 24 ч);
4. Идентичность — `users.telegram_id` (миграция). Новый аккаунт создаётся
   тем же путём, что OAuth (случайный ник/пароль, статус по тумблеру
   одобрения); `users.email` необязателен в этой схеме — виджет может не
   дать email, аккаунт просто будет с пустым email;
5. Ответ — auth-токен; клиент кладёт его в `pb.authStore` и проходит общий
   finalize (pending-ник/сообщение из двухшаговой регистрации).

Новый кастомный провайдер делается по этому же образцу: эндпоинт проверки
подписи/токена на сервере, поле идентичности на `users`, тот же путь
активации аккаунта, запись в каталоге с `kind: "telegram"`-подобным типом.
