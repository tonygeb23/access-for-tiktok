"""The frozen names, the extension's keys, and the files that must stay
copies of Bearings'.

    python -m pytest tests/test_constants.py    or    python tests/test_constants.py
"""
import ast
import difflib
import json
import os

import _run  # noqa: F401  (puts the app folder on the path)
import pytest
from ttaccess import constants as C

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROJECT = os.path.dirname(ROOT)
#: Where this computer keeps Bearings' copies of the shared files, if it has
#: them: TTACCESS_BEARINGS_DIR, or "bearings_dir" in private/tests.local.json
#: (git-ignored). Without either, the copy checks are skipped.
LOCAL_SETTINGS = os.path.join(PROJECT, "private", "tests.local.json")

# Typed out on purpose: a test that read these from constants.py would pass
# whatever they said. They may never change after the first publish.
FROZEN = {
    "APP_NAME": "Access for TikTok",
    "APP_VERSION": "0.1.0",
    "VENDOR": "TG Studios",
    "INSTANCE_SLUG": "AccessForTikTok",
    "FEED_SLUG": "access-for-tiktok",
    "APP_USER_MODEL_ID": "TGStudios.AccessForTikTok.1",
    "CONFIG_FOLDER_NAME": "Access for TikTok",
    "EXTENSION_FOLDER_NAME": "extension",
    "PACK_ID": "TGStudios.AccessForTikTok",
    "RELEASES_URL": "https://tgstudios.app/downloads/access-for-tiktok/",
    "INSTALLER_BASENAME": "AccessForTikTok",
    "HOME_URL": "https://github.com/tonygeb23/access-for-tiktok",
    "FEEDBACK_EMAIL": "info@tonygebhard.me",
}


def _read(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as fh:
        return fh.read()


def _bearings():
    folder = os.environ.get("TTACCESS_BEARINGS_DIR", "")
    if not folder:
        try:
            with open(LOCAL_SETTINGS, encoding="utf-8") as fh:
                folder = json.load(fh).get("bearings_dir", "")
        except (OSError, ValueError):
            folder = ""
    if not folder or not os.path.isdir(folder):
        pytest.skip("Bearings is not on this computer, so the copy check was skipped.")
    return folder


def _code(path):
    """The file's code without its comments and docstrings, as ast.unparse
    writes it: the copies must run the same, and their notes may differ."""
    tree = ast.parse(_read(path))
    for node in ast.walk(tree):
        if isinstance(node, (ast.Module, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            body = node.body
            if (body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant)
                    and isinstance(body[0].value.value, str)):
                node.body = body[1:] or [ast.Pass()]
    return ast.unparse(tree).splitlines()


def test_every_frozen_name_has_its_value():
    for name, value in FROZEN.items():
        assert getattr(C, name) == value, name


def test_the_extension_folder_never_moves():
    """%LOCALAPPDATA%\\TG Studios\\Access for TikTok\\extension, forever."""
    from ttaccess import paths
    saved = os.environ.pop("TTA_HOME", None)
    try:
        expected = os.path.join(os.environ["LOCALAPPDATA"], "TG Studios", "Access for TikTok",
                                "extension")
        assert paths.extension_dir() == expected
    finally:
        if saved is not None:
            os.environ["TTA_HOME"] = saved


def test_manifest_address_is_a_literal_that_matches_the_feed_slug():
    # TG Studios Release/check_updates.py reads this line out of the source text.
    text = _read(ROOT, "ttaccess", "appupdate.py")
    assert 'MANIFEST_URL = "https://tgstudios.app/updates/%s-app.json"' % C.FEED_SLUG in text


def test_the_program_names_itself_to_the_server():
    """The User-Agent is exactly AccessForTikTok/<version>, on both the
    file and the size requests. Nothing goes on the network: the request is
    caught before it is sent."""
    from ttaccess import appupdate
    assert C.USER_AGENT == "AccessForTikTok/%s" % C.APP_VERSION
    seen = []

    class Caught(Exception):
        pass

    def catch(request, **_kw):
        seen.append(request.get_header("User-agent"))
        raise Caught()
    real = appupdate.urllib.request.urlopen
    appupdate.urllib.request.urlopen = catch
    try:
        with pytest.raises(Caught):
            appupdate._fetch("https://example.invalid/file.json")
        assert appupdate._head("https://example.invalid/file.json") == -1
    finally:
        appupdate.urllib.request.urlopen = real
    assert seen == ["AccessForTikTok/%s" % C.APP_VERSION] * 2, seen


def test_the_update_key_is_the_shared_tg_studios_key():
    from ttaccess import appupdate
    assert appupdate.PUBLIC_KEY_B64 == "kJOlcZKYCyYBk/1JrmyfxFSX5Vf6JiM7oXf+0PEDZ04="


def test_the_keys_are_the_extensions_keys():
    """The three keys the window and Help name are the ones the extension's
    manifest suggests, command by command."""
    manifest = json.loads(_read(PROJECT, "extension", "manifest.json"))
    commands = manifest.get("commands") or {}
    for command, key in C.COMMAND_KEYS.items():
        assert command in commands, command
        assert commands[command]["suggested_key"]["default"] == key, command
    assert (C.KEY_VIEW, C.KEY_GO, C.KEY_LIVE) == ("Alt+Shift+V", "Alt+Shift+G", "Alt+Shift+L")


def test_the_extension_name_is_the_extensions_own():
    """browserprefs spots a copy added from another folder by this name, so
    it must be what the extension's manifest calls itself."""
    manifest = json.loads(_read(PROJECT, "extension", "manifest.json"))
    assert C.EXTENSION_NAME == manifest["name"] == "Access for TikTok"


def test_singleinstance_and_updatedialog_stay_copies_of_bearings():
    bearings = _bearings()
    for name in ("singleinstance.py", "updatedialog.py"):
        assert _code(os.path.join(ROOT, "ttaccess", name)) == \
            _code(os.path.join(bearings, name)), name


#: Every line of code in Bearings' appupdate.py this copy drops or adds
#: (comments and docstrings left out). Anything else that differs fails.
APPUPDATE_REMOVED = [
    "MANIFEST_URL = 'https://tgstudios.app/updates/bearings-app.json'",
    "    req = urllib.request.Request(url, headers={'User-Agent': '%s/%s' % "
    "(C.APP_NAME.replace(' ', ''), C.APP_VERSION)})",
    "    req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': '%s/%s' % "
    "(C.APP_NAME.replace(' ', ''), C.APP_VERSION)})",
    "            return (None, 'The update was signed by the wrong key and was rejected. "
    "Nothing was changed.')",
    "        return (False, None, 'The update was not vouched for by the TG Studios signature "
    "and was refused: %s. Nothing was changed.' % why)",
    "    try:",
    "        from . import paths",
    "        paths.mark_clean_exit()",
    "    except Exception:",
    "        pass",
]
APPUPDATE_ADDED = [
    "MANIFEST_URL = 'https://tgstudios.app/updates/access-for-tiktok-app.json'",
    "    req = urllib.request.Request(url, headers={'User-Agent': C.USER_AGENT})",
    "    req = urllib.request.Request(url, method='HEAD', headers={'User-Agent': C.USER_AGENT})",
    "            return (None, 'This update could not be confirmed as genuine, so it was not "
    "installed. Nothing was changed.')",
    "        return (False, None, 'This update did not match the one TG Studios released, so "
    "it was not installed. Nothing was changed.')",
]


def test_appupdate_differs_from_bearings_only_where_it_must():
    """Four changes in the code, and nothing else: the manifest address, the
    user agent (written out, not made from the app name), the two refusal
    messages in plain words, and run_installer without Bearings' crash
    marker (this program keeps none)."""
    bearings = _bearings()
    mine = _code(os.path.join(ROOT, "ttaccess", "appupdate.py"))
    theirs = _code(os.path.join(bearings, "appupdate.py"))
    removed, added = [], []
    for op, a1, a2, b1, b2 in difflib.SequenceMatcher(None, theirs, mine,
                                                      autojunk=False).get_opcodes():
        if op in ("replace", "delete"):
            removed += theirs[a1:a2]
        if op in ("replace", "insert"):
            added += mine[b1:b2]
    assert removed == APPUPDATE_REMOVED, removed
    assert added == APPUPDATE_ADDED, added


def test_no_long_dashes_in_what_a_person_reads():
    """No em or en dashes in the program's words (house style), except the
    speech level wording that CONVENTIONS.md fixes word for word."""
    allowed = "Nothing — let my screen reader do all of it"
    bad = []
    for folder in ("ttaccess", "tools", "tests"):
        for base, _dirs, files in os.walk(os.path.join(ROOT, folder)):
            for name in files:
                if not name.endswith(".py"):
                    continue
                text = _read(base, name).replace(allowed, "")
                if chr(0x2014) in text or chr(0x2013) in text:
                    bad.append(os.path.join(base, name))
    assert not bad, bad


if __name__ == "__main__":
    _run.main(globals())
