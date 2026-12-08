"""The build script's own rules, without building anything.

    python -m pytest tests/test_build.py    or    python tests/test_build.py
"""
import json
import os
import sys
import tempfile

import _run  # noqa: F401
import pytest
from test_extinstall import make_extension

sys.path.insert(0, os.path.join(_run.ROOT, "tools"))
import build_release as B  # noqa: E402
from ttaccess import constants as C  # noqa: E402


def test_names_of_what_is_built():
    assert B.installer_name() == "AccessForTikTok-%s-Setup.exe" % C.APP_VERSION
    assert B.zip_name() == "AccessForTikTok-%s-windows.zip" % C.APP_VERSION
    assert B.package_name("0.1.0") == "TGStudios.AccessForTikTok-0.1.0-full.nupkg"
    assert B.MAIN_EXE == "Access for TikTok.exe"
    assert B.BUILD_ROOT.endswith(os.path.join("TG Studios Build", "access-for-tiktok"))
    # Built outside the project folder, never inside it.
    project = os.path.normcase(os.path.abspath(B.PROJECT)) + os.sep
    assert not os.path.normcase(os.path.abspath(B.BUILD_ROOT)).startswith(project)


def test_the_extension_is_taken_from_the_project():
    assert B.EXTENSION_SOURCE == os.path.join(os.path.dirname(_run.ROOT), "extension")
    info = B.check_extension(record_path=os.path.join(tempfile.mkdtemp(), "none.json"))
    assert info["version"] and info["files"] >= 3 and len(info["fingerprint"]) == 64


def test_changed_files_under_a_shipped_version_are_refused():
    base = tempfile.mkdtemp(prefix="tta_build_")
    src = make_extension(os.path.join(base, "ext"), version="0.3.0")
    record = os.path.join(base, "record.json")
    first = B.check_extension(src, record)
    B.remember_extension(first, record)
    assert B.check_extension(src, record) == first           # same files: fine
    with open(os.path.join(src, "content.js"), "a") as fh:
        fh.write("// changed")
    try:
        B.check_extension(src, record)
        raise AssertionError("a changed extension under a shipped version was accepted")
    except SystemExit as stop:
        assert "bump" in str(stop) and "0.3.0" in str(stop)
    assert B.check_extension(src, record, allow_change=True)["version"] == "0.3.0"
    make_extension(src, version="0.3.1")
    assert B.check_extension(src, record)["version"] == "0.3.1"  # bumped: fine
    data = json.load(open(record))
    assert data["0.3.0"]["program_versions"] == [C.APP_VERSION]


def test_the_addon_hook_takes_one_file_or_none():
    base = tempfile.mkdtemp(prefix="tta_build_")
    assert B.find_addons(os.path.join(base, "missing")) == []
    folder = os.path.join(base, "nvda-addon")
    os.makedirs(folder)
    for name in ("AccessForTikTok-LiveStudio-0.1.nvda-addon",
                 "AccessForTikTok-LiveStudio-0.2.nvda-addon"):
        open(os.path.join(folder, name), "wb").close()
    try:
        B.find_addons(folder)
        raise AssertionError("two add-ons were accepted")
    except SystemExit as stop:
        assert "More than one" in str(stop)
    os.remove(os.path.join(folder, "AccessForTikTok-LiveStudio-0.1.nvda-addon"))
    assert B.find_addons(folder) == [os.path.join(folder,
                                                  "AccessForTikTok-LiveStudio-0.2.nvda-addon")]
    # A file the program would not find by its name is refused, not shipped.
    os.rename(os.path.join(folder, "AccessForTikTok-LiveStudio-0.2.nvda-addon"),
              os.path.join(folder, "other-0.2.nvda-addon"))
    try:
        B.find_addons(folder)
        raise AssertionError("a wrongly named add-on was accepted")
    except SystemExit as stop:
        assert "would not find it" in str(stop)


def test_the_project_ships_the_built_addon():
    """The project ships exactly one: the built LIVE Studio add-on."""
    shipped = B.find_addons()
    if not shipped:
        pytest.skip("The LIVE Studio add-on is not built yet. "
                    "Build it with: python livestudio/tools/build_addon.py --ship")
    assert len(shipped) == 1 and os.path.basename(shipped[0]).startswith(
        "AccessForTikTok-LiveStudio-")


def test_the_version_resource_names_the_program():
    text = B.version_file_text("0.1.0")
    assert "filevers=(0, 1, 0, 0)" in text
    for words in ("'CompanyName', 'TG Studios'", "'ProductName', 'Access for TikTok'",
                  "'OriginalFilename', 'Access for TikTok.exe'"):
        assert words in text, words


def test_nothing_the_program_needs_is_excluded():
    needed = {"wx", "velopack", "cryptography", "accessible_output2", "win32gui", "ctypes",
              "zipfile", "configparser", "json"}
    assert not needed & set(B.EXCLUDES)


def test_nothing_speech_loads_is_excluded():
    """Speech pulls in more than it names: accessible_output2's NVDA and JAWS
    outputs load win32com, and win32com loads win32event. Excluding
    win32event once broke speech in the frozen build (the selftest caught
    it). So: load every module the program loads, in a clean Python, and
    check none of them is excluded."""
    import subprocess
    import sys
    code = ("import sys; import main; from ttaccess import window, speech, appupdate, "
            "lifecycle, nvdaaddon; "
            "from accessible_output2.outputs.nvda import NVDA; "
            "from accessible_output2.outputs.jaws import Jaws; "
            "import accessible_output2.outputs.auto; "
            "print('\\n'.join(sorted(set(m.split('.')[0] for m in sys.modules))))")
    out = subprocess.run([sys.executable, "-c", code], cwd=B.HERE, capture_output=True,
                         text=True, timeout=120)
    assert out.returncode == 0, out.stderr
    loaded = set(out.stdout.split())
    assert "win32event" in loaded or "win32com" in loaded, sorted(loaded)[:20]
    assert not loaded & set(B.EXCLUDES), sorted(loaded & set(B.EXCLUDES))


if __name__ == "__main__":
    _run.main(globals())
