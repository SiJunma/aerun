# Production deploy (VPS)

Target topology: Caddy (TLS) → static `dist/` + reverse proxy → Go/PocketBase
backend on `127.0.0.1:8090`, systemd unit, env-only configuration.

## Files

- `aerun.service` — systemd unit for the compiled binary
  (`/home/deploy/project/backend/aerun`), reads the process environment from
  `/home/deploy/project/.env` via `EnvironmentFile` (mode 600, gitignored).
- `aerun-restore.path` / `aerun-restore.service` — systemd executor for
  panel-queued backup restores: the path unit watches
  `/home/deploy/project/backups/.restore-task.json`, the service runs
  `scripts/restore-backup.sh` as root (it stops `aerun.service`, swaps
  `pb_data`, health-checks and rolls back on failure). Install with
  `python deploy.py restore-helper install` after syncing the repo
  clone; `restore-helper status|run` inspect or trigger it manually.
  Without the path unit installed, a restore queued from the admin
  panel never executes.
- `Caddyfile` — the site `aerun-world.com`: `/api/*` is proxied to the
  backend, `/_/*` (the PocketBase superuser panel) is restricted to
  server-local requests and answers `403` to everyone else, everything
  else is served statically from `/home/deploy/project/dist` with an
  SPA fallback. Direct database work goes through an SSH tunnel —
  see "Direct database access" in `../../DEPLOY.md`.

## Caddy management

Caddy is the TLS termination and reverse proxy for `aerun-world.com`. Use the
local `deploy.py` CLI to manage it without SSHing to the VPS manually:

```bash
# Install repo Caddyfile (origin/main), validate, reload gracefully
python deploy.py caddy install
python deploy.py caddy reload   # same as install (kept for existing docs)

# Full restart of Caddy service
python deploy.py caddy restart

# Check Caddy service state
python deploy.py caddy status
```

- `install`/`reload` pull `backend/deploy/Caddyfile` from `origin/main`
  on the VPS, back up `/etc/caddy/Caddyfile`, run `caddy validate`, then
  reload. A bare `systemctl reload caddy` is NOT enough — the file has
  drifted from the repo before and the QUIC/SSE fix never reached the VPS.
- `restart` fully restarts the Caddy systemd unit.
- `status` prints `is-active`, `is-enabled` and the last journal lines.

Caddyfile changes must be committed and pushed first. After `install`,
verify `alt-svc` is gone from `https://aerun-world.com/api/realtime` — if
it still shows `h3=":443"` it is emitted by the Cloudflare edge (dashboard:
SSL/TLS → HTTP/3 off) and is not fixable from this repo.

## Deploy sequence (feature/pocketbase-migration only)

The server clone (`~/project`) stays on the `feature/pocketbase-migration`
branch; `main` is the legacy Firebase-era branch and is never deployed.

```bash
cd ~/project
git fetch origin && git reset --hard origin/feature/pocketbase-migration
# frontend: build locally (the VPS has ~900MB RAM, npm ci gets OOM-killed)
#   npm ci && VITE_POCKETBASE_URL=https://aerun-world.com npm run build
#   tar -czf dist.tgz -C dist . && scp dist.tgz deploy@<vps>:/tmp/
ssh deploy@<vps>
tar -xzf /tmp/dist.tgz -C ~/project/dist
# backend: cross-compile and upload (go binary does NOT survive the scp size
# limit of the tunnel reliably — always send it gzip-compressed and verify
# sha256 on both sides; ~36MB raw gets truncated to ~23MB in flight)
cd backend && GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -o aerun-linux ./cmd/aerun
tar -czf aerun-linux.tar.gz aerun-linux && scp … ; ssh tar -xzf … && mv aerun-linux aerun
sudo systemctl restart aerun.service
```

Migrations apply automatically on start. The first start on a fresh `pb_data`
prints a superuser installer URL (valid for a limited time) into
`journalctl -u aerun.service`. The panel is not reachable through the
public domain — open the installer through an SSH tunnel instead
(`http://127.0.0.1:8091/_/#/pbinstall/<token>`), see "Direct database
access" in `../../DEPLOY.md`.

The old stock-PocketBase service (`pocketbase.service`, `/opt/pocketbase`) is
stopped and disabled; its `pb_data` is left untouched as an archive.