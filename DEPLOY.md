# Commands: what to run and when

Everything runs from the project root (`aerun`). No agents, no magic.

## Local development (your computer)

| I want to... | Command |
|---|---|
| Rebuild the backend and restart the local server | `npm run dev:backend` |
| Stop the local server | `npm run dev:backend:stop` |
| Restart without rebuilding (changed only the frontend) | `npm run dev:backend -- --no-build` |
| Run the frontend for development | `npm run dev` |
| Check whether the local backend is alive | open `http://127.0.0.1:8090/api/aerun/health` in a browser |

Local server: `backend/.local-run/aerun` (`aerun.exe` on Windows), logs —
`stdout.log` / `stderr.log` next to it. Port `8090` busy?
`npm run dev:backend` stops the old process itself. The backend runs detached:
closing the terminal does not stop it, and neither does Ctrl+C — always stop
it with `npm run dev:backend:stop`.

## Deploy to the VPS (production, branch `main`)

First make sure the code is pushed: `git push origin main`.
Then one of these commands:

| I want to... | Command |
|---|---|
| Roll out everything (frontend + backend) | `python deploy.py deploy --yes` |
| Roll out only the frontend (no restart) | `python deploy.py deploy --only frontend --yes` |
| Roll out only the backend (with restart) | `python deploy.py deploy --only backend --yes` |
| Upload without rebuilding (already built, repeat) | add `--skip-build` |
| Upload but do not restart the service | add `--skip-restart` |
| Just check whether production is alive | `python deploy.py health` (safe) |
| Service state + which commit is on the VPS | `python deploy.py status` |
| Restart the service on the VPS | `python deploy.py restart` |
| Fetch git on the VPS without uploading (fetch only, no reset) | `python deploy.py sync` |
| Caddy reverse proxy: install / reload / restart / status | `python deploy.py caddy install` (or `reload`, `restart`, `status`) |

Via npm (the same thing): `npm run deploy:vps -- --yes`,
`npm run deploy:vps:frontend -- --yes`, `npm run deploy:vps:backend -- --yes`.

The script itself: pulls the code, builds the frontend (production
`VITE_POCKETBASE_URL`), compiles the backend for Linux, checks that it is ELF
(not Windows), uploads it in chunks with sha256 verification, unpacks it,
restarts `aerun.service` and checks health locally, on the VPS and publicly.

## Database on the VPS (before release)

| I want to... | Command |
|---|---|
| Back up the database | `python deploy.py db backup` |
| Download the database backup from the VPS to my computer (newest) | `python deploy.py backup` or `npm run deploy:vps:backup` |
| Download a specific backup | `python deploy.py backup --file pb_data-backup-<date>.tgz` |
| Download to my own path / overwrite an existing one | `python deploy.py backup --out <path>` / add `--overwrite` |
| Apply migrations (restart, they apply themselves) | `python deploy.py db migrate` |
| Restore the database from a backup | `python deploy.py db restore --file pb_data-backup-<date>.tgz` |
| Decrypt a cloud backup archive (`.aerbenc`) | `python deploy.py decrypt` |
| Install the panel-restore executor on the VPS (once) | `python deploy.py restore-helper install` |
| Check the restore executor / run a queued restore now | `python deploy.py restore-helper status` / `python deploy.py restore-helper run` |

`db restore` asks for confirmation, validates and stages the archive
before stopping anything, and rolls back if the restored forum does
not come up healthy. Both archive layouts work (current
`manifest.json` + `pb_data/`, legacy `backend/pb_data/`).

Downloaded archives go to `.deploy/backups/` (gitignored, like `.deploy/`),
and are verified by sha256 against the server file. A download without
`--overwrite` will not overwrite a file that already sits locally.

## Direct database access (PocketBase panel) via SSH tunnel

The PocketBase superuser panel (`/_/`) is **not public**: Caddy answers
`403 Access denied` to everyone outside the server itself, so
`https://<domain>/_/` never opens from a browser — that is expected, do
not "fix" it by opening the panel up. Whenever direct database work is
needed on the VPS (inspecting or editing records, fixing an account by
hand, the first-start installer), reach the panel through an SSH tunnel
with the same deploy key `deploy.py` uses (host, user and key path are
the `HOST`, `DEPLOY_USER` and `KEY` constants at the top of `deploy.py`):

```bash
ssh -i <path-to-deploy-key> -L 8091:127.0.0.1:8090 deploy@<vps-host>
```

Keep that terminal open and open `http://127.0.0.1:8091/_/` in the
browser; log in as the superuser. The tunnel forwards your local port
`8091` to the backend's `127.0.0.1:8090` on the server, so the panel
sees a local connection. `Ctrl+C` in the terminal closes the tunnel.
If local port `8091` is busy, pick any other free local port and use it
in both places.

On a fresh production database the one-time installer URL is printed
into `journalctl -u aerun.service`; through the tunnel it becomes
`http://127.0.0.1:8091/_/#/pbinstall/<token>` (same token, local host
and port). Locally no tunnel is needed: the panel is simply
`http://127.0.0.1:8090/_/`.

## Backups: panel, catalog and cloud

Day to day, backups live in the forum admin panel (**Admin → Backups**):
create, download, upload, delete, restore, automatic schedule and
retention, plus offsite cloud destinations under the **Cloud** sub-tab
(Cloudflare R2, S3, Backblaze B2, Wasabi, Google Drive, Yandex Disk).
The panel restore is queued and executed on the VPS by a systemd
path/service pair — install it once after the first deploy that carries
it, then check it any time:

```text
python deploy.py deploy --yes
python deploy.py restore-helper install
python deploy.py restore-helper status
```

`aerun-restore.path` should read `active (waiting)`; the service is
`inactive (dead)` until a restore is queued — that is normal. A restore
queued before the install needs one `python deploy.py restore-helper run`.

Archives on the VPS live in `~/project/backups/` (the catalog), named
`pb_data-backup-YYYYMMDD-HHMMSS.tgz` in UTC. The `geoip/` lookup
database is not part of an archive; it is re-downloadable.

### Restoring from cloud storage

Cloud copies are encrypted before they leave the VPS, so the file in
the bucket ends in `.aerbenc` — that is expected. To recover:

1. Open the storage (the **Open storage** button on the destination
   card in the panel) and download the newest archive. The backup date
   and time in UTC are in the file name
   (`pb_data-backup-YYYYMMDD-HHMMSS...`), so sort by name and take the
   latest; the Modified column only shows when it was uploaded.
2. In the project folder run `python deploy.py decrypt`. It finds the
   newest `.aerbenc` in Downloads, the project folder or
   `.deploy/backups/` (or pass `--file <path>`), asks for the
   encryption passphrase — typing is hidden, characters do not appear
   on screen, just type and press Enter — and writes the plain
   `pb_data-backup-<date>.tgz` next to it. Add `--force` to overwrite
   an existing decrypted file.
3. Restore that `.tgz` the usual way: upload it in the panel's local
   Backups section, or `python deploy.py db restore --file <name>`.
4. Delete the decrypted `.tgz` when done — it holds the whole forum
   database.

Without the passphrase the cloud copies cannot be decrypted by anyone,
which is why a copy of it must live off the VPS (password manager).
Rotating the passphrase in the panel does not re-encrypt old copies:
they stay restorable only with the old passphrase, and the key-id
suffix in the cloud file name (`.k<...>`) says which key made them.

## If something goes wrong

| Symptom | What to do |
|---|---|
| `deploy.py health` says healthy, but the site does not open | check the certificate: the script tolerates an expired cert, the browser does not |
| `203/EXEC` in the service journal | a Windows binary got onto the VPS — run `deploy --only backend` again, the ELF check will reject a bad file |
| Port `8090` busy locally | `npm run dev:backend:stop`, then `npm run dev:backend` |
| Upload broke halfway | run the same command again — chunks resume instead of re-uploading |
| `https://<domain>/_/` says `403 Access denied` | expected — the PocketBase panel is server-local only; use the SSH tunnel (see "Direct database access" above) |

## GeoIP for the visits dashboard

The visits dashboard uses MaxMind GeoLite2 to geolocate IP addresses.
Without a GeoIP database everything works, but country/city are always
`XX / Unknown`.

**Setup via the forum admin panel (recommended, the key is stored only in the DB):**

1. Register at [maxmind.com](https://www.maxmind.com) and create a free license key.
2. Open the forum **Admin → Settings → Secrets & integrations**.
3. Paste the MaxMind license key and press **Save secrets**.
4. Press **Download / update the GeoIP database** — the server downloads `GeoLite2-City.mmdb` into `pb_data/geoip/GeoLite2-City.mmdb` itself and activates it without a restart.

No API keys need to go into `.env` files or the repository.

**Alternative (manual file install):** put `GeoLite2-City.mmdb` in `~/project/pb_data/geoip/GeoLite2-City.mmdb` (or point at the file via `AERUN_GEOIP_PATH`).
The `.mmdb` file is excluded from git (`.gitignore`).
