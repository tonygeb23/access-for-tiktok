"""The real Chrome on this computer agrees with browserprefs.

A headless Chrome with a throwaway profile loads the extension unpacked
(tests/chrome_load.mjs, over Chrome's own debugging pipe), closes, and
saves its settings; browserprefs then reads that profile and must say
"Added to Chrome". Chrome's own ID for the folder must be the one
unpacked_id() works out. The person's own Chrome profiles are never read
or touched, and Chrome is muted and never shown.

The whole thing runs on a private desktop (tests/private_run.py), so even
if Chrome ever opened a window it would not appear on the person's screen.
Skipped, with a note, when node or Chrome is not installed.

    python -m pytest tests/test_chrome_real.py    or    python tests/test_chrome_real.py
"""
import json
import os
import shutil
import tempfile

import _run  # noqa: F401
import private_run
from ttaccess import browserprefs as bp
from ttaccess import detect, extinstall

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_EXTENSION = os.path.join(os.path.dirname(_run.ROOT), "extension")


def test_real_chrome_loads_it_and_browserprefs_sees_it():
    node = shutil.which("node")
    chrome = detect.detect_browser(detect.CHROME).path
    if not node or not chrome:
        print("    (node or Chrome is not installed; skipped)")
        return
    work = tempfile.mkdtemp(prefix="tta_chrome_")
    folder = os.path.join(work, "local", "TG Studios", "Access for TikTok", "extension")
    assert extinstall.install(PROJECT_EXTENSION, folder).ok
    user_data = os.path.join(work, "User Data")
    result_path = os.path.join(work, "result.json")
    desk = private_run.Desktop()
    try:
        proc, _pid = private_run.start([node, os.path.join(HERE, "chrome_load.mjs"), chrome,
                                        user_data, folder, result_path], desk.name)
        code = private_run.wait(proc, 90)
    finally:
        desk.close()
    with open(result_path, encoding="utf-8") as fh:
        result = json.load(fh)
    assert code == 0 and result["ok"], (code, result)
    print("    Chrome gave the folder the ID %s" % result["id"])
    assert result["id"] == bp.unpacked_id(folder), (result["id"], bp.unpacked_id(folder))

    status = bp.check_browser(bp.CHROME, folder, user_data=user_data)
    assert status.added, [(f.profile.folder, f.state, f.detail) for f in status.findings]
    finding = status.added[0]
    assert finding.extension_id == result["id"]
    print("    browserprefs says: %s" % " ".join(status.sentences()))

    # And a folder Chrome was never pointed at is not reported as added.
    other = bp.check_browser(bp.CHROME, os.path.join(work, "elsewhere"), user_data=user_data)
    assert not other.added
    shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    _run.main(globals())
