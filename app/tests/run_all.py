"""Every test, one after another, and a total at the end.

    python tests/run_all.py                                  unit tests, then the window tests
    python tests/run_all.py --exe "<Access for TikTok.exe>"  also the frozen selftest and the
                                                             launch test on a build

Adapted from Bearings' tests/run_all.py. The unit tests run under pytest
(test_chrome_real starts a headless, muted Chrome on a private desktop with
a throwaway profile). The window tests (ui_*.py) each move themselves to a
private desktop and are run one file at a time. ui_launch starts the whole
program, which takes the one-copy lock for the session, so it is refused,
not run, while another copy of Access for TikTok is running. Nothing
speaks: speech, the update check and the uninstall note are off throughout.
"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import private_run  # noqa: E402

UI = ("ui_window.py", "ui_launch.py")
REFUSED = "refused: another copy of Access for TikTok is running"


def silent_env():
    env = dict(os.environ)
    env.update(private_run.SILENT_ENV)
    return env


def run_launch(args):
    if private_run.app_running():
        print("REFUSED: Access for TikTok is already running in this session; ui_launch "
              "would collide with its one-copy lock. Close it and run again.")
        return REFUSED
    return subprocess.run([sys.executable, os.path.join(HERE, "ui_launch.py")] + args,
                          cwd=ROOT, env=silent_env()).returncode


def run_selftest(exe):
    report = os.path.join(tempfile.mkdtemp(prefix="tta_selftest_"), "report.txt")
    code = subprocess.run([sys.executable, os.path.join(HERE, "private_run.py"), "--", exe,
                           "--selftest", "--selftest-out", report], cwd=ROOT).returncode
    if os.path.exists(report):
        with open(report, encoding="utf-8") as fh:
            print(fh.read())
    return code


def main(argv):
    results = []
    code = subprocess.run([sys.executable, "-m", "pytest", "-q", "tests"], cwd=ROOT,
                          env=silent_env()).returncode
    results.append(("unit tests (pytest)", code))
    for name in UI:
        print("\n== %s" % name)
        if name == "ui_launch.py":
            results.append((name, run_launch([])))
            continue
        code = subprocess.run([sys.executable, os.path.join(HERE, name)], cwd=ROOT,
                              env=silent_env()).returncode
        results.append((name, code))
    if "--exe" in argv:
        exe = argv[argv.index("--exe") + 1]
        print("\n== the frozen selftest on %s" % exe)
        results.append(("selftest (frozen)", run_selftest(exe)))
        print("\n== ui_launch.py on %s" % exe)
        results.append(("ui_launch.py (frozen)", run_launch([exe])))
        print("\n== ui_hooks.py on the built portable zip")
        code = subprocess.run([sys.executable, os.path.join(HERE, "ui_hooks.py")], cwd=ROOT,
                              env=silent_env()).returncode
        results.append(("ui_hooks.py (install, update, uninstall)", code))
    print("\nSummary")
    for name, code in results:
        word = "ok  " if code == 0 else ("REFUSED" if code == REFUSED else "FAIL")
        print("  %s  %s" % (word, name))
    return 0 if all(code == 0 for _n, code in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
