"""Names and the few values every part of Access for TikTok agrees on.

The frozen block may never change after the first publish. Everything else
is ordinary code.
"""

# ---------------------------------------------------------------------------
# FROZEN at first publish. Never change these once 0.1.0 is public.
#
# INSTANCE_SLUG names the single-instance mutex and the window tag, so a new
# build recognises an older build already running. FEED_SLUG names the update
# manifest and the feed folder on tgstudios.app, so every installed copy keeps
# finding its updates. APP_USER_MODEL_ID is how the taskbar groups and pins
# the window. CONFIG_FOLDER_NAME is the folder under TG Studios in AppData and
# LocalAppData. EXTENSION_FOLDER_NAME is the folder under it that Chrome is
# pointed at: Chrome remembers that exact path, and an unpacked extension's ID
# is made from its path, so moving it would orphan every user's extension.
# PACK_ID is the Velopack package id: it names the install folder and every
# update package. tests/test_constants.py types every one of these out.
# ---------------------------------------------------------------------------
APP_NAME = "Access for TikTok"
APP_VERSION = "0.1.0"
VENDOR = "TG Studios"
INSTANCE_SLUG = "AccessForTikTok"
FEED_SLUG = "access-for-tiktok"
APP_USER_MODEL_ID = "TGStudios.AccessForTikTok.1"
CONFIG_FOLDER_NAME = "Access for TikTok"
EXTENSION_FOLDER_NAME = "extension"
PACK_ID = "TGStudios.AccessForTikTok"
RELEASES_URL = "https://tgstudios.app/downloads/access-for-tiktok/"
INSTALLER_BASENAME = "AccessForTikTok"
HOME_URL = "https://github.com/tonygeb23/access-for-tiktok"
FEEDBACK_EMAIL = "info@tonygebhard.me"
# ---------------------------------------------------------------------------

#: The portable zip beside the Setup on the site.
ZIP_BASENAME = "AccessForTikTok"

#: How the program names itself to the update server, in the User-Agent
#: header. Written out, not made from APP_NAME.
USER_AGENT = "AccessForTikTok/%s" % APP_VERSION

#: What the extension calls itself in its manifest. Used to spot a copy that
#: was added to Chrome from some other folder.
EXTENSION_NAME = "Access for TikTok"

#: The oldest NVDA that is supported: (year, release in that year).
MIN_NVDA = (2024, 1)
#: Used only when the bundled extension's manifest cannot be read. The real
#: minimum is read from manifest.json (minimum_chrome_version), so the
#: program and the extension cannot disagree about it.
FALLBACK_MIN_CHROME = 137

NVDA_DOWNLOAD_URL = "https://www.nvaccess.org/download/"
CHROME_DOWNLOAD_URL = "https://www.google.com/chrome/"
EDGE_DOWNLOAD_URL = "https://www.microsoft.com/edge/download"
TIKTOK_URL = "https://www.tiktok.com/"

#: The extension's own keys, as its manifest suggests them.
KEY_VIEW = "Alt+Shift+V"
KEY_GO = "Alt+Shift+G"
#: On a LIVE page: turns reading the chat aloud on or off.
KEY_LIVE = "Alt+Shift+L"

#: The extension's command names in manifest.json, matched to the keys above.
#: tests/test_steps.py checks them against the real manifest.
COMMAND_KEYS = {"toggle-view": KEY_VIEW, "go-menu": KEY_GO, "live-read": KEY_LIVE}

#: How often Chrome's files are read again while this window is in front,
#: in milliseconds. Chrome saves its settings about ten seconds after a change.
PREFS_POLL_MS = 4000
