"""Make the Firefox version of the extension from the same files as the Chrome one.

    python tools/build_firefox.py              dist/firefox/ (a folder) and
                                               dist/AccessForTikTok-firefox-<version>.zip
    python tools/build_firefox.py --dir PATH   only the folder, at PATH (the Firefox tests use this)

Only manifest.json differs. Firefox runs the background as an event page
(background.scripts) instead of a service worker, and needs an add-on id and
the data collection statement. The zip is what goes to addons.mozilla.org.
"""
import json
import os
import shutil
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = os.path.dirname(HERE)
SOURCE = os.path.join(PROJECT, "extension")
OUT_DIR = os.path.join(PROJECT, "dist")

GECKO_ID = "access-for-tiktok@tgstudios.app"
# 140 is the Firefox ESR line. The extension needs 128 (content scripts in the
# page's own world) and 140 (the data collection statement).
MIN_FIREFOX = "140.0"


def firefox_manifest(chrome):
	m = json.loads(json.dumps(chrome))
	m.pop("minimum_chrome_version", None)
	bg = m.get("background") or {}
	m["background"] = {"scripts": [bg.get("service_worker", "background.js")]}
	m["browser_specific_settings"] = {
		"gecko": {
			"id": GECKO_ID,
			"strict_min_version": MIN_FIREFOX,
			# Nothing about the user leaves their computer for us (see PRIVACY.md).
			"data_collection_permissions": {"required": ["none"]},
		}
	}
	return m


def source_files():
	for root, dirs, names in os.walk(SOURCE):
		dirs[:] = sorted(d for d in dirs if not d.startswith("."))
		for name in sorted(names):
			if name.startswith(".") or name == "manifest.json":
				continue
			path = os.path.join(root, name)
			yield path, os.path.relpath(path, SOURCE).replace(os.sep, "/")


def build_dir(dest):
	with open(os.path.join(SOURCE, "manifest.json"), encoding="utf-8") as f:
		manifest = firefox_manifest(json.load(f))
	# Empty the folder rather than delete it: Dropbox may be holding the folder itself.
	os.makedirs(dest, exist_ok=True)
	for name in os.listdir(dest):
		path = os.path.join(dest, name)
		if os.path.isdir(path):
			shutil.rmtree(path)
		else:
			os.remove(path)
	for path, rel in source_files():
		target = os.path.join(dest, rel)
		os.makedirs(os.path.dirname(target), exist_ok=True)
		shutil.copy2(path, target)
	with open(os.path.join(dest, "manifest.json"), "w", encoding="utf-8", newline="\n") as f:
		json.dump(manifest, f, indent=2, ensure_ascii=False)
		f.write("\n")
	return manifest


def main():
	if "--dir" in sys.argv:
		dest = os.path.abspath(sys.argv[sys.argv.index("--dir") + 1])
		build_dir(dest)
		print(dest)
		return
	folder = os.path.join(OUT_DIR, "firefox")
	manifest = build_dir(folder)
	out = os.path.join(OUT_DIR, "AccessForTikTok-firefox-%s.zip" % manifest["version"])
	with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
		for root, dirs, names in os.walk(folder):
			dirs.sort()
			for name in sorted(names):
				path = os.path.join(root, name)
				z.write(path, os.path.relpath(path, folder).replace(os.sep, "/"))
	if "manifest.json" not in zipfile.ZipFile(out).namelist():
		sys.exit("The zip has no manifest.json at the top. Nothing was made.")
	print("Built %s and the folder %s." % (out, folder))


if __name__ == "__main__":
	main()
