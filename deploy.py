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
        "mkdir -p %s && "
        "for f in ~/project/%s; do "
        "[ -e \"$f\" ] && mv -n \"$f\" %s/ ; "
        "done; true" % (REMOTE_BACKUP_DIR_ABS, BACKUP_GLOB, REMOTE_BACKUP_DIR_ABS)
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
os.makedirs(catalog, exist_ok=True)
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
        ignore=shutil.ignore_patterns("data.db", "data.db-wal", "data.db-shm"),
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
            json.dump(m, f, indent=2, sort_keys=True)
            f.write("\n")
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

    tmp = build(manifest)
    size = os.path.getsize(tmp)
    for _ in range(3):
        if manifest["size_bytes"] == size:
            break
        manifest["size_bytes"] = size
        tmp = build(manifest)
        size = os.path.getsize(tmp)
    with tarfile.open(tmp, "r:gz") as tar:
        names = tar.getnames()
        assert "manifest.json" in names, "manifest.json missing from archive"
        assert "pb_data/data.db" in names, "pb_data/data.db missing"
        got = json.load(tar.extractfile("manifest.json"))
        assert got["sha256"] == manifest["sha256"], "manifest sha256 mismatch"
        assert got["size_bytes"] == size, "manifest size_bytes mismatch"
        assert tar.getmember("pb_data/data.db").size > 0, "data.db empty"
    os.replace(tmp, dest)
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
        stamp = time.strftime("%Y%m%d-%H%M%S")
        dest = "~/project/pb_data-backup-%s.tgz" % stamp
        log("== db backup -> %s ==" % dest)
        ensure_remote_backup_dir()
        dest_abs = REMOTE_BACKUP_DIR_ABS + "/pb_data-backup-%s.tgz" % stamp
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
        remote_path = remote_backup_path(args.file)
        ssh("systemctl stop aerun.service", user=ROOT_USER, timeout=300)
        ssh("cd ~/project && test -f %s && rm -rf backend/pb_data"
            " && tar -xzf %s -C ~/project && ls backend/pb_data | head"
            % (remote_path, remote_path))
        ssh("systemctl start aerun.service", user=ROOT_USER, timeout=300)
        time.sleep(6)
        wait_for_health()
        log("RESTORE OK")
    else:
        raise Fail("unknown db action: %s" % (args.db_action,))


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
        return 0
    except Fail as exc:
        log("FATAL: %s" % exc)
        return 1
    except KeyboardInterrupt:
        log("interrupted")
        return 130


if __name__ == "__main__":
    sys.exit(main())
