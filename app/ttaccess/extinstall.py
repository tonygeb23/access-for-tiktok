"""Put the extension's files in the folder Chrome is pointed at, and take
them away again on uninstall.

The folder is paths.extension_dir():
%LOCALAPPDATA%\\TG Studios\\Access for TikTok\\extension. It never moves, because
Chrome remembers that exact path and makes the extension's ID from it.

A program update brings new extension files. They replace the old ones
without Chrome ever seeing a half-written folder:

  1. The new files are copied into a fresh sibling folder,
     ".extension-new-<random>", and checked against the source.
  2. The old folder is renamed aside to ".extension-old-<random>".
  3. The new folder is renamed to "extension".
  4. The old one is deleted.

Steps 2 and 3 are two renames in the same folder, a few milliseconds apart.
The extension notices the new manifest version by itself and reloads; a read
that falls in the gap fails and is tried again later (background.js).

If a rename is refused (a program has a file in the folder open), each file
is replaced in place instead, one atomic os.replace per file, and the
result says so. Leftover siblings from an interrupted run are cleared next
time. A named mutex keeps the program and an install hook from doing this
at the same moment.

manifest.json is ALWAYS written last. The extension's background reloads
itself (within 30 minutes) when the manifest.json version on disk is newer
than the one running, so a new manifest must never be seen beside old or
half-copied files. Both _copy_tree (into the staging folder) and
_replace_in_place (the fallback, straight into the live folder) copy every
other file first, then manifest.json; the fallback removes stale files only
after that. tests/test_extinstall.py records the order of writes.
"""
import hashlib
import json
import os
import shutil
import tempfile
import time
import uuid
from dataclasses import dataclass

from . import constants as C

#: Never copied: operating system litter, and anything starting with a dot.
JUNK = {"thumbs.db", "desktop.ini", ".ds_store"}
NEW_PREFIX = ".extension-new-"
OLD_PREFIX = ".extension-old-"
MUTEX_NAME = "Local\\TGStudios.%s.ExtensionFiles" % C.INSTANCE_SLUG


@dataclass
class Result:
    ok: bool
    changed: bool
    version: str
    message: str
    in_place: bool = False


def _wanted(name):
    return not name.startswith(".") and name.lower() not in JUNK


def files_of(folder):
    """Sorted relative paths of every file that belongs to the extension."""
    out = []
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if _wanted(d))
        for name in sorted(files):
            if _wanted(name):
                full = os.path.join(root, name)
                out.append(os.path.relpath(full, folder).replace("\\", "/"))
    return sorted(out)


def fingerprint(folder):
    """(sha256 of every relative path and its bytes, file count), or
    (None, 0) when the folder is not there."""
    if not os.path.isdir(folder):
        return None, 0
    digest = hashlib.sha256()
    names = files_of(folder)
    for rel in names:
        digest.update(rel.encode("utf-8") + b"\0")
        with open(os.path.join(folder, rel), "rb") as fh:
            for block in iter(lambda: fh.read(1 << 16), b""):
                digest.update(block)
        digest.update(b"\0")
    return digest.hexdigest(), len(names)


def read_manifest(folder):
    """The extension's manifest.json as a dict, or None."""
    try:
        with open(os.path.join(folder, "manifest.json"), encoding="utf-8-sig") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


def minimum_chrome(folder, fallback=C.FALLBACK_MIN_CHROME):
    """The minimum_chrome_version the extension asks for, as a number."""
    manifest = read_manifest(folder) or {}
    text = str(manifest.get("minimum_chrome_version") or "")
    digits = text.split(".")[0]
    return int(digits) if digits.isdigit() else fallback


def is_installed(target):
    return read_manifest(target) is not None


def installed_version(target):
    return str((read_manifest(target) or {}).get("version") or "")


def _retry(action, attempts=8, pause=0.15, sleep=time.sleep):
    """Run action(), trying again while Windows says the file is busy."""
    last = None
    for attempt in range(attempts):
        try:
            return action()
        except OSError as exc:
            last = exc
            if attempt + 1 < attempts:
                sleep(pause * (attempt + 1))
    raise last


class _Lock:
    """A named mutex for the life of an install or a removal. Falls open:
    a failure to make the mutex never stops the files being put in place."""

    def __init__(self, timeout_ms=15000):
        self.handle = None
        self.timeout_ms = timeout_ms

    def __enter__(self):
        try:
            import ctypes
            kernel32 = ctypes.windll.kernel32
            kernel32.CreateMutexW.restype = ctypes.c_void_p
            self.handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
            if self.handle:
                kernel32.WaitForSingleObject(ctypes.c_void_p(self.handle), self.timeout_ms)
        except Exception:
            self.handle = None
        return self

    def __exit__(self, *exc):
        try:
            if self.handle:
                import ctypes
                kernel32 = ctypes.windll.kernel32
                kernel32.ReleaseMutex(ctypes.c_void_p(self.handle))
                kernel32.CloseHandle(ctypes.c_void_p(self.handle))
        except Exception:
            pass
        return False


def clear_leftovers(parent, sleep=time.sleep):
    """Remove sibling folders an interrupted update left behind."""
    try:
        names = os.listdir(parent)
    except OSError:
        return
    for name in names:
        if name.startswith((NEW_PREFIX, OLD_PREFIX)):
            shutil.rmtree(os.path.join(parent, name), ignore_errors=True)


MANIFEST = "manifest.json"

#: How a file is copied and how it is swapped in. Tests replace these to
#: record the order of writes.
_copyfile = shutil.copyfile
_swap = os.replace


def write_order(names):
    """The relative paths in the order they are written: manifest.json at
    the top of the extension comes last, after every other file."""
    names = sorted(names)
    rest = [n for n in names if n != MANIFEST]
    return rest + ([MANIFEST] if MANIFEST in names else [])


def _copy_tree(source, dest):
    """Copy the extension into a new folder, manifest.json last."""
    for rel in write_order(files_of(source)):
        src = os.path.join(source, rel)
        dst = os.path.join(dest, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        _copyfile(src, dst)


def _replace_in_place(source, target, sleep=time.sleep):
    """The fallback, straight into the live folder: each file is written
    beside itself, then os.replace'd over the old one (atomic per file).

    Order: every other file, then manifest.json, then the removal of files
    the new version no longer has. Until the new manifest lands, the old
    manifest still finds every file it names; once it lands, every file the
    new one names is already there.
    """
    wanted = set(files_of(source))
    for rel in write_order(wanted):
        src = os.path.join(source, rel)
        dst = os.path.join(target, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        tmp = dst + ".tta-new"
        _copyfile(src, tmp)
        _retry(lambda: _swap(tmp, dst), sleep=sleep)
    for rel in files_of(target):
        if rel not in wanted:
            try:
                os.remove(os.path.join(target, rel))
            except OSError:
                pass


def install(source, target, sleep=time.sleep):
    """Make target hold exactly the extension in source. Returns a Result.

    Nothing is changed when the files are already the same.
    """
    manifest = read_manifest(source)
    if manifest is None or "manifest_version" not in manifest:
        return Result(False, False, "", "This copy of %s is missing some of its files. "
                      "Download it again from tgstudios.app and reinstall it." % C.APP_NAME)
    version = str(manifest.get("version") or "")
    wanted, count = fingerprint(source)
    if not count:
        return Result(False, False, version, "The extension files that came with the "
                      "program are missing. Download it again from tgstudios.app and reinstall it.")
    parent = os.path.dirname(target)
    with _Lock():
        try:
            os.makedirs(parent, exist_ok=True)
            clear_leftovers(parent, sleep=sleep)
            if fingerprint(target)[0] == wanted:
                return Result(True, False, version,
                              "The extension files are in place, version %s." % version)
            staging = tempfile.mkdtemp(prefix=NEW_PREFIX, dir=parent)
            _copy_tree(source, staging)
            if fingerprint(staging)[0] != wanted:
                shutil.rmtree(staging, ignore_errors=True)
                return Result(False, False, version, "The extension files could not be "
                              "copied correctly. Nothing was changed.")
            old = None
            if os.path.exists(target):
                old = os.path.join(parent, OLD_PREFIX + uuid.uuid4().hex[:8])
                try:
                    _retry(lambda: os.rename(target, old), sleep=sleep)
                except OSError:
                    # Something holds the folder. Replace file by file.
                    _replace_in_place(staging, target, sleep=sleep)
                    shutil.rmtree(staging, ignore_errors=True)
                    ok = fingerprint(target)[0] == wanted
                    return Result(ok, True, version,
                                  ("The extension files were updated to version %s." % version)
                                  if ok else "The extension files could only be partly "
                                  "updated. Close Chrome and open this program again.",
                                  in_place=True)
            try:
                _retry(lambda: os.rename(staging, target), sleep=sleep)
            except OSError as exc:
                if old and not os.path.exists(target):
                    try:
                        os.rename(old, target)      # put the old one back
                    except OSError:
                        pass
                shutil.rmtree(staging, ignore_errors=True)
                return Result(False, False, version, "The extension files could not be "
                              "put in place: %s" % exc)
            if old:
                shutil.rmtree(old, ignore_errors=True)
            return Result(True, True, version,
                          "The extension files are in place, version %s." % version)
        except OSError as exc:
            return Result(False, False, version,
                          "The extension files could not be put in place: %s" % exc)


def remove(target, sleep=time.sleep):
    """Delete the extension folder and its leftovers. True when it is gone."""
    parent = os.path.dirname(target)
    with _Lock():
        clear_leftovers(parent, sleep=sleep)
        if os.path.exists(target):
            try:
                _retry(lambda: shutil.rmtree(target), sleep=sleep)
            except OSError:
                shutil.rmtree(target, ignore_errors=True)
    return not os.path.exists(target)
