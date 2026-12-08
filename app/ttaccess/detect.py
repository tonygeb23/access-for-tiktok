"""Is NVDA here, and Chrome or Edge, and are they new enough? Read only.

Everything this module learns about the computer comes through a System
object, so the tests can hand in a made-up computer (tests/test_detect.py)
and the real one is only one small class. Nothing here installs, downloads
or changes anything.

Where each answer comes from, in the order tried:

NVDA
  1. The NVDA entry in Add or remove programs (HKLM, both registry views,
     and HKCU): DisplayVersion, and DisplayName for the words ("rc1").
  2. nvda.exe itself, found through App Paths, the folder of the uninstall
     entry, or Program Files, and the version written inside it.
  3. A running nvda.exe, which is how a portable copy is found.

Chrome and Edge
  1. The browser's exe, found through App Paths (HKLM and HKCU), Program
     Files, Program Files (x86), or the per-user folder in LocalAppData,
     and the version written inside it.
  2. The browser's own note of its version (BLBeacon in HKCU).
  3. Its entry in Add or remove programs.
"""
import os
import re
from dataclasses import dataclass, field

from . import constants as C

HKLM = "HKLM"
HKCU = "HKCU"

UNINSTALL = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
APP_PATHS = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths"


# ---------------------------------------------------------------- the world

class System:
    """The real computer. Every method answers None rather than raising."""

    def reg_value(self, hive, subkey, name, view=None):
        """A registry value as text. view: 64, 32 or None (the default)."""
        try:
            import winreg
            root = winreg.HKEY_LOCAL_MACHINE if hive == HKLM else winreg.HKEY_CURRENT_USER
            access = winreg.KEY_READ
            if view == 64:
                access |= winreg.KEY_WOW64_64KEY
            elif view == 32:
                access |= winreg.KEY_WOW64_32KEY
            with winreg.OpenKey(root, subkey, 0, access) as key:
                value, _kind = winreg.QueryValueEx(key, name)
            if value is None:
                return None
            return str(value)
        except OSError:
            return None
        except Exception:
            return None

    def file_version(self, path):
        from . import winver
        return winver.file_version(path)

    def product_version(self, path):
        from . import winver
        return winver.product_version_string(path)

    def exists(self, path):
        try:
            return bool(path) and os.path.isfile(path)
        except Exception:
            return False

    def env(self, name):
        return os.environ.get(name, "")

    def running_exe(self, image_name):
        """The full path of a running process called image_name, or None."""
        try:
            return _running_exe(image_name)
        except Exception:
            return None


def _running_exe(image_name):
    import ctypes
    from ctypes import wintypes

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [("dwSize", wintypes.DWORD), ("cntUsage", wintypes.DWORD),
                    ("th32ProcessID", wintypes.DWORD), ("th32DefaultHeapID", ctypes.c_void_p),
                    ("th32ModuleID", wintypes.DWORD), ("cntThreads", wintypes.DWORD),
                    ("th32ParentProcessID", wintypes.DWORD), ("pcPriClassBase", ctypes.c_long),
                    ("dwFlags", wintypes.DWORD), ("szExeFile", ctypes.c_wchar * 260)]

    kernel32 = ctypes.windll.kernel32
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.OpenProcess.restype = wintypes.HANDLE
    snapshot = kernel32.CreateToolhelp32Snapshot(0x00000002, 0)     # TH32CS_SNAPPROCESS
    if not snapshot or snapshot == wintypes.HANDLE(-1).value:
        return None
    try:
        entry = PROCESSENTRY32W()
        entry.dwSize = ctypes.sizeof(entry)
        more = kernel32.Process32FirstW(wintypes.HANDLE(snapshot), ctypes.byref(entry))
        while more:
            if entry.szExeFile.lower() == image_name.lower():
                handle = kernel32.OpenProcess(0x1000, False, entry.th32ProcessID)
                if handle:
                    try:
                        size = wintypes.DWORD(1024)
                        buf = ctypes.create_unicode_buffer(1024)
                        if kernel32.QueryFullProcessImageNameW(wintypes.HANDLE(handle), 0, buf,
                                                               ctypes.byref(size)):
                            return buf.value
                    finally:
                        kernel32.CloseHandle(wintypes.HANDLE(handle))
            more = kernel32.Process32NextW(wintypes.HANDLE(snapshot), ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(wintypes.HANDLE(snapshot))
    return None


# ------------------------------------------------------------------ results

#: Status words, shown in the list beside the sentence.
READY = "Ready"
TOO_OLD = "Too old"
NOT_FOUND = "Not found"
OPTIONAL = "Not needed"


@dataclass
class Found:
    key: str                 # "nvda", "chrome", "edge"
    name: str                # "NVDA", "Google Chrome", "Microsoft Edge"
    installed: bool = False
    version: str = ""        # as shown: "2026.3.1rc1", "158.0.8127.108"
    path: str = ""           # the exe, when known
    source: str = ""         # where the answer came from, for About and tests
    supported: bool = False
    portable: bool = False
    status: str = NOT_FOUND
    sentence: str = ""
    download_url: str = ""
    needs_download: bool = False
    notes: list = field(default_factory=list)


def parse_numbers(text):
    """"2026.3.1rc1" -> (2026, 3, 1). Stops at the first part that is not
    a number, so words after the numbers never count."""
    out = []
    for part in re.split(r"[.\s]", str(text or "").strip()):
        match = re.match(r"(\d+)", part)
        if not match:
            break
        out.append(int(match.group(1)))
        if match.group(1) != part:
            break
    return tuple(out)


# --------------------------------------------------------------------- NVDA

def _uninstall_entry(system, name):
    """(DisplayVersion, DisplayName, UninstallString, where) for an entry in
    Add or remove programs, or Nones."""
    for hive, view in ((HKLM, 64), (HKLM, 32), (HKCU, None)):
        subkey = UNINSTALL + "\\" + name
        version = system.reg_value(hive, subkey, "DisplayVersion", view)
        display = system.reg_value(hive, subkey, "DisplayName", view)
        if version or display:
            uninstall = system.reg_value(hive, subkey, "UninstallString", view) or ""
            return version or "", display or "", uninstall, "%s uninstall entry %s" % (hive, name)
    return None, None, None, None


def _app_path(system, exe_name):
    for hive, view in ((HKLM, 64), (HKLM, 32), (HKCU, None)):
        value = system.reg_value(hive, APP_PATHS + "\\" + exe_name, "", view)
        if value:
            path = value.strip().strip('"')
            if system.exists(path):
                return path
    return None


def _nvda_exe(system, uninstall_string):
    found = _app_path(system, "nvda.exe")
    if found:
        return found
    if uninstall_string:
        folder = os.path.dirname(uninstall_string.strip().strip('"'))
        candidate = os.path.join(folder, "nvda.exe")
        if system.exists(candidate):
            return candidate
    for var in ("ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"):
        base = system.env(var)
        if base:
            candidate = os.path.join(base, "NVDA", "nvda.exe")
            if system.exists(candidate):
                return candidate
    return None


def _nvda_shown(version_numbers, display_name, product_version):
    """The version as NVDA itself writes it: "2026.3.1rc1" where there is
    one, else "2024.1" or "2024.1.2" from the numbers."""
    for text in (product_version, display_name):
        if text:
            match = re.search(r"(\d{4}\.\d+(?:\.\d+)?[A-Za-z0-9]*)", text)
            if match:
                return match.group(1)
    if version_numbers:
        parts = list(version_numbers[:3])
        while len(parts) > 2 and parts[-1] == 0:
            parts.pop()
        return ".".join(str(p) for p in parts)
    return ""


def detect_nvda(system=None, minimum=C.MIN_NVDA):
    system = system or System()
    found = Found(key="nvda", name="NVDA", download_url=C.NVDA_DOWNLOAD_URL)
    version, display, uninstall, where = _uninstall_entry(system, "NVDA")
    exe = _nvda_exe(system, uninstall)
    numbers = parse_numbers(version) if version else ()
    product = ""
    if exe:
        found.path = exe
        product = system.product_version(exe) or ""
        file_numbers = parse_numbers(system.file_version(exe) or "")
        if file_numbers and (not numbers or file_numbers[:2] != numbers[:2]):
            # The program on disk wins over a stale uninstall entry, and the
            # entry's DisplayName is just as stale, so it is not shown.
            numbers = file_numbers
            where = "nvda.exe at %s" % exe
            display = ""
    if where or exe:
        found.installed = True
        found.source = where or "nvda.exe at %s" % exe
    else:
        running = system.running_exe("nvda.exe")
        if running:
            found.installed = True
            found.portable = True
            found.path = running
            product = system.product_version(running) or ""
            numbers = parse_numbers(system.file_version(running) or "")
            found.source = "running nvda.exe at %s" % running
    found.version = _nvda_shown(numbers, display, product)

    need = "%d.%d" % minimum
    if not found.installed:
        found.status = NOT_FOUND
        found.needs_download = True
        found.sentence = ("NVDA was not found on this computer. Access for TikTok is made "
                          "for NVDA %s or later. It is free from nvaccess.org." % need)
        return found
    what = "A portable copy of NVDA" if found.portable else "NVDA"
    verb = "is running" if found.portable else "is installed"
    if not numbers:
        found.supported = False
        found.status = TOO_OLD
        found.needs_download = True
        found.sentence = ("%s %s, but its version could not be read. Access for TikTok needs "
                          "NVDA %s or later." % (what, verb, need))
        return found
    found.supported = tuple(numbers[:2]) >= tuple(minimum)
    shown = "%s %s" % (what, found.version) if found.version else what
    if found.supported:
        found.status = READY
        found.sentence = "%s %s. That is supported." % (shown, verb)
    else:
        found.status = TOO_OLD
        found.needs_download = True
        found.sentence = ("%s %s. Access for TikTok needs NVDA %s or later. Get the newest "
                          "NVDA from nvaccess.org." % (shown, verb, need))
    return found


# ----------------------------------------------------------- Chrome and Edge

@dataclass(frozen=True)
class BrowserSpec:
    key: str
    name: str
    short: str
    exe: str
    folder: tuple            # under Program Files or LocalAppData
    beacon: str              # HKCU key holding "version"
    uninstall_names: tuple
    download_url: str


CHROME = BrowserSpec(
    key="chrome", name="Google Chrome", short="Chrome", exe="chrome.exe",
    folder=("Google", "Chrome", "Application"),
    beacon=r"Software\Google\Chrome\BLBeacon",
    uninstall_names=("Google Chrome",),
    download_url=C.CHROME_DOWNLOAD_URL)

EDGE = BrowserSpec(
    key="edge", name="Microsoft Edge", short="Edge", exe="msedge.exe",
    folder=("Microsoft", "Edge", "Application"),
    beacon=r"Software\Microsoft\Edge\BLBeacon",
    uninstall_names=("Microsoft Edge",),
    download_url=C.EDGE_DOWNLOAD_URL)


def _browser_exe(system, spec):
    found = _app_path(system, spec.exe)
    if found:
        return found
    for var in ("ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "LOCALAPPDATA"):
        base = system.env(var)
        if base:
            candidate = os.path.join(base, *spec.folder, spec.exe)
            if system.exists(candidate):
                return candidate
    return None


def detect_browser(spec, system=None, minimum=C.FALLBACK_MIN_CHROME, other=None):
    """`other` is the other browser's result, so Chrome's sentence can say
    that Edge works instead."""
    system = system or System()
    found = Found(key=spec.key, name=spec.name, download_url=spec.download_url)
    exe = _browser_exe(system, spec)
    version = ""
    if exe:
        found.path = exe
        version = system.file_version(exe) or ""
        found.source = "%s at %s" % (spec.exe, exe)
    if not version and exe:
        # The exe is there but its version block could not be read. The
        # browser's own note is next best. Without an exe it is not trusted:
        # it can outlive an uninstall.
        beacon = system.reg_value(HKCU, spec.beacon, "version")
        if beacon:
            version = beacon
            found.source = "%s, version from HKCU %s" % (found.source, spec.beacon)
    if not version:
        for name in spec.uninstall_names:
            listed, _display, _u, where = _uninstall_entry(system, name)
            if listed:
                version = listed
                found.source = found.source or where
                break
    found.installed = bool(exe or version)
    found.version = version
    major = parse_numbers(version)[:1]
    return _browser_sentence(found, spec, major[0] if major else None, minimum)


def _browser_sentence(found, spec, major, minimum):
    if spec.key == "edge":
        if not found.installed:
            found.status = OPTIONAL
            found.sentence = ("Microsoft Edge was not found. You only need it if you "
                              "do not use Chrome.")
            return found
        if major is None:
            found.status = TOO_OLD
            found.sentence = ("Microsoft Edge is installed, but its version could not be "
                              "read. Access for TikTok needs version %d or later." % minimum)
            return found
        found.supported = major >= minimum
        if found.supported:
            found.status = READY
            found.sentence = ("Microsoft Edge %s is installed. You can use it instead "
                              "of Chrome." % found.version)
        else:
            found.status = TOO_OLD
            found.needs_download = True
            found.sentence = ("Microsoft Edge %s is installed. Access for TikTok needs version "
                              "%d or later. Update Edge to use it." % (found.version, minimum))
        return found

    # Chrome
    if not found.installed:
        found.status = NOT_FOUND
        found.needs_download = True
        found.sentence = ("Google Chrome was not found on this computer. It is free from "
                          "google.com/chrome.")
        return found
    if major is None:
        found.status = TOO_OLD
        found.needs_download = True
        found.sentence = ("Google Chrome is installed, but its version could not be read. "
                          "Access for TikTok needs version %d or later." % minimum)
        return found
    found.supported = major >= minimum
    if found.supported:
        found.status = READY
        found.sentence = "Google Chrome %s is installed. That is supported." % found.version
    else:
        found.status = TOO_OLD
        found.needs_download = True
        found.sentence = ("Google Chrome %s is installed. Access for TikTok needs version %d or "
                          "later. Open the Chrome download page to update it."
                          % (found.version, minimum))
    return found


def finish_chrome_sentence(chrome, edge):
    """When Chrome is missing or old and Edge is fine, say so in Chrome's
    sentence: Edge is the way forward without downloading anything."""
    if not chrome.supported and edge.supported:
        chrome.sentence += " Microsoft Edge works too, and it is ready."
    return chrome


@dataclass
class Report:
    nvda: Found
    chrome: Found
    edge: Found
    minimum_browser: int

    @property
    def items(self):
        return [self.nvda, self.chrome, self.edge]

    @property
    def browsers(self):
        """The browsers that can take the extension, Chrome first."""
        return [b for b in (self.chrome, self.edge) if b.supported]

    @property
    def ready(self):
        return self.nvda.supported and bool(self.browsers)

    def summary(self):
        if self.ready:
            return "Everything Access for TikTok needs is here."
        missing = []
        if not self.nvda.supported:
            missing.append("NVDA %d.%d or later" % C.MIN_NVDA)
        if not self.browsers:
            missing.append("Google Chrome %d or later, or Microsoft Edge"
                           % self.minimum_browser)
        return "Still needed: %s." % " and ".join(missing)


def check_all(system=None, minimum_browser=C.FALLBACK_MIN_CHROME):
    system = system or System()
    nvda = detect_nvda(system)
    edge = detect_browser(EDGE, system, minimum_browser)
    chrome = detect_browser(CHROME, system, minimum_browser)
    finish_chrome_sentence(chrome, edge)
    return Report(nvda=nvda, chrome=chrome, edge=edge, minimum_browser=minimum_browser)
