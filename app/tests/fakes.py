"""Made-up computers for the tests. Nothing here reads the real one.

FakeSystem stands in for detect.System: a registry held in a dict, files
with versions, environment variables and running processes. fake_scan()
builds what the window's scan returns, from fake systems and from the
fixture browser profiles.
"""
import json
import os
import shutil

from ttaccess import browserprefs, detect

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, "fixtures")


class FakeSystem(detect.System):
    def __init__(self, registry=None, files=None, env=None, running=None, products=None):
        #: {(hive, subkey lower, name lower, view): value}; view None matches any.
        self.registry = {}
        for key, value in (registry or {}).items():
            hive, subkey, name = key[:3]
            view = key[3] if len(key) > 3 else None
            self.registry[(hive, subkey.lower(), name.lower(), view)] = value
        self.files = dict(files or {})            # path -> file version
        self.products = dict(products or {})      # path -> product version text
        self.environ = dict(env or {})
        self.running = dict(running or {})        # image name -> path

    def reg_value(self, hive, subkey, name, view=None):
        for v in (view, None):
            value = self.registry.get((hive, subkey.lower(), name.lower(), v))
            if value is not None:
                return value
        return None

    def file_version(self, path):
        return self.files.get(path)

    def product_version(self, path):
        return self.products.get(path)

    def exists(self, path):
        return path in self.files

    def env(self, name):
        return self.environ.get(name, "")

    def running_exe(self, image_name):
        return self.running.get(image_name.lower())


PF = r"C:\Program Files"
PF86 = r"C:\Program Files (x86)"
LOCAL = r"C:\Users\Someone\AppData\Local"
ENV = {"ProgramFiles": PF, "ProgramFiles(x86)": PF86, "ProgramW6432": PF, "LOCALAPPDATA": LOCAL}
UNINSTALL = detect.UNINSTALL
APP_PATHS = detect.APP_PATHS
NVDA_EXE = PF + r"\NVDA\nvda.exe"
CHROME_EXE = PF + r"\Google\Chrome\Application\chrome.exe"
EDGE_EXE = PF86 + r"\Microsoft\Edge\Application\msedge.exe"


def machine(nvda="2024.1.0.31547", nvda_name=None, chrome="131.0.6778.86",
            edge="131.0.2903.70", extra_registry=None, extra_files=None):
    """A typical computer. Pass None for anything that is not installed."""
    registry, files, products = {}, {}, {}
    if nvda:
        registry[("HKLM", UNINSTALL + r"\NVDA", "DisplayVersion", 64)] = nvda
        registry[("HKLM", UNINSTALL + r"\NVDA", "DisplayName", 64)] = (
            nvda_name or "NVDA %s" % ".".join(nvda.split(".")[:2]))
        registry[("HKLM", UNINSTALL + r"\NVDA", "UninstallString", 64)] = (
            PF + r"\NVDA\uninstall.exe")
        registry[("HKLM", APP_PATHS + r"\nvda.exe", "", 64)] = NVDA_EXE
        files[NVDA_EXE] = nvda
    if chrome:
        registry[("HKLM", APP_PATHS + r"\chrome.exe", "", 64)] = CHROME_EXE
        files[CHROME_EXE] = chrome
    if edge:
        registry[("HKLM", APP_PATHS + r"\msedge.exe", "", 64)] = EDGE_EXE
        files[EDGE_EXE] = edge
    registry.update(extra_registry or {})
    files.update(extra_files or {})
    return FakeSystem(registry=registry, files=files, env=ENV, products=products)


# ---------------------------------------------------------- browser profiles

def make_user_data(dest, fixture, folder, elsewhere=None, other_spelling=None):
    """Copy tests/fixtures/<fixture> to dest, writing the real paths into
    every JSON file: {EXT} is `folder` (the folder this program looks after),
    {ELSEWHERE} is a second folder holding a copy of the extension, and
    {EXT_OTHER} is `folder` written another way. Returns dest."""
    source = os.path.join(FIXTURES, fixture)
    if os.path.exists(dest):
        shutil.rmtree(dest)
    shutil.copytree(source, dest)
    swaps = {"{EXT}": folder, "{ELSEWHERE}": elsewhere or "",
             "{EXT_OTHER}": other_spelling or folder}
    for root, _dirs, files in os.walk(dest):
        for name in files:
            path = os.path.join(root, name)
            with open(path, encoding="utf-8") as fh:
                text = fh.read()
            for mark, value in swaps.items():
                # Written as JSON string content, so a backslash is doubled.
                text = text.replace(mark, json.dumps(value)[1:-1])
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(text)
    return dest


def fake_scan_factory(system, statuses):
    """A scan() for the window: detection from `system`, and the browsers'
    answers from `statuses`, a callable or a dict {key: BrowserStatus}."""
    def scan(folder):
        report = detect.check_all(system, minimum_browser=111)
        found = statuses(folder) if callable(statuses) else statuses
        return report, found
    return scan


def status(browser_key, profiles):
    """A BrowserStatus from [(folder, name, state), ...]."""
    browser = browserprefs.BROWSERS[browser_key]
    out = browserprefs.BrowserStatus(browser, exists=True)
    for folder, name, state in profiles:
        profile = browserprefs.Profile(folder, name, os.path.join("X:\\", folder))
        out.profiles.append(profile)
        out.findings.append(browserprefs.Finding(browser, profile, state))
    return out
