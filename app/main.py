"""Access for TikTok, the Windows program: puts the Access for TikTok
extension on this computer, helps add it to Chrome or Edge, and keeps it
up to date.
A free TG Studios program.

    python main.py
    python main.py --selftest --selftest-out report.txt

Shaped after Bearings' main.py (itself from TG Imprint): Velopack first,
then DPI awareness and the taskbar identity before wx loads, one copy at a
time, and a selftest that proves a frozen build really works.
"""

import ctypes
import os
import sys


def _make_dpi_aware():
    """Before wx loads, or Windows stretches a 96 DPI bitmap of the window
    and every glyph is blurry at 150 percent. See TG Imprint's main.py for
    the two quiet traps (c_void_p(-4), and S_OK being 0)."""
    u32 = ctypes.windll.user32
    try:
        u32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        u32.SetProcessDpiAwarenessContext.restype = ctypes.c_bool
        if u32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):
            return
    except Exception:
        pass
    try:
        if ctypes.windll.shcore.SetProcessDpiAwareness(2) == 0:
            return
    except Exception:
        pass
    try:
        u32.SetProcessDPIAware()
    except Exception:
        pass


def _set_taskbar_identity():
    try:
        from ttaccess import constants
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(
            constants.APP_USER_MODEL_ID)
    except Exception:
        pass


def _velopack_first():
    """Velopack's install, update and uninstall hooks run this executable
    and expect it to exit within seconds; run() does that exit itself. So
    this comes before anything else, and the hooks import nothing heavy.

    After install and after update the extension files are copied into the
    stable folder, so they are there before the window is ever opened, and
    an update refreshes them at once. Before uninstall the folder is
    removed and a note tells the person to remove the card in Chrome.
    """
    try:
        import velopack
    except Exception:
        return
    from ttaccess import appupdate, lifecycle

    def installed(*_args):
        lifecycle.refresh_extension()

    def uninstalling(*_args):
        lifecycle.before_uninstall()

    def first_run(*args):
        appupdate.note_first_run(args[0] if args else None)

    def restarted(*args):
        appupdate.note_restarted(args[0] if args else None)

    try:
        (velopack.App()
            .on_after_install_fast_callback(installed)
            .on_after_update_fast_callback(installed)
            .on_before_uninstall_fast_callback(uninstalling)
            .on_first_run(first_run)
            .on_restarted(restarted)
            .run())
    except Exception:
        # Never let the updater be why the program will not start.
        pass


_velopack_first()

if sys.platform == "win32":
    _make_dpi_aware()
    _set_taskbar_identity()

import wx  # noqa: E402

from ttaccess import constants as C                 # noqa: E402
from ttaccess import paths                          # noqa: E402
from ttaccess.singleinstance import SingleInstance  # noqa: E402

SELFTEST = "--selftest" in sys.argv


class _NoUpdates:
    """The selftest must not reach the network for an update."""

    def check(self, *a, **k):
        return False, None, "You have the newest version."

    def auto_check(self, *a, **k):
        return False, None, None

    def channel_state(self):
        from ttaccess import appupdate
        return appupdate.channel_state()


def selftest():  # noqa: C901
    """Prove the packaged build works. Every check here is something that
    fails silently when frozen. It never speaks and never opens a browser:
    speech is switched off, and the launcher is replaced by one that only
    records what it was asked to start."""
    import tempfile
    import time

    os.environ["TTA_NO_UPDATE_CHECK"] = "1"
    from ttaccess import speech
    speech.enabled = False

    problems, notes = [], []
    notes.append("version: %s" % C.APP_VERSION)
    notes.append("frozen: %s" % paths.is_frozen())

    # ---- the update channel ------------------------------------------------
    try:
        from ttaccess import appupdate
        import base64
        appupdate._verify(b"probe", base64.b64encode(bytes(64)).decode())
        notes.append("app updates: signature verification working, key %s..."
                     % appupdate.PUBLIC_KEY_B64[:12])
        try:
            import velopack
            probe_asset = velopack.VelopackAsset(C.PACK_ID, "0.0.1", "Full", "probe.nupkg",
                                                 "", "00" * 32, 1, "", "")
            velopack.UpdateInfo(probe_asset, [], False)
            notes.append("velopack: importable, package id %s" % C.PACK_ID)
        except Exception as exc:
            problems.append("velopack is missing or broken in this build: %r" % exc)
        notes.append("app update channel: %s" % appupdate.channel_state())
        notes.append("signed manifest: %s" % appupdate.MANIFEST_URL)
        notes.append("velopack feed: %s" % appupdate.RELEASES_URL)
    except RuntimeError as exc:
        problems.append("app update verification broken: %s" % exc)
    except Exception as exc:
        problems.append("app update check raised: %r" % exc)

    try:
        import cryptography
        notes.append("cryptography: %s" % cryptography.__version__)
    except Exception as exc:
        problems.append("cryptography is missing: %r" % exc)

    # ---- speech: import and build only, never speak ---------------------------
    ok, sentence = speech.library_status()
    (notes if ok else problems).append("speech: %s" % sentence)

    # ---- the bundled extension, and putting it in place -----------------------
    from ttaccess import extinstall, lifecycle
    bundled = paths.bundled_extension_dir()
    manifest = extinstall.read_manifest(bundled)
    if manifest is None:
        problems.append("the bundled extension has no readable manifest.json at %s" % bundled)
    else:
        digest, count = extinstall.fingerprint(bundled)
        notes.append("bundled extension: %s %s, %d files, fingerprint %s"
                     % (manifest.get("name"), manifest.get("version"), count, digest[:16]))
        notes.append("minimum browser version: %d" % extinstall.minimum_chrome(bundled))
    result = lifecycle.refresh_extension()
    target = paths.extension_dir()
    if not result.ok:
        problems.append("could not put the extension in place: %s" % result.message)
    elif extinstall.fingerprint(target)[0] != extinstall.fingerprint(bundled)[0]:
        problems.append("the extension folder %s does not match the bundled files" % target)
    else:
        notes.append("extension folder: %s (%s)" % (target, result.message))
    again = lifecycle.refresh_extension()
    if again.changed:
        problems.append("a second refresh rewrote identical files")

    # ---- HOOK: Access for TikTok LIVE Studio, the NVDA add-on (not built yet) ----
    from ttaccess import nvdaaddon
    addon = nvdaaddon.find_addon()
    if addon is None:
        notes.append("nvda add-on hook: no add-on bundled, so Step 5 is hidden")
    else:
        info = nvdaaddon.addon_manifest(addon)
        if info is None:
            problems.append("the bundled NVDA add-on %s cannot be read" % addon)
        else:
            notes.append("nvda add-on: %s %s bundled at %s"
                         % (info.get("name"), info.get("version"), addon))

    # ---- detection, read only --------------------------------------------------
    try:
        from ttaccess import browserprefs, detect
        report = detect.check_all(minimum_browser=extinstall.minimum_chrome(bundled))
        for found in report.items:
            notes.append("detect %s: %s %s" % (found.key, found.status, found.version))
        for key, browser in browserprefs.BROWSERS.items():
            status = browserprefs.check_browser(browser, target)
            notes.append("prefs %s: %s" % (key, " ".join(status.sentences())))
    except Exception as exc:
        import traceback
        problems.append("detection raised: %r\n%s" % (exc, traceback.format_exc()))

    # ---- the window ------------------------------------------------------------
    app = wx.App(redirect=False)
    launched = []
    try:
        from ttaccess.window import MainFrame
        frame = MainFrame(launch=launched.append, open_target=launched.append,
                          updater=_NoUpdates(), extension_result=result, folder=target)
        frame.Show()
        started = time.monotonic()

        def tick():
            if frame.report is not None or time.monotonic() - started > 20:
                app.ExitMainLoop()
                return
            wx.CallLater(100, tick)
        wx.CallLater(100, tick)
        app.MainLoop()
        if frame.report is None:
            problems.append("the window never finished checking the computer")
        else:
            notes.append("window: %d rows in What you need; status: %s"
                         % (frame.needs.GetItemCount(),
                            frame.added_field.GetValue().replace("\n", " / ")))
        if not frame.GetIcons().GetIconCount():
            problems.append("the window has no icon")
        else:
            notes.append("window icon sizes: %d" % frame.GetIcons().GetIconCount())
        frame.open_extensions_page()
        frame.open_tiktok()
        notes.append("would launch: %r" % launched)
        if launched and C.TIKTOK_URL not in launched[-1]:
            problems.append("Open TikTok asked for %r" % (launched[-1],))
        frame.closing = True
        frame.poll.Stop()
        frame.reader_timer.Stop()
    except Exception as exc:
        import traceback
        problems.append("the window could not be built: %r\n%s" % (exc, traceback.format_exc()))

    report_lines = ["  " + line for line in notes] + [""]
    report_lines += ["PROBLEM: %s" % p for p in problems]
    report_lines.append("SELFTEST FAILED" if problems else "SELFTEST PASSED")
    text = "\n".join(report_lines)
    out = None
    for i, arg in enumerate(sys.argv):
        if arg == "--selftest-out" and i + 1 < len(sys.argv):
            out = sys.argv[i + 1]
    if out is None:
        out = os.path.join(tempfile.gettempdir(), "access-for-tiktok-selftest.txt")
    try:
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    except OSError:
        pass
    if sys.stdout:
        print(text)
    return 1 if problems else 0


class AccessForTikTokApp(wx.App):
    def __init__(self, instance, extension_result, **kw):
        self.instance = instance
        self.extension_result = extension_result
        self.frame = None
        super().__init__(**kw)

    def OnInit(self):
        self.SetAppName(C.APP_NAME)
        self.SetVendorName(C.VENDOR)
        from ttaccess import appupdate
        from ttaccess.window import MainFrame
        self.frame = MainFrame(extension_result=self.extension_result)
        self.instance.tag_window(self.frame)
        self.frame.Show()
        self.SetTopWindow(self.frame)
        if appupdate.RESTARTED_AFTER_UPDATE:
            wx.CallLater(1500, self.frame.announce_help,
                         "%s was updated to version %s." % (C.APP_NAME, C.APP_VERSION))
        wx.CallLater(20000, self.frame.auto_check)
        return True


def main():
    if SELFTEST:
        try:
            code = selftest()
        except Exception:
            import traceback
            traceback.print_exc()
            code = 1
        if sys.stdout:
            sys.stdout.flush()
        os._exit(code)

    instance = SingleInstance(C.INSTANCE_SLUG)
    if instance.already_running:
        if instance.raise_existing():
            return 0
        app = wx.App(redirect=False)  # noqa: F841
        from ttaccess.window import show_note
        show_note(None, C.APP_NAME, "%s is already running.\n\nPress Alt+Tab to switch "
                  "to it." % C.APP_NAME)
        return 0

    from ttaccess import lifecycle
    result = lifecycle.refresh_extension()
    app = AccessForTikTokApp(instance, result, redirect=False)
    app.MainLoop()
    instance.release()
    return 0


if __name__ == "__main__":
    sys.exit(main())
