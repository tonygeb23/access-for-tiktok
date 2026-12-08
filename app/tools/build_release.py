"""Build the Windows release: the frozen folder, the extension in it, then
Velopack's packages.

    python tools/build_release.py              build, fetching the published feed for a delta
    python tools/build_release.py --offline    build without fetching anything (first release)

Adapted from Bearings' tools/build_release.py (itself from TG Imprint's).
The Access for TikTok block below is what changed: the names, the icon, the
extension copied into the bundle with its version and fingerprint recorded,
the NVDA add-on hook, and no WebView2 (this window has no web page).

Produces, under %LOCALAPPDATA%\\TG Studios Build\\access-for-tiktok:
    dist\\Access for TikTok\\           the frozen program (PyInstaller, one folder)
    dist\\Access for TikTok\\_internal\\extension\\   the extension, as shipped
    releases\\                          Velopack's output
and copies back into app/dist/ here (gitignored):
    dist\\installer\\AccessForTikTok-<version>-Setup.exe
    dist\\AccessForTikTok-<version>-windows.zip
    dist\\releases\\                    the feed files the release tool uploads

Everything is built OUTSIDE the project folder and only the finished
artefacts are copied back: PyInstaller reopens the exe it just wrote, and
inside a synced folder the sync client already has a handle on it.

This script builds and nothing more. It never signs, uploads or publishes:
that is tools/release_app.py, run by the maintainer.
"""

from __future__ import annotations

import fnmatch
import json
import os
import shutil
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from ttaccess import constants as C   # noqa: E402
from ttaccess import extinstall       # noqa: E402

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ---------------------------------------------------------------------------
# Access for TikTok block.
# ---------------------------------------------------------------------------
PROJECT = os.path.dirname(HERE)                        # the project folder
EXTENSION_SOURCE = os.path.join(PROJECT, "extension")  # the Chrome extension
#: HOOK: Access for TikTok LIVE Studio. Put the built .nvda-addon file here
#: and the next build bundles it; the window then shows Step 5. Not built yet.
ADDON_SOURCE = os.path.join(PROJECT, "nvda-addon")
BUILD_ROOT = os.path.join(os.environ.get("LOCALAPPDATA", HERE),
                          "TG Studios Build", C.FEED_SLUG)
ICON = os.path.join(HERE, "assets", "tiktok-access.ico")
#: Which extension files were PUBLISHED under which version (written by
#: tools/release_app.py publish, never by a local build). The extension
#: reloads itself only when its manifest version goes up, so new files under
#: a version that already went out would never reach anyone's Chrome. A
#: build refuses that. Local builds of an unpublished version are free.
EXTENSION_RECORD = os.path.join(HERE, "tools", "extension_builds.json")
#: Modules nothing in Access for TikTok needs. An editable install elsewhere on
#: this machine once dragged torch and friends into a build through a .pth
#: file, so the list is load bearing. Pillow only draws the icon at build
#: time; psutil, comtypes and pywin32's service modules are for the tests.
EXCLUDES = ("scipy", "matplotlib", "pytest", "torch", "transformers", "yt_dlp",
            "tkinter", "numpy", "cv2", "av", "google", "PIL", "pikepdf", "fitz",
            "pymupdf", "docx", "markdown_it", "pandas", "IPython", "jedi",
            "psutil", "comtypes")
# ---------------------------------------------------------------------------

WORK = os.path.join(BUILD_ROOT, "work")
DIST = os.path.join(BUILD_ROOT, "dist")
RELEASES = os.path.join(BUILD_ROOT, "releases")
FINAL = os.path.join(HERE, "dist")
BUNDLE = os.path.join(DIST, C.APP_NAME)
MAIN_EXE = C.APP_NAME + ".exe"
CHANNEL = "win"

DOTNET_ROOT = os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "dotnet")
VPK_CANDIDATES = [
    os.path.join(os.path.expanduser("~"), ".dotnet", "tools", "vpk.exe"),
]


def installer_name(version=None):
    return "%s-%s-Setup.exe" % (C.INSTALLER_BASENAME, version or C.APP_VERSION)


def zip_name(version=None):
    return "%s-%s-windows.zip" % (C.ZIP_BASENAME, version or C.APP_VERSION)


def velopack_setup_name():
    return "%s-%s-Setup.exe" % (C.PACK_ID, CHANNEL)


def velopack_portable_name():
    return "%s-%s-Portable.zip" % (C.PACK_ID, CHANNEL)


def package_name(version=None, kind="full"):
    return "%s-%s-%s.nupkg" % (C.PACK_ID, version or C.APP_VERSION, kind)


def make_icon():
    """Redraw the icon every build, so the exe, the Setup and the window can
    never carry different marks, and prove Windows loads it."""
    import wx
    app = wx.App(redirect=False)          # noqa: F841  wx.Icon needs one
    from ttaccess import appicon
    appicon.write_ico(ICON)
    if not wx.Icon(ICON, wx.BITMAP_TYPE_ICO).IsOk():
        raise SystemExit("wrote %s but Windows will not load it" % ICON)
    print(f"  icon: {ICON}")


def find_vpk():
    found = shutil.which("vpk")
    if found:
        return found
    for path in VPK_CANDIDATES:
        if os.path.exists(path):
            return path
    raise SystemExit(
        "Could not find vpk (Velopack).\n"
        "Install the .NET SDK per user with dotnet-install.ps1, then:\n"
        "  dotnet tool install -g vpk")


def vpk_env():
    env = dict(os.environ)
    if os.path.isdir(DOTNET_ROOT):
        env["DOTNET_ROOT"] = DOTNET_ROOT
        env["PATH"] = DOTNET_ROOT + os.pathsep + env.get("PATH", "")
    return env


def run(command, env=None):
    print("  " + " ".join(command[:4]) + " ...")
    result = subprocess.run(command, cwd=HERE, env=env)
    if result.returncode != 0:
        raise SystemExit(f"failed: {' '.join(command)}")


def version_file_text(version=None):
    """A Windows version resource for Access for TikTok.exe, in PyInstaller's
    --version-file format, so file Properties and Task Manager show the
    name, the maker and the version."""
    version = version or C.APP_VERSION
    parts = [int(p) for p in (version.split(".") + ["0", "0", "0"])[:3]] + [0]
    numbers = "(%d, %d, %d, %d)" % tuple(parts)
    strings = [("CompanyName", C.VENDOR), ("FileDescription", C.APP_NAME),
               ("FileVersion", version), ("InternalName", C.APP_NAME),
               ("LegalCopyright", "%s" % C.VENDOR),
               ("OriginalFilename", C.APP_NAME + ".exe"),
               ("ProductName", C.APP_NAME), ("ProductVersion", version)]
    table = ",\n          ".join("StringStruct(%r, %r)" % pair for pair in strings)
    return """VSVersionInfo(
  ffi=FixedFileInfo(filevers=%(n)s, prodvers=%(n)s, mask=0x3f, flags=0x0, OS=0x40004,
                    fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[
    StringFileInfo([StringTable('040904B0', [
          %(table)s])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])
  ]
)
""" % {"n": numbers, "table": table}


def write_version_file():
    os.makedirs(WORK, exist_ok=True)
    path = os.path.join(WORK, "version_info.txt")
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(version_file_text())
    return path


# ------------------------------------------------------- the extension

def load_record(path=EXTENSION_RECORD):
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def check_extension(source=EXTENSION_SOURCE, record_path=EXTENSION_RECORD,
                    allow_change=False):
    """The extension about to be bundled: its version and fingerprint.

    Refuses a build whose extension files changed while manifest.json kept
    a version that was already published with other files. Chrome's copy
    only reloads when the version on disk is newer than the running one, so
    such a build would ship files nobody ever runs.
    """
    manifest = extinstall.read_manifest(source)
    if manifest is None:
        raise SystemExit("No readable manifest.json in %s" % source)
    version = str(manifest.get("version") or "")
    digest, count = extinstall.fingerprint(source)
    seen = load_record(record_path).get(version)
    if seen and seen.get("fingerprint") != digest and not allow_change:
        raise SystemExit(
            "The extension's files changed, but manifest.json still says version %s,\n"
            "which was already published with other files. Chrome only reloads the\n"
            "extension when that version goes up, so bump \"version\" in\n%s\n"
            "and build again." % (version, os.path.join(source, "manifest.json")))
    return {"version": version, "fingerprint": digest, "files": count,
            "minimum_chrome_version": str(manifest.get("minimum_chrome_version") or "")}


def remember_extension(info, record_path=EXTENSION_RECORD):
    """Record that this extension version went out with these files. Called
    by tools/release_app.py publish, after the live feed verifies."""
    data = load_record(record_path)
    entry = data.setdefault(info["version"], {})
    entry.update({"fingerprint": info["fingerprint"], "files": info["files"]})
    entry.setdefault("program_versions", [])
    program = info.get("program_version", C.APP_VERSION)
    if program not in entry["program_versions"]:
        entry["program_versions"].append(program)
    with open(record_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, sort_keys=True)
        fh.write("\n")


def snapshot_extension(info):
    """Copy the extension into the build folder at once, so the bundle is
    exactly what was checked even if someone edits the project's extension
    folder while PyInstaller runs (it happened on the first build)."""
    target = os.path.join(BUILD_ROOT, "extension-snapshot")
    for attempt in range(3):
        shutil.rmtree(target, ignore_errors=True)
        os.makedirs(target)
        extinstall._copy_tree(EXTENSION_SOURCE, target)
        if extinstall.fingerprint(target)[0] == info["fingerprint"]:
            return target
        # Changed between the check and the copy: check again and retake.
        info.update(check_extension())
    raise SystemExit("The extension in %s keeps changing while it is copied. Build again "
                     "when nobody is editing it." % EXTENSION_SOURCE)


def stage_extension(info, snapshot):
    """Copy the snapshot into the bundle, the same way the program copies it
    into place (manifest.json last), prove the copy is exact, and leave a
    note of what went in beside the installer (dist/extension.json)."""
    target = os.path.join(BUNDLE, "_internal", "extension")
    shutil.rmtree(target, ignore_errors=True)
    os.makedirs(target)
    extinstall._copy_tree(snapshot, target)
    if extinstall.fingerprint(target)[0] != info["fingerprint"]:
        raise SystemExit("The extension copied into the bundle does not match the "
                         "snapshot in %s" % snapshot)
    return target


def write_extension_note(info):
    os.makedirs(FINAL, exist_ok=True)
    note = dict(info, program_version=C.APP_VERSION)
    with open(os.path.join(FINAL, "extension.json"), "w", encoding="utf-8") as fh:
        json.dump(note, fh, indent=2, sort_keys=True)
        fh.write("\n")


def find_addons(folder=ADDON_SOURCE):
    """HOOK: the .nvda-addon files to bundle. None today; two is a mistake,
    and so is one the program would not find by its file name."""
    if not os.path.isdir(folder):
        return []
    found = sorted(n for n in os.listdir(folder) if n.lower().endswith(".nvda-addon"))
    if len(found) > 1:
        raise SystemExit("More than one .nvda-addon in %s: %s. Keep only the one to ship."
                         % (folder, ", ".join(found)))
    from ttaccess import nvdaaddon
    for name in found:
        if not fnmatch.fnmatch(name, nvdaaddon.ADDON_PATTERN):
            raise SystemExit("%s in %s is not named %s, so the program would not find it. "
                             "Build it again with: python livestudio/tools/build_addon.py --ship"
                             % (name, folder, nvdaaddon.ADDON_PATTERN))
    return [os.path.join(folder, n) for n in found]


def stage_addon():
    """HOOK: Access for TikTok LIVE Studio. Copies the add-on file, if any,
    into the bundle's nvda-addon folder, where ttaccess/nvdaaddon.py looks."""
    target = os.path.join(BUNDLE, "_internal", "nvda-addon")
    shutil.rmtree(target, ignore_errors=True)
    addons = find_addons()
    if not addons:
        print("  NVDA add-on: none to bundle (the LIVE Studio add-on is not built yet)")
        return None
    from ttaccess import nvdaaddon
    if nvdaaddon.addon_manifest(addons[0]) is None:
        raise SystemExit("%s is not a readable NVDA add-on (no manifest.ini)" % addons[0])
    os.makedirs(target)
    shutil.copy2(addons[0], target)
    print("  NVDA add-on: %s" % os.path.basename(addons[0]))
    return os.path.join(target, os.path.basename(addons[0]))


# ------------------------------------------------------------- building

def build_executable():
    version_file = write_version_file()
    command = [
        sys.executable, "-m", "PyInstaller",
        "--noconfirm", "--clean",
        "--name", C.APP_NAME,
        "--windowed",
        "--icon", ICON,
        "--version-file", version_file,
        "--distpath", DIST,
        "--workpath", WORK,
        "--specpath", WORK,
        "--add-data", ICON + os.pathsep + "assets",
        # accessible_output2 carries the NVDA controller DLLs; velopack is
        # one Rust extension module; win32gui finds JAWS's window.
        "--collect-all", "accessible_output2",
        "--collect-all", "velopack",
        "--hidden-import", "win32gui",
        "--hidden-import", "cryptography.hazmat.primitives.asymmetric.ed25519",
    ]
    for module in EXCLUDES:
        command += ["--exclude-module", module]
    command.append("main.py")
    run(command)


def fetch_previous_releases(vpk, env):
    """Pull the published feed so vpk can make a delta. The first release
    has nothing to fetch; that is a warning, not a failure."""
    print("  fetching the published releases for the delta")
    result = subprocess.run([vpk, "download", "http", "--url", C.RELEASES_URL,
                             "--outputDir", RELEASES, "--channel", CHANNEL,
                             "--yes"], cwd=HERE, env=env,
                            capture_output=True, text=True)
    if result.returncode != 0:
        tail = (result.stdout + result.stderr).strip().splitlines()[-3:]
        print("  no previous release fetched (first release, or offline):")
        for line in tail:
            print("     " + line)
        return False
    return True


def release_notes_file():
    sys.path.insert(0, os.path.join(HERE, "tools"))
    try:
        import release_app
        note = (release_app.NOTES.get(C.APP_VERSION) or "").strip()
    except Exception:
        note = ""
    path = os.path.join(BUILD_ROOT, "notes-%s.md" % C.APP_VERSION)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(note + "\n")
    return path


def pack(offline=False):
    vpk = find_vpk()
    env = vpk_env()
    shutil.rmtree(RELEASES, ignore_errors=True)
    os.makedirs(RELEASES, exist_ok=True)
    if offline:
        print("  offline: no previous release fetched, so no delta")
    else:
        fetch_previous_releases(vpk, env)
    run([vpk, "pack",
         "--packId", C.PACK_ID,
         "--packVersion", C.APP_VERSION,
         "--packDir", BUNDLE,
         "--mainExe", MAIN_EXE,
         "--packTitle", C.APP_NAME,
         "--packAuthors", C.VENDOR,
         "--icon", ICON,
         "--channel", CHANNEL,
         "--outputDir", RELEASES,
         "--releaseNotes", release_notes_file(),
         "--yes"], env=env)
    for name in (velopack_setup_name(), velopack_portable_name(),
                 package_name(), "releases.%s.json" % CHANNEL):
        if not os.path.exists(os.path.join(RELEASES, name)):
            raise SystemExit("vpk did not produce %s. Found: %s"
                             % (name, sorted(os.listdir(RELEASES))))


def copy_back():
    os.makedirs(os.path.join(FINAL, "installer"), exist_ok=True)
    os.makedirs(os.path.join(FINAL, "releases"), exist_ok=True)
    setup = os.path.join(FINAL, "installer", installer_name())
    portable = os.path.join(FINAL, zip_name())
    shutil.copy2(os.path.join(RELEASES, velopack_setup_name()), setup)
    shutil.copy2(os.path.join(RELEASES, velopack_portable_name()), portable)
    for name in os.listdir(os.path.join(FINAL, "releases")):
        os.remove(os.path.join(FINAL, "releases", name))
    for name in sorted(os.listdir(RELEASES)):
        if name in (velopack_setup_name(), velopack_portable_name()):
            continue
        shutil.copy2(os.path.join(RELEASES, name), os.path.join(FINAL, "releases", name))
    return setup, portable


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    offline = "--offline" in argv
    print(f"Building {C.APP_NAME} {C.APP_VERSION}")
    print("Checking the extension")
    info = check_extension(allow_change="--allow-extension-change" in argv)
    snapshot = snapshot_extension(info)
    print("  extension %s: %d files, fingerprint %s"
          % (info["version"], info["files"], info["fingerprint"][:16]))
    print("Drawing the icon")
    make_icon()
    build_executable()
    print("Copying the extension into the bundle (manifest.json last)")
    stage_extension(info, snapshot)
    stage_addon()
    print("Velopack")
    pack(offline=offline)
    print("Copying the finished artefacts back")
    setup, portable = copy_back()
    write_extension_note(info)

    folder = sum(os.path.getsize(os.path.join(r, f))
                 for r, _d, fs in os.walk(BUNDLE) for f in fs) / 1024 / 1024
    print(f"\n  folder:   {BUNDLE}  ({folder:.1f} MB)")
    print(f"  setup:    {setup}  ({os.path.getsize(setup) / 1024 / 1024:.1f} MB)")
    print(f"  portable: {portable}  ({os.path.getsize(portable) / 1024 / 1024:.1f} MB)")
    print(f"  feed:     {os.path.join(FINAL, 'releases')}  "
          f"({', '.join(sorted(os.listdir(os.path.join(FINAL, 'releases'))))})")
    print("\nSelftest the FROZEN build, on a private desktop, before you upload:")
    print(f'  python tests/private_run.py -- "{os.path.join(BUNDLE, MAIN_EXE)}" '
          f'--selftest --selftest-out report.txt')
    return 0


if __name__ == "__main__":
    sys.exit(main())
