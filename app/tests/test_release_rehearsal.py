"""The release tool's rehearsal, run against the local build with a
THROWAWAY key. Nothing is uploaded, the real TG Studios key is never read,
and the manifest it signs goes to a temporary folder, not dist/.

Skipped (with a note) when there is no local build yet:
    python tools/build_release.py --offline

    python -m pytest tests/test_release_rehearsal.py    or    python tests/test_release_rehearsal.py
"""
import base64
import os
import sys
import tempfile

import _run  # noqa: F401
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

sys.path.insert(0, os.path.join(_run.ROOT, "tools"))
import release_app as R  # noqa: E402
from ttaccess import appupdate  # noqa: E402
from ttaccess import constants as C  # noqa: E402


def _built():
    setup = os.path.join(R.INSTALLER_DIR, "%s-%s-Setup.exe" % (C.INSTALLER_BASENAME,
                                                              C.APP_VERSION))
    return os.path.exists(setup) and os.path.isdir(R.FEED_DIR)


def test_draft_notes_are_refused():
    assert R.NOTES[C.APP_VERSION].startswith("DRAFT: ")
    try:
        R.require_notes()
        raise AssertionError("a DRAFT note was accepted")
    except SystemExit as stop:
        assert "still a DRAFT" in str(stop)


def test_the_tool_points_where_the_program_looks():
    assert R.MANIFEST_NAME == "access-for-tiktok-app.json"
    assert appupdate.MANIFEST_URL.endswith("/" + R.MANIFEST_NAME)
    downloads, feed, updates = R.remote_folders("/srv/example/")
    assert (downloads, feed, updates) == ("/srv/example/downloads",
                                          "/srv/example/downloads/access-for-tiktok",
                                          "/srv/example/updates")
    assert appupdate.RELEASES_URL == "https://tgstudios.app/downloads/access-for-tiktok/"


def test_the_server_settings_are_never_in_the_code():
    """publish reads them from the environment or a git-ignored file, and
    stops with one plain line when neither has them."""
    missing = os.path.join(tempfile.mkdtemp(prefix="tta_settings_"), "none.json")
    try:
        R.server_settings(missing, environ={})
        raise AssertionError("publish would have gone ahead with no server")
    except SystemExit as stop:
        assert str(stop).startswith("No server settings") and "\n" not in str(stop)
    env = {"TTACCESS_SSH": "someone@example.org", "TTACCESS_SERVER_ROOT": "/srv/example/"}
    assert R.server_settings(missing, environ=env) == ("someone@example.org", "/srv/example")
    saved = os.path.join(tempfile.mkdtemp(prefix="tta_settings_"), "release.local.json")
    with open(saved, "w", encoding="utf-8") as fh:
        fh.write('{"ssh": "a@example.org", "server_root": "/srv/a"}')
    assert R.server_settings(saved, environ={}) == ("a@example.org", "/srv/a")
    assert R.server_settings(saved, environ={"TTACCESS_SSH": "b@example.org"}) == \
        ("b@example.org", "/srv/a")


def test_rehearsal_with_a_throwaway_key():
    if not _built():
        print("    (no local build in app/dist yet; rehearsal skipped)")
        return
    work = tempfile.mkdtemp(prefix="tta_rehearse_")
    private = Ed25519PrivateKey.generate()
    key_path = os.path.join(work, "throwaway.pem")
    with open(key_path, "wb") as fh:
        fh.write(private.private_bytes(serialization.Encoding.PEM,
                                       serialization.PrivateFormat.PKCS8,
                                       serialization.NoEncryption()))
    public_b64 = base64.b64encode(private.public_key().public_bytes(
        serialization.Encoding.Raw, serialization.PublicFormat.Raw)).decode()
    saved = (R.PRIVATE_KEY_PATH, R.OUT_DIR, dict(R.NOTES), appupdate.PUBLIC_KEY_B64)
    dist_manifests = os.path.join(R.DIST, "manifests")
    existed = os.path.exists(dist_manifests)
    try:
        R.PRIVATE_KEY_PATH = key_path
        R.OUT_DIR = os.path.join(work, "manifests")
        R.NOTES[C.APP_VERSION] = R.NOTES[C.APP_VERSION][len("DRAFT: "):]
        appupdate.PUBLIC_KEY_B64 = public_b64
        setup, portable, manifest = R.rehearse()
        assert manifest.startswith(work)
        assert os.path.basename(setup) == "AccessForTikTok-%s-Setup.exe" % C.APP_VERSION
        assert os.path.basename(portable) == "AccessForTikTok-%s-windows.zip" % C.APP_VERSION
    finally:
        R.PRIVATE_KEY_PATH, R.OUT_DIR, notes, appupdate.PUBLIC_KEY_B64 = saved
        R.NOTES.clear()
        R.NOTES.update(notes)
    assert os.path.exists(dist_manifests) == existed, "the rehearsal wrote into dist/"
    # A manifest signed with any key but the shipped one is refused by the
    # shipped program, which is why stage() is for the real key only.
    with open(manifest, "rb") as fh:
        parsed, message = appupdate.read_envelope(fh.read())
    assert parsed is None and "confirmed as genuine" in message, message


if __name__ == "__main__":
    _run.main(globals())
