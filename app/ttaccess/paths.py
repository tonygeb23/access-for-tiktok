"""Where Access for TikTok keeps its own files, and where it is running from.

Shaped after Bearings' paths.py (itself from TG Imprint). TTA_HOME moves
every folder somewhere else, so a test never touches the real profile or
the real extension folder.

Two folders, both per user, neither inside the Velopack install folder
(%LOCALAPPDATA%\\TGStudios.AccessForTikTok), so an update never touches them:

- config_dir(): %APPDATA%\\TG Studios\\Access for TikTok. Settings.
- local_dir():  %LOCALAPPDATA%\\TG Studios\\Access for TikTok. The extension
  folder Chrome is pointed at lives here, at extension_dir().
"""
import os
import sys

from . import constants as C


def is_frozen():
    """Whether this is the packaged executable rather than source."""
    return bool(getattr(sys, "frozen", False))


def app_folder():
    """The folder the program runs from: the bundle when frozen, else the
    app folder (the one holding main.py)."""
    if is_frozen():
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def resource(*parts):
    """A file shipped with the program, wherever PyInstaller put it."""
    base = getattr(sys, "_MEIPASS", None) or app_folder()
    return os.path.join(base, *parts)


def _home_override():
    return os.environ.get("TTA_HOME") or ""


def _roaming_base():
    home = _home_override()
    if home:
        return os.path.join(home, "roaming")
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, C.VENDOR, C.CONFIG_FOLDER_NAME)


def _local_base():
    home = _home_override()
    if home:
        return os.path.join(home, "local")
    base = (os.environ.get("LOCALAPPDATA")
            or os.path.join(os.path.expanduser("~"), "AppData", "Local"))
    return os.path.join(base, C.VENDOR, C.CONFIG_FOLDER_NAME)


def config_dir(create=True):
    """%APPDATA%\\TG Studios\\Access for TikTok."""
    path = _roaming_base()
    if create:
        os.makedirs(path, exist_ok=True)
    return path


def local_dir(create=True):
    """%LOCALAPPDATA%\\TG Studios\\Access for TikTok."""
    path = _local_base()
    if create:
        os.makedirs(path, exist_ok=True)
    return path


def extension_dir():
    """THE folder Chrome is pointed at. Stable forever (see constants).

    Never created here: extinstall puts it in place as a whole.
    """
    return os.path.join(local_dir(create=False), C.EXTENSION_FOLDER_NAME)


def bundled_extension_dir():
    """The extension files that came with this copy of the program.

    Frozen: the copy the build put in the bundle. From source: the project's
    own extension folder, one level above app/.
    """
    if is_frozen():
        return resource("extension")
    return os.path.join(os.path.dirname(app_folder()), "extension")


def settings_path():
    return os.path.join(config_dir(), "settings.json")
