"""The words the program shows: the steps, the keys and Help.

    python -m pytest tests/test_steps.py    or    python tests/test_steps.py
"""
import os
import re

import _run  # noqa: F401
from ttaccess import constants as C
from ttaccess import lifecycle
from ttaccess import steps

FOLDER = r"C:\Users\Someone\AppData\Local\TG Studios\Access for TikTok\extension"


#: Words to keep out of everything a person reads.
JARGON = ("recipe", "feed", "signed", "signature", "manifest", " AI ", "workflow",
          "agent", "telemetry", "Velopack")
#: More words for the same check, one per line, in a file that stays on the
#: maintainer's computer (git-ignored). Read when it is there.
PRIVATE_WORDS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "private_words.txt")


def _jargon():
    words = list(JARGON)
    try:
        with open(PRIVATE_WORDS, encoding="utf-8") as fh:
            words += [line.strip() for line in fh if line.strip()]
    except OSError:
        pass
    return words


def _numbers(text):
    return re.findall(r"^(\d+)\. ", text, flags=re.M)


def _every_numbered_text():
    return [steps.add_steps("Chrome", "chrome://extensions", FOLDER),
            steps.add_steps("Edge", "edge://extensions", FOLDER, developer_mode=True),
            steps.help_text(FOLDER, "0.1.0"),
            steps.uninstall_text(FOLDER),
            lifecycle.uninstall_note_text(FOLDER)]


def test_the_steps_are_numbered_in_order():
    text = steps.add_steps("Chrome", "chrome://extensions", FOLDER)
    assert _numbers(text) == [str(n) for n in range(1, 17)], _numbers(text)
    on = steps.add_steps("Chrome", "chrome://extensions", FOLDER, developer_mode=True)
    assert _numbers(on) == [str(n) for n in range(1, 13)], _numbers(on)
    gone = steps.uninstall_text(FOLDER)
    assert _numbers(gone) == [str(n) for n in range(1, 17)], _numbers(gone)


def test_one_action_per_step():
    """Each numbered step presses one key, types one thing, or chooses one
    button: never "type this, then press Enter" in one step."""
    for text in _every_numbered_text():
        for line in text.splitlines():
            if re.match(r"^\d+\. ", line):
                actions = len(re.findall(r"\b(press|type|choose)\b", line, flags=re.I))
                actions += 1 if re.match(r"^\d+\. Open ", line) else 0
                assert actions == 1, line
                assert "then press" not in line.lower(), line


def test_the_steps_carry_the_folder_and_the_exact_keys():
    text = steps.add_steps("Edge", "edge://extensions", FOLDER)
    assert FOLDER in text
    for words in ("NVDA+Ctrl+F", "Type developer mode.", "Type load unpacked.",
                  "Press Alt+D", "Press Ctrl+V", "NVDA says Select Folder, button",
                  "Added to Edge"):
        assert words in text, words
    assert "Chrome" not in text


def test_developer_mode_already_on_leaves_those_steps_out():
    on = steps.add_steps("Chrome", "chrome://extensions", FOLDER, developer_mode=True)
    off = steps.add_steps("Chrome", "chrome://extensions", FOLDER, developer_mode=False)
    assert "already on in this profile" in on and "developer mode" not in on.lower().replace(
        "developer mode is already on", "")
    assert "Type developer mode" in off and "already on in this profile" not in off


def test_no_jargon_in_anything_a_person_reads():
    texts = _every_numbered_text() + [steps.keys_text()]
    for text in texts:
        for word in _jargon():
            assert word.lower() not in text.lower(), (word, text[:60])


def test_all_three_keys_are_in_the_keys_field_and_help():
    keys = (C.KEY_VIEW, C.KEY_GO, C.KEY_LIVE)
    for text in (steps.keys_text(), steps.help_text(FOLDER, "0.1.0")):
        for key in keys:
            assert key in text, (key, text[:80])
    help_text = steps.help_text(FOLDER, "0.1.0")
    assert "LIVE page" in help_text and "reading the chat aloud" in help_text
    assert "chrome://extensions/shortcuts" in help_text
    assert steps.keys_text().count("\n") == 2
    # The steps end by sending the person to Step 4, where the keys are.
    assert "Step 4" in steps.add_steps("Chrome", "chrome://extensions", FOLDER)


def test_help_names_the_program_parts():
    text = steps.help_text(FOLDER, "0.1.0")
    assert text.startswith("Access for TikTok 0.1.0, help.")
    for words in ("F1", "Alt+O", "Alt+H", "always asks", FOLDER, C.FEEDBACK_EMAIL):
        assert words in text, words


def test_uninstall_steps():
    text = steps.uninstall_text(FOLDER)
    assert "Remove, button" in text and "Installed apps" in text and FOLDER in text
    assert "Then remove the program:" in text


if __name__ == "__main__":
    _run.main(globals())
