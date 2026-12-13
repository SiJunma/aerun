#!/usr/bin/env bash
# Восстановление форума из бэкапа (PLAN_Admin_Backups.md, фаза 4).
#
# Бэкенд НЕ может заменить живую pb_data сам под собой, поэтому
# эндпоинт только проверяет архив и ставит задачу (.restore-task.json
# в каталоге бэкапов), а этот скрипт выполняет остальное СНАРУЖИ
# процесса. Запускается systemd-юнитом aerun-restore.path при появлении
# задачи (backend/deploy/aerun-restore.{path,service}) либо вручную:
#   sudo ./scripts/restore-backup.sh [--dry-run]
#
# Порядок: проверить архив (до остановки сервиса) -> остановить
# сервис -> страховая копия текущей pb_data -> распаковать в staging
# -> переименовать старую pb_data в сторону, поставить новую ->
# chown владельцу сервиса -> запустить сервис -> health-check ->
# только при успехе удалить страховую копию и старую pb_data.
# Любая неудача после остановки сервиса откатывает pb_data из
# переименованной старой копии (страховая .tgz — второй рубеж),
# пытается поднять сервис, пишет причину в .restore-status.json,
# удаляет задачу (иначе path-юнит зациклится) и завершается с
# ненулевым кодом. Ни один путь отката не «продолжает» восстановление.
set -uo pipefail
umask 077

PROJECT_DIR="${PROJECT_DIR:-/home/deploy/project}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
PB_DATA="${PB_DATA:-$PROJECT_DIR/backend/pb_data}"
SERVICE="${SERVICE:-aerun.service}"
SERVICE_USER="${SERVICE_USER:-deploy}"
SERVICE_GROUP="${SERVICE_GROUP:-$SERVICE_USER}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8090/api/aerun/health}"
HEALTH_TRIES="${HEALTH_TRIES:-30}"
HEALTH_DELAY="${HEALTH_DELAY:-2}"
BACKUP_DIR="${BACKUP_DIR%/}"
TASK_FILE="$BACKUP_DIR/.restore-task.json"
STATUS_FILE="$BACKUP_DIR/.restore-status.json"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

TASK_NAME=""
TASK_PATH=""
TASK_BY=""
STAMP="$(date -u +%Y%m%d-%H%M%S)-$$"
INSURANCE="$BACKUP_DIR/.pb_data-pre-restore-$STAMP.tgz"
STAGE="$BACKUP_DIR/.restore-stage-$STAMP"
OLD_DATA="$(dirname "$PB_DATA")/.pb_data-pre-restore-$STAMP"
SERVICE_STOPPED=0
OLD_MOVED=0
NEW_INSTALLED=0
TERMINAL=0

log() { echo "[restore] $*"; }

write_status() {
  local state="$1" reason="${2:-}"
  local ts; ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  if [ "$DRY_RUN" = "1" ]; then
    log "DRY-RUN status=$state reason=$reason"
    return 0
  fi
  mkdir -p "$BACKUP_DIR" 2>/dev/null || return 1
  local tmp="$STATUS_FILE.tmp-$$"
  python3 - "$tmp" "$TASK_NAME" "$state" "$reason" "$ts" "$TASK_BY" <<'PYEOF' || return 1
import json, sys
path, name, state, reason, ts, op = sys.argv[1:7]
data = {"name": name, "state": state, "updated_at": ts}
if reason:
    data["reason"] = reason
if op:
    data["operator_id"] = op
with open(path, "w", encoding="utf-8") as f:
    json.dump(data, f, indent=2)
    f.write("\n")
PYEOF
  chmod 600 "$tmp" 2>/dev/null || true
  if [ -n "$SERVICE_USER" ] && [ "$(id -u)" = "0" ]; then
    chown "$SERVICE_USER:$SERVICE_GROUP" "$tmp" 2>/dev/null || true
  fi
  mv -f "$tmp" "$STATUS_FILE" || return 1
  log "status: $state${reason:+ ($reason)}"
}

# chown_tree gives a tree to the service user (the helper runs as root,
# the forum does not). No-op when SERVICE_USER is empty (tests, or a
# deployment where the helper already runs as the service user).
chown_tree() {
  local target="$1"
  [ -n "$SERVICE_USER" ] || return 0
  [ "$(id -u)" = "0" ] || return 0
  id "$SERVICE_USER" >/dev/null 2>&1 || { log "service user $SERVICE_USER not found; skipping chown"; return 0; }
  chown -R "$SERVICE_USER:$SERVICE_GROUP" "$target"
}

wait_health() {
  local i
  for ((i = 1; i <= HEALTH_TRIES; i++)); do
    if curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"status":"ok"'; then
      log "health OK (try $i/$HEALTH_TRIES)"
      return 0
    fi
    [ "$i" -lt "$HEALTH_TRIES" ] && sleep "$HEALTH_DELAY"
  done
  return 1
}

start_service() {
  log "+ systemctl start $SERVICE"
  systemctl start "$SERVICE"
}

# validate_archive rejects anything the extraction must never see:
# absolute or traversing names, symlink/hardlink/device/fifo entries,
# entries outside the two known roots (new: manifest.json + pb_data/;
# legacy: backend/pb_data/), a missing/empty data.db, a manifest that
# does not parse. Runs BEFORE the service is stopped.
validate_archive() {
  python3 - "$TASK_PATH" <<'PYEOF'
import json, sys, tarfile
path = sys.argv[1]
try:
    tar = tarfile.open(path, "r:gz")
    members = tar.getmembers()
except Exception as exc:
    print(f"archive is not a readable .tgz: {exc}", file=sys.stderr)
    sys.exit(1)
db_size = 0
manifest = None
for m in members:
    name = m.name
    while name.startswith("./"):
        name = name[2:]
    if not name or name == ".":
        continue
    if name.startswith("/") or ".." in name.split("/"):
        print(f"unsafe entry name: {m.name!r}", file=sys.stderr); sys.exit(1)
    if m.issym() or m.islnk() or m.isdev() or m.isfifo():
        print(f"link/device entry refused: {m.name!r}", file=sys.stderr); sys.exit(1)
    if not (m.isfile() or m.isdir()):
        print(f"unsupported entry type: {m.name!r}", file=sys.stderr); sys.exit(1)
    if name == "manifest.json":
        if m.size <= 0 or m.size > (1 << 20):
            print("manifest.json has an impossible size", file=sys.stderr); sys.exit(1)
        manifest = m
    elif name.startswith("pb_data/") or name in ("pb_data",):
        if name == "pb_data/data.db":
            db_size = m.size
    elif name.startswith("backend/pb_data/") or name in ("backend", "backend/pb_data"):
        if name == "backend/pb_data/data.db":
            db_size = m.size
    else:
        print(f"entry outside pb_data/ + manifest.json: {m.name!r}", file=sys.stderr); sys.exit(1)
if db_size <= 0:
    print("pb_data/data.db is missing or empty", file=sys.stderr); sys.exit(1)
if manifest is not None:
    try:
        raw = tar.extractfile(manifest).read()
        json.loads(raw.decode("utf-8"))
    except Exception as exc:
        print(f"manifest.json does not parse: {exc}", file=sys.stderr); sys.exit(1)
PYEOF
}

# rollback_and_exit restores the pre-restore pb_data and ALWAYS exits
# non-zero. It is the only failure exit after the task is read.
rollback_and_exit() {
  local reason="$1"
  TERMINAL=1
  log "ROLLBACK: $reason"
  rm -rf "$STAGE"
  if [ "$SERVICE_STOPPED" = "1" ]; then
    systemctl stop "$SERVICE" >/dev/null 2>&1 || true
    local restored=0
    if [ "$OLD_MOVED" = "1" ] && [ -d "$OLD_DATA" ]; then
      # The renamed-aside original is the primary rollback source.
      rm -rf "$PB_DATA"
      if mv "$OLD_DATA" "$PB_DATA"; then
        restored=1
        OLD_MOVED=0
        NEW_INSTALLED=0
      fi
    elif [ "$NEW_INSTALLED" = "0" ] && [ -d "$PB_DATA" ]; then
      # Nothing was swapped yet; the live tree is still the original.
      restored=1
    fi
    if [ "$restored" = "0" ] && [ -s "$INSURANCE" ]; then
      # Second line of defence: the insurance archive.
      rm -rf "$PB_DATA"
      mkdir -p "$(dirname "$PB_DATA")"
      if tar --no-same-owner --no-same-permissions -xzf "$INSURANCE" -C "$(dirname "$PB_DATA")" \
         && [ -s "$PB_DATA/data.db" ]; then
        restored=1
        NEW_INSTALLED=0
      fi
    fi
    if [ "$restored" = "1" ]; then
      chown_tree "$PB_DATA" || log "WARNING: chown of rolled-back pb_data failed"
    fi
    if start_service && wait_health; then
      write_status "failed" "$reason (rolled back to pre-restore data)" || true
      rm -f "$TASK_FILE"
      log "rollback complete; forum is back on pre-restore data"
      exit 1
    fi
    write_status "failed" "$reason (ROLLBACK FAILED — forum may be down; fix manually on the server; insurance copy: $INSURANCE)" || true
    rm -f "$TASK_FILE"
    log "FATAL: rollback failed — manual repair required; insurance copy kept at $INSURANCE"
    exit 1
  fi
  # Failure before the service was stopped: nothing to roll back, the
  # forum never went down. Still terminal: status + task removal so
  # the path unit does not retry a broken task forever.
  write_status "failed" "$reason" || true
  rm -f "$TASK_FILE"
  exit 1
}

# Any unexpected death after the task is read funnels into rollback.
on_exit_trap() {
  local code=$?
  if [ "$TERMINAL" = "0" ] && [ "$code" != "0" ] && [ "$DRY_RUN" = "0" ]; then
    rollback_and_exit "restore helper exited unexpectedly (code $code)"
  fi
}
trap on_exit_trap EXIT

main() {
  log "task file: $TASK_FILE"
  if [ ! -f "$TASK_FILE" ]; then
    # Path unit may fire on a stale event; no task is not an error.
    log "no restore task queued; nothing to do"
    TERMINAL=1
    exit 0
  fi

  # One helper at a time. A second invocation (path unit + manual run)
  # leaves the task for the holder and exits cleanly.
  if [ "$DRY_RUN" = "0" ]; then
    mkdir -p "$BACKUP_DIR" || { log "FATAL: cannot create $BACKUP_DIR"; TERMINAL=1; exit 1; }
    exec 9>"$BACKUP_DIR/.restore.lock"
    if ! flock -n 9; then
      log "another restore helper is running; leaving the task to it"
      TERMINAL=1
      exit 0
    fi
    chmod 700 "$BACKUP_DIR" 2>/dev/null || true
    if [ -n "$SERVICE_USER" ] && [ "$(id -u)" = "0" ]; then
      chown "$SERVICE_USER:$SERVICE_GROUP" "$BACKUP_DIR" 2>/dev/null || true
    fi
  fi

  eval "$(python3 - "$TASK_FILE" <<'PYEOF'
import json, sys
t = json.load(open(sys.argv[1], encoding="utf-8"))
def q(v):
    return "'" + str(v).replace("'", "'\\''") + "'"
print("TASK_NAME=" + q(t.get("name", "")))
print("TASK_PATH=" + q(t.get("path", "")))
print("TASK_BY=" + q(t.get("requested_by", "")))
PYEOF
)" || rollback_and_exit "restore task file does not parse"

  # The task must name a canonical backup inside the catalog; anything
  # else is refused before the service is touched.
  case "$TASK_NAME" in
    pb_data-backup-????????-??????.tgz) ;;
    *) rollback_and_exit "restore task names a non-canonical backup: ${TASK_NAME:-<empty>}" ;;
  esac
  if [ "$TASK_PATH" != "$BACKUP_DIR/$TASK_NAME" ]; then
    rollback_and_exit "restore task path is outside the backup catalog: ${TASK_PATH:-<empty>}"
  fi
  [ -f "$TASK_PATH" ] || rollback_and_exit "backup file from the task is missing: $TASK_PATH"
  log "backup: $TASK_PATH"

  if ! validate_archive; then
    rollback_and_exit "backup archive failed validation (see journal); service was not stopped"
  fi
  log "archive validation OK"

  if [ "$DRY_RUN" = "1" ]; then
    log "DRY-RUN plan: stop $SERVICE -> insurance copy -> unpack to staging -> swap pb_data -> chown $SERVICE_USER -> start -> health -> drop insurance"
    TERMINAL=1
    return 0
  fi

  write_status "running" "" || rollback_and_exit "cannot write restore status file"

  # 1. Stop the service (the backend process holds pb_data open).
  log "+ systemctl stop $SERVICE"
  systemctl stop "$SERVICE" || rollback_and_exit "failed to stop $SERVICE"
  SERVICE_STOPPED=1

  # 2. Insurance copy of the CURRENT pb_data (never listed, never
  #    counted by retention; deleted only after a successful restore).
  if [ -d "$PB_DATA" ]; then
    log "+ tar -czf $INSURANCE -C $(dirname "$PB_DATA") $(basename "$PB_DATA")"
    tar -czf "$INSURANCE" -C "$(dirname "$PB_DATA")" "$(basename "$PB_DATA")" \
      || { rm -f "$INSURANCE"; rollback_and_exit "insurance copy of current pb_data failed"; }
    chmod 600 "$INSURANCE" || true
    tar -tzf "$INSURANCE" >/dev/null 2>&1 \
      || rollback_and_exit "insurance copy is unreadable"
  else
    log "no existing pb_data; insurance copy skipped"
  fi

  # 3. Unpack the chosen backup into staging (owner/permissions from
  #    the archive are never honoured) and re-verify data.db.
  mkdir -p "$STAGE" || rollback_and_exit "cannot create staging directory"
  chmod 700 "$STAGE" || true
  log "+ tar --no-same-owner --no-same-permissions -xzf $TASK_PATH -C $STAGE"
  tar --no-same-owner --no-same-permissions -xzf "$TASK_PATH" -C "$STAGE" \
    || rollback_and_exit "failed to unpack the backup archive"
  # Legacy layout (backend/pb_data/) normalizes onto pb_data/.
  if [ ! -d "$STAGE/pb_data" ] && [ -d "$STAGE/backend/pb_data" ]; then
    mv "$STAGE/backend/pb_data" "$STAGE/pb_data" \
      || rollback_and_exit "failed to normalize legacy archive layout"
  fi
  [ -s "$STAGE/pb_data/data.db" ] \
    || rollback_and_exit "extracted data.db missing or empty"
  if [ -f "$STAGE/manifest.json" ]; then
    python3 -m json.tool "$STAGE/manifest.json" >/dev/null 2>&1 \
      || rollback_and_exit "manifest.json does not parse"
  fi
  chown_tree "$STAGE/pb_data" || rollback_and_exit "chown of staged pb_data to $SERVICE_USER failed"

  # 4. Swap: rename the old tree aside (instant rollback), install the
  #    staged tree. Nothing is deleted until health-check passes.
  if [ -d "$PB_DATA" ]; then
    mv "$PB_DATA" "$OLD_DATA" || rollback_and_exit "failed to move current pb_data aside"
    OLD_MOVED=1
  fi
  if ! mv "$STAGE/pb_data" "$PB_DATA"; then
    rollback_and_exit "failed to install restored pb_data"
  fi
  NEW_INSTALLED=1
  rm -rf "$STAGE"

  # 5. Start and health-check; only then drop the insurance copies.
  start_service || rollback_and_exit "failed to start $SERVICE after restore"
  if ! wait_health; then
    rollback_and_exit "health-check failed after restore"
  fi

  rm -rf "$OLD_DATA"
  rm -f "$INSURANCE" "$TASK_FILE"
  TERMINAL=1
  write_status "succeeded" "" || log "WARNING: restore succeeded but status write failed"
  log "RESTORE OK — insurance copy removed; the pre-restore state is no longer recoverable except via the backups list"
  return 0
}

main "$@"
