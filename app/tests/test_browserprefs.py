"""Reading Chrome's and Edge's profile files, against the fixture profiles
in tests/fixtures. Read only: the last test proves not one byte changed.

    python -m pytest tests/test_browserprefs.py    or    python tests/test_browserprefs.py
"""
import hashlib
import os
import tempfile

import _run  # noqa: F401
from fakes import make_user_data
from ttaccess import browserprefs as bp


def _setup(fixture, tmp=None):
    base = tmp or tempfile.mkdtemp(prefix="tta_prefs_")
    folder = os.path.join(base, "local", "TG Studios", "Access for TikTok", "extension")
    elsewhere = os.path.join(base, "Projects", "Access for TikTok", "extension")
    for path in (folder, elsewhere):
        os.makedirs(path, exist_ok=True)
        with open(os.path.join(path, "manifest.json"), "w", encoding="utf-8") as fh:
            fh.write('{"manifest_version": 3, "name": "Access for TikTok", "version": "0.1.0"}')
    user_data = make_user_data(os.path.join(base, "User Data"), fixture, folder, elsewhere)
    return folder, elsewhere, user_data


def _by_folder(status):
    return {f.profile.folder: f for f in status.findings}


def test_profiles_are_named_and_ordered_and_odd_folders_skipped():
    folder, _e, user_data = _setup("mixed")
    profiles = bp.list_profiles(user_data)
    names = [(p.folder, p.name) for p in profiles]
    assert names[:7] == [("Default", "Sam"), ("Profile 1", "Work"), ("Profile 2", "Old style"),
                         ("Profile 3", "Broken"), ("Profile 4", "Other copy"),
                         ("Profile 5", "Developer"), ("Profile 6", "Number reasons")], names
    # Not in Local State but holding Preferences: listed under its folder name.
    assert ("Profile 7", "Profile 7") in names
    folders = [p.folder for p in profiles]
    for skipped in ("Guest Profile", "System Profile", "Crashpad", "Profile 8"):
        assert skipped not in folders, skipped


def test_every_kind_of_profile():
    folder, elsewhere, user_data = _setup("mixed")
    status = bp.check_browser(bp.CHROME, folder, user_data=user_data)
    found = _by_folder(status)
    assert found["Default"].state == bp.ADDED
    assert found["Default"].developer_mode is True
    assert found["Default"].sentence == "Added to Chrome, profile Sam."
    assert found["Profile 1"].state == bp.OFF                 # disable_reasons [1]
    assert "turned off" in found["Profile 1"].sentence
    assert found["Profile 2"].state == bp.OFF                 # old Chrome: state 0
    assert found["Profile 2"].developer_mode is False
    assert found["Profile 3"].state == bp.UNREADABLE
    assert found["Profile 3"].sentence.startswith("Could not read Chrome profile Broken just now.")
    assert found["Profile 4"].state == bp.ELSEWHERE
    assert found["Profile 4"].other_path == elsewhere
    assert "does not get fixes from this program" in found["Profile 4"].sentence
    assert found["Profile 5"].state == bp.ABSENT
    assert found["Profile 5"].developer_mode is True
    assert found["Profile 6"].state == bp.OFF                 # disable_reasons 1
    assert found["Profile 7"].state == bp.ADDED               # location 8, command line
    assert [f.profile.name for f in status.added] == ["Sam", "Profile 7"]


def test_the_status_lines_skip_profiles_without_it():
    folder, _e, user_data = _setup("mixed")
    lines = bp.check_browser(bp.CHROME, folder, user_data=user_data).sentences()
    assert lines[0] == "Added to Chrome, profile Sam."
    assert not any("Developer" in line for line in lines)      # absent: not listed


def test_one_profile_without_it():
    folder, _e, user_data = _setup("single")
    status = bp.check_browser(bp.CHROME, folder, user_data=user_data)
    assert status.sentences() == ["Not added to Chrome, profile Person 1, yet."]
    assert status.findings[0].developer_mode is None          # never set: not known


def test_two_profiles_without_it_and_a_broken_local_state():
    folder, _e, user_data = _setup("two_absent")
    status = bp.check_browser(bp.EDGE, folder, user_data=user_data)
    assert [p.folder for p in status.profiles] == ["Default", "Profile 1"]
    assert status.sentences() == ["Not added to Edge yet, in any of its 2 profiles."]


def test_a_browser_that_is_not_there():
    status = bp.check_browser(bp.EDGE, "C:\\x", user_data=os.path.join(tempfile.mkdtemp(), "no"))
    assert not status.exists
    assert status.sentences() == ["Not added to Edge yet."]


def test_the_user_data_folder_is_found_from_localappdata():
    assert bp.user_data_dir(bp.CHROME, "C:\\L") == "C:\\L\\Google\\Chrome\\User Data"
    assert bp.user_data_dir(bp.EDGE, "C:\\L") == "C:\\L\\Microsoft\\Edge\\User Data"


def test_the_path_written_another_way_still_matches():
    base = tempfile.mkdtemp(prefix="tta_prefs_")
    folder = os.path.join(base, "local", "extension")
    os.makedirs(folder)
    other = folder.upper().replace("\\", "/") + "/"
    user_data = make_user_data(os.path.join(base, "User Data"), "other_spelling", folder,
                               other_spelling=other)
    status = bp.check_browser(bp.CHROME, folder, user_data=user_data)
    assert status.findings[0].state == bp.ADDED


def test_same_folder():
    assert bp.same_folder("C:\\A\\B", "c:/a/b/")
    assert not bp.same_folder("C:\\A\\B", "C:\\A\\B2")
    assert not bp.same_folder("", "C:\\A")


def test_the_unpacked_id_is_chromes():
    # Worked out by hand, the way Chrome does it, for a made-up folder:
    #   digest = hashlib.sha256(r"C:\Users\Example\Access for TikTok\extension"
    #                           .encode("utf-16-le")).hexdigest()[:32]
    #   "".join(chr(ord("a") + int(c, 16)) for c in digest)
    assert bp.unpacked_id(r"C:\Users\Example\Access for TikTok\extension") == \
        "bpojhgoigimgnndponkhjljmppfcpbjo"
    # A lower-case drive letter is upper-cased first, as Chrome does.
    assert bp.unpacked_id(r"c:\Users\Example\Access for TikTok\extension") == \
        "bpojhgoigimgnndponkhjljmppfcpbjo"
    ext_id = bp.unpacked_id(r"C:\Some\Folder")
    assert len(ext_id) == 32 and set(ext_id) <= set("abcdefghijklmnop")


def test_a_manifest_key_decides_the_id():
    import base64
    key = base64.b64encode(b"a public key").decode()
    assert bp.unpacked_id("C:\\anywhere", {"key": key}) == bp._id_from_bytes(b"a public key")


def test_enabled_rules():
    assert bp._enabled({})
    assert bp._enabled({"disable_reasons": []})
    assert bp._enabled({"disable_reasons": 0})
    assert bp._enabled({"state": 1})
    assert not bp._enabled({"disable_reasons": [1]})
    assert not bp._enabled({"disable_reasons": 8192})
    assert not bp._enabled({"state": 0})


def test_a_half_written_file_is_tried_again_then_reported():
    path = os.path.join(tempfile.mkdtemp(), "Preferences")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write('{"extensions":')
    pauses = []
    data, problem = bp.read_json(path, attempts=3, sleep=pauses.append)
    assert data is None and "could not be read" in problem and len(pauses) == 2
    assert bp.read_json(path + "-missing") == (None, "")


def test_reading_never_changes_a_byte():
    folder, _e, user_data = _setup("mixed")

    def snapshot():
        out = {}
        for root, _dirs, files in os.walk(user_data):
            for name in files:
                path = os.path.join(root, name)
                with open(path, "rb") as fh:
                    out[path] = (hashlib.sha256(fh.read()).hexdigest(), os.path.getmtime(path))
        return out
    before = snapshot()
    for _ in range(3):
        bp.check_browser(bp.CHROME, folder, user_data=user_data)
        bp.check_browser(bp.EDGE, folder, user_data=user_data)
    assert snapshot() == before


def test_reading_this_computer_is_well_formed():
    """The real Chrome and Edge profiles, read only, against a folder that is
    not added anywhere."""
    for browser in (bp.CHROME, bp.EDGE):
        status = bp.check_browser(browser, os.path.join(tempfile.mkdtemp(), "nowhere"))
        for line in status.sentences():
            assert line.endswith(".")
        assert not status.added
        print("    this computer, %s: %d profiles" % (browser.short, len(status.profiles)))


if __name__ == "__main__":
    _run.main(globals())
