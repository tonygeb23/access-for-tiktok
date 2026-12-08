"""Putting the extension's files in place, and taking them away.

The rule that matters most: manifest.json is written LAST, after every
other file, so the extension (which reloads itself when the manifest
version on disk is newer) never reloads a half-copied folder.

    python -m pytest tests/test_extinstall.py    or    python tests/test_extinstall.py
"""
import json
import os
import tempfile

import _run  # noqa: F401
from ttaccess import extinstall as X

PROJECT_EXTENSION = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__)))), "extension")


def no_sleep(_seconds):
    pass


def make_extension(folder, version="0.1.0", extra=None, minimum="111"):
    files = {
        "manifest.json": json.dumps({"manifest_version": 3, "name": "Access for TikTok",
                                     "version": version, "minimum_chrome_version": minimum}),
        "background.js": "// background %s" % version,
        "content.js": "// content %s" % version,
        "icons/icon16.png": "png %s" % version,
        "_locales/en/messages.json": '{"v": "%s"}' % version,
    }
    files.update(extra or {})
    for rel, text in files.items():
        if text is None:
            continue
        path = os.path.join(folder, *rel.split("/"))
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)
    return folder


def _dirs():
    base = tempfile.mkdtemp(prefix="tta_ext_")
    return base, os.path.join(base, "src"), os.path.join(base, "Access for TikTok", "extension")


def test_write_order_puts_the_manifest_last():
    order = X.write_order(["manifest.json", "a.js", "z.js", "icons/manifest.json"])
    assert order == ["a.js", "icons/manifest.json", "z.js", "manifest.json"]
    assert X.write_order(["a.js"]) == ["a.js"]


def test_a_fresh_install():
    _base, src, target = _dirs()
    make_extension(src)
    result = X.install(src, target, sleep=no_sleep)
    assert result.ok and result.changed and result.version == "0.1.0", result
    assert result.message == "The extension files are in place, version 0.1.0."
    assert X.fingerprint(target) == X.fingerprint(src)
    assert X.installed_version(target) == "0.1.0"
    assert sorted(os.listdir(os.path.dirname(target))) == ["extension"]


def test_the_same_files_twice_change_nothing():
    _base, src, target = _dirs()
    make_extension(src)
    X.install(src, target, sleep=no_sleep)
    stamp = os.path.getmtime(os.path.join(target, "manifest.json"))
    again = X.install(src, target, sleep=no_sleep)
    assert again.ok and not again.changed
    assert os.path.getmtime(os.path.join(target, "manifest.json")) == stamp


def test_an_update_swaps_the_whole_folder_and_drops_old_files():
    _base, src, target = _dirs()
    make_extension(src, extra={"old.js": "// only in 0.1.0"})
    X.install(src, target, sleep=no_sleep)
    new = os.path.join(_base, "src2")
    make_extension(new, version="0.2.0", extra={"new.js": "// new"})
    result = X.install(new, target, sleep=no_sleep)
    assert result.ok and result.changed and not result.in_place
    assert X.installed_version(target) == "0.2.0"
    assert X.fingerprint(target) == X.fingerprint(new)
    assert not os.path.exists(os.path.join(target, "old.js"))
    assert sorted(os.listdir(os.path.dirname(target))) == ["extension"]   # no siblings left


def test_the_staging_copy_writes_the_manifest_last():
    _base, src, target = _dirs()
    make_extension(src, extra={"zzz.js": "// sorts after manifest.json"})
    written = []
    real = X._copyfile

    def record(a, b):
        written.append(b)
        return real(a, b)
    X._copyfile = record
    try:
        assert X.install(src, target, sleep=no_sleep).ok
    finally:
        X._copyfile = real
    names = [os.path.basename(p) for p in written]
    assert names[-1] == "manifest.json", names
    assert names.count("manifest.json") == 1 and "zzz.js" in names[:-1]


def test_the_in_place_fallback_writes_the_manifest_last_and_removes_stale_files_after():
    """When the folder cannot be renamed (something has it open), each file
    is replaced in place. The new manifest lands only after every other new
    file, and while the old manifest is live every file it names is still
    there."""
    base, src, target = _dirs()
    make_extension(src, extra={"old.js": "// only in 0.1.0"})
    X.install(src, target, sleep=no_sleep)
    new = os.path.join(base, "src2")
    make_extension(new, version="0.2.0", extra={"zzz.js": "// new, sorts last"})

    events = []
    real_rename, real_swap = X.os.rename, X._swap

    def refuse(a, b):
        if os.path.normcase(a) == os.path.normcase(target):
            raise PermissionError(32, "in use")
        return real_rename(a, b)

    def swap(tmp, dst):
        rel = os.path.relpath(dst, target).replace("\\", "/")
        events.append((rel, os.path.exists(os.path.join(target, "old.js"))))
        return real_swap(tmp, dst)
    X.os.rename, X._swap = refuse, swap
    try:
        result = X.install(new, target, sleep=no_sleep)
    finally:
        X.os.rename, X._swap = real_rename, real_swap
    assert result.ok and result.in_place and result.changed, result
    order = [rel for rel, _ in events]
    assert order[-1] == "manifest.json", order
    assert set(order[:-1]) == set(X.files_of(new)) - {"manifest.json"}
    assert all(old_still_there for _rel, old_still_there in events), events
    assert not os.path.exists(os.path.join(target, "old.js"))
    assert X.fingerprint(target) == X.fingerprint(new)
    assert X.installed_version(target) == "0.2.0"


def test_a_file_that_cannot_be_replaced_leaves_the_old_manifest_alone():
    """Really held open by another program: the folder cannot be renamed and
    that one file cannot be replaced. The manifest must stay the old one,
    so Chrome keeps running the old version instead of a mixture."""
    base, src, target = _dirs()
    make_extension(src)
    X.install(src, target, sleep=no_sleep)
    new = os.path.join(base, "src2")
    make_extension(new, version="0.2.0")
    held = open(os.path.join(target, "background.js"), "rb")      # no delete sharing
    try:
        result = X.install(new, target, sleep=no_sleep)
    finally:
        held.close()
    assert not result.ok, result
    assert X.installed_version(target) == "0.1.0"
    # Once nothing holds it, the next start finishes the job.
    again = X.install(new, target, sleep=no_sleep)
    assert again.ok and X.installed_version(target) == "0.2.0"
    assert X.fingerprint(target) == X.fingerprint(new)
    assert sorted(os.listdir(os.path.dirname(target))) == ["extension"]


def test_leftovers_of_an_interrupted_run_are_cleared():
    _base, src, target = _dirs()
    make_extension(src)
    parent = os.path.dirname(target)
    for name in (".extension-new-abc", ".extension-old-def"):
        make_extension(os.path.join(parent, name))
    assert X.install(src, target, sleep=no_sleep).ok
    assert sorted(os.listdir(parent)) == ["extension"]


def test_source_without_a_manifest_changes_nothing():
    _base, src, target = _dirs()
    make_extension(src, extra={"manifest.json": None})
    assert not os.path.exists(os.path.join(src, "manifest.json"))
    result = X.install(src, target, sleep=no_sleep)
    assert not result.ok and "missing some of its files" in result.message
    assert not os.path.exists(target)


def test_junk_and_dotfiles_are_not_part_of_the_extension():
    _base, src, target = _dirs()
    make_extension(src, extra={"Thumbs.db": "x", ".git/config": "x", "desktop.ini": "x"})
    assert "Thumbs.db" not in X.files_of(src) and ".git/config" not in X.files_of(src)
    X.install(src, target, sleep=no_sleep)
    assert not os.path.exists(os.path.join(target, "Thumbs.db"))
    assert not os.path.exists(os.path.join(target, ".git"))


def test_minimum_chrome_comes_from_the_manifest():
    _base, src, _t = _dirs()
    make_extension(src, minimum="120.0")
    assert X.minimum_chrome(src) == 120
    assert X.minimum_chrome(os.path.join(src, "nowhere")) == X.C.FALLBACK_MIN_CHROME == 137


def test_remove_takes_the_folder_and_its_leftovers():
    _base, src, target = _dirs()
    make_extension(src)
    X.install(src, target, sleep=no_sleep)
    make_extension(os.path.join(os.path.dirname(target), ".extension-old-x"))
    assert X.remove(target, sleep=no_sleep)
    assert os.listdir(os.path.dirname(target)) == []
    assert X.remove(target, sleep=no_sleep)          # already gone is fine


def test_the_real_extension_installs():
    """The project's own extension folder, copied into a temporary place."""
    _base, _src, target = _dirs()
    result = X.install(PROJECT_EXTENSION, target, sleep=no_sleep)
    manifest = X.read_manifest(PROJECT_EXTENSION)
    assert result.ok and result.version == manifest["version"], result
    assert X.fingerprint(target) == X.fingerprint(PROJECT_EXTENSION)
    assert X.minimum_chrome(target) == int(manifest["minimum_chrome_version"])


if __name__ == "__main__":
    _run.main(globals())
