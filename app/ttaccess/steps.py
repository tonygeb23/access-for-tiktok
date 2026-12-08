"""The words: how to add the extension, key by key, with NVDA.

Kept apart from the window so the tests can read every sentence the
program shows, and so the wording can be changed in one place.

House rules for these words: written for a blind person who
is new to this. Short numbered steps, one action per step, real key names,
and what NVDA says at each point. No jargon. Fixes "arrive by themselves";
nothing here explains how.

Why the steps use NVDA's Find (NVDA+Ctrl+F) rather than counting Tab
presses: the extensions page moves its controls around between Chrome
versions, and between Chrome and Edge, but the words "Developer mode" and
"Load unpacked" have stayed. Find lands on the words whatever the layout.
"""
from . import constants as C


def _numbered(lines):
    """Number the steps 1, 2, 3 in order. A tuple ("", text) is a note
    under the step before it, indented and not numbered; a tuple
    ("head", text) is a heading between steps, after a blank line."""
    out, n = [], 0
    for line in lines:
        if isinstance(line, tuple) and line[0] == "head":
            out += ["", line[1]]
        elif isinstance(line, tuple):
            out.append("   " + line[1])
        else:
            n += 1
            out.append("%d. %s" % (n, line))
    return out


def add_steps(browser_short, extensions_url, folder, developer_mode=None):
    """The numbered steps for Chrome or Edge, as one block of text.

    developer_mode: True when the profile already has it on, so those
    steps are left out; None when not known.
    """
    b = browser_short
    steps = [
        "In this window, choose the Copy the folder path button. The status bar says "
        "Copied the folder path.",
        ("", "The folder is %s" % folder),
        "Choose the Open the extensions page in %s button. %s opens a tab called "
        "Extensions." % (b, b),
    ]
    if not developer_mode:
        steps += [
            "Press NVDA+Ctrl+F. NVDA's Find window opens.",
            "Type developer mode.",
            "Press Enter. NVDA reads Developer mode.",
            "Press Space. NVDA says pressed, or on.",
            ("", "If NVDA says not pressed, or off, press Space once more."),
        ]
    steps += [
        "Press NVDA+Ctrl+F.",
        "Type load unpacked.",
        "Press Enter. NVDA reads Load unpacked.",
        "Press Enter again. A window called Select the extension directory opens.",
        "Press Alt+D. NVDA says Address.",
        "Press Ctrl+V. This pastes the folder path.",
        "Press Enter.",
        "Press Tab until NVDA says Select Folder, button.",
        "Press Enter. %s adds Access for TikTok to its list." % b,
        "Press Alt+Tab to come back to this window. Within ten seconds, the Status "
        "field says Added to %s." % b,
    ]
    lines = ["How to add Access for TikTok to %s. You only do this once. Fixes arrive by "
             "themselves after that." % b, ""]
    if developer_mode:
        lines += ["Developer mode is already on in this profile, so those steps are left "
                  "out.", ""]
    lines += _numbered(steps)
    lines += [
        "",
        "If %s says Failed to load extension, press Enter to close that message, then "
        "start again from step 1." % b,
        "",
        "Then go to Step 4 in this window to start using it.",
    ]
    return "\n".join(lines)


def keys_text():
    """Step 4's Keys on TikTok field: the extension's three keys."""
    return "\n".join([
        "%s opens or closes the accessible view, on any TikTok page." % C.KEY_VIEW,
        "%s opens the Go to menu: one letter for each part of TikTok." % C.KEY_GO,
        "%s, on a LIVE page, turns reading the chat aloud on or off." % C.KEY_LIVE,
    ])


def help_text(folder, version):
    """F1: everything about the program and the extension's keys."""
    return "\n".join([
        "Access for TikTok %s, help." % version,
        "",
        "Access for TikTok makes TikTok's website work with NVDA, in Google Chrome or "
        "Microsoft Edge. This program puts it on your computer and helps you add it. "
        "Fixes arrive by themselves. The program always asks before it installs one.",
        "",
        "Keys on any TikTok page:",
        "%s opens or closes the accessible view." % C.KEY_VIEW,
        "%s opens the Go to menu. Press a letter to go to that part of TikTok." % C.KEY_GO,
        "%s, on a LIVE page, turns reading the chat aloud on or off." % C.KEY_LIVE,
        "Escape goes back one step, and closes the menu.",
        "",
        "To change those keys in Chrome:",
        "1. Press Ctrl+L.",
        "2. Type chrome://extensions/shortcuts",
        "   In Edge, type edge://extensions/shortcuts instead.",
        "3. Press Enter.",
        "",
        "Keys in this window:",
        "Tab and Shift+Tab move between the steps.",
        "F1 opens this help.",
        "Alt+O opens the Options menu: how much the program speaks.",
        "Alt+H opens the Help menu: help, check for updates now, how to uninstall, and "
        "About.",
        "Alt+F4 closes the program. Access for TikTok keeps working in Chrome without it.",
        "",
        "Chrome loads Access for TikTok from this folder. Do not move or delete it:",
        folder,
        "",
        "Questions and problems: %s" % C.FEEDBACK_EMAIL,
    ])


def uninstall_text(folder):
    """Help, How to uninstall."""
    lines = [
        "How to remove Access for TikTok.",
        "",
        "First, remove it from Chrome. The program cannot do this part for you.",
    ]
    lines += _numbered([
        "Choose the Open the extensions page button below. Chrome opens a tab called "
        "Extensions.",
        "Press NVDA+Ctrl+F.",
        "Type Access for TikTok.",
        "Press Enter.",
        "Press Tab until NVDA says Remove, button.",
        "Press Enter. Chrome asks if you are sure.",
        "Press Tab until NVDA says Remove, button.",
        "Press Enter.",
        ("head", "Then remove the program:"),
        "Choose the Open Installed apps button below. Windows Settings opens at "
        "Installed apps.",
        "Press Tab until NVDA says Search apps.",
        "Type Access for TikTok.",
        "Press Tab until NVDA says More options, button.",
        "Press Enter. A short menu opens.",
        "Press Down Arrow until NVDA says Uninstall.",
        "Press Enter. Windows asks if you are sure.",
        ("", "NVDA says Uninstall, button. If it does not, press Tab until it does."),
        "Press Enter. Windows removes the program.",
    ])
    lines += [
        "",
        "Uninstalling also deletes this folder:",
        folder,
        "If you uninstall the program first, a note opens with the steps for Chrome.",
    ]
    return "\n".join(lines)
