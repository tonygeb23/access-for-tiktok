"""Make the extension download for a release: dist/AccessForTikTok-extension-<version>.zip.

    python tools/build_extension_zip.py

The files sit at the top of the zip, so the folder people extract it to is the
folder Chrome's "Load unpacked" asks for (the one that holds manifest.json).
The version comes from extension/manifest.json.
"""
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
SOURCE = os.path.join(PROJECT, "extension")
OUT_DIR = os.path.join(PROJECT, "dist")


def files():
	for root, dirs, names in os.walk(SOURCE):
		dirs[:] = sorted(d for d in dirs if not d.startswith("."))
		for name in sorted(names):
			if name.startswith("."):
				continue
			path = os.path.join(root, name)
			yield path, os.path.relpath(path, SOURCE).replace(os.sep, "/")


def main():
	with open(os.path.join(SOURCE, "manifest.json"), encoding="utf-8") as f:
		version = json.load(f)["version"]
	os.makedirs(OUT_DIR, exist_ok=True)
	out = os.path.join(OUT_DIR, "AccessForTikTok-extension-%s.zip" % version)
	with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
		count = 0
		for path, arc in files():
			z.write(path, arc)
			count += 1
	if count == 0 or "manifest.json" not in zipfile.ZipFile(out).namelist():
		sys.exit("The zip has no manifest.json at the top. Nothing was made.")
	print("Built %s (%d files)." % (out, count))


if __name__ == "__main__":
	main()
