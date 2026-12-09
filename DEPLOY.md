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
| Pull git on the VPS without uploading | `python deploy.py sync` |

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
| Restore the database from a backup | `python deploy.py db restore --file ~/project/pb_data-backup-<date>.tgz` |

`db restore` asks for confirmation and stops the service while replacing.

Downloaded archives go to `.deploy/backups/` (gitignored, like `.deploy/`),
and are verified by sha256 against the server file. A download without
`--overwrite` will not overwrite a file that already sits locally.

## If something goes wrong

| Symptom | What to do |
|---|---|
| `deploy.py health` says healthy, but the site does not open | check the certificate: the script tolerates an expired cert, the browser does not |
| `203/EXEC` in the service journal | a Windows binary got onto the VPS — run `deploy --only backend` again, the ELF check will reject a bad file |
| Port `8090` busy locally | `npm run dev:backend:stop`, then `npm run dev:backend` |
| Upload broke halfway | run the same command again — chunks resume instead of re-uploading |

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
