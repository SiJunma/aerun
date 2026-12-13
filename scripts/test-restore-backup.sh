#!/usr/bin/env bash
# Test harness for scripts/restore-backup.sh: temp dirs + stubbed
# systemctl/curl on PATH. Covers the happy path, the empty-data.db
# rollback (must terminate non-zero and keep the original pb_data),
# symlink/traversal rejection before the service is stopped, a
# health-check failure rollback, and the legacy backend/pb_data layout.
# Run: bash scripts/test-restore-backup.sh
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
HELPER="$SCRIPT_DIR/restore-backup.sh"
FAILURES=0

pass() { echo "ok   - $1"; }
fail() { echo "FAIL - $1"; FAILURES=$((FAILURES + 1)); }
check() { # check <description> <condition...>
  local desc="$1"; shift
  if "$@"; then pass "$desc"; else fail "$desc"; fi
}

# make_env <dir>: project layout, stub bin, live pb_data with marker.
make_env() {
  local root="$1"
  mkdir -p "$root/project/backend/pb_data/storage" "$root/project/backups" "$root/bin"
  echo "live-db" > "$root/project/backend/pb_data/data.db"
  echo "live-file" > "$root/project/backend/pb_data/storage/note.txt"
  cat > "$root/bin/systemctl" <<EOF
#!/usr/bin/env bash
echo "systemctl \$*" >> "$root/systemctl.log"
if [ "\${FAIL_SYSTEMCTL:-}" = "\$1" ]; then exit 1; fi
exit 0
EOF
  cat > "$root/bin/curl" <<EOF
#!/usr/bin/env bash
# Healthy unless the marker file says otherwise; the health result can
# flip per data.db content to simulate a bad restored database.
if [ -f "$root/unhealthy" ]; then exit 7; fi
if grep -q "bad-db" "$root/project/backend/pb_data/data.db" 2>/dev/null; then exit 7; fi
echo '{"status":"ok"}'
EOF
  chmod +x "$root/bin/systemctl" "$root/bin/curl"
  : > "$root/systemctl.log"
}

# queue_task <root> <name>
queue_task() {
  local root="$1" name="$2"
  cat > "$root/project/backups/.restore-task.json" <<EOF
{"name": "$name", "path": "$root/project/backups/$name", "requested_by": "root1", "requested_at": "2026-12-13T00:00:00Z"}
EOF
}

# run_helper <root>: echoes exit code.
run_helper() {
  local root="$1"
  PATH="$root/bin:$PATH" PROJECT_DIR="$root/project" SERVICE_USER="" \
    HEALTH_TRIES=2 HEALTH_DELAY=0 \
    bash "$HELPER" > "$root/helper.log" 2>&1
  echo $?
}

# make_backup <root> <name> <db-content> [legacy]
make_backup() {
  local root="$1" name="$2" db="$3" legacy="${4:-}"
  local stage="$root/mkstage"
  rm -rf "$stage"; mkdir -p "$stage"
  if [ "$legacy" = "legacy" ]; then
    mkdir -p "$stage/backend/pb_data"
    echo "$db" > "$stage/backend/pb_data/data.db"
  else
    mkdir -p "$stage/pb_data/storage"
    echo "$db" > "$stage/pb_data/data.db"
    echo "restored-file" > "$stage/pb_data/storage/note.txt"
    echo '{"forum_id":"x","sha256":"abc"}' > "$stage/manifest.json"
  fi
  tar -czf "$root/project/backups/$name" -C "$stage" .
  rm -rf "$stage"
}

status_state() { python3 -c "import json,sys; print(json.load(open(sys.argv[1]))['state'])" "$1/project/backups/.restore-status.json" 2>/dev/null || echo "none"; }
db_content() { cat "$1/project/backend/pb_data/data.db" 2>/dev/null || echo "missing"; }

NAME="pb_data-backup-20261212-030000.tgz"

# 1. Happy path (new format).
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" "restored-db"; queue_task "$R" "$NAME"
code="$(run_helper "$R")"
check "happy: exit 0" test "$code" = "0"
check "happy: pb_data replaced" test "$(db_content "$R")" = "restored-db"
check "happy: status succeeded" test "$(status_state "$R")" = "succeeded"
check "happy: task consumed" test ! -e "$R/project/backups/.restore-task.json"
check "happy: insurance removed" test -z "$(ls "$R/project/backups"/.pb_data-pre-restore-*.tgz 2>/dev/null)"
check "happy: service stopped+started" grep -q "systemctl stop" "$R/systemctl.log"
rm -rf "$R"

# 2. Empty data.db in archive: validation refuses BEFORE stopping the
#    service, exits non-zero, original pb_data untouched, task removed.
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" ""; queue_task "$R" "$NAME"
# make_backup wrote a newline; truncate data.db inside a fresh archive:
stage="$R/mkstage"; mkdir -p "$stage/pb_data"; : > "$stage/pb_data/data.db"
echo '{"forum_id":"x"}' > "$stage/manifest.json"
tar -czf "$R/project/backups/$NAME" -C "$stage" .; rm -rf "$stage"
code="$(run_helper "$R")"
check "empty-db: exit non-zero" test "$code" != "0"
check "empty-db: original pb_data kept" test "$(db_content "$R")" = "live-db"
check "empty-db: service never stopped" test ! -s "$R/systemctl.log"
check "empty-db: status failed" test "$(status_state "$R")" = "failed"
check "empty-db: task removed (no path-unit loop)" test ! -e "$R/project/backups/.restore-task.json"
rm -rf "$R"

# 3. Symlink entry: rejected pre-stop.
R="$(mktemp -d)"; make_env "$R"
stage="$R/mkstage"; mkdir -p "$stage/pb_data"
echo "restored-db" > "$stage/pb_data/data.db"
ln -s /etc/passwd "$stage/pb_data/evil"
echo '{"forum_id":"x"}' > "$stage/manifest.json"
tar -czf "$R/project/backups/$NAME" -C "$stage" .; rm -rf "$stage"
queue_task "$R" "$NAME"
code="$(run_helper "$R")"
check "symlink: exit non-zero" test "$code" != "0"
check "symlink: original pb_data kept" test "$(db_content "$R")" = "live-db"
check "symlink: service never stopped" test ! -s "$R/systemctl.log"
rm -rf "$R"

# 4. Traversal entry outside pb_data/: rejected pre-stop.
R="$(mktemp -d)"; make_env "$R"
python3 - "$R/project/backups/$NAME" <<'PYEOF'
import io, sys, tarfile
with tarfile.open(sys.argv[1], "w:gz") as tar:
    for name, data in [("pb_data/data.db", b"restored-db"),
                       ("manifest.json", b'{"forum_id":"x"}'),
                       ("../evil.txt", b"pwned")]:
        info = tarfile.TarInfo(name)
        info.size = len(data)
        tar.addfile(info, io.BytesIO(data))
PYEOF
queue_task "$R" "$NAME"
code="$(run_helper "$R")"
check "traversal: exit non-zero" test "$code" != "0"
check "traversal: nothing written outside" test ! -e "$R/project/evil.txt"
check "traversal: original pb_data kept" test "$(db_content "$R")" = "live-db"
rm -rf "$R"

# 5. Health-check failure after swap: rollback restores the original,
#    exits non-zero, status failed, insurance kept for forensics? No:
#    rollback succeeded from the renamed tree, so the forum is back;
#    the insurance archive is retained only when rollback fails.
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" "bad-db"; queue_task "$R" "$NAME"
code="$(run_helper "$R")"
check "health-fail: exit non-zero" test "$code" != "0"
check "health-fail: rolled back to live-db" test "$(db_content "$R")" = "live-db"
check "health-fail: status failed" test "$(status_state "$R")" = "failed"
check "health-fail: task removed" test ! -e "$R/project/backups/.restore-task.json"
check "health-fail: service restarted" grep -q "systemctl start" "$R/systemctl.log"
rm -rf "$R"

# 6. systemctl stop failure: terminal, non-zero, data untouched,
#    status written (not left "running").
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" "restored-db"; queue_task "$R" "$NAME"
code="$(FAIL_SYSTEMCTL=stop run_helper "$R")"
check "stop-fail: exit non-zero" test "$code" != "0"
check "stop-fail: original pb_data kept" test "$(db_content "$R")" = "live-db"
check "stop-fail: status failed (not running)" test "$(status_state "$R")" = "failed"
rm -rf "$R"

# 7. Legacy layout (backend/pb_data/, no manifest): restores.
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" "legacy-db" legacy; queue_task "$R" "$NAME"
code="$(run_helper "$R")"
check "legacy: exit 0" test "$code" = "0"
check "legacy: pb_data replaced" test "$(db_content "$R")" = "legacy-db"
rm -rf "$R"

# 8. No task queued: clean no-op (stale path-unit event).
R="$(mktemp -d)"; make_env "$R"
code="$(run_helper "$R")"
check "no-task: exit 0" test "$code" = "0"
check "no-task: data untouched" test "$(db_content "$R")" = "live-db"
rm -rf "$R"

# 9. Task pointing outside the catalog: refused pre-stop.
R="$(mktemp -d)"; make_env "$R"; make_backup "$R" "$NAME" "restored-db"
cat > "$R/project/backups/.restore-task.json" <<EOF
{"name": "$NAME", "path": "/etc/$NAME", "requested_by": "root1"}
EOF
code="$(run_helper "$R")"
check "outside-path: exit non-zero" test "$code" != "0"
check "outside-path: service never stopped" test ! -s "$R/systemctl.log"
rm -rf "$R"

echo
if [ "$FAILURES" = "0" ]; then
  echo "ALL RESTORE HELPER TESTS PASSED"
  exit 0
fi
echo "$FAILURES FAILURE(S)"
exit 1
