"""Build the NVDA add-on file: dist/AccessForTikTok-LiveStudio-<version>.nvda-addon

python tools/build_addon.py          build
python tools/build_addon.py --ship   also put it in <project>/nvda-addon, where the
                                     program's build (app/tools/build_release.py)
                                     bundles it for Step 5 of the program's window
"""
import configparser
import os
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "nvda-addon")
DIST = os.path.join(HERE, "..", "dist")
SHIP = os.path.join(HERE, "..", "..", "nvda-addon")
# Development-only files that must never ship.
NEVER = ("tiktokAccessBridge", "tiktokAccessProbe", "bridge")
PKG = "tiktokAccessLiveStudio"


def version():
    text = open(os.path.join(SRC, "manifest.ini"), encoding="utf-8").read()
    cp = configparser.ConfigParser()
    cp.read_string("[m]\n" + text.replace('"""', '"'))
    return cp["m"]["version"].strip()


def files():
    for root, dirs, names in os.walk(SRC):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for n in names:
            if n.endswith((".pyc", ".pyo")):
                continue
            full = os.path.join(root, n)
            yield full, os.path.relpath(full, SRC).replace(os.sep, "/")


def build():
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, f"AccessForTikTok-LiveStudio-{version()}.nvda-addon")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for full, rel in files():
            if any(w.lower() in rel.lower() for w in NEVER):
                raise SystemExit(f"refusing to ship {rel}: it is a development-only file")
            z.write(full, rel)
    with zipfile.ZipFile(out) as z:
        names = set(z.namelist())
    for need in ("manifest.ini", "doc/en/readme.html", f"globalPlugins/{PKG}/__init__.py"):
        if need not in names:
            raise SystemExit(f"{out} is missing {need}")
    print(out)
    return out


def ship(path):
    """Leave exactly one add-on in <project>/nvda-addon: this one."""
    os.makedirs(SHIP, exist_ok=True)
    for n in os.listdir(SHIP):
        if n.lower().endswith(".nvda-addon"):
            os.remove(os.path.join(SHIP, n))
    shutil.copy2(path, SHIP)
    print("ship copy:", os.path.join(os.path.abspath(SHIP), os.path.basename(path)))


if __name__ == "__main__":
    built = build()
    if "--ship" in sys.argv:
        ship(built)
