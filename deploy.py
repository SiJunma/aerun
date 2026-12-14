#!/usr/bin/env python3
"""Aerun VPS deploy CLI (feature/pocketbase-migration). See deploy.py --help."""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request

HOST = "202.148.54.64"
DEPLOY_USER = "deploy"
ROOT_USER = "root"
KEY = r"C:\Users\alina\.ssh\aerun_deploy"
BRANCH = "main"
PROD_URL = "https://aerun-world.com"
HEALTH_PATH = "/api/aerun/health"
CHUNK = 256 << 10

ROOT = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(ROOT, ".deploy")
BACKUP_DIR = os.path.join(WORK, "backups")
BACKUP_GLOB = "pb_data-backup-*.tgz"
# Remote backup catalog (PLAN_Admin_Backups.md phase 0): backups live in
# their own directory instead of the project root, so they can be counted,
# pruned and eventually moved to a separate volume without touching deploy
# artifacts. Archives created before this move are migrated on first use.
REMOTE_PROJECT = "/home/deploy/project"
REMOTE_BACKUP_DIR = "~/project/backups"
REMOTE_BACKUP_DIR_ABS = REMOTE_PROJECT + "/backups"
REMOTE_PB_DATA_ABS = REMOTE_PROJECT + "/backend/pb_data"
DEFAULT_BACKUP_RETENTION = 7
FRONT_LOCAL = os.path.join(WORK, "dist.tgz")
BACK_LOCAL = os.path.join(WORK, "aerun-linux.tar.gz")
BACK_BIN = os.path.join(WORK, "aerun-linux")
FRONT_REMOTE = "/tmp/aerun-dist.tgz"
BACK_REMOTE = "/tmp/aerun-linux.tar.gz"
REMOTE_DIST = "~/project/dist"
REMOTE_BACKEND = "~/project/backend"
REMOTE_BIN = "~/project/backend/aerun"


class Fail(Exception):
    pass


def log(msg):
    print(msg, flush=True)


def run(cmd, cwd=None, env=None, capture=False):
    display = cmd if isinstance(cmd, str) else " ".join(cmd)
    log("$ " + display)
    proc = subprocess.run(
        cmd, cwd=cwd or ROOT, env=env, shell=isinstance(cmd, str),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    out = proc.stdout or ""
    if proc.returncode != 0:
        tail = "\n".join(out.splitlines()[-25:])
        raise Fail("command failed (%d): %s\n%s" % (proc.returncode, display, tail))
    if capture:
        return out
    for line in out.splitlines()[-5:]:
        if line.strip():
            log("  " + line)
    return out


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def sha256_dir_bytes(base):
    """SHA-256 of a directory's CONTENTS (PLAN_Admin_Backups.md phase 0).

    The archive's own sha256 cannot live inside the archive, so the manifest
    carries the hash of what it protects instead: every file under `base`,
    ordered by relative path, hashed as ``<relpath> NUL <bytes> NUL``. The
    Go backend verifies uploads with exactly this construction and reports
    the .tgz size from the filesystem, never from the manifest."""
    h = hashlib.sha256()
    for dirpath, dirs, files in os.walk(base):
        dirs.sort()
        for name in sorted(files):
            path = os.path.join(dirpath, name)
            rel = os.path.relpath(path, base).replace(os.sep, "/")
            h.update(rel.encode("utf-8"))
            h.update(b"\0")
            with open(path, "rb") as f:
                for block in iter(lambda: f.read(1 << 20), b""):
                    h.update(block)
            h.update(b"\0")
    return h.hexdigest()


def dir_size_bytes(base):
    total = 0
    for dirpath, _dirs, files in os.walk(base):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(dirpath, name))
            except OSError:
                pass
    return total


def _pocketbase_version():
    """PocketBase version from backend/go.mod (no network, no build)."""
    gomod = os.path.join(ROOT, "backend", "go.mod")
    try:
        with open(gomod, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line.startswith("github.com/pocketbase/pocketbase "):
                    return line.split()[-1].lstrip("v")
    except OSError:
        pass
    return ""


def _app_commit():
    try:
        out = run(["git", "rev-parse", "HEAD"], capture=True)
        commit = out.strip().splitlines()[0].strip()
        return commit[:7] if commit else ""
    except Exception:
        return ""


def ensure_remote_backup_dir() -> None:
    """Create ~/project/backups and move pre-phase-0 archives into it."""
    ssh(
        "mkdir -p %s && chmod 700 %s && "
        "for f in ~/project/%s; do "
        "[ -e \"$f\" ] && mv -n \"$f\" %s/ ; "
        "done; true" % (REMOTE_BACKUP_DIR_ABS, REMOTE_BACKUP_DIR_ABS, BACKUP_GLOB, REMOTE_BACKUP_DIR_ABS)
    )


def remote_latest_backup_name():
    """Newest backup file name in the remote catalog (by mtime), or None."""
    out = ssh("ls -1t %s/%s 2>/dev/null | head -n 1" % (REMOTE_BACKUP_DIR, BACKUP_GLOB))
    name = out.strip().splitlines()[0].strip() if out.strip() else ""
    return name or None


def remote_backup_retention():
    """backup_retention_count from the forum config (phase 1), else default.

    deploy.py reads the live data.db with the system sqlite3 CLI when it is
    available; a missing column/row (pre-phase-1 database) or a missing CLI
    falls back to DEFAULT_BACKUP_RETENTION. The manual console backup and
    the admin-panel backup therefore obey one retention rule
    (PLAN_Admin_Backups.md phase 0 step 3)."""
    db = REMOTE_PB_DATA_ABS + "/data.db"
    code, out, _err = ssh_exec(
        "sqlite3 %s \"SELECT backup_retention_count FROM forum_settings "
        "WHERE id='forumsettings01' LIMIT 1;\" 2>/dev/null; true" % db
    )
    if code == 0:
        try:
            value = int(out.strip().splitlines()[0].strip())
            if value >= 1:
                return value
        except (ValueError, IndexError):
            pass
    return DEFAULT_BACKUP_RETENTION


def prune_remote_backups(keep: int) -> None:
    """Delete all but the newest `keep` backups in the remote catalog."""
    ensure_remote_backup_dir()
    out = ssh("ls -1t %s/%s 2>/dev/null" % (REMOTE_BACKUP_DIR, BACKUP_GLOB))
    names = [n.strip() for n in out.splitlines() if n.strip()]
    if keep < 1:
        keep = 1
    for name in names[keep:]:
        log(f"  prune old backup: {name}")
        ssh("rm -f %s/%s" % (REMOTE_BACKUP_DIR_ABS, name))


def build_backup_manifest(stamp, data_dir_abs, created_by="manual"):
    """Manifest dict for a new archive (PLAN_Admin_Backups.md phase 0 step 4).

    forum_id is the forum_settings.instance_id stable identifier (added by
    the phase-1 migration; empty on a pre-phase-1 database, which the
    backend then treats as 'no manifest identity', not as a foreign forum).
    migration_head/migration_count come from the live _migrations table.
    sha256 is the content hash (see sha256_dir_bytes); the .tgz size is
    NEVER trusted from the manifest -- reads take it from the filesystem."""
    manifest = {
        "forum_id": "",
        "forum_name": "",
        "domain": "",
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "created_by": created_by,
        "size_bytes": 0,
        "sha256": "",
        "migration_head": 0,
        "migration_count": 0,
        "app_commit": _app_commit(),
        "pocketbase_version": _pocketbase_version(),
        "pb_data_size_bytes": dir_size_bytes(data_dir_abs),
    }
    db = data_dir_abs + "/data.db"
    code, out, _err = ssh_exec(
        "sqlite3 %s \"SELECT "
        "COALESCE((SELECT CAST(substr(file,1,10) AS INTEGER) FROM _migrations "
        "ORDER BY file DESC LIMIT 1),0) || '|' || "
        "(SELECT COUNT(*) FROM _migrations) || '|' || "
        "COALESCE((SELECT instance_id FROM forum_settings "
        "WHERE id='forumsettings01' LIMIT 1),'') || '|' || "
        "COALESCE((SELECT forum_name FROM forum_settings "
        "WHERE id='forumsettings01' LIMIT 1),'');\" 2>/dev/null; true" % db
    )
    if code == 0 and out.strip():
        parts = out.strip().splitlines()[0].split("|")
        if len(parts) >= 2:
            try:
                manifest["migration_head"] = int(parts[0].strip() or 0)
                manifest["migration_count"] = int(parts[1].strip() or 0)
            except ValueError:
                pass
        if len(parts) >= 3:
            manifest["forum_id"] = parts[2].strip()
        if len(parts) >= 4:
            manifest["forum_name"] = parts[3].strip()
    manifest["sha256"] = sha256_dir_bytes(data_dir_abs)
    return manifest


# Remote backup builder (PLAN_Admin_Backups.md phase 0 step 4), shipped to
# the VPS as base64 so the snapshot, the manifest and the archive are all
# produced next to the data. It stages a copy of pb_data, replaces data.db
# with a consistent SQLite backup-API snapshot (the old plain tar of a live
# WAL database could tear), writes manifest.json at the archive root next
# to pb_data/, builds the .tgz with normalized mtimes, fixed-points
# size_bytes, and verifies the result before anything is kept. The Go
# backend (phase 1) implements the identical manifest contract.
REMOTE_BACKUP_HELPER = r"""
import hashlib, json, os, shutil, sqlite3, sys, tarfile, time
root, stamp, dest, domain, pbver, commit, created_by = sys.argv[1:8]
data = os.path.join(root, "backend/pb_data")
catalog = os.path.join(root, "backups")
os.makedirs(catalog, mode=0o700, exist_ok=True)
try:
    os.chmod(catalog, 0o700)
except OSError:
    pass
stage = os.path.join(catalog, ".staging-" + stamp)
if os.path.exists(stage):
    shutil.rmtree(stage)
os.makedirs(stage)

def content_hash(base):
    h = hashlib.sha256()
    for dp, dns, fns in os.walk(base):
        dns.sort()
        for fn in sorted(fns):
            p = os.path.join(dp, fn)
            rel = os.path.relpath(p, base).replace(os.sep, "/")
            h.update(rel.encode("utf-8"))
            h.update(b"\0")
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            h.update(b"\0")
    return h.hexdigest()

def dir_size(base):
    total = 0
    for dp, _d, fns in os.walk(base):
        for fn in fns:
            try:
                total += os.path.getsize(os.path.join(dp, fn))
            except OSError:
                pass
    return total

try:
    shutil.copytree(
        data,
        os.path.join(stage, "pb_data"),
        # geoip/ is a re-downloadable lookup database, not forum data.
        ignore=shutil.ignore_patterns("data.db", "data.db-wal", "data.db-shm", "geoip"),
    )
    src = sqlite3.connect(
        "file:%s?mode=ro" % os.path.join(data, "data.db"), uri=True
    )
    dst = sqlite3.connect(os.path.join(stage, "pb_data", "data.db"))
    src.backup(dst)
    dst.close()
    head = count = 0
    fid = ""
    fname = ""
    try:
        cur = src.cursor()
        cur.execute("SELECT file FROM _migrations ORDER BY file DESC LIMIT 1")
        row = cur.fetchone()
        if row:
            head = int(str(row[0])[:10])
        cur.execute("SELECT COUNT(*) FROM _migrations")
        count = int(cur.fetchone()[0])
    except Exception:
        pass
    try:
        cur = src.cursor()
        cur.execute(
            "SELECT instance_id, forum_name FROM forum_settings "
            "WHERE id='forumsettings01' LIMIT 1"
        )
        row = cur.fetchone()
        if row:
            fid = row[0] or ""
            fname = row[1] or ""
    except Exception:
        pass
    src.close()
    staged = os.path.join(stage, "pb_data")
    manifest = {
        "forum_id": fid,
        "forum_name": fname,
        "domain": domain,
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "created_by": created_by,
        "size_bytes": 0,
        "sha256": content_hash(staged),
        "migration_head": head,
        "migration_count": count,
        "app_commit": commit,
        "pocketbase_version": pbver,
        "pb_data_size_bytes": dir_size(staged),
    }

    def build(m):
        mpath = os.path.join(stage, "manifest.json")
        with open(mpath, "w", encoding="utf-8") as f:
            text = json.dumps(m, indent=2, sort_keys=True)
            # Fixed 4096-byte manifest (parity with the Go writer):
            # size_bytes digit changes must not change manifest
            # length, or the fixed-point loop can oscillate at a
            # digit/block boundary. Longer manifests pad to the next
            # 4096 multiple. Trailing spaces are legal JSON whitespace.
            target = 4096
            while len(text) >= target:
                target += 4096
            text += " " * (target - 1 - len(text))
            f.write(text + "\n")
        tmp = dest + ".tmp"
        entries = []
        for dp, dns, fns in os.walk(stage):
            dns.sort()
            for fn in sorted(fns):
                entries.append(os.path.join(dp, fn))
        entries.sort(
            key=lambda p: os.path.relpath(p, stage).replace(os.sep, "/")
        )
        with tarfile.open(tmp, "w:gz") as tar:
            for p in entries:
                arc = os.path.relpath(p, stage).replace(os.sep, "/")
                ti = tar.gettarinfo(p, arc)
                ti.mtime = 0
                with open(p, "rb") as fh:
                    tar.addfile(ti, fh)
        return tmp

    # Fixed-point size_bytes, best-effort (parity with the Go writer):
    # even at a fixed manifest length the compressed size can jitter
    # by a few bytes with the digit bytes themselves, so an exact
    # fixed point is not always reachable and creation must never
    # fail on that. Keep the best pass (smallest |claim - actual|,
    # rebuilt once if it was not the last); the backend verify
    # accepts a claim within 64 bytes and always reads the real size
    # from the filesystem.
    best_delta = None
    best_claim = last_claim = last_delta = None
    tmp = size = None
    for _ in range(8):
        tmp = build(manifest)
        size = os.path.getsize(tmp)
        last_claim = manifest["size_bytes"]
        last_delta = abs(last_claim - size)
        if last_delta == 0:
            break
        if best_delta is None or last_delta < best_delta:
            best_delta, best_claim = last_delta, last_claim
        manifest["size_bytes"] = size
    else:
        if last_delta != best_delta:
            manifest["size_bytes"] = best_claim
            tmp = build(manifest)
            size = os.path.getsize(tmp)
        else:
            manifest["size_bytes"] = last_claim
    with tarfile.open(tmp, "r:gz") as tar:
        names = tar.getnames()
        assert "manifest.json" in names, "manifest.json missing from archive"
        assert "pb_data/data.db" in names, "pb_data/data.db missing"
        got = json.load(tar.extractfile("manifest.json"))
        assert got["sha256"] == manifest["sha256"], "manifest sha256 mismatch"
        assert abs(got["size_bytes"] - size) <= 64, "manifest size_bytes mismatch"
        assert tar.getmember("pb_data/data.db").size > 0, "data.db empty"
    os.replace(tmp, dest)
    os.chmod(dest, 0o600)
    print("BACKUP_SIZE", size)
    print("BACKUP_SHA256_CONTENT", manifest["sha256"])
finally:
    shutil.rmtree(stage, ignore_errors=True)
"""


def _python3_base64(script: str) -> str:
    import base64

    return base64.b64encode(script.encode("utf-8")).decode("ascii")


def _remote_python3_or_fail() -> None:
    code, _out, _err = ssh_exec("python3 --version 2>/dev/null; true")
    if code != 0:
        raise Fail("python3 is required on the VPS for db backup (phase 0 helper)")


def remote_backup_retention_via_python():
    """Retention from forum_settings via python3 sqlite3 (single dependency).

    Returns DEFAULT_BACKUP_RETENTION when the column/row is absent
    (pre-phase-1 database) or python3 is missing -- the manual console
    backup then still prunes to the plan's default instead of never."""
    script = (
        "import sqlite3,sys\n"
        "p=sys.argv[1]\n"
        "try:\n"
        "    c=sqlite3.connect('file:%s?mode=ro' % p, uri=True)\n"
        "    r=c.execute(\"SELECT backup_retention_count FROM forum_settings "
        "WHERE id='forumsettings01' LIMIT 1\").fetchone()\n"
        "    print(int(r[0]) if r and r[0] else 0)\n"
        "except Exception:\n"
        "    print(0)\n"
    )
    db = REMOTE_PB_DATA_ABS + "/data.db"
    code, out, _err = ssh_exec(
        "printf %s %s | base64 -d | python3 - %s 2>/dev/null; true"
        % (_python3_base64(script), db)
    )
    if code == 0:
        try:
            value = int(out.strip().splitlines()[0].strip())
            if value >= 1:
                return value
        except (ValueError, IndexError):
            pass
    return DEFAULT_BACKUP_RETENTION


def run_remote_backup_builder(stamp, dest_abs):
    _remote_python3_or_fail()
    from urllib.parse import urlparse

    domain = urlparse(PROD_URL).hostname or ""
    b64 = _python3_base64(REMOTE_BACKUP_HELPER)
    cmd = (
        "printf %s " + b64 + " | base64 -d | python3 - "
        + REMOTE_PROJECT + " " + stamp + " " + dest_abs + " " + domain + " "
        + (_pocketbase_version() or "unknown") + " "
        + (_app_commit() or "unknown") + " manual"
    )
    out = ssh(cmd, timeout=1800)
    log(out.strip()[-500:] if out.strip() else "  (builder produced no output)")


# Remote restore helper for `db restore`, shipped to the VPS as base64
# (same pattern as REMOTE_BACKUP_HELPER). Modes:
#   stage    <project> <archive> <stamp>  validate + extract to staging
#   swap     <project> <stage>   <stamp>  old pb_data aside, staged in
#   rollback <project> -         <stamp>  remove swapped, old back
#   cleanup  <project> -         <stamp>  drop the renamed-aside old tree
# Validation happens in `stage`, BEFORE deploy.py stops the service:
# both archive layouts are accepted (new: manifest.json + pb_data/;
# legacy: backend/pb_data/), absolute/traversing/link/device entries
# and entries outside those roots are refused, data.db must be
# non-empty, and a manifest content hash, when present, must match the
# staged tree. Extraction is manual (regular files only, 0600/0700) --
# archive owner/permission bits are never honoured.
REMOTE_RESTORE_HELPER = r"""
import hashlib, json, os, re, shutil, sys, tarfile
mode, root, arg, stamp = sys.argv[1:5]
if not re.fullmatch(r"[0-9]{8}-[0-9]{6}-[0-9]+", stamp):
    sys.exit("bad stamp")
backend = os.path.join(root, "backend")
pb_data = os.path.join(backend, "pb_data")
old_data = os.path.join(backend, ".pb_data-pre-restore-" + stamp)
catalog = os.path.join(root, "backups")

def content_hash(base):
    h = hashlib.sha256()
    for dp, dns, fns in os.walk(base):
        dns.sort()
        for fn in sorted(fns):
            p = os.path.join(dp, fn)
            rel = os.path.relpath(p, base).replace(os.sep, "/")
            h.update(rel.encode("utf-8")); h.update(b"\0")
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            h.update(b"\0")
    return h.hexdigest()

if mode == "stage":
    archive = arg
    stage = os.path.join(catalog, ".restore-stage-" + stamp)
    if os.path.exists(stage):
        shutil.rmtree(stage)
    os.makedirs(stage, mode=0o700)
    try:
        fmt = None
        manifest = None
        db_size = 0
        with tarfile.open(archive, "r:gz") as tar:
            members = tar.getmembers()
            plan = []
            for m in members:
                name = m.name
                while name.startswith("./"):
                    name = name[2:]
                if not name or name == ".":
                    continue
                if name.startswith("/") or ".." in name.split("/"):
                    sys.exit("unsafe entry name: %r" % m.name)
                if m.issym() or m.islnk() or m.isdev() or m.isfifo():
                    sys.exit("link/device entry refused: %r" % m.name)
                if not (m.isfile() or m.isdir()):
                    sys.exit("unsupported entry type: %r" % m.name)
                if name == "manifest.json":
                    if m.size <= 0 or m.size > (1 << 20):
                        sys.exit("manifest.json has an impossible size")
                    manifest = m
                    plan.append((m, name))
                elif name == "pb_data" or name.startswith("pb_data/"):
                    fmt = fmt or "new"
                    if name == "pb_data/data.db":
                        db_size = m.size
                    plan.append((m, name))
                elif name in ("backend", "backend/pb_data") or name.startswith("backend/pb_data/"):
                    fmt = fmt or "legacy"
                    if name == "backend/pb_data/data.db":
                        db_size = m.size
                    plan.append((m, name[len("backend/"):] if name.startswith("backend/") else name))
                else:
                    sys.exit("entry outside pb_data/ + manifest.json: %r" % m.name)
            if db_size <= 0:
                sys.exit("pb_data/data.db is missing or empty")
            for m, rel in plan:
                if not rel or rel == "backend":
                    continue
                target = os.path.join(stage, rel)
                if os.path.commonpath([stage, target]) != stage:
                    sys.exit("entry escapes staging: %r" % m.name)
                if m.isdir():
                    os.makedirs(target, mode=0o700, exist_ok=True)
                    continue
                os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
                src = tar.extractfile(m)
                if src is None:
                    sys.exit("cannot read entry: %r" % m.name)
                with open(target, "wb") as out:
                    shutil.copyfileobj(src, out, 1 << 20)
                os.chmod(target, 0o600)
        staged_db = os.path.join(stage, "pb_data", "data.db")
        if not os.path.isfile(staged_db) or os.path.getsize(staged_db) == 0:
            sys.exit("staged data.db missing or empty")
        if manifest is not None:
            with open(os.path.join(stage, "manifest.json"), encoding="utf-8") as f:
                man = json.load(f)
            want = str(man.get("sha256") or "").strip().lower()
            if want:
                got = content_hash(os.path.join(stage, "pb_data"))
                if got != want:
                    sys.exit("manifest content hash mismatch (archive corrupt or tampered)")
        print("FORMAT", fmt or "new")
        print("STAGE", stage)
    except SystemExit:
        shutil.rmtree(stage, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(stage, ignore_errors=True)
        sys.exit("archive validation failed: %s" % exc)
elif mode == "swap":
    stage = arg
    if os.path.commonpath([catalog, stage]) != catalog or not os.path.basename(stage).startswith(".restore-stage-"):
        sys.exit("stage path outside the backup catalog")
    staged = os.path.join(stage, "pb_data")
    if not os.path.isfile(os.path.join(staged, "data.db")):
        sys.exit("staged pb_data/data.db missing; refusing to swap")
    moved_old = False
    try:
        if os.path.isdir(pb_data):
            if os.path.exists(old_data):
                sys.exit("pre-restore tree already exists: %s" % old_data)
            os.rename(pb_data, old_data)
            moved_old = True
        os.rename(staged, pb_data)
    except Exception as exc:
        if moved_old and not os.path.isdir(pb_data) and os.path.isdir(old_data):
            os.rename(old_data, pb_data)
        sys.exit("swap failed (original restored): %s" % exc)
    shutil.rmtree(stage, ignore_errors=True)
    print("OLD", old_data if moved_old else "none")
elif mode == "rollback":
    if os.path.isdir(old_data):
        shutil.rmtree(pb_data, ignore_errors=True)
        os.rename(old_data, pb_data)
        print("ROLLED_BACK", pb_data)
    else:
        print("NO_OLD_TREE")
elif mode == "cleanup":
    if os.path.isdir(old_data):
        shutil.rmtree(old_data)
    print("CLEANED")
else:
    sys.exit("unknown mode: %s" % mode)
"""


def run_remote_restore_helper(mode, arg, stamp, timeout=1800):
    """Run REMOTE_RESTORE_HELPER on the VPS as the deploy user.

    Returns stdout; raises Fail with the helper's message on error.
    File operations run as deploy (the service user), so the restored
    tree is correctly owned without a root chown."""
    _remote_python3_or_fail()
    b64 = _python3_base64(REMOTE_RESTORE_HELPER)
    cmd = ("printf %s " + b64 + " | base64 -d | python3 - "
           + mode + " " + REMOTE_PROJECT + " " + arg + " " + stamp)
    code, out, err = ssh_exec(cmd, timeout=timeout)
    if code != 0:
        detail = (out + "\n" + err).strip()
        raise Fail("restore helper (%s) failed: %s" % (mode, detail[-500:]))
    return out


def _remote_abs(path):
    """Expand a ~/ remote path to absolute for the restore helper."""
    if path.startswith("~/"):
        return "/home/" + DEPLOY_USER + path[1:]
    return path


def remote_backup_path(name):
    """Resolve a backup name/path to the VPS path to download or restore.

    Explicit absolute or ~/ paths are honored as given (old locations keep
    working). A bare file name is looked up in the new catalog first, then
    in the project root (phase-0 migration window)."""
    if name.startswith(("/", "~/")):
        return name
    bare = name.lstrip("~/")
    code, _out, _err = ssh_exec("test -f %s/%s && echo yes; true" % (REMOTE_BACKUP_DIR_ABS, bare))
    if code == 0 and "yes" in _out:
        return REMOTE_BACKUP_DIR_ABS + "/" + bare
    code, _out, _err = ssh_exec("test -f ~/project/%s && echo yes; true" % bare)
    if code == 0 and "yes" in _out:
        return "~/project/" + bare
    return REMOTE_BACKUP_DIR_ABS + "/" + bare


def _key():
    import paramiko

    return paramiko.Ed25519Key.from_private_key_file(KEY)


def ssh_exec(cmd: str, *, user: str = DEPLOY_USER, timeout: int = 300):
    import paramiko

    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(HOST, port=22, username=user, pkey=_key(),
                   look_for_keys=False, allow_agent=False, timeout=30)
    try:
        _, stdout, stderr = client.exec_command(cmd, timeout=timeout)
        out = stdout.read().decode("utf-8", errors="replace")
        err = stderr.read().decode("utf-8", errors="replace")
        code = stdout.channel.recv_exit_status()
        return code, out, err
    finally:
        client.close()


def ssh(cmd: str, *, user: str = DEPLOY_USER, timeout: int = 300) -> str:
    log(f"[{user}@vps]$ {cmd}")
    code, out, err = ssh_exec(cmd, user=user, timeout=timeout)
    if out.strip():
        for line in out.rstrip().splitlines()[-20:]:
            log(f"  | {line}")
    if code != 0:
        raise Fail(f"remote command failed ({code}): {cmd}\n{out}\n{err}")
    if err.strip():
        log(f"  ! stderr: {err.strip()[:500]}")
    return out


def sftp_download(remote: str, local: str) -> None:
    """SFTP download with progress + sha256 verification (mirror of sftp_put)."""
    import paramiko

    os.makedirs(os.path.dirname(local), exist_ok=True)
    transport = paramiko.Transport((HOST, 22))
    transport.set_keepalive(15)
    transport.connect(username=DEPLOY_USER, pkey=_key())
    sftp = paramiko.SFTPClient.from_transport(transport)
    try:
        size = sftp.stat(remote).st_size
        log(f"download {remote} -> {local} ({size} bytes)")
        last = [0]

        def _cb(transferred, total):
            if transferred - last[0] >= 8 << 20 or transferred == total:
                last[0] = transferred
                log(f"  ... {transferred}/{total} ({transferred * 100 // total if total else 100}%)")

        sftp.get(remote, local, callback=_cb)
    finally:
        sftp.close()
        transport.close()
    if os.path.getsize(local) != size:
        raise Fail(f"size mismatch for {remote}: expected {size}, got {os.path.getsize(local)}")
    digest = sha256_file(local)
    log(f"  local sha256: {digest}")
    out = ssh(f"sha256sum {remote}")
    if digest not in out:
        raise Fail(f"sha256 mismatch for {remote}:\nlocal  {digest}\nremote {out}")
    log(f"  sha256 OK: {digest[:16]}...")


def latest_backup():
    """Newest pb_data-backup-*.tgz on the VPS (by mtime), or None.

    Phase 0 moved the catalog to ~/project/backups/; the pre-move location
    in the project root is still consulted so a download right after the
    upgrade keeps working before ensure_remote_backup_dir has run."""
    ensure_remote_backup_dir()
    name = remote_latest_backup_name()
    if name:
        return name
    out = ssh("ls -1t ~/project/%s 2>/dev/null | head -n 1" % BACKUP_GLOB)
    name = out.strip().splitlines()[0].strip() if out.strip() else ""
    return name or None


def cmd_backup_download(args) -> None:
    name = args.file
    if not name:
        log("== no --file given, picking newest backup on VPS ==")
        name = latest_backup()
        if not name:
            raise Fail("no %s found on VPS - run: python deploy.py db backup" % BACKUP_GLOB)
        log(f"  newest: {name}")
    remote = remote_backup_path(name)
    if args.out:
        local = args.out
    else:
        local = os.path.join(BACKUP_DIR, os.path.basename(remote.rstrip("/")))
    if os.path.exists(local) and not args.overwrite:
        raise Fail(f"{local} already exists (use --overwrite or --out <path>)")
    sftp_download(remote, local)
    log(f"DOWNLOAD OK: {local}")
    log("  restore locally: extract over backend/pb_data (stop local backend first)")


def sftp_put(local: str, remote: str) -> None:
    """Chunked SFTP upload with resume + sha256 verification."""
    import paramiko

    size = os.path.getsize(local)
    digest = sha256_file(local)
    total = (size + CHUNK - 1) // CHUNK
    log(f"upload {local} -> {remote} ({size} bytes, {total} chunks)")

    code, out, _ = ssh_exec(f"ls {remote}.q* 2>/dev/null; true")
    have: dict = {}
    for token in out.split():
        token = token.strip()
        if token.startswith(remote + ".q"):
            c2, o2, _ = ssh_exec(f"stat -c %s {token}")
            try:
                if c2 == 0:
                    have[token] = int(o2.strip().split()[0])
            except (ValueError, IndexError):
                pass
    if have:
        log(f"  resume: {len(have)}/{total} chunks already on server")
    else:
        ssh(f"rm -f {remote}.c* {remote}.part; true")

    transport = paramiko.Transport((HOST, 22))
    transport.set_keepalive(15)
    transport.connect(username=DEPLOY_USER, pkey=_key())
    sftp = paramiko.SFTPClient.from_transport(transport)
    try:
        with open(local, "rb") as f:
            for i in range(total):
                data = f.read(CHUNK)
                rpart = f"{remote}.q{i:04d}"
                if have.get(rpart) == len(data):
                    continue
                tmp = local + f".r{i:04d}"
                with open(tmp, "wb") as pf:
                    pf.write(data)
                for attempt in range(12):
                    try:
                        sftp.put(tmp, rpart)
                        assert sftp.stat(rpart).st_size == len(data)
                        break
                    except Exception as exc:
                        log(f"  retry chunk {i + 1}/{total} attempt {attempt + 1}: {exc!r}")
                        time.sleep(3)
                else:
                    raise Fail(f"chunk {i + 1}/{total} failed after 12 attempts")
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                if (i + 1) % 20 == 0 or i + 1 == total:
                    log(f"  ... {i + 1}/{total}")
    finally:
        sftp.close()
        transport.close()

    parts = " ".join(f"{remote}.q{i:04d}" for i in range(total))
    out = ssh(f"cat {parts} > {remote} && sha256sum {remote} && rm -f {remote}.q* {remote}.c* {remote}.part")
    if digest not in out:
        raise Fail(f"sha256 mismatch for {remote}:\nlocal  {digest}\nremote {out}")
    log(f"  sha256 OK: {digest[:16]}...")


def wait_for_health(*, tries: int = 12, pause: float = 10.0) -> str:
    last = ""
    for i in range(1, tries + 1):
        code, out, _ = ssh_exec("curl -s -m 10 http://127.0.0.1:8090/api/aerun/health; echo")
        last = out.strip()
        if code == 0 and '"status":"ok"' in out.replace(" ", ""):
            log(f"  backend healthy on try {i}/{tries}")
            return out.strip()
        log(f"  health not ok yet ({i}/{tries}), waiting {pause:.0f}s...")
        time.sleep(pause)
    raise Fail(f"backend did not become healthy:\n{last}")


def public_get(path: str) -> str:
    """GET a public URL. Prefers system curl (fresh CA store) over urllib.

    Python 3.12's bundled CA store predates the 2026 Let's Encrypt root
    rollover (Root YE / ISRG Root X2), so verified urllib fails even though
    the chain is valid. System curl uses the Windows store and verifies fine.
    curl -k is the last resort: the body proves the deploy, not the chain.
    """
    import ssl

    url = PROD_URL + path
    curl = shutil.which("curl")
    if curl:
        proc = subprocess.run(
            [curl, "-s", "-m", "20", "-A", "aerun-deploy/1", url],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout
        log("  ! verified curl failed, retrying urllib...")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "aerun-deploy/1"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.read().decode("utf-8", errors="replace")
    except Exception as exc:
        log("  ! verified HTTPS failed (%r), retrying with curl -k..." % (exc,))
    if not curl:
        raise Fail("curl not found and verified HTTPS failed for %s" % url)
    proc = subprocess.run(
        [curl, "-sk", "-m", "20", "-A", "aerun-deploy/1", url],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    if proc.returncode != 0:
        raise Fail("public GET failed for %s:\n%s" % (url, proc.stdout))
    return proc.stdout


def public_health() -> str:
    body = public_get(HEALTH_PATH)
    log("  public %s -> %s" % (PROD_URL + HEALTH_PATH, body.strip()[:200]))
    if '"status"' not in body or '"ok"' not in body:
        raise Fail("public health not ok: %s" % body)
    return body


def public_front() -> None:
    body = public_get("/")
    log("  public %s/ -> %d bytes" % (PROD_URL, len(body)))
    if "Aerun" not in body and '<div id="root">' not in body:
        raise Fail("frontend does not look like the Aerun SPA")


def step_pull() -> None:
    log("== 1. git fetch (local, no hard reset) ==")
    run(["git", "fetch", "origin", "--prune"])
    run(["git", "checkout", BRANCH])
    head = run(["git", "rev-parse", "--short", "HEAD"], capture=True).strip()
    log("  local HEAD: " + head)


def step_build_frontend() -> None:
    log("== 2. build frontend ==")
    env = dict(os.environ)
    env["VITE_POCKETBASE_URL"] = PROD_URL
    run("npm run build", env=env)
    index = os.path.join(ROOT, "dist", "index.html")
    if not os.path.isfile(index):
        raise Fail("dist/index.html missing after build")
    os.makedirs(WORK, exist_ok=True)
    if os.path.exists(FRONT_LOCAL):
        os.remove(FRONT_LOCAL)
    with tarfile.open(FRONT_LOCAL, "w:gz") as tar:
        tar.add(os.path.join(ROOT, "dist"), arcname=".")
    log("  packed dist.tgz (%d bytes)" % os.path.getsize(FRONT_LOCAL))


def step_build_backend() -> None:
    log("== 3. cross-compile backend ==")
    env = dict(os.environ)
    env["GOOS"] = "linux"
    env["GOARCH"] = "amd64"
    env["CGO_ENABLED"] = "0"
    os.makedirs(WORK, exist_ok=True)
    if os.path.exists(BACK_BIN):
        os.remove(BACK_BIN)
    run(["go", "build", "-o", BACK_BIN, "./cmd/aerun"],
        cwd=os.path.join(ROOT, "backend"), env=env)
    with open(BACK_BIN, "rb") as f:
        magic = f.read(4)
    if magic != b"\x7fELF":
        raise Fail("built binary is NOT Linux ELF (magic=%r) - refusing to deploy" % (magic,))
    log("  ELF check OK")
    if os.path.exists(BACK_LOCAL):
        os.remove(BACK_LOCAL)
    with tarfile.open(BACK_LOCAL, "w:gz") as tar:
        tar.add(BACK_BIN, arcname="aerun-linux")
    log("  packed aerun-linux.tar.gz (%d bytes)" % os.path.getsize(BACK_LOCAL))


def step_unpack_frontend() -> None:
    log("== 5. unpack frontend on VPS ==")
    ssh("tar -xzf %s -C %s && ls %s/index.html && head -c 200 %s/index.html; echo"
        % (FRONT_REMOTE, REMOTE_DIST, REMOTE_DIST, REMOTE_DIST))


def step_swap_backend() -> None:
    log("== 6. swap backend binary on VPS ==")
    ssh("cd %s && rm -f aerun && tar -xzf %s && mv -f aerun-linux aerun && chmod +x aerun"
        " && head -c 4 aerun | od -A x -t x1z && sha256sum aerun"
        % (REMOTE_BACKEND, BACK_REMOTE))
    code, out, _ = ssh_exec("head -c 4 %s | od -A x -t x1z" % REMOTE_BIN)
    if "7f 45 4c 46" not in out:
        raise Fail("remote binary is NOT ELF after swap:\n" + out)
    log("  remote ELF check OK")


def step_sync_repo() -> None:
    log("== 7. sync VPS clone (fetch only, no hard reset) ==")
    out = ssh(f"cd ~/project && git fetch origin --prune && git rev-parse --short HEAD")
    lines = [l for l in out.strip().splitlines() if l.strip()]
    log("  VPS HEAD: " + (lines[-1] if lines else "?"))
    ssh("rm -f %s.q* %s.q* /tmp/*.part; true" % (FRONT_REMOTE, BACK_REMOTE))


def step_restart() -> None:
    log("== 8. restart aerun.service ==")
    ssh("systemctl restart aerun.service", user=ROOT_USER, timeout=600)
    time.sleep(6)
    out = ssh("systemctl is-active aerun.service", user=ROOT_USER)
    if "active" not in out:
        diag = ssh_exec("journalctl -u aerun.service --no-pager -n 30", user=ROOT_USER)[1]
        raise Fail("service not active after restart:\n" + diag)
    wait_for_health()


def step_verify() -> None:
    log("== 9. verify ==")
    wait_for_health(tries=6, pause=5.0)
    public_health()
    public_front()
    out = ssh("journalctl -u aerun.service --no-pager -n 8", user=ROOT_USER)
    if "backend healthy" not in out:
        log("  ! no 'backend healthy' line in recent journal (non-fatal)")
    log("DEPLOY OK")


def cmd_caddy(args) -> None:
    action = args.caddy_action
    # IaC drift that caused the QUIC/SSE reconnect storm: the repo Caddyfile
    # had been edited after the live /etc/caddy/Caddyfile was installed,
    # so the fix never reached the VPS. This pulls the repo file from
    # origin/main, validates it, and reloads — never a bare reload of a
    # stale file.
    def install_and_reload(extra_verify=False):
        # NOTE: root's HOME is /root, deploy's is /home/deploy. Using
        # ~/project under ROOT_USER fails; use the absolute path.
        # git under root trips "dubious ownership" on the deploy-owned
        # tree, so fetch/show happen as `deploy` and only the privileged
        # copy/validate/reload runs as root. safe.directory is set for
        # deploy already (see _ensure_git_safe).
        def _ensure_git_safe():
            code, _, _ = ssh_exec(
                "git config --global --add safe.directory /home/deploy/project",
                user=DEPLOY_USER, timeout=10)

        _ensure_git_safe()
        fetch = "cd /home/deploy/project && git fetch origin --prune && git show origin/main:backend/deploy/Caddyfile > backend/deploy/Caddyfile"
        code, out, err = ssh_exec(fetch, user=DEPLOY_USER, timeout=60)
        if code != 0:
            raise Fail("git fetch/show failed (%d): %s %s" % (code, out, err))
        cmd = (
            "cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-$(date +%Y%m%d) && "
            "cp /home/deploy/project/backend/deploy/Caddyfile /etc/caddy/Caddyfile && "
            "caddy validate --config /etc/caddy/Caddyfile && "
            "systemctl reload caddy"
        )
        if extra_verify:
            cmd += " && sleep 1 && curl -sI http://127.0.0.1/api/realtime | head -20 || true"
        ssh(cmd, user=ROOT_USER, timeout=60)

    if action == "install":
        log("== install Caddyfile (origin/main) + validate + reload ==")
        install_and_reload(extra_verify=True)
    elif action == "reload":
        log("== install Caddyfile (origin/main) + validate + reload ==")
        install_and_reload()
    elif action == "restart":
        log("== restart caddy ==")
        ssh("systemctl restart caddy", user=ROOT_USER, timeout=60)
        time.sleep(2)
    elif action == "status":
        log("== caddy status ==")
        ssh("systemctl is-active caddy && systemctl is-enabled caddy", user=ROOT_USER)
        ssh("systemctl status caddy --no-pager -n 8", user=ROOT_USER)
    log("CADDY %s OK" % action.upper())


def cmd_db(args) -> None:
    if args.db_action == "backup":
        ensure_remote_backup_dir()
        # Same-second collision must not overwrite the previous backup:
        # advance the stamp to the next free second (bounded).
        stamp = None
        base = time.time()
        for step in range(120):
            candidate = time.strftime("%Y%m%d-%H%M%S", time.localtime(base + step))
            dest_abs = REMOTE_BACKUP_DIR_ABS + "/pb_data-backup-%s.tgz" % candidate
            code, out, _err = ssh_exec("test -e %s && echo yes; true" % dest_abs)
            if "yes" not in out:
                stamp = candidate
                break
        if stamp is None:
            raise Fail("no free backup name within two minutes; retry shortly")
        dest = "~/project/pb_data-backup-%s.tgz" % stamp
        log("== db backup -> %s ==" % dest)
        run_remote_backup_builder(stamp, dest_abs)
        ssh("ls -la %s" % dest_abs)
        retention = remote_backup_retention_via_python()
        log(f"  retention: keeping newest {retention} backup(s)")
        prune_remote_backups(retention)
        log("BACKUP OK")
    elif args.db_action == "migrate":
        log("== db migrate (restart; Go migrations auto-apply on start) ==")
        step_restart()
        out = ssh("journalctl -u aerun.service --no-pager -n 40"
                  " | grep -i -E 'migrat|healthy|error' || true", user=ROOT_USER)
        log(out if out.strip() else "  (no migration lines in journal)")
        log("MIGRATE OK - verify data in the PocketBase admin UI")
    elif args.db_action == "restore":
        if not args.file:
            raise Fail("db restore needs --file <name.tgz>")
        if not args.yes and input(
                "Restore %s over live pb_data? Service will stop. [y/N] " % args.file
        ).lower() != "y":
            raise Fail("aborted")
        log("== db restore %s ==" % args.file)
        remote_path = _remote_abs(remote_backup_path(args.file))
        stamp = time.strftime("%Y%m%d-%H%M%S") + "-" + str(os.getpid())
        # 1. Validate + stage BEFORE stopping anything. Both layouts
        #    are handled (new manifest.json + pb_data/, legacy
        #    backend/pb_data/); a bad archive fails here with the
        #    service still running and pb_data untouched.
        ensure_remote_backup_dir()
        out = run_remote_restore_helper("stage", remote_path, stamp)
        stage = ""
        fmt = "new"
        for line in out.splitlines():
            if line.startswith("STAGE "):
                stage = line.split(None, 1)[1].strip()
            if line.startswith("FORMAT "):
                fmt = line.split(None, 1)[1].strip()
        if not stage:
            raise Fail("restore staging produced no stage path; service untouched")
        log("  archive validated (%s format), staged at %s" % (fmt, stage))
        # 2. Stop, swap (old tree renamed aside, never deleted yet),
        #    start, health-check. Any failure after the stop rolls
        #    back to the renamed-aside tree and restarts the service.
        stopped = False
        try:
            ssh("systemctl stop aerun.service", user=ROOT_USER, timeout=300)
            stopped = True
            out = run_remote_restore_helper("swap", stage, stamp)
            log("  swapped: " + out.strip().splitlines()[-1])
            ssh("systemctl start aerun.service", user=ROOT_USER, timeout=300)
            time.sleep(6)
            wait_for_health()
        except Exception as exc:
            log("  RESTORE FAILED after staging: %s" % exc)
            if stopped:
                log("  rolling back to the pre-restore pb_data ...")
                try:
                    ssh("systemctl stop aerun.service", user=ROOT_USER, timeout=300)
                    out = run_remote_restore_helper("rollback", "-", stamp)
                    log("  rollback: " + out.strip().splitlines()[-1])
                    ssh("systemctl start aerun.service", user=ROOT_USER, timeout=300)
                    time.sleep(6)
                    wait_for_health()
                    log("  rollback complete; forum is back on pre-restore data")
                except Exception as rb_exc:
                    raise Fail(
                        "restore failed (%s) AND rollback failed (%s); "
                        "the pre-restore tree is kept at "
                        "~/project/backend/.pb_data-pre-restore-%s -- "
                        "fix manually on the VPS" % (exc, rb_exc, stamp))
            raise Fail("restore failed, rolled back: %s" % exc)
        # 3. Health is green: only now drop the pre-restore tree.
        run_remote_restore_helper("cleanup", "-", stamp)
        log("RESTORE OK")
    else:
        raise Fail("unknown db action: %s" % (args.db_action,))


def cmd_restore_helper(args) -> None:
    """Install/inspect/run the systemd restore executor.

    The admin panel only queues a restore task; aerun-restore.path
    watches for it and aerun-restore.service runs
    scripts/restore-backup.sh as root. Units live in the repo at
    backend/deploy/aerun-restore.{path,service} (IaC); install copies
    them from the VPS clone, so sync the repo first."""
    action = args.rh_action
    if action == "install":
        # Upload the units + helper from this checkout: the VPS clone is
        # fetch-only by design (step_sync_repo never resets it), so it may
        # lag main and not carry these files yet.
        log("== install aerun-restore.path/.service (upload from this checkout) ==")
        here = os.path.dirname(os.path.abspath(__file__))
        ssh("mkdir -p ~/project/backend/deploy ~/project/scripts")
        sftp_put(os.path.join(here, "backend", "deploy", "aerun-restore.path"),
                 "/home/deploy/project/backend/deploy/aerun-restore.path")
        sftp_put(os.path.join(here, "backend", "deploy", "aerun-restore.service"),
                 "/home/deploy/project/backend/deploy/aerun-restore.service")
        sftp_put(os.path.join(here, "scripts", "restore-backup.sh"),
                 "/home/deploy/project/scripts/restore-backup.sh")
        ssh("chmod +x /home/deploy/project/scripts/restore-backup.sh")
        ssh(
            "cp /home/deploy/project/backend/deploy/aerun-restore.path "
            "/home/deploy/project/backend/deploy/aerun-restore.service "
            "/etc/systemd/system/ && systemctl daemon-reload "
            "&& systemctl enable --now aerun-restore.path",
            user=ROOT_USER, timeout=120)
        out = ssh("systemctl is-active aerun-restore.path", user=ROOT_USER)
        log("  aerun-restore.path: " + out.strip())
        log("RESTORE-HELPER INSTALL OK -- panel-queued restores now "
            "execute automatically; if a task was queued before "
            "install, run: python deploy.py restore-helper run")
    elif action == "status":
        code, out, err = ssh_exec(
            "systemctl status aerun-restore.path aerun-restore.service "
            "--no-pager -n 10; true", user=ROOT_USER)
        log(out.strip() or err.strip())
        code, out, err = ssh_exec(
            "ls -la ~/project/backups/.restore-task.json "
            "~/project/backups/.restore-status.json 2>/dev/null; true")
        log(out.strip() or "  (no restore task/status files)")
    elif action == "run":
        log("== run restore helper now (consumes a queued task) ==")
        code, out, err = ssh_exec(
            "systemctl start aerun-restore.service", user=ROOT_USER, timeout=3600)
        diag = ssh_exec(
            "journalctl -u aerun-restore.service --no-pager -n 30",
            user=ROOT_USER)[1]
        log(diag.strip()[-2000:])
        if code != 0:
            raise Fail("restore helper exited non-zero; see journal above "
                       "and ~/project/backups/.restore-status.json")
        log("RESTORE-HELPER RUN OK")


def cmd_decrypt(args) -> None:
    """Decrypt a cloud backup archive with a hidden passphrase prompt.

    Finds the newest *.aerbenc in .deploy/backups/, the project root
    or ~/Downloads (or takes --file), asks for the encryption
    passphrase without echo, and writes the plain .tgz next to the
    encrypted file. The passphrase travels via environment only.
    """
    import getpass
    import glob as glob_mod

    src = args.file
    if not src:
        candidates = []
        for folder in (BACKUP_DIR, ROOT, os.path.join(os.path.expanduser("~"), "Downloads")):
            candidates += glob_mod.glob(os.path.join(folder, "*.aerbenc"))
        if not candidates:
            raise Fail(
                "no *.aerbenc found in .deploy/backups/, the project root "
                "or ~/Downloads -- download one from the cloud storage "
                "first, or pass --file <path>")
        src = max(candidates, key=os.path.getmtime)
    if not os.path.isfile(src):
        raise Fail("not a file: %s" % src)
    out = src[:-len(".aerbenc")] if src.endswith(".aerbenc") else src + ".tgz"
    # Cloud object names carry a .k<key-id> suffix before .aerbenc;
    # the plain archive name is the canonical backup name again.
    import re as _re
    out = _re.sub(r"\.k[0-9a-f]{16}$", "", out)
    if not out.endswith(".tgz"):
        out += ".tgz"
    if os.path.exists(out) and not args.force:
        raise Fail("%s already exists (use --force to overwrite)" % out)
    log("== decrypt %s ==" % src)
    phrase = getpass.getpass("Backup encryption passphrase: ")
    if not phrase:
        raise Fail("empty passphrase")
    env = dict(os.environ, AERUN_BACKUP_PASSPHRASE=phrase)
    cmd = ["go", "run", "./cmd/backup-decrypt",
           "-in", os.path.abspath(src), "-out", os.path.abspath(out),
           "-passphrase-env", "AERUN_BACKUP_PASSPHRASE"]
    if args.force:
        cmd.append("-force")
    proc = subprocess.run(cmd, cwd=os.path.join(ROOT, "backend"), env=env)
    if proc.returncode != 0:
        raise Fail("decrypt failed (exit %d) -- wrong passphrase or "
                   "corrupted archive" % proc.returncode)
    log("DECRYPT OK: %s" % out)
    log("  this .tgz holds the whole forum database -- delete it when done")


def build_parser():
    p = argparse.ArgumentParser(prog="deploy.py",
                                description="Aerun VPS deploy CLI (PocketBase branch)")
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("deploy", help="full deploy: pull + build + upload + restart + verify")
    d.add_argument("--only", choices=["frontend", "backend"], default=None,
                   help="deploy only one side (frontend = no restart)")
    d.add_argument("--skip-build", action="store_true",
                   help="reuse artifacts already in .deploy/")
    d.add_argument("--skip-restart", action="store_true",
                   help="upload/unpack only, do not restart")
    d.add_argument("--yes", action="store_true", help="skip confirmation prompt")
    sub.add_parser("frontend", help="build + upload + unpack frontend only (no restart)")
    sub.add_parser("backend", help="cross-compile + upload + swap + restart backend only")
    sub.add_parser("restart", help="restart aerun.service + health check")
    sub.add_parser("sync", help="git fetch/reset on VPS only (no artifacts)")
    sub.add_parser("status", help="service state + deployed commit + disk use")
    sub.add_parser("health", help="VPS loopback + public API + frontend checks")
    caddy = sub.add_parser("caddy", help="manage Caddy reverse proxy (install/reload/restart/status)")
    caddy.add_argument("caddy_action", choices=["install", "reload", "restart", "status"])
    db = sub.add_parser("db", help="pre-release database helpers")
    db.add_argument("db_action", choices=["backup", "migrate", "restore"])
    db.add_argument("--file", default=None, help="backup file for db restore")
    db.add_argument("--yes", action="store_true", help="skip confirmation for restore")
    backup = sub.add_parser("backup", help="download a DB backup from VPS to this PC")
    backup.add_argument("--file", default=None,
                          help="backup on VPS (default: newest pb_data-backup-*.tgz)")
    backup.add_argument("--out", default=None,
                        help="local path (default: .deploy/backups/<name>)")
    backup.add_argument("--overwrite", action="store_true",
                        help="overwrite existing local file")
    rh = sub.add_parser(
        "restore-helper",
        help="systemd path/service that executes panel-queued restores")
    rh.add_argument("rh_action", choices=["install", "status", "run"])
    dec = sub.add_parser(
        "decrypt",
        help="decrypt a cloud backup (.aerbenc) with a passphrase prompt")
    dec.add_argument("--file", default=None,
                     help="encrypted archive (default: newest *.aerbenc in "
                          ".deploy/backups/, project root or ~/Downloads)")
    dec.add_argument("--force", action="store_true",
                     help="overwrite the decrypted .tgz if it exists")
    return p


def cmd_deploy(args) -> None:
    if not args.yes:
        scope = args.only or "frontend+backend"
        ans = input("Deploy %s from %s to %s? [y/N] " % (scope, BRANCH, PROD_URL)).strip().lower()
        if ans != "y":
            raise Fail("aborted")
    only = args.only
    do_front = only in (None, "frontend")
    do_back = only in (None, "backend")
    step_pull()
    if not args.skip_build:
        if do_front:
            step_build_frontend()
        if do_back:
            step_build_backend()
    else:
        log("== build skipped, reusing .deploy/ ==")
        if do_front and not os.path.isfile(FRONT_LOCAL):
            raise Fail(FRONT_LOCAL + " missing - run without --skip-build first")
        if do_back and not os.path.isfile(BACK_LOCAL):
            raise Fail(BACK_LOCAL + " missing - run without --skip-build first")
    if do_front:
        sftp_put(FRONT_LOCAL, FRONT_REMOTE)
        step_unpack_frontend()
    if do_back:
        sftp_put(BACK_LOCAL, BACK_REMOTE)
        step_swap_backend()
    step_sync_repo()
    if args.skip_restart or only == "frontend":
        log("restart skipped (frontend-only)")
    else:
        step_restart()
    step_verify()


def cmd_status() -> None:
    log("== status ==")
    ssh("systemctl status aerun.service --no-pager -n 5", user=ROOT_USER)
    ssh("cd ~/project && git rev-parse --abbrev-ref HEAD && git rev-parse --short HEAD"
        " && du -sh backend/pb_data dist backups 2>/dev/null; ss -ltnp | grep 8090 || true")
    public_health()


def cmd_health() -> None:
    log("== health ==")
    wait_for_health(tries=3, pause=3.0)
    public_health()
    public_front()
    log("HEALTH OK")


def main() -> int:
    args = build_parser().parse_args()
    try:
        if args.cmd == "deploy":
            cmd_deploy(args)
        elif args.cmd == "frontend":
            step_pull()
            step_build_frontend()
            sftp_put(FRONT_LOCAL, FRONT_REMOTE)
            step_unpack_frontend()
            public_front()
            log("FRONTEND OK")
        elif args.cmd == "backend":
            step_pull()
            step_build_backend()
            sftp_put(BACK_LOCAL, BACK_REMOTE)
            step_swap_backend()
            step_sync_repo()
            step_restart()
            step_verify()
        elif args.cmd == "restart":
            step_restart()
            step_verify()
        elif args.cmd == "sync":
            step_sync_repo()
            log("SYNC OK")
        elif args.cmd == "status":
            cmd_status()
        elif args.cmd == "health":
            cmd_health()
        elif args.cmd == "caddy":
            cmd_caddy(args)
        elif args.cmd == "db":
            cmd_db(args)
        elif args.cmd == "backup":
            cmd_backup_download(args)
        elif args.cmd == "restore-helper":
            cmd_restore_helper(args)
        elif args.cmd == "decrypt":
            cmd_decrypt(args)
        return 0
    except Fail as exc:
        log("FATAL: %s" % exc)
        return 1
    except KeyboardInterrupt:
        log("interrupted")
        return 130


if __name__ == "__main__":
    sys.exit(main())
