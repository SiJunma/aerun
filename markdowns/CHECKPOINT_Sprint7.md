# Чекпоинт перед Sprint 7 — провайдеры аутентификации (2026-12-09)

## Состояние репозитория
- Ветка `feature/theming`, HEAD `126c0e82` (Sprint 6), дерево было чистым до этого чекпоинт-файла.
- Спринты 1–6 закоммичены отдельно: `f4e803b6` серверный гейт, `22311f94` минимальный init, `17dc64bf` GateShell/maintenance, `dbc54ca8` gate-pages customisation, `a2281d76` двухшаговая регистрация + OAuth admin-message, `126c0e82` no-flash.
- Sprint 7: **код не начат** — только исследования PocketBase v0.40.4 (ниже). Требования: `markdowns/PLAN_Gate_Pages_Whitelist_Leak.md:601-721`; журналы спринтов 1–6 там же (~824+).

## Ключевые факты PocketBase v0.40.4 (по модулю в GOPATH)
- Реестр `tools/auth/Providers` (`NewProviderByName`): apple, bitbucket, box, discord, facebook, gitea, gitee, github, gitlab, google, **instagram2** (так называется константа!), kakao, lark, linear, livechat, mailcow, microsoft, monday, notion, oidc (+oidc2, oidc3), patreon, planningcenter, spotify, strava, trakt, twitch, twitter, vk, wakatime, yandex. Telegram в реестре нет.
- Каталог по плану уже реестра: приоритет google/apple/microsoft/discord/telegram/vk/yandex/github + facebook/instagram(→id `instagram2`)/twitch/twitter/spotify/gitlab/kakao + generic OIDC. Новых провайдеров не выдумывать.
- `core.OAuth2ProviderConfig`: `PKCE *bool, Name, ClientId, ClientSecret, AuthURL, TokenURL, UserInfoURL, DisplayName, Extra map[string]any`. PB-валидация требует ClientId+ClientSecret; URL при задании должны быть валидными. `InitProvider` применяет поля; пустые не трогают дефолты провайдера.
- Generic OIDC (`oidc.go`): дефолтных auth/token/userInfo URL нет — карточка OIDC обязана собирать authURL/tokenURL/userInfoURL + clientId/secret (+опц. displayName). `Extra`: `jwksURL` (подпись id_token), `issuers[]` (проверка iss). Задан userInfoURL → профиль оттуда, иначе claims из id_token.
- Apple: PB сам JWT client secret не генерирует, только валидирует id_token (iss=https://appleid.apple.com, aud=clientId, подпись по Apple JWKS). Секрет — готовый JWT от админа: ES256, ключ .p8, header kid=Key ID, claims iss=Team ID, iat/exp (≤6 мес), aud=https://appleid.apple.com, sub=Services ID (=client_id). В хинт карточки и доку.
- VK: дефолт `pkce:false` — PKCE для именованных провайдеров не переопределять.
- Redirect JS SDK: SDK сам подставляет `buildURL("/api/oauth2-redirect")`. `redirectUrl` в каталоге = `<publicURL>/api/oauth2-redirect` (база cfg.PublicURL в фабрике хендлера; проверить против App Meta.AppURL).

## Текущий код (точки Sprint 7)
- `backend/internal/platform/pocketbase/oauth2.go`: Google-only reconcile. Приоритет: legacy-пара в `forum_settings` → env `cfg.GoogleClientID/Secret` → ничего не трогать (сохранить инвариант: без DB/env конфига PB Admin UI владеет коллекцией). `applyGoogleOAuth2` заменяет Providers одним google; `clearGoogleOAuth2` отключает всё.
- `admin_secrets.go`: snapshot фолбэчится в коллекцию при неполной паре; live-apply при сохранении.
- `gate.go:gateAuthProviders`: только google по legacy-колонкам, отдаёт `{id,name}`.
- Клиент: `AuthProvider.loginWithGoogle` (provider захардкожен), `RegisterForm` шаг 2 рендерит кнопки из `gate.authProviders`, но для любого провайдера зовёт `loginWithGoogle` — чинить обобщением. `LoginForm`/`SecurityTab` Google-only; в `AdminPage` прямой Google reauth для root-transfer — не сломать.
- `account_credentials.go`: DELETE `/me/auth/{provider}` есть, но отказывает всем кроме google; payload: legacy `google_enabled/google_linked/can_unlink_google` + `methods/linked_providers`.
- Админка: подтабов настроек сейчас 5 (features/security/secrets/email/gate-pages); карточка Google в `AdminSecretsSettings.jsx` переезжает в `?sub=providers`; пин счётчика в `scripts/check-admin-nav-config.mjs` обновить 5→6.

## Рекомендуемая модель (НЕ реализована — решение следующей сессии)
1. Хранение: JSON `auth_providers` на `forum_settings` (миграция `1797700000_*`): записи по id каталога {enabled, clientId, clientSecret, displayName, authUrl, tokenUrl, userInfoUrl, extra{ jwksURL, issuers[] }}. Legacy `google_client_id/secret` НЕ удалять: при сохранении google зеркалить в них; env Google — только когда DB-конфига провайдеров нет вообще.
2. Reconcile: включённые+настроенные записи → `users.OAuth2.Providers` в порядке каталога; enabled=false не попадает; при отсутствии всего конфига коллекцию не трогать. Удаление последней = disabled, провайдеры пусты.
3. Админ-API: `GET /admin/auth-providers` (PermManageForum) — catalog[] {id,name,kind(oauth2|oidc|telegram),docsUrl,fields[{key,label,hint,type(текст/пароль),required}],redirectUrl} + providers[] без сырых секретов (masked). `PATCH` одной карточкой: {provider,enabled,clientId,clientSecret(пусто=keep),displayName,authUrl,tokenUrl,userInfoUrl,extra,clear?,delete?} + live-apply + audit только имён ключей.
4. Telegram: миграция `users.telegram_id` (Text); `telegram_bot_token`/`telegram_bot_username` в forum_settings (token никогда в ответы); `POST /auth/telegram`: data_check_string (поля кроме hash, sort key=value, join \n), secret=SHA256(bot_token), HMAC-SHA256, auth_date ≤24ч; поиск по telegram_id без deleted; новый аккаунт — по образцу `buildFreshOAuth2Record`. ОТКРЫТЫЙ ВОПРОС до кода: Telegram может не дать email — проверить обязательность `users.email` и решить placeholder-политику. Ответ — токен; клиент кладёт в pb.authStore и переиспользует общий finalize из Sprint 5 (pending nickname/message/settings). В `/gate` telegram только enabled+configured; username можно отдавать, token — никогда. Виджет на login и шаге 2 регистрации; не загрузился — кнопки просто нет.
5. Клиент: `loginWithProvider(id)` (`loginWithGoogle` = алиас), кнопки из `gate.authProviders` в LoginForm/RegisterForm (AuthModal наследует), без CDN-иконок (убрать gstatic img — текст кнопки), SecurityTab per-provider link/unlink, legacy-ключи сервера сохранить.

## Следующие шаги Sprint 7
1. Миграция + каталог/сторадж/reconcile + Go-тесты (add/clear/disabled не в reconcile/пустой секрет=keep).
2. `gateAuthProviders` из каталога; `scripts/check-auth-providers.mjs` в test-цепочку package.json.
3. Telegram сервер + hash-тесты (valid/tampered/stale auth_date).
4. Клиент: loginWithProvider, Login/Register кнопки, Telegram widget, SecurityTab per-provider.
5. Админка: таб `providers`, карточка Google из secrets в новый таб, карточки полей из серверного каталога.
6. `markdowns/HOW_TO_ADD_OAUTH_PROVIDER.md`: путь A OIDC / Б реестр PB / В кастомный флоу (Telegram); Apple JWT; Telegram домен/localhost.
7. Прогон: `cd backend && go build ./... && go vet ./...`, точечные Go-тесты, `npm run build`, `npm test`; журнал Sprint 7 в план; отдельный коммит без пуша.

## Отложено в Sprint 8
Ручная матрица whitelist×maintenance, Network-лог за стеной, глазная проверка GateShell/split/maintenance и троттлинга Slow 3G (Sprint 6), Telegram только на реальном домене, вход каждого включённого провайдера.

