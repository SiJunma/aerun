#!/usr/bin/env python3
"""Local tests for deploy.py's remote restore helper.

Execs REMOTE_RESTORE_HELPER against temp fixture archives (new format,
legacy backend/pb_data layout, symlink/traversal entries, bad manifest
hash) and drives stage -> swap -> rollback -> cleanup. No SSH: the
helper is plain python3 and runs identically on the VPS.
Run: python3 scripts/test_deploy_restore.py
"""
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import deploy  # noqa: E402

FAILURES = []


def check(desc, cond):
    print(("ok   - " if cond else "FAIL - ") + desc)
    if not cond:
        FAILURES.append(desc)


def run_helper(mode, root, arg, stamp):
    proc = subprocess.run(
        [sys.executable, "-", mode, root, arg, stamp],
        input=deploy.REMOTE_RESTORE_HELPER, text=True,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    return proc.returncode, proc.stdout


def content_hash(base):
    h = hashlib.sha256()
    for dp, dns, fns in os.walk(base):
        dns.sort()
        for fn in sorted(fns):
            p = os.path.join(dp, fn)
            rel = os.path.relpath(p, base).replace(os.sep, "/")
            h.update(rel.encode()); h.update(b"\0")
            with open(p, "rb") as f:
                h.update(f.read())
            h.update(b"\0")
    return h.hexdigest()


def make_project(root):
    pb = os.path.join(root, "backend", "pb_data")
    os.makedirs(os.path.join(pb, "storage"))
    os.makedirs(os.path.join(root, "backups"))
    with open(os.path.join(pb, "data.db"), "w") as f:
        f.write("live-db")
    return pb


def make_archive(path, entries):
    with tarfile.open(path, "w:gz") as tar:
        for name, data in entries:
            if isinstance(data, tuple) and data[0] == "symlink":
                info = tarfile.TarInfo(name)
                info.type = tarfile.SYMTYPE
                info.linkname = data[1]
                tar.addfile(info)
                continue
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))


def new_format_archive(path, db=b"restored-db", bad_hash=False):
    with tempfile.TemporaryDirectory() as td:
        pb = os.path.join(td, "pb_data")
        os.makedirs(os.path.join(pb, "storage"))
        with open(os.path.join(pb, "data.db"), "wb") as f:
            f.write(db)
        with open(os.path.join(pb, "storage", "note.txt"), "wb") as f:
            f.write(b"hello")
        digest = "0" * 64 if bad_hash else content_hash(pb)
        man = json.dumps({"forum_id": "x", "sha256": digest}).encode()
    make_archive(path, [
        ("manifest.json", man),
        ("pb_data/data.db", db),
        ("pb_data/storage/note.txt", b"hello"),
    ])


STAMP = "20261213-010203-4242"

# 1. New format: stage -> swap -> cleanup.
with tempfile.TemporaryDirectory() as root:
    pb = make_project(root)
    arc = os.path.join(root, "backups", "pb_data-backup-20261212-030000.tgz")
    new_format_archive(arc)
    code, out = run_helper("stage", root, arc, STAMP)
    check("new: stage ok", code == 0 and "FORMAT new" in out)
    stage = [l.split(None, 1)[1] for l in out.splitlines() if l.startswith("STAGE ")][0]
    check("new: live pb_data untouched by staging",
          open(os.path.join(pb, "data.db")).read() == "live-db")
    code, out = run_helper("swap", root, stage, STAMP)
    check("new: swap ok", code == 0)
    check("new: restored db in place",
          open(os.path.join(pb, "data.db")).read() == "restored-db")
    check("new: restored file mode 0600",
          oct(os.stat(os.path.join(pb, "data.db")).st_mode)[-3:] == "600")
    old = os.path.join(root, "backend", ".pb_data-pre-restore-" + STAMP)
    check("new: old tree kept aside", os.path.isdir(old))
    code, out = run_helper("cleanup", root, "-", STAMP)
    check("new: cleanup drops old tree", code == 0 and not os.path.exists(old))

# 2. Legacy format + rollback restores the original.
with tempfile.TemporaryDirectory() as root:
    pb = make_project(root)
    arc = os.path.join(root, "backups", "old.tgz")
    make_archive(arc, [("backend/pb_data/data.db", b"legacy-db"),
                       ("backend/pb_data/storage/a.txt", b"a")])
    code, out = run_helper("stage", root, arc, STAMP)
    check("legacy: stage ok", code == 0 and "FORMAT legacy" in out)
    stage = [l.split(None, 1)[1] for l in out.splitlines() if l.startswith("STAGE ")][0]
    code, _ = run_helper("swap", root, stage, STAMP)
    check("legacy: swapped", code == 0 and
          open(os.path.join(pb, "data.db")).read() == "legacy-db")
    code, out = run_helper("rollback", root, "-", STAMP)
    check("legacy: rollback restores live-db", code == 0 and
          open(os.path.join(pb, "data.db")).read() == "live-db")

# 3. Symlink / traversal / outside-root / empty db / bad hash refused
#    at stage time, live tree untouched, no stage left behind.
bad_cases = {
    "symlink": [("pb_data/data.db", b"x"), ("pb_data/evil", ("symlink", "/etc/passwd"))],
    "traversal": [("pb_data/data.db", b"x"), ("../evil.txt", b"pwned")],
    "outside-root": [("pb_data/data.db", b"x"), ("etc/cron.d/evil", b"pwned")],
    "empty-db": [("pb_data/data.db", b"")],
    "absolute": [("pb_data/data.db", b"x"), ("/etc/passwd", b"pwned")],
}
for label, entries in bad_cases.items():
    with tempfile.TemporaryDirectory() as root:
        pb = make_project(root)
        arc = os.path.join(root, "backups", "bad.tgz")
        make_archive(arc, entries)
        code, out = run_helper("stage", root, arc, STAMP)
        check("%s: stage refused" % label, code != 0)
        check("%s: live pb_data untouched" % label,
              open(os.path.join(pb, "data.db")).read() == "live-db")
        check("%s: no stage left" % label,
              not os.path.exists(os.path.join(root, "backups", ".restore-stage-" + STAMP)))

with tempfile.TemporaryDirectory() as root:
    pb = make_project(root)
    arc = os.path.join(root, "backups", "badhash.tgz")
    new_format_archive(arc, bad_hash=True)
    code, out = run_helper("stage", root, arc, STAMP)
    check("bad-hash: stage refused", code != 0 and "hash mismatch" in out)
    check("bad-hash: live pb_data untouched",
          open(os.path.join(pb, "data.db")).read() == "live-db")

print()
if FAILURES:
    print("%d FAILURE(S)" % len(FAILURES))
    sys.exit(1)
print("ALL DEPLOY RESTORE TESTS PASSED")
