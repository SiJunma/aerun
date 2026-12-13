#!/usr/bin/env bash
# Восстановление форума из бэкапа (PLAN_Admin_Backups.md, фаза 4).
#
# Бэкенд НЕ может заменить живую pb_data сам под собой, поэтому
# эндпоинт только проверяет архив и ставит задачу (.restore-task.json
# в каталоге бэкапов), а этот скрипт выполняет остальное СНАРУЖИ
# процесса: останавливает сервис, делает временную страховую копию
# текущей pb_data, ставит распакованный архив, поднимает сервис,
# ждёт health-check и — только при успехе — удаляет страховую копию.
# При любой неудаче helper откатывает pb_data из страховой копии и
# пишет причину в .restore-status.json (раздел «Бэкапы» читает его
# после подъёма сервиса) и в журнал.
#
# Запуск: sudo ./scripts/restore-backup.sh [--dry-run]
#   --dry-run только печатает план, ничего не трогает.
set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/home/deploy/project}"
BACKUP_DIR="${BACKUP_DIR:-$PROJECT_DIR/backups}"
PB_DATA="$PROJECT_DIR/backend/pb_data"
SERVICE="aerun.service"
HEALTH_URL="http://127.0.0.1:8090/api/aerun/health"
TASK_FILE="$BACKUP_DIR/.restore-task.json"
STATUS_FILE="$BACKUP_DIR/.restore-status.json"
DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

log() { echo "[restore] $*"; }
die() { echo "[restore] FATAL: $*" >&2; exit 1; }

write_status() {
  local state="$1" reason="${2:-}"
  local ts; ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  local name="${TASK_NAME:-}"
  local op="${TASK_BY:-}"
  if [ "$DRY_RUN" = "1" ]; then
    log "DRY-RUN status=$state reason=$reason"
    return 0
  fi
  mkdir -p "$BACKUP_DIR"
  python3 - "$STATUS_FILE" "$name" "$state" "$reason" "$ts" "$op" <<'PYEOF'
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
  log "status: $state${reason:+ ($reason)}"
}

run() {
  if [ "$DRY_RUN" = "1" ]; then
    log "DRY-RUN: $*"
  else
    log "+ $*"
    eval "$@"
  fi
}

wait_health() {
  local tries=30 i
  for ((i = 1; i <= tries; i++)); do
    if curl -fsS -m 5 "$HEALTH_URL" 2>/dev/null | grep -q '"status":"ok"'; then
      log "health OK (try $i/$tries)"
      return 0
    fi
    sleep 2
  done
  return 1
}

rollback() {
  local insurance="$1" reason="$2"
  log "ROLLBACK: restoring pb_data from insurance copy ($insurance)"
  run "systemctl stop $SERVICE || true"
  run "rm -rf '$PB_DATA'"
  run "mkdir -p '$PROJECT_DIR/backend'"
  run "tar -xzf '$insurance' -C '$PROJECT_DIR/backend'"
  run "systemctl start $SERVICE" || true
  if wait_health; then
    write_status "failed" "$reason (rolled back to pre-restore data)"
  else
    write_status "failed" "$reason (ROLLBACK ALSO FAILED — forum is down; fix manually on the VPS)"
    die "rollback failed too — forum stays stopped; manual repair required"
  fi
}

main() {
  log "task file: $TASK_FILE"
  [ -f "$TASK_FILE" ] || die "no restore task queued ($TASK_FILE)"
  eval "$(python3 - "$TASK_FILE" <<'PYEOF'
import json, sys
t = json.load(open(sys.argv[1], encoding="utf-8"))
def q(v):
    return "'" + str(v).replace("'", "'\\''") + "'"
print("TASK_NAME=" + q(t.get("name", "")))
print("TASK_PATH=" + q(t.get("path", "")))
print("TASK_BY=" + q(t.get("requested_by", "")))
PYEOF
)"
  [ -n "${TASK_PATH:-}" ] && [ -f "$TASK_PATH" ] || die "backup file from the task is missing: ${TASK_PATH:-<empty>}"
  log "backup: $TASK_PATH"

  if [ "$DRY_RUN" = "1" ]; then
    log "DRY-RUN plan: acquire write page -> stop $SERVICE -> insurance copy -> unpack -> swap -> start -> health -> drop insurance"
    return 0
  fi

  write_status "running" ""
  STAMP="$(date -u +%Y%m%d-%H%M%S)"
  INSURANCE="$BACKUP_DIR/.pb_data-pre-restore-$STAMP.tgz"
  STAGE="$BACKUP_DIR/.restore-stage-$STAMP"

  # 1. Stop the service (the backend process holds pb_data open).
  run "systemctl stop $SERVICE"

  # 2. Insurance copy of the CURRENT pb_data (never listed, never
  #    counted by retention; deleted only after a successful restore).
  run "tar -czf '$INSURANCE' -C '$PROJECT_DIR/backend' pb_data"

  # 3. Unpack the chosen backup into staging and verify data.db.
  run "mkdir -p '$STAGE'"
  run "tar -xzf '$TASK_PATH' -C '$STAGE'"
  [ -s "$STAGE/pb_data/data.db" ] || { rollback "$INSURANCE" "extracted data.db missing or empty"; }
  # Manifest, when present, must parse (the endpoint already checked
  # the content hash; this is the cheap belt to its suspenders).
  if [ -f "$STAGE/manifest.json" ]; then
    run "python3 -m json.tool '$STAGE/manifest.json' > /dev/null" || rollback "$INSURANCE" "manifest.json does not parse"
  fi

  # 4. Swap pb_data.
  run "rm -rf '$PB_DATA'"
  run "mv '$STAGE/pb_data' '$PB_DATA'"
  run "rm -rf '$STAGE'"

  # 5. Start and health-check; only then drop the insurance copy.
  run "systemctl start $SERVICE"
  if wait_health; then
    run "rm -f '$INSURANCE'"
    run "rm -f '$TASK_FILE'"
    write_status "succeeded" ""
    log "RESTORE OK — insurance copy removed; the pre-restore state is no longer recoverable except via the backups list"
    return 0
  fi

  rollback "$INSURANCE" "health-check failed after restore"
  run "rm -f '$TASK_FILE'"
}

main "$@"
