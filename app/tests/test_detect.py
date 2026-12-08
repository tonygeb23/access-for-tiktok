"""Finding NVDA, Chrome and Edge, on made-up computers (tests/fakes.py).

The last test reads the real computer, read only, and only checks that
the answers are well formed: what is installed here is not the test's
business.

    python -m pytest tests/test_detect.py    or    python tests/test_detect.py
"""
import _run  # noqa: F401
from fakes import (CHROME_EXE, EDGE_EXE, ENV, LOCAL, NVDA_EXE, PF, UNINSTALL, APP_PATHS,
                   FakeSystem, machine)
from ttaccess import detect
from ttaccess import constants as C


def test_parse_numbers():
    assert detect.parse_numbers("2026.3.1rc1") == (2026, 3, 1)
    assert detect.parse_numbers("2024.1.0.31547") == (2024, 1, 0, 31547)
    assert detect.parse_numbers("131.0.6778.86") == (131, 0, 6778, 86)
    assert detect.parse_numbers("") == ()
    assert detect.parse_numbers(None) == ()
    assert detect.parse_numbers("NVDA 2024.1") == ()      # words first: no numbers


def test_a_typical_computer_is_ready():
    report = detect.check_all(machine(), minimum_browser=111)
    assert [f.status for f in report.items] == [detect.READY] * 3
    assert report.ready
    assert report.summary() == "Everything Access for TikTok needs is here."
    assert report.nvda.version == "2024.1"
    assert report.nvda.sentence == "NVDA 2024.1 is installed. That is supported."
    assert report.chrome.path == CHROME_EXE
    assert report.chrome.sentence == "Google Chrome 131.0.6778.86 is installed. That is supported."
    assert [b.key for b in report.browsers] == ["chrome", "edge"]
    assert not any(f.needs_download for f in report.items)


def test_nvda_too_old_offers_the_download():
    found = detect.detect_nvda(machine(nvda="2023.3.4.30000"))
    assert found.status == detect.TOO_OLD and found.needs_download and not found.supported
    assert "needs NVDA 2024.1 or later" in found.sentence
    assert found.download_url == "https://www.nvaccess.org/download/"


def test_nvda_exactly_the_minimum_is_fine():
    found = detect.detect_nvda(machine(nvda="2024.1.0.1"))
    assert found.status == detect.READY
    assert C.MIN_NVDA == (2024, 1)


def test_nvda_missing():
    found = detect.detect_nvda(machine(nvda=None))
    assert found.status == detect.NOT_FOUND and found.needs_download
    assert found.sentence.startswith("NVDA was not found on this computer.")
    report = detect.check_all(machine(nvda=None), minimum_browser=111)
    assert not report.ready
    assert report.summary() == "Still needed: NVDA 2024.1 or later."


def test_a_portable_nvda_is_found_running():
    system = machine(nvda=None)
    portable = r"D:\Tools\nvda\nvda.exe"
    system.running["nvda.exe"] = portable
    system.files[portable] = "2025.2.0.40000"
    found = detect.detect_nvda(system)
    assert found.installed and found.portable and found.supported
    assert found.path == portable
    assert found.sentence == "A portable copy of NVDA 2025.2 is running. That is supported."


def test_nvda_on_disk_beats_a_stale_uninstall_entry():
    system = machine(nvda="2023.1.0.27913")
    system.files[NVDA_EXE] = "2024.4.0.35000"
    found = detect.detect_nvda(system)
    assert found.supported and found.version == "2024.4", found.version
    assert "nvda.exe at" in found.source


def test_nvda_shows_its_own_version_words():
    system = machine(nvda="2026.3.1.58275")
    system.products[NVDA_EXE] = "2026.3.1rc1"
    found = detect.detect_nvda(system)
    assert found.version == "2026.3.1rc1"
    assert found.sentence == "NVDA 2026.3.1rc1 is installed. That is supported."


def test_nvda_found_only_through_its_uninstall_folder():
    system = FakeSystem(registry={
        ("HKLM", UNINSTALL + r"\NVDA", "DisplayVersion", 32): "2024.2.0.1",
        ("HKLM", UNINSTALL + r"\NVDA", "UninstallString", 32): r'"E:\Apps\NVDA\uninstall.exe"',
    }, files={r"E:\Apps\NVDA\nvda.exe": "2024.2.0.1"}, env=ENV)
    found = detect.detect_nvda(system)
    assert found.supported and found.path == r"E:\Apps\NVDA\nvda.exe"


def test_nvda_with_no_readable_version():
    system = FakeSystem(registry={("HKCU", UNINSTALL + r"\NVDA", "DisplayName", None): "NVDA"},
                        env=ENV)
    found = detect.detect_nvda(system)
    assert found.installed and found.status == detect.TOO_OLD
    assert "could not be read" in found.sentence


def test_chrome_too_old_but_edge_is_fine():
    report = detect.check_all(machine(chrome="110.0.5481.100"), minimum_browser=111)
    assert report.chrome.status == detect.TOO_OLD and report.chrome.needs_download
    assert report.chrome.sentence.endswith("Microsoft Edge works too, and it is ready.")
    assert report.ready and [b.key for b in report.browsers] == ["edge"]


def test_the_minimum_comes_from_the_caller():
    """check_all is handed the extension's minimum_chrome_version."""
    report = detect.check_all(machine(chrome="119.0.1.1", edge="119.0.1.1"), minimum_browser=120)
    assert report.chrome.status == detect.TOO_OLD and report.edge.status == detect.TOO_OLD
    assert "version 120 or later" in report.chrome.sentence
    assert report.edge.needs_download
    assert report.summary() == "Still needed: Google Chrome 120 or later, or Microsoft Edge."


def test_no_browsers_at_all():
    report = detect.check_all(machine(chrome=None, edge=None), minimum_browser=111)
    assert report.chrome.status == detect.NOT_FOUND and report.chrome.needs_download
    assert report.edge.status == detect.OPTIONAL and not report.edge.needs_download
    assert report.edge.sentence.startswith("Microsoft Edge was not found.")
    assert not report.ready


def test_chrome_installed_for_one_user_only():
    per_user = LOCAL + r"\Google\Chrome\Application\chrome.exe"
    system = machine(chrome=None, extra_files={per_user: "140.0.1.2"})
    found = detect.detect_browser(detect.CHROME, system, 111)
    assert found.supported and found.path == per_user


def test_chrome_from_hkcu_app_paths():
    path = r"F:\Portable\Chrome\chrome.exe"
    system = machine(chrome=None, extra_registry={("HKCU", APP_PATHS + r"\chrome.exe", ""): path},
                     extra_files={path: "150.0.0.1"})
    found = detect.detect_browser(detect.CHROME, system, 111)
    assert found.supported and found.path == path


def test_the_beacon_alone_is_not_trusted():
    """BLBeacon can outlive an uninstall, so without the exe it means nothing."""
    system = machine(chrome=None,
                     extra_registry={("HKCU", r"Software\Google\Chrome\BLBeacon", "version"):
                                     "140.0.0.0"})
    found = detect.detect_browser(detect.CHROME, system, 111)
    assert not found.installed and found.status == detect.NOT_FOUND


def test_the_beacon_fills_in_an_unreadable_exe():
    system = machine(extra_registry={("HKCU", r"Software\Google\Chrome\BLBeacon", "version"):
                                     "141.0.0.0"})
    system.files[CHROME_EXE] = None          # there, but no version block
    found = detect.detect_browser(detect.CHROME, system, 111)
    assert found.supported and found.version == "141.0.0.0"
    assert "BLBeacon" in found.source


def test_edge_found_in_program_files_x86():
    system = machine(edge=None, extra_files={EDGE_EXE: "130.0.1.1"})
    found = detect.detect_browser(detect.EDGE, system, 111)
    assert found.supported and found.path == EDGE_EXE


def test_reading_this_computer_is_well_formed():
    """Read only. Whatever is installed, every answer has a status word and
    a sentence, and nothing raises."""
    report = detect.check_all(minimum_browser=111)
    for found in report.items:
        assert found.status in (detect.READY, detect.TOO_OLD, detect.NOT_FOUND, detect.OPTIONAL)
        assert found.sentence.endswith(".")
        print("    this computer: %s %s %s" % (found.name, found.status, found.version))
    assert PF  # the fakes module is importable alongside the real one


if __name__ == "__main__":
    _run.main(globals())
