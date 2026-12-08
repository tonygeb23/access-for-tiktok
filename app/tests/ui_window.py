"""The real window, on a private desktop, with a made-up computer.

    python tests/ui_window.py [--shot DIR]

What it proves, as a screen reader and a mouse user would meet it:
- the list of what you need, the buttons shown for what is missing;
- the Tab order through the four steps;
- every control's name as MSAA gives it to NVDA (the label made before it);
- the buttons start the right program with the right profile (recorded,
  never run), and copy the right path (to a stand-in clipboard);
- the status changes by itself when Chrome's files change;
- the three speech levels, with the status bar written at every level;
- Help, About, How to uninstall and the update answers are real dialogs
  with the focus in a read-only text.
It also saves a picture of the window, to be looked at.
"""
import os
import sys

import harness
from harness import check, wait, pause, close_modal_later, msaa
import wx

import fakes
from ttaccess import browserprefs, speech
from ttaccess import constants as C
from ttaccess.window import MainFrame

SHOT_DIR = None
if "--shot" in sys.argv:
    SHOT_DIR = sys.argv[sys.argv.index("--shot") + 1]

FOLDER = os.path.join(harness.HOME, "local", "extension")
launched, opened = [], []


class FakeClipboard:
    def __init__(self):
        self.text = None

    def Open(self):
        return True

    def SetData(self, data):
        self.text = data.GetText()
        return True

    def Flush(self):
        return True

    def Close(self):
        pass


class FakeUpdater:
    def __init__(self):
        self.answer = (False, None, "You have the newest version.")

    def check(self, *a, **k):
        return self.answer

    def auto_check(self, *a, **k):
        return False, None, None

    def channel_state(self):
        return "source build, correctly disabled"


state = {"chrome": [("Default", "Sam", browserprefs.ABSENT),
                    ("Profile 1", "Work", browserprefs.ABSENT)],
         "edge": [("Default", "Profile 1", browserprefs.ABSENT)]}


def statuses(_folder):
    return {key: fakes.status(key, rows) for key, rows in state.items()}


system = fakes.machine(nvda="2023.3.0.29780", nvda_name="NVDA 2023.3")
scan = fakes.fake_scan_factory(system, statuses)
clipboard = FakeClipboard()
updater = FakeUpdater()

app = wx.App(redirect=False)
frame = MainFrame(scan=scan, launch=launched.append, open_target=opened.append,
                  updater=updater, folder=FOLDER, clipboard=clipboard, addon_path="")
frame.Show()
frame.Raise()


def label_of(window):
    if isinstance(window, wx.Button):
        return window.GetLabelText()
    return window.GetName()


def tab_order(start, limit=40):
    """Follow Tab from `start` the way wx does, and list what got focus."""
    order = [start]
    start.SetFocus()
    for _ in range(limit):
        current = wx.Window.FindFocus()
        if current is None:
            break
        current.Navigate(wx.NavigationKeyEvent.IsForward)
        nxt = wx.Window.FindFocus()
        if nxt is None or nxt is order[0] or nxt in order:
            break
        order.append(nxt)
    return order


def clean(name):
    return (name or "").replace("&", "").rstrip(":").strip()


def steps():
    yield wait("the window has checked the computer", lambda: frame.report is not None)
    yield pause(300)

    # ---- Step 1 -----------------------------------------------------------
    rows = [[frame.needs.GetItemText(i, c) for c in range(3)]
            for i in range(frame.needs.GetItemCount())]
    check("three rows: NVDA, Google Chrome, Microsoft Edge",
          [r[0] for r in rows] == ["NVDA", "Google Chrome", "Microsoft Edge"], rows)
    check("NVDA 2023.3 is Too old, with the reason in words",
          rows[0][1] == "Too old" and "2024.1 or later" in rows[0][2], rows[0])
    check("Chrome and Edge are Ready", rows[1][1] == "Ready" and rows[2][1] == "Ready", rows)
    check("the Get NVDA button is shown", frame.get_nvda.IsShown())
    check("the Get Google Chrome button is hidden while Chrome is fine",
          not frame.get_chrome.IsShown())
    check("the status bar is not cut short (no ellipsis style)",
          not (frame.status.GetWindowStyleFlag() & wx.STB_ELLIPSIZE_END))

    # ---- Step 3 choices ---------------------------------------------------
    names = [frame.browser_choice.GetString(i) for i in range(frame.browser_choice.GetCount())]
    check("Browser offers Chrome then Edge", names == ["Google Chrome", "Microsoft Edge"], names)
    check("Profile is shown for Chrome's two profiles, named as the person named them",
          frame.profile_choice.IsShown()
          and [frame.profile_choice.GetString(i) for i in range(2)] == ["Sam", "Work"])
    check("the steps name the folder and Chrome's extensions page button",
          FOLDER in frame.steps_field.GetValue()
          and "Open the extensions page in Chrome button" in frame.steps_field.GetValue())
    check("the steps use NVDA's Find for Developer mode and Load unpacked",
          "Press NVDA+Ctrl+F." in frame.steps_field.GetValue()
          and "Type developer mode" in frame.steps_field.GetValue()
          and "Type load unpacked" in frame.steps_field.GetValue())
    check("Status says not added, for both Chrome profiles",
          "Not added to Chrome yet, in any of its 2 profiles." in frame.added_field.GetValue(),
          frame.added_field.GetValue())

    # ---- Tab order and names ------------------------------------------------
    order = tab_order(frame.needs)
    expected = [frame.needs, frame.get_nvda, frame.check_button, frame.folder_field,
                frame.files_field, frame.copy_button, frame.browser_choice,
                frame.profile_choice, frame.steps_field, frame.open_extensions,
                frame.added_field, frame.added_button, frame.keys_field, frame.tiktok_button]
    check("Tab goes through the four steps in order",
          order == expected, [label_of(w) for w in order])
    want = {
        frame.needs: "What you need",
        frame.get_nvda: "Get NVDA from nvaccess.org",
        frame.check_button: "Check again",
        frame.folder_field: "Extension folder",
        frame.files_field: "Extension files",
        frame.copy_button: "Copy the folder path",
        frame.browser_choice: "Browser",
        frame.profile_choice: "Profile",
        frame.steps_field: "Steps",
        frame.open_extensions: "Open the extensions page in Chrome",
        frame.added_field: "Status",
        frame.added_button: "Check if it is added",
        frame.keys_field: "Keys on TikTok",
        frame.tiktok_button: "Open TikTok in Chrome",
    }
    heard = {}
    for window, name in want.items():
        got, _role = msaa(window.GetHandle())
        heard[name] = got
    wrong = {k: v for k, v in heard.items() if clean(v) != k}
    check("every control's MSAA name is its own label", not wrong, wrong)
    keys = frame.keys_field.GetValue()
    check("Keys on TikTok names all three keys, Alt+Shift+L for LIVE chat too",
          all(k in keys for k in (C.KEY_VIEW, C.KEY_GO, C.KEY_LIVE)) and "LIVE" in keys, keys)
    check("with no NVDA add-on bundled there is no Step 5",
          frame.addon_field is None and frame.addon_button is None)

    # ---- Buttons --------------------------------------------------------------
    frame.open_extensions_page()
    check("Open the extensions page starts Chrome in the chosen profile",
          launched[-1] == [fakes.CHROME_EXE, "--profile-directory=Default",
                           "chrome://extensions"], launched[-1:])
    frame.profile_choice.SetSelection(1)
    frame.profile_choice.ProcessEvent(wx.CommandEvent(wx.wxEVT_CHOICE,
                                                      frame.profile_choice.GetId()))
    frame.open_tiktok()
    check("Open TikTok uses the profile chosen",
          launched[-1] == [fakes.CHROME_EXE, "--profile-directory=Profile 1", C.TIKTOK_URL],
          launched[-1:])
    frame.get_nvda.ProcessEvent(wx.CommandEvent(wx.wxEVT_BUTTON, frame.get_nvda.GetId()))
    check("Get NVDA opens nvaccess.org", opened[-1:] == [C.NVDA_DOWNLOAD_URL], opened)
    frame.copy_path()
    check("Copy the folder path copies exactly the folder", clipboard.text == FOLDER,
          clipboard.text)
    check("and says so in the status bar",
          frame.status.GetStatusText() == "Copied the folder path.")

    frame.browser_choice.SetSelection(1)
    frame.browser_choice.ProcessEvent(wx.CommandEvent(wx.wxEVT_CHOICE,
                                                      frame.browser_choice.GetId()))
    check("choosing Edge renames the buttons",
          frame.open_extensions.GetLabelText() == "Open the extensions page in Edge"
          and frame.tiktok_button.GetLabelText() == "Open TikTok in Edge")
    check("and the steps name Edge's button",
          "Open the extensions page in Edge button" in frame.steps_field.GetValue())
    check("Edge has one profile, so Profile is hidden", not frame.profile_choice.IsShown())
    frame.open_extensions_page()
    check("Edge's extensions page, no profile switch",
          launched[-1] == [fakes.EDGE_EXE, "edge://extensions"], launched[-1:])
    frame.browser_choice.SetSelection(0)
    frame.browser_choice.ProcessEvent(wx.CommandEvent(wx.wxEVT_CHOICE,
                                                      frame.browser_choice.GetId()))

    # ---- The answer changes by itself ------------------------------------------
    writes = []
    real_set_item = frame.needs.SetItem
    frame.needs.SetItem = lambda *a: (writes.append(a), real_set_item(*a))[1]
    frame.refresh(say=False)
    yield wait("a quiet re-check", lambda: not frame._scanning)
    check("a re-check that changed nothing rewrites nothing in the list", not writes, writes)
    del frame.needs.SetItem

    state["chrome"] = [("Default", "Sam", browserprefs.ADDED),
                       ("Profile 1", "Work", browserprefs.ABSENT)]
    frame.refresh(say=False)
    yield wait("Chrome's files are read again",
               lambda: "Added to Chrome, profile Sam." in frame.added_field.GetValue())
    check("Status now says Added to Chrome, profile Sam",
          frame.added_field.GetValue().startswith("Added to Chrome, profile Sam."),
          frame.added_field.GetValue())
    check("the change is in the status bar", "Added to Chrome, profile Sam."
          in frame.status.GetStatusText(), frame.status.GetStatusText())

    # ---- Speech levels (forced in front, so is_active is not the question) ------
    frame.is_active = lambda: True
    results = {}
    for level in ("all", "needed", "none"):
        frame.set_speech_level(level)
        del speech.spoken_log[:]
        frame.announce("needed %s" % level)
        bar_after_announce = frame.status.GetStatusText()
        frame.announce_help("help %s" % level)
        results[level] = ([t for t, _i in speech.spoken_log],
                          bar_after_announce, frame.status.GetStatusText())
    check("Everything: both channels speak",
          results["all"][0] == ["needed all", "help all"], results["all"])
    check("Only what I cannot hear or read: only announce speaks",
          results["needed"][0] == ["needed needed"], results["needed"])
    check("Nothing: nothing speaks", results["none"][0] == [], results["none"])
    check("the status bar is written at every level",
          all(r[1].startswith("needed") and r[2].startswith("help") for r in results.values()))
    frame.set_speech_level("all")
    del frame.is_active

    # ---- Dialogs ---------------------------------------------------------------
    seen = []
    close_modal_later(seen)
    frame.show_help()
    check("F1 help is a dialog with the focus in a read-only text",
          seen and seen[-1]["title"] == "Access for TikTok help" and seen[-1]["focus_is_text"],
          seen[-1:])
    check("help names all three keys",
          seen and all(k in seen[-1]["text"] for k in (C.KEY_VIEW, C.KEY_GO, C.KEY_LIVE)))

    close_modal_later(seen)
    frame.show_about()
    check("About says the version and the folder",
          seen and C.APP_VERSION in seen[-1]["text"] and FOLDER in seen[-1]["text"],
          seen[-1:])

    close_modal_later(seen)
    frame.show_uninstall()
    check("How to uninstall offers the extensions page and Installed apps",
          seen and seen[-1]["buttons"] == ["Open the &extensions page", "Open &Installed apps",
                                           "&Close"], seen[-1:])

    close_modal_later(seen)
    frame._checked(updater.check(), True)
    check("Check for updates, up to date: a dialog that says so",
          seen and seen[-1]["text"].startswith("Hey, Access for TikTok is up to date."),
          seen[-1:])
    close_modal_later(seen)
    frame._checked((False, None, "Could not reach the update server. offline"), True)
    check("Check for updates, failed: a dialog that says it could not check",
          seen and seen[-1]["text"].startswith("Access for TikTok could not check for updates."),
          seen[-1:])
    check("and says what to do in plain words",
          seen and "Check that you are online" in seen[-1]["text"], seen[-1:])
    close_modal_later(seen)
    frame._checked((False, None, "This update did not match the one TG Studios "
                    "released, so it was not installed. Nothing was changed."), True)
    jargon = ("signed", "signature", "manifest", "feed", "velopack", "vouch")
    check("a refused update says nothing technical",
          seen and not any(w in seen[-1]["text"].lower() for w in jargon), seen[-1:])
    about = frame.about_text().lower()
    check("About says nothing technical either", not any(w in about for w in jargon), about)

    # ---- HOOK: Step 5, the NVDA add-on for LIVE Studio, when one is bundled ------
    import zipfile
    addon = os.path.join(harness.HOME, "AccessForTikTok-LiveStudio-0.1.0.nvda-addon")
    with zipfile.ZipFile(addon, "w") as bundle:
        bundle.writestr("manifest.ini", "name = tiktokAccessLiveStudio\nversion = 0.1.0\n")
    other = MainFrame(scan=scan, launch=launched.append, open_target=opened.append,
                      updater=updater, folder=FOLDER, clipboard=clipboard,
                      addon_path=addon, start_checks=False)
    other.Show()
    yield pause(300)
    check("with an add-on bundled, Step 5 appears",
          other.addon_field is not None and other.addon_button.IsShown())
    order = tab_order(other.tiktok_button)
    check("Step 5 comes after Open TikTok in the Tab order",
          order[1:3] == [other.addon_field, other.addon_button], [label_of(w) for w in order])
    names = (clean(msaa(other.addon_field.GetHandle())[0]),
             clean(msaa(other.addon_button.GetHandle())[0]))
    check("Step 5's controls are named by their labels",
          names == ("Live Studio add-on", "Install the NVDA add-on"), names)
    check("Step 5 says whether NVDA has it",
          "Access for TikTok LIVE Studio" in other.addon_field.GetValue(),
          other.addon_field.GetValue())
    other.addon_button.ProcessEvent(wx.CommandEvent(wx.wxEVT_BUTTON, other.addon_button.GetId()))
    check("Install only opens the add-on file, for NVDA's own installer to ask",
          opened[-1:] == [addon], opened[-1:])
    check("and says what happens next",
          "asks whether to install" in other.status.GetStatusText(), other.status.GetStatusText())
    other.closing = True
    other.poll.Stop()
    other.reader_timer.Stop()
    other.Destroy()
    frame.Raise()
    yield pause(200)

    # ---- A picture --------------------------------------------------------------
    if SHOT_DIR:
        frame.panel.Scroll(0, 0)
        yield pause(400)
        path = harness.screenshot(frame, os.path.join(SHOT_DIR, "window-top.png"))
        check("saved a picture of the window", bool(path), path)
        frame.panel.Scroll(0, 10000)
        yield pause(400)
        harness.screenshot(frame, os.path.join(SHOT_DIR, "window-bottom.png"))
        print("  pictures in %s, at a display scale of %.2f"
              % (SHOT_DIR, frame.GetDPIScaleFactor()))


def done():
    frame.closing = True
    frame.Destroy()
    harness.finish()


runner = harness.Runner(app, steps(), finish=done)
app.MainLoop()
harness.finish()
