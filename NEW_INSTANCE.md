# NEW_INSTANCE.md — deploying Aerun from scratch

> **Status:** current (2026-12-08; §1 verified by a clean from-scratch launch on Linux: Node 24, Go 1.27.4). Stack: Go 1.27 + PocketBase v0.40.4 (built in, no separate install needed) + React 19 + Node.js 20.19+/22.12+.
> Operational commands (restart, backup, deploy) are in `RUNBOOK.md` and `DEPLOY.md`; environment configuration is below. The step-by-step guide for newcomers is in `README.md` (Getting Started).

---

## 1. Local launch from scratch (no secrets)

This is written for someone seeing the project for the first time: tool installation, verbatim commands and success signals are spelled out in `README.md` (Getting Started). Here is the short version of the same path.

### Prerequisites

- **Git** — [git-scm.com/downloads](https://git-scm.com/downloads) (Windows: Git for Windows; macOS: `xcode-select --install` or `brew install git`; Linux: your package manager, e.g. `sudo apt install git`).
- **Node.js 20.19+ or 22.12+** (also verified on Node 24) — [nodejs.org](https://nodejs.org/), LTS, bundled with npm.
- **Go 1.27+** — [go.dev/dl](https://go.dev/dl/) (Windows: `.msi`; macOS: `.pkg` or `brew install go`; Linux: tarball + adding `/usr/local/go/bin` to `PATH`).

Check before starting (each command should print a version number):

```bash
git --version
node --version
npm --version
go version
```

If `go version` answers `command not found`, Go is installed but its `bin` folder is not in `PATH`: close and reopen the terminal; if that does not help, add Go's `bin` to `PATH` manually (see the install page on go.dev) and check again.

### Steps

1. **Clone and install dependencies:**
   ```bash
   git clone https://github.com/SiJunma/aerun.git
   cd aerun && npm ci
   ```
   Success: `added 356 packages in ...s`, no `ERR!` lines. The `--legacy-peer-deps` flag is not needed.
2. **Start the backend** (same command on every OS; it builds, starts the backend detached in the background, and waits for the health check):
   ```bash
   npm run dev:backend
   ```
   - The first launch downloads the Go dependencies and compiles the backend — that takes a few minutes, with `go: downloading ...` lines in the output. Later launches take ~15 seconds.
   - The backend listens on `127.0.0.1:8090`; readiness is `http://127.0.0.1:8090/api/aerun/health` returning `"status": "ok"`.
   - The first launch creates the SQLite database in `backend/pb_data/`, applies all migrations, and prints a **one-time superuser installer URL** (`/_/#/pbinstall/<token>`, valid for 30 minutes) — open it in a browser and create the first administrator. Ignore the line `(you can also create your first superuser by running: go run . superuser upsert EMAIL PASS)` printed next to the URL: the process rejects CLI arguments, so that command fails with `startup rejected`. If the URL expires (30 minutes passed), delete `backend/pb_data/` and start the backend again — a fresh URL is printed (this also wipes the local database).
   - CLI arguments are rejected by the process; `superuser upsert` is unavailable — on a fresh database use the installer URL (or delete `pb_data/` to regenerate it).
   - If port 8090 is busy, `npm run dev:backend` stops the old backend itself before starting a new one. Logs: `backend/.local-run/stdout.log` / `stderr.log`.
   - Stopping the backend: `npm run dev:backend:stop` (same command on every OS). The backend runs detached, so closing the terminal does not stop it, and Ctrl+C does not stop it either — it only honours termination signals during its 15-second startup window, and ignores them once serving (known issue in `internal/platform/pocketbase/run.go`, deliberately not fixed — the stop command is the way to stop it).
   - Restart without rebuilding (you changed only the frontend): `npm run dev:backend -- --no-build`.
3. **Start the frontend** (a second terminal, from the repository root): `npm run dev` → open the Vite address (usually `http://localhost:5173`); the frontend talks to `http://127.0.0.1:8090` by default. Stopping the frontend is Ctrl+C in its terminal (exits after a few seconds).
4. No `.env` file or secrets are needed for a local launch. Google OAuth is optional (§4).

### First forum administrator and first member

The PocketBase superuser is not yet a forum administrator: the forum admin panel needs a forum account with the `root` role, and a fresh database has no forum accounts at all. Do this once:

1. Register a normal account on `http://localhost:5173`. Locally no verification email is sent (no mail server is configured) — the account stays `pending` and unverified and cannot post yet; that is expected.
2. Open the PocketBase admin panel at `http://127.0.0.1:8090/_/`, log in as the superuser, open the `users` collection, and for the account you just registered turn **Verified** on, set **Status** to `active` and **Role** to `root`. Save.
3. That account can now post on the forum and open the forum admin panel.

Without a browser, the same is done via the API (advanced): the superuser is created with `POST /api/collections/_superusers/records` and the header `Authorization: Bearer <token from the installer URL>`; then `POST /api/aerun/auth/register`; then, authenticated as the superuser, `PATCH /api/collections/users/records/<id>` with `{"verified":true,"status":"active","role":"root"}`.

### If something goes wrong (local launch)

| Symptom | What to do |
|---|---|
| `go: command not found` | Go is not in `PATH` — reopen the terminal, then add Go's `bin` to `PATH` manually |
| `go.mod file not found` | A Go command was run from the repository root — the backend lives in `backend/`; use `npm run dev:backend` from the root instead |
| `bind: address already in use` (8090) | The old backend is still running — stop it with `npm run dev:backend:stop`, then start again |
| `npm ci` fails with `ERR!` | Check `node --version` (needs 20.19+/22.12+), delete `node_modules/` and run `npm ci` again |
| `startup rejected ... command-line arguments are not supported` | The process takes no arguments (including `superuser upsert`) — environment variables and the installer URL only |
| Registered but cannot post (403) | The account is `pending` and unverified; locally no email arrives — a superuser must set Verified + Status `active` (see above) |

## 2. Environment variables (`AERUN_*`)

Source: `backend/.env.example` and `backend/internal/config/config.go`. Validation is strict: an invalid value means the process does not start.

| Variable | Default | Description |
|------------|--------------|----------|
| `AERUN_ENV` | `local` | `local` or `production` |
| `AERUN_LISTEN` | `127.0.0.1:8090` | Loopback IPs only; TLS is the reverse proxy's job |
| `AERUN_DATA_DIR` | `./pb_data` | SQLite directory; the process working directory matters |
| `AERUN_PUBLIC_URL` | `http://127.0.0.1:8090` | HTTP(S) origin; in production — HTTPS only |
| `AERUN_ALLOWED_ORIGINS` | — | Explicit list of CORS origins, no wildcard |
| `AERUN_ENCRYPTION_KEY` | — | Exactly 32 bytes; **required** in production |
| `AERUN_MAIL_MODE` | `dashboard` | `disabled` / `dashboard` / `smtp` |
| `AERUN_SMTP_HOST` / `AERUN_SMTP_PORT` | — | SMTP relay (when `AERUN_MAIL_MODE=smtp`) |
| `AERUN_SMTP_AUTH_METHOD` | `PLAIN` | SMTP authentication method |
| `AERUN_SMTP_TLS` | `false` | `true` = STARTTLS/TLS |
| `AERUN_SMTP_USERNAME` / `AERUN_SMTP_PASSWORD` | — | SMTP credentials |
| `AERUN_MAIL_SENDER_ADDRESS` / `AERUN_MAIL_SENDER_NAME` | — / `Aerun` | Mail sender |
| `AERUN_GOOGLE_CLIENT_ID` / `AERUN_GOOGLE_CLIENT_SECRET` | — | Only as a pair; enables the `google` provider (§4) |

Production minimum (see `backend/deploy/README.md`): `AERUN_ENV=production`, `AERUN_LISTEN=127.0.0.1:8090`, `AERUN_PUBLIC_URL=https://<domain>`, `AERUN_ALLOWED_ORIGINS=https://<domain>`, `AERUN_DATA_DIR=<absolute path>/pb_data`, `AERUN_ENCRYPTION_KEY=<32 random bytes>`. The `.env` file on the VPS: mode 600, gitignored.

## 3. Production deployment (VPS)

Topology and exact paths are in `backend/deploy/README.md` (Caddy, `aerun.service`, Caddyfile). In short:

1. VPS: user `deploy`, repository `~/project`, Caddy terminates TLS, backend on `127.0.0.1:8090` under systemd.
2. Prepare `.env` per §2 (production minimum), `systemctl daemon-reload` when the unit changes.
3. First start: `sudo systemctl start aerun.service` — migrations apply automatically; the installer URL is printed into `journalctl -u aerun.service`, and the PocketBase panel is not public in production, so open it through an SSH tunnel (`http://127.0.0.1:8091/_/#/pbinstall/<token>`) and create the superuser — see "Direct database access" in `DEPLOY.md`. The same tunnel is how any later direct database work on the VPS is done.
4. Check health: locally `curl http://127.0.0.1:8090/api/aerun/health`, publicly `https://<domain>/api/aerun/health`.
5. Later updates — only via `deploy.py` (`python deploy.py deploy --yes`), see `DEPLOY.md`; keep the Caddy/systemd configs in the repository (`backend/deploy/`).

## 4. Google OAuth (optional)

- Google Cloud Console → allowed redirect URIs: `<AERUN_PUBLIC_URL origin>/api/oauth2-redirect` (locally `http://127.0.0.1:8090/api/oauth2-redirect`) + frontend origins `http://localhost:5173`, `http://127.0.0.1:5173`.
- **No-code path (default):** enable the `google` provider in the PocketBase admin UI (users → OAuth2) — restarts do not wipe it. In production the panel is reachable only through the SSH tunnel (see §3 / `DEPLOY.md`).
- **Environment path:** set the `AERUN_GOOGLE_CLIENT_ID/SECRET` pair — the provider is then force-enabled with these credentials on every start.
- Limits: the email of a Google account that is not in `users` does not self-register (profile fields cannot be derived from the provider); imported/registered accounts link by email on first login. Password login is unaffected.

## 5. Checklist after the first start

- [ ] `GET /api/aerun/health` → `"status": "ok"` (locally and, for production, publicly via Caddy)
- [ ] Superuser created via the installer URL; the URL is one-time and valid for 30 minutes
- [ ] First forum administrator created manually: registration → superuser set Verified + Status `active` + Role `root` (there is no seeded root account in a fresh database; the seeded `roles` rows `root/admin/…` alone give no owner)
- [ ] Roles seeded by migrations (`roles`: root/admin/… — seed)
- [ ] Categories/groups created in the admin panel; the public forum opens for guests
- [ ] Registering a new account sends a verification email (or honestly reports `mail_error` when mail is off) — note: until mail is configured, a new account cannot post until a superuser confirms it manually
- [ ] In production: `AERUN_ENCRYPTION_KEY` is set, `pb_data/` is not in git and not in public backups
