"""Has the extension been added to Chrome or Edge? Read only, always.

Chrome keeps each profile's extensions in two files in the profile folder,
"Secure Preferences" and "Preferences", under extensions.settings, one entry
per extension ID. An extension added with "Load unpacked" has location 4
and the absolute path of its folder; one loaded from the command line has
location 8. This module reads those files and compares the path with the
folder this program looks after. It never writes to them: Chrome signs
Secure Preferences, and a changed file is treated as tampering.

Profile names (what the person sees, "Sam" or "Work") come from the
"Local State" file one level up.

Chrome writes these files about ten seconds after a change, so "Not added
yet" straight after pressing Load unpacked can be honest for a moment.
"""
import base64
import hashlib
import json
import os
import time
from dataclasses import dataclass, field

from . import constants as C

#: Chrome's Manifest::Location values that mean "from a folder on disk".
UNPACKED = 4
COMMAND_LINE = 8
FOLDER_LOCATIONS = (UNPACKED, COMMAND_LINE)

#: Profile folders that are not people's profiles.
SKIP_FOLDERS = {"System Profile", "Guest Profile", "Crashpad", "Default\\Extensions"}


@dataclass(frozen=True)
class Browser:
    key: str
    name: str
    short: str
    user_data: tuple          # under LOCALAPPDATA
    extensions_url: str


CHROME = Browser("chrome", "Google Chrome", "Chrome",
                 ("Google", "Chrome", "User Data"), "chrome://extensions")
EDGE = Browser("edge", "Microsoft Edge", "Edge",
               ("Microsoft", "Edge", "User Data"), "edge://extensions")
BROWSERS = {"chrome": CHROME, "edge": EDGE}


def user_data_dir(browser, local_appdata=None):
    base = local_appdata or os.environ.get("LOCALAPPDATA") or ""
    return os.path.join(base, *browser.user_data)


@dataclass
class Profile:
    folder: str               # "Default", "Profile 1"
    name: str                 # "Sam"
    path: str                 # full path of the profile folder


ADDED = "added"
OFF = "off"
ELSEWHERE = "elsewhere"
ABSENT = "absent"
UNREADABLE = "unreadable"


@dataclass
class Finding:
    browser: Browser
    profile: Profile
    state: str
    extension_id: str = ""
    other_path: str = ""      # for ELSEWHERE: where that copy lives
    detail: str = ""          # for UNREADABLE: why
    developer_mode: object = None   # True, False or None (not known)

    @property
    def sentence(self):
        b, p = self.browser.short, self.profile.name
        if self.state == ADDED:
            return "Added to %s, profile %s." % (b, p)
        if self.state == OFF:
            return ("Added to %s, profile %s, but it is turned off. Open the extensions "
                    "page and turn Access for TikTok on." % (b, p))
        if self.state == ELSEWHERE:
            return ("%s, profile %s, has Access for TikTok from a different folder: %s. That "
                    "copy does not get fixes from this program. Remove it on the "
                    "extensions page, then add this program's folder."
                    % (b, p, self.other_path))
        if self.state == UNREADABLE:
            # self.detail (which file, which error) is for the tests and the
            # selftest, not for the person: it is not in the sentence.
            return ("Could not read %s profile %s just now. %s may be saving it. This "
                    "is checked again in a few seconds." % (b, p, b))
        return "Not added to %s, profile %s, yet." % (b, p)


@dataclass
class BrowserStatus:
    browser: Browser
    exists: bool                       # the user data folder is there
    profiles: list = field(default_factory=list)
    findings: list = field(default_factory=list)

    @property
    def added(self):
        return [f for f in self.findings if f.state == ADDED]

    def sentences(self):
        """What the status field says about this browser, a line each."""
        if not self.exists or not self.findings:
            return ["Not added to %s yet." % self.browser.short]
        if all(f.state == ABSENT for f in self.findings):
            if len(self.findings) == 1:
                return [self.findings[0].sentence]
            return ["Not added to %s yet, in any of its %d profiles."
                    % (self.browser.short, len(self.findings))]
        return [f.sentence for f in self.findings if f.state != ABSENT]


# ------------------------------------------------------------- reading files

def read_json(path, attempts=3, pause=0.15, sleep=time.sleep):
    """(data, problem). Chrome replaces these files whole, so a read that
    meets a sharing violation or a half-made file is tried again briefly."""
    problem = ""
    for attempt in range(attempts):
        try:
            with open(path, "rb") as fh:
                raw = fh.read()
            return json.loads(raw.decode("utf-8")), ""
        except FileNotFoundError:
            return None, ""
        except (OSError, ValueError, UnicodeDecodeError) as exc:
            problem = "%s: %s" % (os.path.basename(path), exc.__class__.__name__)
            if attempt + 1 < attempts:
                sleep(pause)
    return None, "Its settings file could not be read (%s)." % problem


def list_profiles(user_data):
    """Every profile folder, named as the person named it. Local State's
    order first, then any other folder holding a Preferences file."""
    out, seen = [], set()
    state, _problem = read_json(os.path.join(user_data, "Local State"))
    cache = {}
    if isinstance(state, dict):
        cache = ((state.get("profile") or {}).get("info_cache") or {})
        if not isinstance(cache, dict):
            cache = {}
    for folder, info in cache.items():
        path = os.path.join(user_data, folder)
        if folder in SKIP_FOLDERS or not os.path.isdir(path):
            continue
        name = (info or {}).get("name") if isinstance(info, dict) else None
        out.append(Profile(folder, name or folder, path))
        seen.add(folder.lower())
    try:
        names = sorted(os.listdir(user_data))
    except OSError:
        names = []
    for folder in names:
        path = os.path.join(user_data, folder)
        if folder.lower() in seen or folder in SKIP_FOLDERS or not os.path.isdir(path):
            continue
        if (os.path.isfile(os.path.join(path, "Preferences"))
                or os.path.isfile(os.path.join(path, "Secure Preferences"))):
            out.append(Profile(folder, folder, path))
            seen.add(folder.lower())
    return out


def extension_settings(profile_path):
    """({id: settings}, developer_mode, problem). Preferences first, then
    Secure Preferences over it, which is where Chrome on Windows keeps them."""
    merged, developer, problems = {}, None, []
    for name in ("Preferences", "Secure Preferences"):
        data, problem = read_json(os.path.join(profile_path, name))
        if problem:
            problems.append(problem)
        if not isinstance(data, dict):
            continue
        ext = data.get("extensions")
        if not isinstance(ext, dict):
            continue
        settings = ext.get("settings")
        if isinstance(settings, dict):
            for ext_id, entry in settings.items():
                if isinstance(entry, dict):
                    merged.setdefault(ext_id, {}).update(entry)
        ui = ext.get("ui")
        if isinstance(ui, dict) and "developer_mode" in ui:
            developer = bool(ui.get("developer_mode"))
    problem = ""
    if problems and not merged:
        problem = " ".join(problems)
    return merged, developer, problem


# --------------------------------------------------------- matching a folder

def norm(path):
    """A path as Windows compares paths: absolute, one kind of slash, no
    trailing slash, case folded."""
    if not path:
        return ""
    try:
        return os.path.normcase(os.path.normpath(os.path.abspath(path)))
    except Exception:
        return str(path).lower()


def same_folder(a, b):
    """Whether two paths name the same folder. Compared as text first, then
    with links and short names resolved when both exist."""
    if not a or not b:
        return False
    if norm(a) == norm(b):
        return True
    try:
        if os.path.isdir(a) and os.path.isdir(b):
            return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))
    except Exception:
        pass
    return False


def _id_from_bytes(data):
    digest = hashlib.sha256(data).hexdigest()[:32]
    return "".join(chr(ord("a") + int(ch, 16)) for ch in digest)


def unpacked_id(path, manifest=None):
    """The ID Chrome gives an unpacked extension.

    With a "key" in the manifest, the ID comes from that key. Without one,
    Chrome makes it from the folder path: SHA-256 of the path in UTF-16
    with the drive letter upper-cased (crx_file/id_util.cc), the first 32
    hex digits written with the letters a to p. So the folder never moving
    is what keeps the ID, and with it the extension's settings, the same.
    """
    key = (manifest or {}).get("key") if isinstance(manifest, dict) else None
    if key:
        try:
            return _id_from_bytes(base64.b64decode(key))
        except Exception:
            pass
    text = str(path)
    if len(text) >= 2 and text[1] == ":" and "a" <= text[0] <= "z":
        text = text[0].upper() + text[1:]
    return _id_from_bytes(text.encode("utf-16-le"))


def _enabled(entry):
    reasons = entry.get("disable_reasons")
    if isinstance(reasons, list) and reasons:
        return False
    if isinstance(reasons, int) and not isinstance(reasons, bool) and reasons != 0:
        return False
    if entry.get("state") == 0:
        return False
    return True


def _manifest_name_at(path):
    data, _problem = read_json(os.path.join(path, "manifest.json"), attempts=1)
    if isinstance(data, dict):
        return str(data.get("name") or "")
    return ""


def check_profile(browser, profile, folder, name=C.EXTENSION_NAME):
    entries, developer, problem = extension_settings(profile.path)
    if problem:
        return Finding(browser, profile, UNREADABLE, detail=problem, developer_mode=developer)
    mine, others = [], []
    for ext_id, entry in entries.items():
        if entry.get("location") not in FOLDER_LOCATIONS:
            continue
        path = entry.get("path") or ""
        if same_folder(path, folder):
            mine.append((ext_id, entry))
            continue
        listed = (entry.get("manifest") or {}).get("name") if isinstance(
            entry.get("manifest"), dict) else ""
        if (listed or _manifest_name_at(path)) == name:
            others.append((ext_id, path))
    if mine:
        on = [m for m in mine if _enabled(m[1])]
        ext_id = (on or mine)[0][0]
        return Finding(browser, profile, ADDED if on else OFF, extension_id=ext_id,
                       developer_mode=developer)
    if others:
        return Finding(browser, profile, ELSEWHERE, extension_id=others[0][0],
                       other_path=others[0][1], developer_mode=developer)
    return Finding(browser, profile, ABSENT, developer_mode=developer)


def check_browser(browser, folder, local_appdata=None, user_data=None):
    """Every profile of one browser, checked against `folder`."""
    root = user_data or user_data_dir(browser, local_appdata)
    if not os.path.isdir(root):
        return BrowserStatus(browser, exists=False)
    profiles = list_profiles(root)
    status = BrowserStatus(browser, exists=True, profiles=profiles)
    for profile in profiles:
        status.findings.append(check_profile(browser, profile, folder))
    return status
