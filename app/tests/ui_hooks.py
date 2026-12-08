"""The install, update and uninstall hooks, run the way Velopack runs them.

    python tests/ui_hooks.py                 the built portable zip in app/dist
    python tests/ui_hooks.py <portable.zip>  another build's portable zip

Velopack's Setup runs the program with --veloapp-install <version>, an
update with --veloapp-updated, and the uninstaller with --veloapp-uninstall,
and expects each to finish in seconds without a window. Velopack only acts
on those when it finds its own layout around the exe (Update.exe beside
current\\), so this unpacks the portable zip into a throwaway folder and
runs the three there, on a private desktop, with TTA_HOME and the temp
folder in the same throwaway place. Nothing is installed or registered with
Windows, the real extension folder is never touched, and no note opens
(TTA_NO_UNINSTALL_NOTE=1). From source there is no layout, so source runs
are not offered: the hooks are covered there by tests/test_lifecycle.py.
"""
import os
import sys
import tempfile
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, ROOT)
import private_run  # noqa: E402
from ttaccess import extinstall  # noqa: E402

PASSED, FAILED = 0, []
NOTE = "Access for TikTok was removed - one more step.txt"


def check(name, cond, detail=""):
    global PASSED
    if cond:
        PASSED += 1
        print("  ok   " + name)
    else:
        FAILED.append(name)
        print("  FAIL " + name, detail)


def main():
    from ttaccess import constants as C
    portable = (sys.argv[1] if len(sys.argv) > 1 else
                os.path.join(ROOT, "dist", "%s-%s-windows.zip" % (C.ZIP_BASENAME, C.APP_VERSION)))
    if not os.path.isfile(portable):
        print("No portable zip at %s. Build first: python tools/build_release.py --offline"
              % portable)
        return 2
    home = tempfile.mkdtemp(prefix="tta_hooks_")
    unpacked = os.path.join(home, "portable")
    with zipfile.ZipFile(portable) as bundle:
        bundle.extractall(unpacked)
    cmd = [os.path.join(unpacked, "current", C.APP_NAME + ".exe")]
    temp = os.path.join(home, "temp")
    os.makedirs(temp)
    env = dict(os.environ, TTA_HOME=home, TEMP=temp, TMP=temp, **private_run.SILENT_ENV)
    folder = os.path.join(home, "local", "extension")
    desk = private_run.Desktop()
    try:
        def hook(*args):
            started = time.monotonic()
            proc, _pid = private_run.start(cmd + list(args), desk.name, env)
            code = private_run.wait(proc, 60)
            return code, time.monotonic() - started

        code, took = hook("--veloapp-install", "0.1.0")
        check("the install hook exits cleanly", code == 0, code)
        check("within seconds", took < 20, "%.1f s" % took)
        check("and puts the extension in its folder",
              extinstall.is_installed(folder), os.listdir(home))
        first = extinstall.fingerprint(folder)

        # An update with a stale folder: one file changed, one extra.
        with open(os.path.join(folder, "background.js"), "a", encoding="utf-8") as fh:
            fh.write("\n// stale")
        with open(os.path.join(folder, "gone.js"), "w", encoding="utf-8") as fh:
            fh.write("// a file the new version does not have")
        code, took = hook("--veloapp-updated", "0.1.0")
        check("the update hook exits cleanly", code == 0, code)
        check("and puts the shipped files back exactly", extinstall.fingerprint(folder) == first)
        check("leaving no sibling folders behind",
              sorted(os.listdir(os.path.dirname(folder))) == ["extension"],
              os.listdir(os.path.dirname(folder)))

        code, took = hook("--veloapp-uninstall", "0.1.0")
        check("the uninstall hook exits cleanly", code == 0, code)
        check("and removes the extension folder", not os.path.exists(folder))
        check("and the program's own folders",
              not os.path.exists(os.path.join(home, "local"))
              and not os.path.exists(os.path.join(home, "roaming")), os.listdir(home))
        note = os.path.join(temp, NOTE)
        check("and writes the note about Chrome (not opened in a test)", os.path.isfile(note))
        if os.path.isfile(note):
            with open(note, encoding="utf-8-sig") as fh:
                text = fh.read()
            check("which says how to remove the card", "chrome://extensions" in text
                  and "Remove, button" in text)
    finally:
        desk.close()
    print("%d passed, %d failed" % (PASSED, len(FAILED)))
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
