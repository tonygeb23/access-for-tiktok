import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for path in (ROOT, HERE):
    if path not in sys.path:
        sys.path.insert(0, path)

# The ui_*.py scripts move themselves to a private desktop the moment they
# are imported, so pytest must never import them. tests/run_all.py runs them
# one at a time.
collect_ignore_glob = ["ui_*.py", "harness.py", "private_run.py", "run_all.py",
                       "chrome_load.mjs"]
