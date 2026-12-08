"""What happens when the program is installed, updated and uninstalled.

Velopack runs the program's exe with --veloapp-install, --veloapp-updated
and --veloapp-uninstall, and expects it to finish in seconds. These
functions are what main.py hands to those hooks. They import nothing heavy
(no wx), never show a window of their own, and never raise: a failure here
must never stop an install or an uninstall.

- After install and after update: put the extension files in place, so the
  folder is there before the program is even opened, and a program update
  refreshes them at once.
- Before uninstall: remove the extension folder, the program's local and
  settings folders, and then tell the person the one thing only they can
  do: remove the extension's card in Chrome. That is a short text file,
  opened in Notepad, because a hook cannot show a window of its own and the
  uninstaller gives no other way to say anything. A screen reader reads
  Notepad from top to bottom and the file can be read again.
"""
import os
import shutil
import tempfile

from . import constants as C
from . import extinstall
from . import paths

NOTE_FILE = "Access for TikTok was removed - one more step.txt"


def refresh_extension():
    """Copy the bundled extension into the stable folder. Returns a Result."""
    try:
        return extinstall.install(paths.bundled_extension_dir(), paths.extension_dir())
    except Exception as exc:          # never stop an install
        return extinstall.Result(False, False, "", "Could not put the extension in place: %r"
                                 % exc)


def uninstall_note_text(folder=None):
    folder = folder or paths.extension_dir()
    return (
        "Access for TikTok was removed from this computer.\r\n"
        "\r\n"
        "One more thing, which only you can do: remove Access for TikTok from Chrome. "
        "Until you do, Chrome says it cannot find it.\r\n"
        "\r\n"
        "1. Open Chrome.\r\n"
        "2. Press Ctrl+L.\r\n"
        "3. Type chrome://extensions\r\n"
        "   In Microsoft Edge, type edge://extensions instead.\r\n"
        "4. Press Enter.\r\n"
        "5. Press NVDA+Ctrl+F.\r\n"
        "6. Type Access for TikTok.\r\n"
        "7. Press Enter.\r\n"
        "8. Press Tab until NVDA says Remove, button.\r\n"
        "9. Press Enter. Chrome asks if you are sure.\r\n"
        "10. Press Tab until NVDA says Remove, button.\r\n"
        "11. Press Enter.\r\n"
        "\r\n"
        "If NVDA does not find Access for TikTok at step 7, it is already gone, and "
        "there is nothing more to do.\r\n"
        "If you use more than one Chrome profile, do this in each one that had it.\r\n"
        "\r\n"
        "Chrome loaded it from this folder, which is now deleted:\r\n"
        "%s\r\n"
        "\r\n"
        "You can close this note. Thank you for trying Access for TikTok.\r\n"
        "TG Studios, %s\r\n" % (folder, C.HOME_URL))


def _remove_tree(path):
    if path and os.path.isdir(path):
        shutil.rmtree(path, ignore_errors=True)
    return not os.path.exists(path or "")


def _remove_if_empty(path):
    try:
        if os.path.isdir(path) and not os.listdir(path):
            os.rmdir(path)
    except OSError:
        pass


def remove_everything():
    """Remove the extension folder and every folder of the program's own.
    Returns a list of folders that could not be removed."""
    left = []
    target = paths.extension_dir()
    try:
        if not extinstall.remove(target):
            left.append(target)
    except Exception:
        left.append(target)
    for folder in (paths.local_dir(create=False), paths.config_dir(create=False)):
        if not _remove_tree(folder):
            left.append(folder)
        # The TG Studios folder above is shared with other programs; it goes
        # only when nothing else is in it.
        _remove_if_empty(os.path.dirname(folder))
    return left


def write_note(directory=None):
    """Write the note. Returns its path, or None."""
    directory = directory or tempfile.gettempdir()
    path = os.path.join(directory, NOTE_FILE)
    try:
        with open(path, "w", encoding="utf-8-sig", newline="") as fh:
            fh.write(uninstall_note_text())
        return path
    except OSError:
        return None


def open_note(path):
    """Open the note in Notepad, without waiting for it. TTA_NO_UNINSTALL_NOTE=1
    (tests) writes it but opens nothing."""
    if not path or os.environ.get("TTA_NO_UNINSTALL_NOTE") == "1":
        return False
    try:
        import subprocess
        windir = os.environ.get("WINDIR") or r"C:\Windows"
        notepad = os.path.join(windir, "notepad.exe")
        flags = 0x00000008 | 0x00000200     # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        subprocess.Popen([notepad, path], close_fds=True, creationflags=flags)
        return True
    except Exception:
        try:
            os.startfile(path)
            return True
        except Exception:
            return False


def before_uninstall():
    """The Velopack before-uninstall hook."""
    try:
        remove_everything()
    except Exception:
        pass
    try:
        open_note(write_note())
    except Exception:
        pass
