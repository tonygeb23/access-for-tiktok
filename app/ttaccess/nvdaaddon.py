"""HOOK: Access for TikTok LIVE Studio, an NVDA add-on.

TikTok LIVE Studio runs as administrator, so a browser extension cannot
reach it; NVDA can. The NVDA add-on "Access for TikTok LIVE Studio" ships
beside the extension (source: livestudio\\nvda-addon; build it with
`python livestudio\\tools\\build_addon.py --ship`, which leaves the file in
<project>\\nvda-addon). This module is the place it plugs in, and it does
nothing when no add-on file is bundled.

How it works when an add-on exists:

  1. The build (tools/build_release.py) copies the
     AccessForTikTok-LiveStudio-<version>.nvda-addon file from the
     project's nvda-addon folder (beside extension) into the bundle's
     nvda-addon folder. No file there, nothing bundled: today's state.
  2. find_addon() finds the bundled file. The window shows Step 5 only when
     it finds one.
  3. The Step 5 button calls offer_install(), which opens the .nvda-addon
     file the way Explorer would. NVDA's own installer then asks the person
     whether to install it, and asks to restart NVDA. This program never
     installs the add-on itself, never copies into NVDA's folders, and never
     restarts NVDA.
  4. installed_version() reads, read only, whether NVDA already has it
     (%APPDATA%\\nvda\\addons\\<name>\\manifest.ini), so Step 5 can say so.

Nothing here runs in the Velopack install hooks: a hook cannot show a
window, and NVDA's installer must be the one that asks.

To ship a new add-on version: build it with --ship (it lands in
<project>\\nvda-addon), rebuild the program, and test Step 5 on a private desktop with a
stand-in opener (tests/test_nvdaaddon.py shows how).
"""
import configparser
import glob
import io
import os
import zipfile

from . import paths

#: What the add-on is called in the window.
ADDON_TITLE = "Access for TikTok LIVE Studio"
#: The folder the add-on files sit in: in the bundle, and in the project
#: beside extension when running from source.
ADDON_FOLDER = "nvda-addon"
#: The add-on file's name, as livestudio/tools/build_addon.py writes it.
#: NVDA knows the add-on by the id inside it, tiktokAccessLiveStudio, which
#: never changes.
ADDON_PATTERN = "AccessForTikTok-LiveStudio-*.nvda-addon"


def bundled_addon_dir():
    """Where a bundled add-on file would be."""
    if paths.is_frozen():
        return paths.resource(ADDON_FOLDER)
    return os.path.join(os.path.dirname(paths.app_folder()), ADDON_FOLDER)


def find_addon(folder=None):
    """The bundled .nvda-addon file, or None. The build bundles one at most
    (it refuses two); with several here anyway, the last by name."""
    folder = folder or bundled_addon_dir()
    if not os.path.isdir(folder):
        return None
    found = sorted(p for p in glob.glob(os.path.join(folder, ADDON_PATTERN))
                   if os.path.isfile(p))
    return found[-1] if found else None


def _parse_manifest(text):
    """NVDA's manifest.ini has no section header; give it one."""
    parser = configparser.ConfigParser(interpolation=None, strict=False)
    parser.read_string("[addon]\n" + text)
    section = parser["addon"]
    return {key: section.get(key, "").strip().strip('"') for key in section}


def addon_manifest(path):
    """The add-on's manifest.ini (name, summary, version, ...) as a dict, or
    None when the file is not a readable add-on. Read only."""
    try:
        with zipfile.ZipFile(path) as bundle:
            raw = bundle.read("manifest.ini")
        return _parse_manifest(io.TextIOWrapper(io.BytesIO(raw), encoding="utf-8-sig").read())
    except (OSError, KeyError, zipfile.BadZipFile, configparser.Error, UnicodeDecodeError):
        return None


def nvda_addons_dir(appdata=None):
    """NVDA's installed add-ons, for this user."""
    appdata = appdata or os.environ.get("APPDATA") or ""
    return os.path.join(appdata, "nvda", "addons")


def installed_version(name, appdata=None):
    """The version of add-on `name` NVDA has installed, or "" when it has
    none. Read only. A pending install (name.pendingInstall) does not count."""
    if not name:
        return ""
    manifest = os.path.join(nvda_addons_dir(appdata), name, "manifest.ini")
    try:
        with open(manifest, encoding="utf-8-sig") as fh:
            return _parse_manifest(fh.read()).get("version", "")
    except (OSError, configparser.Error, UnicodeDecodeError):
        return ""


def _numbers(text):
    """"2025.1" or "2024.4.1rc1" -> (2025, 1) or (2024, 4, 1); () when unreadable."""
    out = []
    for part in str(text or "").strip().split("."):
        digits = ""
        for ch in part:
            if not ch.isdigit():
                break
            digits += ch
        if not digits:
            break
        out.append(int(digits))
        if digits != part:
            break
    return tuple(out)


def too_old(info, nvda_version):
    """The sentence for Step 5 when this computer's NVDA is older than the
    add-on needs (its manifest's minimumNVDAVersion), else "". An NVDA whose
    version is not known is not judged here: NVDA's own installer checks."""
    need = _numbers((info or {}).get("minimumnvdaversion", ""))[:2]  # the parser lowercases keys
    have = _numbers(nvda_version)[:2]
    if len(need) < 2 or len(have) < 2 or have >= need:
        return ""
    return ("Skipped for now. TikTok LIVE Studio support needs NVDA %d.%d or later, and "
            "this computer has NVDA %s. Update NVDA from nvaccess.org, then come back to "
            "this step." % (need + (nvda_version,)))


def describe(path, appdata=None, nvda_version=None):
    """One plain sentence for Step 5 about the bundled add-on. nvda_version:
    this computer's NVDA ("2024.4"), when known."""
    info = addon_manifest(path) or {}
    version = info.get("version", "")
    have = installed_version(info.get("name", ""), appdata)
    if not info:
        return ("The %s add-on that came with this program could not be read. "
                "Reinstall the program." % ADDON_TITLE)
    old = too_old(info, nvda_version)
    if old:
        return old
    if have and have == version:
        return "NVDA has the %s add-on, version %s." % (ADDON_TITLE, have)
    if have:
        return ("NVDA has the %s add-on, version %s. This program has version %s; "
                "install it to update." % (ADDON_TITLE, have, version))
    return ("NVDA does not have the %s add-on yet. It lets NVDA read TikTok LIVE "
            "Studio. Version %s is ready to install." % (ADDON_TITLE, version))


def offer_install(path, opener=None, nvda_version=None):
    """Open the add-on file with NVDA's own installer, which asks the person.
    Returns (ok, sentence). Never installs anything itself. With an NVDA older
    than the add-on needs, opens nothing and says so."""
    if not path or not os.path.isfile(path):
        return False, "The %s add-on is not part of this copy of the program." % ADDON_TITLE
    old = too_old(addon_manifest(path), nvda_version)
    if old:
        return False, old
    opener = opener or os.startfile
    try:
        opener(path)
    except OSError as exc:
        return False, ("NVDA did not open the add-on (%s). Is NVDA installed, rather than "
                       "a portable copy? In NVDA, open the NVDA menu, Tools, Add-on store, "
                       "and choose Install from external source, then pick this file: %s"
                       % (exc.strerror or exc, path))
    return True, ("NVDA's add-on installer is opening. It asks whether to install %s, "
                  "then asks to restart NVDA." % ADDON_TITLE)
