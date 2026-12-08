"""Install, update and uninstall hooks, on a made-up AppData.

LOCALAPPDATA, APPDATA and the temp folder point into a throwaway folder for
each test, so the real extension folder is never touched and no note opens
(TTA_NO_UNINSTALL_NOTE=1).

    python -m pytest tests/test_lifecycle.py    or    python tests/test_lifecycle.py
"""
import os
import tempfile

import _run  # noqa: F401
from ttaccess import extinstall, lifecycle, paths


class FakeHome:
    """LOCALAPPDATA and APPDATA in a temp folder, with TG Studios' shared
    parent folder the way a real computer has it."""

    def __enter__(self):
        self.base = tempfile.mkdtemp(prefix="tta_life_")
        self.saved = {k: os.environ.get(k) for k in ("LOCALAPPDATA", "APPDATA", "TTA_HOME",
                                                    "TTA_NO_UNINSTALL_NOTE")}
        self.saved_tmp = tempfile.tempdir
        os.environ.pop("TTA_HOME", None)
        os.environ["LOCALAPPDATA"] = os.path.join(self.base, "Local")
        os.environ["APPDATA"] = os.path.join(self.base, "Roaming")
        os.environ["TTA_NO_UNINSTALL_NOTE"] = "1"
        self.temp = os.path.join(self.base, "Temp")
        os.makedirs(self.temp)
        tempfile.tempdir = self.temp
        return self

    def __exit__(self, *exc):
        tempfile.tempdir = self.saved_tmp
        for key, value in self.saved.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        return False


def test_install_hook_puts_the_extension_in_the_stable_folder():
    with FakeHome() as home:
        result = lifecycle.refresh_extension()
        target = os.path.join(home.base, "Local", "TG Studios", "Access for TikTok", "extension")
        assert paths.extension_dir() == target
        assert result.ok and result.changed, result
        assert extinstall.fingerprint(target) == extinstall.fingerprint(
            paths.bundled_extension_dir())
        assert not lifecycle.refresh_extension().changed     # the update hook, same files


def test_uninstall_removes_everything_but_the_shared_parent_when_others_use_it():
    with FakeHome() as home:
        lifecycle.refresh_extension()
        paths.config_dir()
        with open(paths.settings_path(), "w") as fh:
            fh.write("{}")
        other = os.path.join(home.base, "Local", "TG Studios", "Another Program")
        os.makedirs(other)
        lifecycle.before_uninstall()
        assert not os.path.exists(paths.extension_dir())
        assert not os.path.exists(paths.local_dir(create=False))
        assert not os.path.exists(paths.config_dir(create=False))
        assert os.path.isdir(other), "another TG Studios program's folder was removed"
        # The roaming TG Studios folder held only this program: it goes.
        assert not os.path.exists(os.path.join(home.base, "Roaming", "TG Studios"))
        note = os.path.join(home.temp, lifecycle.NOTE_FILE)
        assert os.path.isfile(note)
        with open(note, encoding="utf-8-sig", newline="") as fh:
            text = fh.read()
        assert "\r\n" in text and "chrome://extensions" in text and "edge://extensions" in text
        assert paths.extension_dir() in text


def test_uninstall_with_nothing_installed_is_quiet():
    with FakeHome():
        assert lifecycle.remove_everything() == []
        lifecycle.before_uninstall()          # never raises


def test_the_note_names_the_steps_in_order():
    text = lifecycle.uninstall_note_text("C:\\X\\extension")
    import re
    steps = [m.group(1) for m in re.finditer(r"^(\d+)\. ", text, flags=re.M)]
    assert steps == [str(n) for n in range(1, 12)], steps
    assert "NVDA+Ctrl+F" in text and "Remove, button" in text
    assert "C:\\X\\extension" in text


def test_open_note_honours_the_test_switch():
    saved = os.environ.get("TTA_NO_UNINSTALL_NOTE")
    os.environ["TTA_NO_UNINSTALL_NOTE"] = "1"
    try:
        assert lifecycle.open_note("C:\\anything.txt") is False
        assert lifecycle.open_note(None) is False
    finally:
        if saved is None:
            os.environ.pop("TTA_NO_UNINSTALL_NOTE", None)
        else:
            os.environ["TTA_NO_UNINSTALL_NOTE"] = saved


def test_a_broken_bundle_never_stops_an_install():
    real = paths.bundled_extension_dir
    paths.bundled_extension_dir = lambda: os.path.join(tempfile.mkdtemp(), "missing")
    try:
        with FakeHome():
            result = lifecycle.refresh_extension()
            assert not result.ok and "reinstall it" in result.message
    finally:
        paths.bundled_extension_dir = real


if __name__ == "__main__":
    _run.main(globals())
