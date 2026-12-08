"""The whole program, started as people start it, on a private desktop.

    python tests/ui_launch.py              runs python main.py
    python tests/ui_launch.py <exe>        runs a built Access for TikTok.exe instead

Adapted from Bearings' tests/ui_launch.py. One copy at a time: a second
launch finds the first, reopens it and leaves at once. The window is called
Access for TikTok, puts the extension files in its (throwaway) folder at start,
closes cleanly and leaves no process behind. Speech, the update check and
the uninstall note are off (private_run.SILENT_ENV); TTA_HOME keeps the real
extension folder and settings untouched.
"""
import os
import sys
import tempfile
import time

import psutil
import win32con
import win32gui

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
import private_run  # noqa: E402

TAG = "TGStudios.AccessForTikTok.MainWindow"
PASSED, FAILED = 0, []


def check(name, cond, detail=""):
    global PASSED
    if cond:
        PASSED += 1
        print("  ok   " + name)
    else:
        FAILED.append(name)
        print("  FAIL " + name, detail)


def tagged_windows(desk_name):
    """Top level windows on that desktop carrying the app's SetProp tag,
    found the way singleinstance.py finds them (GetPropW)."""
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    user32.OpenDesktopW.restype = wintypes.HANDLE
    user32.GetPropW.argtypes = [wintypes.HWND, wintypes.LPCWSTR]
    user32.GetPropW.restype = wintypes.HANDLE
    hdesk = user32.OpenDesktopW(desk_name, 0, False, 0x0040 | 0x0001)   # ENUMERATE | READOBJECTS
    found = []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def visit(hwnd, _lparam):
        if user32.GetPropW(hwnd, TAG):
            found.append(hwnd)
        return True
    try:
        user32.EnumDesktopWindows(wintypes.HANDLE(hdesk), visit, 0)
    finally:
        user32.CloseDesktop(wintypes.HANDLE(hdesk))
    return found


def wait_for(cond, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        value = cond()
        if value:
            return value
        time.sleep(0.25)
    return cond()


def alive(pid):
    try:
        return psutil.Process(pid).is_running() and psutil.Process(pid).status() != psutil.STATUS_ZOMBIE
    except psutil.Error:
        return False


def _this_test_and_its_parents():
    """This test and the processes that started it. Their command lines carry
    the exe's path as an argument (run_all.py --exe <exe>, ui_launch.py <exe>),
    so a match on the command line alone finds them too, and the clean-up
    below once killed the test itself."""
    pids = {os.getpid()}
    try:
        for parent in psutil.Process().parents():
            pids.add(parent.pid)
    except psutil.Error:
        pass
    return pids


def leftovers(exe_or_script, started_after):
    """Processes of this program started by this test that are still alive."""
    out = []
    needle = os.path.normcase(os.path.abspath(exe_or_script))
    skip = _this_test_and_its_parents()
    for proc in psutil.process_iter(["name", "cmdline", "create_time"]):
        try:
            if proc.pid in skip:
                continue
            line = os.path.normcase(" ".join(proc.info["cmdline"] or []))
            if needle in line and proc.info["create_time"] >= started_after - 1:
                out.append((proc.pid, proc.info["name"]))
        except Exception:
            continue
    return out


def main():
    if private_run.app_running():
        print("REFUSED: Access for TikTok is already running in this session (the one-copy "
              "lock is held). Close it, or wait for the other test run, then try again.")
        return 2
    exe = sys.argv[1] if len(sys.argv) > 1 else None
    target = exe or os.path.join(ROOT, "main.py")
    cmd = [exe] if exe else [sys.executable, target]
    home = tempfile.mkdtemp(prefix="tta_launch_")
    env = dict(os.environ, TTA_HOME=home, **private_run.SILENT_ENV)
    desk = private_run.Desktop()
    started = time.time()
    first = second = None
    try:
        first, first_pid = private_run.start(cmd, desk.name, env)
        windows = wait_for(lambda: tagged_windows(desk.name), 40)
        check("the first launch opens one tagged window", len(windows) == 1, windows)
        hwnd = windows[0] if windows else None
        title = wait_for(lambda: hwnd and win32gui.GetWindowText(hwnd), 20)
        check("its title is Access for TikTok", title == "Access for TikTok", title)
        manifest = os.path.join(home, "local", "extension", "manifest.json")
        check("the extension files were put in place at start",
              wait_for(lambda: os.path.isfile(manifest), 20), manifest)
        check("and nowhere else: no other folder in the throwaway home",
              sorted(os.listdir(home)) in (["local"], ["local", "roaming"]), os.listdir(home))
        time.sleep(3)

        second, _second_pid = private_run.start(cmd, desk.name, env)
        code = private_run.wait(second, 30)
        check("a second launch leaves by itself, at once and cleanly", code == 0, code)
        check("the first copy is still running", alive(first_pid))
        check("and there is still exactly one window", len(tagged_windows(desk.name)) == 1)

        if hwnd:
            win32gui.PostMessage(hwnd, win32con.WM_CLOSE, 0, 0)
        code = private_run.wait(first, 30)
        check("closing the window ends the program cleanly", code == 0, code)
        settings = os.path.join(home, "roaming", "settings.json")
        check("its settings were saved on the way out", os.path.isfile(settings), settings)
        check("the extension folder stays after closing (Chrome loads it)",
              os.path.isfile(manifest))
        time.sleep(2)
        rest = wait_for(lambda: not leftovers(target, started), 15)
        check("no process is left behind", rest is True or not leftovers(target, started),
              leftovers(target, started))
    finally:
        for proc in (first, second):
            try:
                if proc is not None:
                    private_run.wait(proc, 0.1)
            except Exception:
                pass
        for pid, _name in leftovers(target, started):
            try:
                psutil.Process(pid).kill()
            except psutil.Error:
                pass
        desk.close()
    print("%d passed, %d failed" % (PASSED, len(FAILED)))
    return 1 if FAILED else 0


if __name__ == "__main__":
    sys.exit(main())
