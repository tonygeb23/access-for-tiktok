"""Reading the version written inside a program file. Read only.

    python -m pytest tests/test_winver.py    or    python tests/test_winver.py
"""
import os
import sys
import tempfile

import _run  # noqa: F401
from ttaccess import winver


def test_a_windows_file_has_a_version():
    notepad = os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "System32", "notepad.exe")
    version = winver.file_version(notepad)
    assert version and len(version.split(".")) == 4, version


def test_python_itself():
    version = winver.file_version(sys.executable)
    assert version is None or version.split(".")[0].isdigit()


def test_files_without_a_version_answer_none():
    plain = os.path.join(tempfile.mkdtemp(), "plain.txt")
    with open(plain, "w") as fh:
        fh.write("no version here")
    assert winver.file_version(plain) is None
    assert winver.product_version_string(plain) is None
    assert winver.file_version(os.path.join(tempfile.mkdtemp(), "missing.exe")) is None
    assert winver.file_version("") is None


if __name__ == "__main__":
    _run.main(globals())
