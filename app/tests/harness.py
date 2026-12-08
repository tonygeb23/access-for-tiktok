"""Shared by the tests that open windows. It holds no tests.

Shaped after Bearings' and No Sight Mail's tests/harness.py.

**The whole test process is started again on a private Windows desktop
before any window exists.** That desktop is never displayed. Windows on it
cannot become the foreground window of whoever is using the computer, cannot
take their keystrokes, and raise no accessibility events on their desktop,
so a running screen reader hears nothing. If the move fails, nothing here
runs on the live desktop unless TTA_UI_TESTS_ON_LIVE_DESKTOP=1 says nobody
is using the machine.

Nothing can speak: speech.enabled is False before any window exists. The
settings and the extension folder go to a throwaway TTA_HOME. The real
clipboard is never touched (the window is handed a stand-in), and no
browser is ever started (the window is handed a launcher that records).
"""
import ctypes
import os
import sys
import tempfile
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for path in (ROOT, HERE):
    if path not in sys.path:
        sys.path.insert(0, path)


def _relaunch():
    import subprocess
    import time

    import win32con
    import win32event
    import win32process
    import win32service

    name = "tta_ui_tests_%d" % os.getpid()
    desk = win32service.CreateDesktop(name, 0, win32con.GENERIC_ALL, None)
    log = os.path.join(tempfile.mkdtemp(prefix="tta_log_"), "output.txt")
    si = win32process.STARTUPINFO()
    si.lpDesktop = name
    env = dict(os.environ, TTA_ON_PRIVATE_DESKTOP="1", TTA_TEST_LOG=log,
               TTA_DESKTOP_NAME=name)
    script = os.path.abspath(sys.argv[0])
    cmd = subprocess.list2cmdline([sys.executable, "-u", script] + sys.argv[1:])
    proc, _thread, _pid, _tid = win32process.CreateProcess(
        None, cmd, None, None, False, 0, env, None, si)
    limit = int(os.environ.get("TTA_TEST_TIMEOUT", "300")) * 1000
    if win32event.WaitForSingleObject(proc, limit) != win32event.WAIT_OBJECT_0:
        win32process.TerminateProcess(proc, 3)
        print("TIMED OUT: the test process was stopped")
    code = win32process.GetExitCodeProcess(proc)
    time.sleep(0.2)
    try:
        with open(log, encoding="utf-8", errors="replace") as f:
            sys.stdout.write(f.read())
    except OSError:
        pass
    try:
        desk.CloseDesktop()
    except Exception:
        pass
    sys.stdout.flush()
    os._exit(code)


LIVE = os.environ.get("TTA_UI_TESTS_ON_LIVE_DESKTOP") == "1"
ISOLATED = os.environ.get("TTA_ON_PRIVATE_DESKTOP") == "1"
if ISOLATED:
    _out = open(os.environ["TTA_TEST_LOG"], "a", buffering=1, encoding="utf-8")
    sys.stdout = sys.stderr = _out
elif not LIVE:
    try:
        _relaunch()
    except Exception as exc:      # no private desktop on this machine
        print("could not start on a private desktop: %r" % exc)
        print("refusing to open windows on the desktop you are using")
        os._exit(2)

HOME = os.environ.get("TTA_HOME") or tempfile.mkdtemp(prefix="tta_ui_")
os.environ["TTA_HOME"] = HOME
os.environ["TTA_NO_SPEECH"] = "1"
os.environ["TTA_NO_UPDATE_CHECK"] = "1"
os.environ["TTA_NO_UNINSTALL_NOTE"] = "1"

try:
    ctypes.windll.user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
    ctypes.windll.user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
except Exception:
    pass

import wx  # noqa: E402

from ttaccess import speech  # noqa: E402

speech.enabled = False          # the program can no longer speak, at all
del speech.spoken_log[:]

PASSED = 0
FAILED = []


def check(name, cond, detail=""):
    global PASSED
    if cond:
        PASSED += 1
        print("  ok   " + name)
    else:
        FAILED.append(name)
        print("  FAIL " + name, detail)


class Runner:
    """Feeds a generator of steps from a timer inside the real event loop.
    A step yields wait(name, condition): the runner comes back when the
    condition is true, or fails the step after its time is up."""

    def __init__(self, app, steps, finish=None):
        self.app = app
        self.gen = steps
        self.finish = finish
        self.cond = None
        self.waited = 0
        self.busy = False
        self.timer = wx.Timer()
        self.timer.Bind(wx.EVT_TIMER, self.tick)
        self.timer.Start(40)

    def stop(self):
        self.timer.Stop()
        if self.finish:
            wx.CallAfter(self.finish)
        else:
            wx.CallAfter(self.app.ExitMainLoop)

    def tick(self, evt):
        # A step that opens a modal dialog runs a loop inside the step, and
        # this timer fires inside that loop: never re-enter the generator.
        if self.busy:
            return
        self.busy = True
        try:
            self._tick()
        finally:
            self.busy = False

    def _tick(self):
        try:
            if self.cond is not None:
                if not self.cond[1]():
                    self.waited += 40
                    if self.waited > self.cond[2]:
                        check("timed out waiting for: " + self.cond[0], False)
                        self.cond = None
                    else:
                        return
                self.cond = None
            self.waited = 0
            self.cond = next(self.gen)
        except StopIteration:
            self.stop()
        except Exception:
            traceback.print_exc()
            check("test script crashed", False)
            self.stop()


def wait(name, cond, ms=15000):
    return (name, cond, ms)


def pause(ms):
    import time
    end = time.monotonic() + ms / 1000.0
    return ("pause", lambda: time.monotonic() >= end, ms + 2000)


def close_modal_later(record, attempts=100):
    """While a modal dialog runs its own loop, find it, write down its title
    and its focused text, and press its cancel button."""
    def look(n=attempts):
        for w in wx.GetTopLevelWindows():
            if isinstance(w, wx.Dialog) and w.IsModal():
                focus = wx.Window.FindFocus()
                record.append({
                    "title": w.GetTitle(),
                    "text": focus.GetValue() if isinstance(focus, wx.TextCtrl) else "",
                    "focus_is_text": isinstance(focus, wx.TextCtrl),
                    "buttons": [c.GetLabel() for c in _all_children(w)
                                if isinstance(c, wx.Button)],
                })
                w.EndModal(wx.ID_CANCEL)
                return
        if n > 0:
            wx.CallLater(50, look, n - 1)
    wx.CallLater(50, look)


def _all_children(window):
    out = []
    for child in window.GetChildren():
        out.append(child)
        out.extend(_all_children(child))
    return out


# --------------------------------------------------------------- MSAA ---

def msaa(hwnd):
    """(name, role) as a screen reader gets them through MSAA."""
    import comtypes.client  # noqa: F401
    from comtypes import POINTER
    from comtypes.automation import VARIANT
    import comtypes.gen  # noqa: F401
    try:
        from comtypes.gen.Accessibility import IAccessible
    except ImportError:
        comtypes.client.GetModule("oleacc.dll")
        from comtypes.gen.Accessibility import IAccessible
    oleacc = ctypes.oledll.oleacc
    pacc = POINTER(IAccessible)()
    OBJID_CLIENT = -4
    iid = IAccessible._iid_
    oleacc.AccessibleObjectFromWindow(ctypes.c_void_p(hwnd), ctypes.c_long(OBJID_CLIENT),
                                      ctypes.byref(iid), ctypes.byref(pacc))
    child = VARIANT(0)
    try:
        name = pacc.accName(child)
    except Exception:
        name = None
    try:
        role = pacc.accRole(child)
    except Exception:
        role = None
    return name, role


def screenshot(window, path):
    """PrintWindow into a PNG, so the window can be looked at. Works on a
    private desktop, where nothing is ever drawn to a screen."""
    hwnd = window.GetHandle()
    rect = window.GetRect()
    w, h = rect.width, rect.height
    user32, gdi32 = ctypes.windll.user32, ctypes.windll.gdi32
    hdc_window = user32.GetWindowDC(ctypes.c_void_p(hwnd))
    hdc = gdi32.CreateCompatibleDC(ctypes.c_void_p(hdc_window))
    bmp = gdi32.CreateCompatibleBitmap(ctypes.c_void_p(hdc_window), w, h)
    gdi32.SelectObject(ctypes.c_void_p(hdc), ctypes.c_void_p(bmp))
    user32.PrintWindow(ctypes.c_void_p(hwnd), ctypes.c_void_p(hdc), 2)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [("biSize", ctypes.c_uint32), ("biWidth", ctypes.c_int32),
                    ("biHeight", ctypes.c_int32), ("biPlanes", ctypes.c_uint16),
                    ("biBitCount", ctypes.c_uint16), ("biCompression", ctypes.c_uint32),
                    ("biSizeImage", ctypes.c_uint32), ("biXPelsPerMeter", ctypes.c_int32),
                    ("biYPelsPerMeter", ctypes.c_int32), ("biClrUsed", ctypes.c_uint32),
                    ("biClrImportant", ctypes.c_uint32)]
    header = BITMAPINFOHEADER()
    header.biSize = ctypes.sizeof(header)
    header.biWidth, header.biHeight = w, -h
    header.biPlanes, header.biBitCount = 1, 32
    buf = ctypes.create_string_buffer(w * h * 4)
    gdi32.GetDIBits(ctypes.c_void_p(hdc), ctypes.c_void_p(bmp), 0, h, buf,
                    ctypes.byref(header), 0)
    gdi32.DeleteObject(ctypes.c_void_p(bmp))
    gdi32.DeleteDC(ctypes.c_void_p(hdc))
    user32.ReleaseDC(ctypes.c_void_p(hwnd), ctypes.c_void_p(hdc_window))
    try:
        from PIL import Image
        Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB").save(path)
        return path
    except Exception:
        return None


def finish():
    print("%d passed, %d failed" % (PASSED, len(FAILED)))
    for name in FAILED:
        print("  failed: " + name)
    sys.stdout.flush()
    os._exit(1 if FAILED else 0)
