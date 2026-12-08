"""Lets a pytest file also run as a plain script: python tests/test_x.py.

Copied from Bearings. Both ways run the same functions, and a file that runs
nothing fails, so neither can report success for checking nothing
(RELEASING.md: "pytest says everything is fine, it collected nothing").
"""
import os
import sys
import tempfile
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for path in (ROOT, HERE):
    if path not in sys.path:
        sys.path.insert(0, path)


class _TmpPath(str):
    """Enough of pytest's tmp_path for these files: a fresh folder, and /."""
    def __truediv__(self, other):
        return _TmpPath(os.path.join(self, other))


def main(namespace):
    tests = [(name, fn) for name, fn in sorted(namespace.items())
             if name.startswith("test_") and callable(fn)]
    if not tests:
        print("FAIL: no tests found")
        sys.exit(1)
    try:
        from pytest import skip
        skip_signal = skip.Exception
    except ImportError:
        skip_signal = ()
    failed = skipped = 0
    for name, fn in tests:
        try:
            if fn.__code__.co_argcount and fn.__code__.co_varnames[0] == "tmp_path":
                fn(_TmpPath(tempfile.mkdtemp(prefix="tta_test_")))
            else:
                fn()
            print("  ok   %s" % name)
        except skip_signal as why:
            skipped += 1
            print("  skip %s: %s" % (name, why))
        except Exception:
            failed += 1
            print("  FAIL %s" % name)
            traceback.print_exc()
    print("%d passed, %d skipped, %d failed"
          % (len(tests) - failed - skipped, skipped, failed))
    sys.exit(1 if failed else 0)
