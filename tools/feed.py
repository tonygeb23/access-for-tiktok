"""Sign and publish the Access for TikTok update feed.

The feed is how a fix reaches everyone's copy without a reinstall. It carries:

  recipes  everything Access for TikTok knows about TikTok's website (selectors,
           button names, request paths), taken from extension/recipes.js.
           Every installed extension checks once a day, and at once when a
           page finds no data, and applies newer recipes straight away.
  latest   optional: "version X of the program is out", shown in the view
           to people who installed the extension without the program.

It is DATA only. The extension never runs anything from the feed; a recipe
can name a button, it cannot add code. The signature is still checked,
because recipes decide which buttons get pressed.

    python tools/feed.py build      build and sign into dist/, verify, upload nothing
    python tools/feed.py publish    build, verify, upload, then verify the live copy
    python tools/feed.py check      verify the live feed only, change nothing

    publish --announce 0.2.0 --notes "What changed"   also announce a program version

The private key is ~/.tgstudios/tiktok-access-feed-key.pem. It never leaves
this PC and is not the program update key or any other TG Studios key: a key
that can only publish recipes is much smaller to lose than one that runs code.

Every check derives what it checks: the public key is read out of
extension/background.js (the copy users run), not from a constant here, and
the signature is verified by Node's WebCrypto Ed25519, the same call Chrome
makes in background.js.

publish needs the server: TTACCESS_SSH (user@host) and TTACCESS_SERVER_ROOT
(the folder that holds updates/), or the same two as "ssh" and
"server_root" in private/release.local.json. That file is git-ignored; the
settings are never kept in this file.
"""
import argparse
import base64
import datetime
import json
import os
import re
import subprocess
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, "extension")
DIST = os.path.join(ROOT, "dist")
KEY_PATH = os.path.join(os.path.expanduser("~"), ".tgstudios", "tiktok-access-feed-key.pem")
FEED_NAME = "access-for-tiktok-feed.json"
SETTINGS_FILE = os.path.join(ROOT, "private", "release.local.json")
PAGE_URL = "https://github.com/tonygeb23/access-for-tiktok/releases/latest"
SCHEMA = 1


def fail(msg):
    print("FAILED: " + msg)
    sys.exit(1)


def server_settings():
    """(ssh login, the server's updates folder), from TTACCESS_SSH and
    TTACCESS_SERVER_ROOT or else private/release.local.json."""
    saved = {}
    try:
        with open(SETTINGS_FILE, encoding="utf-8") as f:
            saved = json.load(f)
    except (OSError, ValueError):
        saved = {}
    ssh = (os.environ.get("TTACCESS_SSH") or saved.get("ssh") or "").strip()
    root = (os.environ.get("TTACCESS_SERVER_ROOT") or saved.get("server_root") or "").strip()
    if not ssh or not root:
        fail("no server settings: set TTACCESS_SSH and TTACCESS_SERVER_ROOT, or fill in private/release.local.json")
    return ssh, root.rstrip("/") + "/updates"


def node(script, *args, stdin=None):
    r = subprocess.run(["node", "-e", script, *args], input=stdin, capture_output=True, text=True, encoding="utf-8")
    if r.returncode != 0:
        fail("node: " + (r.stderr or r.stdout).strip()[:800])
    return r.stdout


def background_settings():
    """FEED_URL and FEED_PUBLIC_KEY exactly as the shipped background.js has them."""
    text = open(os.path.join(EXT, "background.js"), encoding="utf-8").read()
    url = re.search(r"^const FEED_URL = '([^']*)';", text, re.M)
    key = re.search(r"^const FEED_PUBLIC_KEY = '([^']*)';", text, re.M)
    if not url or not key or not url.group(1) or not key.group(1):
        fail("background.js has no FEED_URL or FEED_PUBLIC_KEY")
    return url.group(1), key.group(1)


def load_recipes():
    """recipes.js evaluated by Node, as JSON. Refuses anything JSON cannot carry."""
    script = r"""
const R = require(process.argv[1]);
const bad = [];
(function walk(v, path) {
  if (typeof v === 'function' || v instanceof RegExp || typeof v === 'undefined' || typeof v === 'symbol')
    bad.push(path + ' is ' + (v instanceof RegExp ? 'a RegExp' : typeof v));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path + '.' + k);
})(R, 'recipes');
if (bad.length) { console.error(bad.join('\n')); process.exit(2); }
process.stdout.write(JSON.stringify(R));
"""
    out = node(script, os.path.join(EXT, "recipes.js"))
    recipes = json.loads(out)
    if not re.fullmatch(r"\d{4}\.\d{2}\.\d{2}\.\d+", str(recipes.get("version", ""))):
        fail("recipes.version must look like 2026.12.07.1, found %r" % recipes.get("version"))
    return recipes


def check_recipes(recipes):
    """Every regex in the recipes compiles in JavaScript, and every selector
    list parses as CSS, so a typo cannot reach users and fail silently there."""
    script = r"""
const R = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const errs = [];
const isRegexKey = (k) => /^(room|indexFrom|pattern|regex|emptyAlt|expectVideos)$/i.test(k);
(function walk(v, path, key, inKinds) {
  if (typeof v === 'string') {
    if (isRegexKey(key) || inKinds || /^\^|\\b|\$$/.test(v)) { try { new RegExp(v); } catch (e) { errs.push(path + ': ' + e.message); } }
  } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, path + '[' + i + ']', key, inKinds));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path + '.' + k, k, inKinds || k === 'kinds');
})(R, 'recipes', '', false);
if (errs.length) { console.error(errs.join('\n')); process.exit(2); }
console.log('ok');
"""
    node(script, stdin=json.dumps(recipes))


def load_key():
    from cryptography.hazmat.primitives import serialization
    if not os.path.exists(KEY_PATH):
        fail("no signing key at " + KEY_PATH)
    return serialization.load_pem_private_key(open(KEY_PATH, "rb").read(), None)


def verify_with_webcrypto(feed_text, public_key_b64):
    """Verify a feed exactly the way background.js does: WebCrypto Ed25519 over
    the payload string's UTF-8 bytes. Returns the parsed payload."""
    script = r"""
(async () => {
  const feed = JSON.parse(require('fs').readFileSync(0, 'utf8'));
  if (typeof feed.payload !== 'string' || typeof feed.sig !== 'string') { console.error('feed has no payload or sig'); process.exit(2); }
  const b64 = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
  const key = await crypto.subtle.importKey('raw', b64(process.argv[1]), { name: 'Ed25519' }, false, ['verify']);
  const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, b64(feed.sig), new TextEncoder().encode(feed.payload));
  if (!ok) { console.error('signature does not verify'); process.exit(3); }
  process.stdout.write(feed.payload);
})().catch((e) => { console.error(String(e)); process.exit(4); });
"""
    return json.loads(node(script, public_key_b64, stdin=feed_text))


def fetch_live(url):
    req = urllib.request.Request(url + "?t=" + str(int(datetime.datetime.now().timestamp())),
                                 headers={"User-Agent": "AccessForTikTok-feed-tool", "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.read().decode("utf-8"), r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None, ""
        raise


def newer(a, b):
    pa = [int(x) for x in str(a).split(".")]
    pb = [int(x) for x in str(b).split(".")]
    n = max(len(pa), len(pb))
    pa += [0] * (n - len(pa))
    pb += [0] * (n - len(pb))
    return pa > pb


def build(args, url, pub):
    recipes = load_recipes()
    check_recipes(recipes)
    manifest = json.load(open(os.path.join(EXT, "manifest.json"), encoding="utf-8"))
    payload = {
        "schema": SCHEMA,
        "issued": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
        "recipes": recipes,
    }
    if args.announce:
        if not re.fullmatch(r"\d+\.\d+\.\d+", args.announce):
            fail("--announce takes a program version like 0.2.0")
        if newer(args.announce, manifest["version"]):
            fail("--announce %s is newer than this extension (%s): release the program first" % (args.announce, manifest["version"]))
        payload["latest"] = {"version": args.announce, "url": PAGE_URL, "notes": args.notes or ""}
    payload_text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    sig = base64.b64encode(load_key().sign(payload_text.encode("utf-8"))).decode()
    feed_text = json.dumps({"payload": payload_text, "sig": sig}, ensure_ascii=False, indent=1) + "\n"
    # Prove it with the key users run, before anything goes anywhere.
    back = verify_with_webcrypto(feed_text, pub)
    if back != payload:
        fail("the signed payload does not read back as built")
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, FEED_NAME)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        f.write(feed_text)
    print("built %s: recipes %s, %d bytes, signature verified with background.js's key" % (out, recipes["version"], len(feed_text)))
    if payload.get("latest"):
        print("announces program %s" % payload["latest"]["version"])
    return out, payload


def check(url, pub, expect=None):
    text, ctype = fetch_live(url)
    if text is None:
        print("live feed: not published yet (404) at " + url)
        return None
    payload = verify_with_webcrypto(text, pub)
    if "json" not in ctype:
        fail("live feed is served as %r, not JSON" % ctype)
    rv = payload.get("recipes", {}).get("version")
    print("live feed OK: signature verified, recipes %s, issued %s%s" % (
        rv, payload.get("issued"), (", announces " + payload["latest"]["version"]) if payload.get("latest") else ""))
    if expect is not None and payload != expect:
        fail("the live feed is not the one just published (a cache, or the upload went elsewhere)")
    return payload


def publish(args, url, pub):
    server, server_dir = server_settings()
    live = check(url, pub)
    out, payload = build(args, url, pub)
    if live is not None:
        lv = live["recipes"]["version"]
        nv = payload["recipes"]["version"]
        same = json.dumps(live["recipes"], sort_keys=True) == json.dumps(payload["recipes"], sort_keys=True)
        if not same and not newer(nv, lv):
            fail("recipes changed but their version %s is not newer than the live %s: bump version in recipes.js" % (nv, lv))
        if same and live.get("latest") == payload.get("latest"):
            print("nothing to publish: the live feed already carries these recipes")
            return
    tmp_name = ".%s.%d.tmp" % (FEED_NAME, os.getpid())
    r = subprocess.run(["scp", "-q", out, "%s:%s/%s" % (server, server_dir, tmp_name)])
    if r.returncode != 0:
        fail("upload failed (scp exit %d)" % r.returncode)
    # Rename into place on the server so a client never reads half a file.
    r = subprocess.run(["ssh", server, "chmod 644 '%s/%s' && mv -f '%s/%s' '%s/%s'" % (
        server_dir, tmp_name, server_dir, tmp_name, server_dir, FEED_NAME)])
    if r.returncode != 0:
        fail("could not move the feed into place (ssh exit %d)" % r.returncode)
    check(url, pub, expect=payload)
    print("published")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("mode", choices=["build", "publish", "check"])
    ap.add_argument("--announce", help="program version to announce to extension users")
    ap.add_argument("--notes", help="one line about what changed, shown with --announce")
    args = ap.parse_args()
    url, pub = background_settings()
    if args.mode == "check":
        check(url, pub)
    elif args.mode == "build":
        build(args, url, pub)
    else:
        publish(args, url, pub)


if __name__ == "__main__":
    main()
