"""Run a program on a private Windows desktop and wait for it.

    python tests/private_run.py [--timeout S] [--home DIR] -- <program> [args...]

Copied from Bearings' tests/private_run.py; the names and SILENT_ENV changed.

For the frozen build's selftest, which builds a real window: it must never
appear on the desktop the user is working on. The whole process is started
there (STARTUPINFO.lpDesktop). The program gets a throwaway TTA_HOME unless
one is given, so the real extension folder and settings are never touched,
and the exit code is passed back.
"""
import os
import subprocess
import sys
import tempfile
import time


#: Everything a whole program started by a test needs to stay silent and
#: harmless: no screen reader speech, no update check, no uninstall note.
SILENT_ENV = {
    "TTA_NO_SPEECH": "1",
    "TTA_NO_UPDATE_CHECK": "1",
    "TTA_NO_UNINSTALL_NOTE": "1",
}

MUTEX = "Local\\TGStudios.AccessForTikTok.SingleInstance"


def app_running():
    """Whether a copy of Access for TikTok already holds the one-copy lock in
    this session. The lock is per session, not per desktop."""
    import ctypes
    kernel32 = ctypes.windll.kernel32
    kernel32.OpenMutexW.restype = ctypes.c_void_p
    handle = kernel32.OpenMutexW(0x00100000, False, MUTEX)
    if handle:
        kernel32.CloseHandle(ctypes.c_void_p(handle))
        return True
    return False


class Desktop:
    def __init__(self, name=None):
        import win32con
        import win32service
        self.name = name or "tta_run_%d_%d" % (os.getpid(), int(time.time() * 1000) % 100000)
        self.handle = win32service.CreateDesktop(self.name, 0, win32con.GENERIC_ALL, None)

    def close(self):
        try:
            self.handle.CloseDesktop()
        except Exception:
            pass


def start(cmd, desktop_name, env=None):
    """Start cmd (a list) on the named desktop. Returns (process handle, pid)."""
    import win32process
    si = win32process.STARTUPINFO()
    si.lpDesktop = desktop_name
    line = subprocess.list2cmdline(cmd)
    proc, _thread, pid, _tid = win32process.CreateProcess(
        None, line, None, None, False, 0, env or dict(os.environ), None, si)
    return proc, pid


def wait(proc, seconds):
    import win32event
    import win32process
    if win32event.WaitForSingleObject(proc, int(seconds * 1000)) != win32event.WAIT_OBJECT_0:
        win32process.TerminateProcess(proc, 3)
        return None
    return win32process.GetExitCodeProcess(proc)


def main(argv):
    timeout, home = 180, None
    if "--" not in argv:
        raise SystemExit(__doc__)
    split = argv.index("--")
    opts, cmd = argv[:split], argv[split + 1:]
    for i, word in enumerate(opts):
        if word == "--timeout":
            timeout = float(opts[i + 1])
        if word == "--home":
            home = opts[i + 1]
    env = dict(os.environ)
    env["TTA_HOME"] = home or tempfile.mkdtemp(prefix="tta_run_")
    env.update(SILENT_ENV)
    desk = Desktop()
    try:
        proc, _pid = start(cmd, desk.name, env)
        code = wait(proc, timeout)
    finally:
        time.sleep(0.5)
        desk.close()
    if code is None:
        print("TIMED OUT after %ss: the program was stopped" % timeout)
        return 3
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
