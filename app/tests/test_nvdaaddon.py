"""HOOK: Access for TikTok LIVE Studio. The add-on is not built; these
tests use a made-up .nvda-addon (a zip with a manifest.ini) and a stand-in
opener, so NVDA's real installer never opens.

    python -m pytest tests/test_nvdaaddon.py    or    python tests/test_nvdaaddon.py
"""
import os
import tempfile
import zipfile

import _run  # noqa: F401
import pytest
from ttaccess import nvdaaddon as A

MANIFEST = ('name = tiktokAccessLiveStudio\n'
            'summary = "Access for TikTok LIVE Studio"\n'
            'version = 0.1.0\n'
            'author = "TG Studios"\n'
            'minimumNVDAVersion = 2025.1\n'
            'lastTestedNVDAVersion = 2026.3\n')


def make_addon(folder, name="AccessForTikTok-LiveStudio-0.1.0.nvda-addon", manifest=MANIFEST):
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, name)
    with zipfile.ZipFile(path, "w") as bundle:
        if manifest is not None:
            bundle.writestr("manifest.ini", manifest)
        bundle.writestr("appModules/tiktok_live_studio.py", "# stand-in")
    return path


def test_the_real_addon_is_bundled_and_readable():
    """The project's nvda-addon folder holds the built add-on, so Step 5 shows."""
    path = A.find_addon()
    if path is None:
        pytest.skip("The LIVE Studio add-on is not built yet. "
                    "Build it with: python livestudio/tools/build_addon.py --ship")
    info = A.addon_manifest(path)
    assert info is not None
    assert info["name"] == "tiktokAccessLiveStudio"
    assert info["summary"] == "Access for TikTok LIVE Studio"
    assert os.path.basename(path) == "AccessForTikTok-LiveStudio-%s.nvda-addon" % info["version"]


def test_an_empty_folder_bundles_nothing():
    """No add-on file, no Step 5."""
    assert A.find_addon(os.path.join(tempfile.mkdtemp(), "nvda-addon")) is None


def test_a_bundled_addon_is_found_and_read():
    folder = os.path.join(tempfile.mkdtemp(), "nvda-addon")
    path = make_addon(folder)
    with open(os.path.join(folder, "readme.txt"), "w") as fh:
        fh.write("not an add-on")
    # Found by its file name: another .nvda-addon beside it is not this one.
    make_addon(folder, "other-0.9.nvda-addon")
    assert A.find_addon(folder) == path
    info = A.addon_manifest(path)
    assert info["name"] == "tiktokAccessLiveStudio" and info["version"] == "0.1.0"
    assert info["summary"] == "Access for TikTok LIVE Studio"


def test_a_broken_file_is_not_read():
    folder = tempfile.mkdtemp()
    bad = os.path.join(folder, "bad.nvda-addon")
    with open(bad, "wb") as fh:
        fh.write(b"not a zip")
    assert A.addon_manifest(bad) is None
    assert A.addon_manifest(make_addon(folder, "empty.nvda-addon", manifest=None)) is None
    assert "could not be read" in A.describe(bad, appdata=folder)


def test_describe_says_whether_nvda_has_it():
    base = tempfile.mkdtemp()
    path = make_addon(os.path.join(base, "nvda-addon"))
    appdata = os.path.join(base, "Roaming")
    assert "does not have" in A.describe(path, appdata=appdata)
    installed = os.path.join(appdata, "nvda", "addons", "tiktokAccessLiveStudio")
    os.makedirs(installed)
    with open(os.path.join(installed, "manifest.ini"), "w", encoding="utf-8") as fh:
        fh.write(MANIFEST.replace("0.1.0", "0.0.9"))
    assert A.installed_version("tiktokAccessLiveStudio", appdata) == "0.0.9"
    assert "install it to update" in A.describe(path, appdata=appdata)
    with open(os.path.join(installed, "manifest.ini"), "w", encoding="utf-8") as fh:
        fh.write(MANIFEST)
    assert A.describe(path, appdata=appdata) == (
        "NVDA has the Access for TikTok LIVE Studio add-on, version 0.1.0.")


def test_install_only_opens_the_file_for_nvda_to_ask():
    path = make_addon(tempfile.mkdtemp())
    opened = []
    ok, sentence = A.offer_install(path, opener=opened.append)
    assert ok and opened == [path]
    assert "asks whether to install" in sentence


def test_an_older_nvda_skips_the_step_and_says_why():
    """LIVE Studio support needs NVDA 2025.1: with an older NVDA, Step 5 says
    so plainly and opens nothing, so NVDA's installer never refuses it."""
    base = tempfile.mkdtemp()
    path = make_addon(os.path.join(base, "nvda-addon"))
    appdata = os.path.join(base, "Roaming")
    for old in ("2024.4", "2024.1.2", "2023.3"):
        sentence = A.describe(path, appdata=appdata, nvda_version=old)
        assert sentence == ("Skipped for now. TikTok LIVE Studio support needs NVDA 2025.1 or "
                            "later, and this computer has NVDA %s. Update NVDA from nvaccess.org, "
                            "then come back to this step." % old), sentence
        opened = []
        ok, said = A.offer_install(path, opener=opened.append, nvda_version=old)
        assert not ok and opened == [] and said == sentence
    for new in ("2025.1", "2025.3.1", "2026.3.1rc1"):
        assert "does not have" in A.describe(path, appdata=appdata, nvda_version=new)
        opened = []
        ok, said = A.offer_install(path, opener=opened.append, nvda_version=new)
        assert ok and opened == [path]
    for unknown in (None, "", "beta"):
        # Not known here: NVDA's own installer checks the version.
        assert "does not have" in A.describe(path, appdata=appdata, nvda_version=unknown)
        ok, _said = A.offer_install(path, opener=[].append, nvda_version=unknown)
        assert ok


def test_the_addon_source_needs_nvda_2025_1():
    """The add-on's keys need NVDA 2025.1 (inputCore.decide_handleRawKey)."""
    source = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__)))), "livestudio", "nvda-addon", "manifest.ini")
    with open(source, encoding="utf-8-sig") as fh:
        info = A._parse_manifest(fh.read())
    assert info["minimumnvdaversion"] == "2025.1"
    assert "needs NVDA 2025.1 or later" in A.too_old(info, "2024.4")
    assert A.too_old(info, "2025.1") == ""


def test_install_without_nvda_says_what_to_do():
    path = make_addon(tempfile.mkdtemp())

    def no_association(_p):
        raise OSError(1155, "No application is associated", path)
    ok, sentence = A.offer_install(path, opener=no_association)
    assert not ok and "Install from external source" in sentence and path in sentence
    ok, sentence = A.offer_install(None, opener=no_association)
    assert not ok and "not part of this copy" in sentence


if __name__ == "__main__":
    _run.main(globals())
