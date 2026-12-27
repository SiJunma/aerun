# RUNBOOK.md — operations reference

> **Status:** current (2026-12-08). Deploy commands — `DEPLOY.md`; deploying from scratch — `NEW_INSTANCE.md`.

## Locally

| Symptom / task | Action |
|---|---|
| Is the backend alive | open `http://127.0.0.1:8090/api/aerun/health` → `"status": "ok"` |
| Restart the backend | `npm run dev:backend` (stops the old process itself) |
| Stop it | `npm run dev:backend:stop` (the backend runs detached — closing the terminal or Ctrl+C does not stop it) |
| Backend logs | `backend/.local-run/stdout.log`, `stderr.log` |
| Port 8090 busy | `npm run dev:backend:stop`, then `npm run dev:backend` |
| Frontend build logs | output of `npm run dev` (Vite) |

## Production (VPS)

| Task | Command |
|---|---|
| Is production alive | `python deploy.py health` (safe; tolerates an expired certificate) |
| Service status + commit on the VPS | `python deploy.py status` |
| Restart the service | `python deploy.py restart` |
| Service logs | `ssh deploy@<vps> journalctl -u aerun.service -f` |
| Back up the DB | `python deploy.py db backup` |
| Download a DB backup from the VPS to your computer | `python deploy.py backup` (newest; `--file <name>` — a specific one, `--out <path>` — your own path) |
| Apply migrations | `python deploy.py db migrate` (restart; usually not needed — they apply on start) |
| Restore the DB | `python deploy.py db restore --file ~/project/pb_data-backup-<date>.tgz` (asks for confirmation, stops the service) |
| Pull git without uploading | `python deploy.py sync` |

## Typical incidents

| Symptom | What to do |
|---|---|
| `deploy.py health` ok, site does not open | certificate: the script tolerates an expired cert, the browser does not |
| `203/EXEC` in the service journal | a Windows binary got onto the VPS — restart `deploy --only backend` (the ELF check filters it out) |
| Red CI report | `git fetch origin ci-report && git show origin/ci-report:report.json`; fix, push, re-read |
| Emails do not go out | `AERUN_MAIL_MODE`/SMTP variables; queue: `GET /admin/outbox-events`, retry `POST /admin/outbox-events/{id}/retry` |
| Users see 5xx errors | collect `X-Request-ID` from the response, search the logs; errors carry `data.retryable` |

## Rules

- Back up before any manual database operations.
- Do not run migrations by hand without an explicit request from the owner.
- Do not put secrets in chat/logs; `.env` and `pb_data` stay out of the repository and public backups.

### Reconciling outbox delivery

Use `GET /api/aerun/admin/outbox-events?status=uncertain` with audit access.
The worker excludes these rows from delivery. A worker interrupted during
`sending` leaves a claim that becomes uncertain after 60 seconds on the next sweep.

Check the relay logs for `Message-ID: <EVENT_ID@outbox.aerun>` or the push
payload's `event_id` for every subscription. A stable ID helps correlate
attempts. SMTP does not guarantee deduplication. Leave missing or mixed
evidence unresolved until each recipient device has been checked.

With forum management permission, POST to
`/api/aerun/admin/outbox-events/{id}/retry` with a fresh `Idempotency-Key`.
Supply the observed attempt number in `{"attempt":1,"resolution":"delivered"}`
to close a confirmed delivery. Use `"not_delivered"` only when the provider
confirms no delivery, to queue one retry. Both decisions are audited.
