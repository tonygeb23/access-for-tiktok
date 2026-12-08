"""The Access for TikTok window: four steps, top to bottom, each a group.

1. What you need: NVDA, Chrome, Edge, in a list, with a download button
   for anything missing or too old.
2. The extension folder: where the files are, and a button to copy the path.
3. Add it to your browser: the steps, key by key, a button that opens the
   extensions page, and whether it has been added yet.
4. Use it: the keys, and a button that opens TikTok.

Screen reader rules this file keeps (see the TG Studios memory notes on wx):
every field's label is created just before the field, because Windows names
a field from the static text before it in creation order; every message is a
read-only field that can be read again, never a MessageBox; the status bar
is created without the ellipsis style so it is never cut short; and speech
goes through announce() and announce_help(), which also write the status
bar at every level, and speak only while this window is in front.
"""
import json
import os
import subprocess
import threading

import wx
import wx.lib.scrolledpanel as scrolled

from . import appicon, appupdate, browserprefs, detect, extinstall, paths, speech, steps
from . import nvdaaddon, updatedialog
from . import constants as C

#: The three speech levels (CONVENTIONS.md), worded exactly like this.
SPEECH_LEVELS = (
    ("all", "Everything, including confirmations and hints"),
    ("needed", "Only what I cannot hear or read for myself"),
    ("none", "Nothing — let my screen reader do all of it"),
)

#: The status words of detect, and the picture drawn beside each. The word
#: is always in the list too; the picture only repeats it.
ICON_FOR_STATUS = {detect.READY: 0, detect.TOO_OLD: 1, detect.NOT_FOUND: 2,
                   detect.OPTIONAL: 3}

#: Shown in About, word for word.
NOT_AFFILIATED = ("Access for TikTok is not made by, endorsed by or connected with TikTok "
                  "or ByteDance. TikTok is a trademark of ByteDance.")


# ---------------------------------------------------------------- settings

def load_settings():
    try:
        with open(paths.settings_path(), encoding="utf-8") as fh:
            data = json.load(fh)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_settings(data):
    try:
        with open(paths.settings_path(), "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2)
    except OSError:
        pass


# ------------------------------------------------------------- the world

def default_scan(folder):
    """Everything the window shows that comes from outside: the
    prerequisites and both browsers' profiles. Read only."""
    minimum = extinstall.minimum_chrome(paths.bundled_extension_dir())
    report = detect.check_all(minimum_browser=minimum)
    browsers = {key: browserprefs.check_browser(b, folder)
                for key, b in browserprefs.BROWSERS.items()}
    return report, browsers


def default_launch(command):
    """Start a program and do not wait for it."""
    subprocess.Popen(command, close_fds=True)


def default_open(target):
    os.startfile(target)


# ------------------------------------------------------------ plain words

def plain_channel(state):
    """The About box's line on fixes, from appupdate.channel_state(), which
    is worded for the selftest (it names the installer technology)."""
    state = state or ""
    if state.startswith("live"):
        return "Fixes arrive by themselves. The program always asks before it installs one."
    if state.startswith("source"):
        return "This copy runs from its source files, so it does not look for fixes."
    return ("This copy was not installed with its Setup, so it cannot fix itself. "
            "Download Access for TikTok again from tgstudios.app and install it.")


def plain_problem(message):
    """A failed check or download, in plain words. appupdate (a shared copy,
    kept identical to the other TG Studios programs) words its failures for
    the release tools; the person only needs to know what to do."""
    text = (message or "").lower()
    if "could not reach" in text or "download failed" in text:
        return ("Could not reach tgstudios.app. Check that you are online, then try "
                "again.")
    if "cannot update itself" in text:
        return plain_channel("not installed")
    if "not there yet" in text:
        return "A fix is on its way, but it is not ready to download yet. Try again later."
    return ("Something went wrong while looking for fixes. Try again later. If it keeps "
            "happening, write to %s." % C.FEEDBACK_EMAIL)


# ----------------------------------------------------------- small drawings

def _status_bitmaps(size):
    """Check, warning, cross and dash, drawn for this display's scale."""
    out = []
    colours = ((0x1E, 0x7B, 0x34), (0xB2, 0x6B, 0x00), (0xB0, 0x24, 0x18), (0x70, 0x70, 0x70))
    for index, colour in enumerate(colours):
        bmp = wx.Bitmap(size, size, 32)
        bmp.UseAlpha()
        dc = wx.MemoryDC(bmp)
        dc.SetBackground(wx.Brush(wx.Colour(0, 0, 0, 0)))
        dc.Clear()
        gc = wx.GraphicsContext.Create(dc)
        if gc:
            gc.SetBrush(wx.Brush(wx.Colour(*colour)))
            gc.SetPen(wx.TRANSPARENT_PEN)
            gc.DrawEllipse(0, 0, size - 1, size - 1)
            pen = wx.Pen(wx.WHITE, max(2, size // 8))
            pen.SetCap(wx.CAP_ROUND)
            gc.SetPen(pen)
            s = float(size)
            if index == 0:
                gc.StrokeLines([(s * 0.27, s * 0.52), (s * 0.44, s * 0.68), (s * 0.73, s * 0.34)])
            elif index == 1:
                gc.StrokeLine(s * 0.5, s * 0.25, s * 0.5, s * 0.58)
                gc.StrokeLine(s * 0.5, s * 0.74, s * 0.5, s * 0.75)
            elif index == 2:
                gc.StrokeLine(s * 0.32, s * 0.32, s * 0.68, s * 0.68)
                gc.StrokeLine(s * 0.68, s * 0.32, s * 0.32, s * 0.68)
            else:
                gc.StrokeLine(s * 0.3, s * 0.5, s * 0.7, s * 0.5)
        dc.SelectObject(wx.NullBitmap)
        out.append(bmp)
    return out


def show_note(parent, title, text):
    """A message that can be read again: a read-only field with the focus in
    it, never a MessageBox (CONVENTIONS.md). Copied from Bearings."""
    dialog = wx.Dialog(parent, title=title, style=wx.DEFAULT_DIALOG_STYLE | wx.RESIZE_BORDER)
    outer = wx.BoxSizer(wx.VERTICAL)
    gap = dialog.FromDIP(10)
    outer.Add(wx.StaticText(dialog, label="&Message"), 0, wx.LEFT | wx.RIGHT | wx.TOP, gap)
    field = wx.TextCtrl(dialog, value=text, style=wx.TE_READONLY | wx.TE_MULTILINE,
                        size=dialog.FromDIP(wx.Size(520, 240)))
    outer.Add(field, 1, wx.EXPAND | wx.LEFT | wx.RIGHT, gap)
    buttons = wx.StdDialogButtonSizer()
    ok = wx.Button(dialog, wx.ID_OK, "OK")
    buttons.AddButton(ok)
    buttons.Realize()
    ok.SetDefault()
    outer.Add(buttons, 0, wx.ALL | wx.ALIGN_RIGHT, gap)
    dialog.SetSizerAndFit(outer)
    dialog.SetEscapeId(wx.ID_OK)
    dialog.CentreOnParent()
    field.SetFocus()
    field.SetInsertionPoint(0)
    dialog.ShowModal()
    dialog.Destroy()


class ReadOnlyText(wx.TextCtrl):
    """A one-line read-only field that Tab still reaches.

    wx leaves a read-only single-line text out of the Tab order
    (wxTextCtrl::AcceptsFocusFromKeyboard), which would make the folder
    path unreachable from the keyboard: measured by tests/ui_window.py.
    """

    def __init__(self, parent, value=""):
        super().__init__(parent, value=value, style=wx.TE_READONLY)

    def AcceptsFocusFromKeyboard(self):
        return True


class TextDialog(wx.Dialog):
    """Help and How to uninstall: a long read-only text, focus in it, and
    any extra buttons the caller wants beside Close."""

    def __init__(self, parent, title, text, label="&Text", buttons=()):
        super().__init__(parent, title=title, style=wx.DEFAULT_DIALOG_STYLE | wx.RESIZE_BORDER)
        gap = self.FromDIP(10)
        outer = wx.BoxSizer(wx.VERTICAL)
        outer.Add(wx.StaticText(self, label=label), 0, wx.LEFT | wx.RIGHT | wx.TOP, gap)
        self.text = wx.TextCtrl(self, value=text, style=wx.TE_READONLY | wx.TE_MULTILINE,
                                size=self.FromDIP(wx.Size(600, 380)))
        outer.Add(self.text, 1, wx.EXPAND | wx.LEFT | wx.RIGHT, gap)
        row = wx.BoxSizer(wx.HORIZONTAL)
        self.extra = []
        for caption, handler in buttons:
            button = wx.Button(self, wx.ID_ANY, caption)
            button.Bind(wx.EVT_BUTTON, handler)
            row.Add(button, 0, wx.RIGHT, gap)
            self.extra.append(button)
        close = wx.Button(self, wx.ID_CANCEL, "&Close")
        row.Add(close, 0)
        outer.Add(row, 0, wx.ALL | wx.ALIGN_RIGHT, gap)
        self.SetSizerAndFit(outer)
        self.SetEscapeId(wx.ID_CANCEL)
        self.CentreOnParent()
        self.text.SetFocus()
        self.text.SetInsertionPoint(0)


# ----------------------------------------------------------------- window

class MainFrame(wx.Frame):
    def __init__(self, scan=None, launch=None, open_target=None, updater=None,
                 extension_result=None, folder=None, start_checks=True, clipboard=None,
                 addon_path=None):
        super().__init__(None, title=C.APP_NAME)
        self.SetIcons(appicon.bundle())
        self.folder = folder or paths.extension_dir()
        # HOOK: Access for TikTok LIVE Studio. The bundled .nvda-addon file,
        # if any (none yet). Tests pass a path, or "" for none.
        self.addon_path = nvdaaddon.find_addon() if addon_path is None else (addon_path or None)
        self.scan = scan or default_scan
        self.launch = launch or default_launch
        self.open_target = open_target or default_open
        self.updater = updater or appupdate
        #: Tests hand in a stand-in: the real clipboard is shared with the
        #: person at the computer, even from a private desktop.
        self.clipboard = clipboard or wx.TheClipboard
        self.extension_result = extension_result
        self.settings = load_settings()
        if self.settings.get("speech") not in dict(SPEECH_LEVELS):
            self.settings["speech"] = "all"
        self.speaker = speech.Speaker()
        self.speaker.refresh()
        self.report = None
        self.browsers = {}
        self.closing = False
        self._scanning = False
        self._checking = False
        self._heard = {}             # browser key -> the sentence last heard
        self._pending_speech = ""
        self.profile_folders = []

        self.status = self.CreateStatusBar(
            1, style=wx.STB_SIZEGRIP | wx.STB_SHOW_TIPS | wx.FULL_REPAINT_ON_RESIZE)
        self._build_menu()
        self._build_body()
        self.SetMinSize(self.FromDIP(wx.Size(560, 480)))
        self.SetSize(self.FromDIP(wx.Size(780, 860)))
        self._fit_to_screen()
        self.CentreOnScreen()

        self.Bind(wx.EVT_CLOSE, self._on_close)
        self.Bind(wx.EVT_ACTIVATE, self._on_activate)
        self.poll = wx.Timer(self)
        self.Bind(wx.EVT_TIMER, self._on_poll, self.poll)
        self.reader_timer = wx.Timer(self)
        self.Bind(wx.EVT_TIMER, lambda e: self.speaker.refresh(), self.reader_timer)
        self.reader_timer.Start(5000)

        self._show_extension_result()
        if start_checks:
            self.refresh(say=False)
            self.poll.Start(C.PREFS_POLL_MS)

    # ------------------------------------------------------------- building
    def _build_menu(self):
        bar = wx.MenuBar()
        file_menu = wx.Menu()
        item = file_menu.Append(wx.ID_ANY, "Open &TikTok")
        self.Bind(wx.EVT_MENU, lambda e: self.open_tiktok(), item)
        file_menu.AppendSeparator()
        item = file_menu.Append(wx.ID_EXIT, "E&xit")
        self.Bind(wx.EVT_MENU, lambda e: self.Close(), item)
        bar.Append(file_menu, "&File")

        options = wx.Menu()
        levels = wx.Menu()
        self.level_items = {}
        for key, words in SPEECH_LEVELS:
            item = levels.AppendRadioItem(wx.ID_ANY, words)
            self.level_items[key] = item
            self.Bind(wx.EVT_MENU, lambda e, k=key: self.set_speech_level(k), item)
        self.level_items[self.settings["speech"]].Check(True)
        options.AppendSubMenu(levels, "&Spoken feedback from the app")
        bar.Append(options, "&Options")

        help_menu = wx.Menu()
        item = help_menu.Append(wx.ID_HELP, "&Keyboard help\tF1")
        self.Bind(wx.EVT_MENU, lambda e: self.show_help(), item)
        item = help_menu.Append(wx.ID_ANY, "Check for &updates now")
        self.Bind(wx.EVT_MENU, lambda e: self.check_updates(), item)
        item = help_menu.Append(wx.ID_ANY, "How to &uninstall")
        self.Bind(wx.EVT_MENU, lambda e: self.show_uninstall(), item)
        help_menu.AppendSeparator()
        item = help_menu.Append(wx.ID_ABOUT, "&About Access for TikTok")
        self.Bind(wx.EVT_MENU, lambda e: self.show_about(), item)
        bar.Append(help_menu, "&Help")
        self.SetMenuBar(bar)

    def _group(self, parent, title):
        box = wx.StaticBox(parent, label=title)
        sizer = wx.StaticBoxSizer(box, wx.VERTICAL)
        return box, sizer

    def _label(self, parent, text, sizer):
        """A label, made BEFORE the field it names (window order names it)."""
        label = wx.StaticText(parent, label=text)
        sizer.Add(label, 0, wx.LEFT | wx.RIGHT | wx.TOP, self.FromDIP(8))
        return label

    def _build_body(self):
        panel = scrolled.ScrolledPanel(self, style=wx.TAB_TRAVERSAL)
        self.panel = panel
        gap = self.FromDIP(10)
        outer = wx.BoxSizer(wx.VERTICAL)

        # Header: decoration and the name. The picture refuses focus.
        head = wx.BoxSizer(wx.HORIZONTAL)
        # A static picture takes no focus, so it is never a tab stop.
        mark = wx.StaticBitmap(panel, bitmap=appicon.bitmap(self.FromDIP(48)))
        head.Add(mark, 0, wx.RIGHT | wx.ALIGN_CENTER_VERTICAL, gap)
        words = wx.BoxSizer(wx.VERTICAL)
        title = wx.StaticText(panel, label=C.APP_NAME)
        font = title.GetFont()
        font.SetPointSize(int(round(font.GetPointSize() * 1.6)))
        font.SetWeight(wx.FONTWEIGHT_BOLD)
        title.SetFont(font)
        words.Add(title, 0)
        subtitle = wx.StaticText(panel, label="Makes TikTok's website work with NVDA, in "
                                 "Google Chrome or Microsoft Edge.")
        words.Add(subtitle, 0, wx.TOP, self.FromDIP(2))
        head.Add(words, 1, wx.ALIGN_CENTER_VERTICAL)
        outer.Add(head, 0, wx.ALL | wx.EXPAND, gap)

        # ---- Step 1
        box, sizer = self._group(panel, "Step 1: What you need")
        self._label(box, "&What you need:", sizer)
        self.needs = wx.ListCtrl(box, style=wx.LC_REPORT | wx.LC_SINGLE_SEL,
                                 size=self.FromDIP(wx.Size(-1, 110)))
        icon = self.FromDIP(16)
        self.images = wx.ImageList(icon, icon)
        for bmp in _status_bitmaps(icon):
            self.images.Add(bmp)
        self.needs.SetImageList(self.images, wx.IMAGE_LIST_SMALL)
        self.needs.InsertColumn(0, "Item", width=self.FromDIP(150))
        self.needs.InsertColumn(1, "Status", width=self.FromDIP(100))
        self.needs.InsertColumn(2, "Details", width=self.FromDIP(420))
        sizer.Add(self.needs, 0, wx.EXPAND | wx.ALL, self.FromDIP(8))
        row = wx.BoxSizer(wx.HORIZONTAL)
        self.get_nvda = wx.Button(box, label="Get &NVDA from nvaccess.org")
        self.get_chrome = wx.Button(box, label="Get Google &Chrome")
        self.check_button = wx.Button(box, label="Check a&gain")
        for button in (self.get_nvda, self.get_chrome, self.check_button):
            row.Add(button, 0, wx.RIGHT, self.FromDIP(8))
        sizer.Add(row, 0, wx.LEFT | wx.RIGHT | wx.BOTTOM, self.FromDIP(8))
        self.get_nvda.Bind(wx.EVT_BUTTON, lambda e: self.open_download("nvda"))
        self.get_chrome.Bind(wx.EVT_BUTTON, lambda e: self.open_download("chrome"))
        self.check_button.Bind(wx.EVT_BUTTON, lambda e: self.refresh(say=True))
        self.get_nvda.Hide()
        self.get_chrome.Hide()
        outer.Add(sizer, 0, wx.EXPAND | wx.LEFT | wx.RIGHT | wx.BOTTOM, gap)

        # ---- Step 2
        box, sizer = self._group(panel, "Step 2: The extension folder")
        self._label(box, "Extension fo&lder:", sizer)
        self.folder_field = ReadOnlyText(box, value=self.folder)
        sizer.Add(self.folder_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
        self._label(box, "Extension files:", sizer)
        self.files_field = ReadOnlyText(box, value="")
        sizer.Add(self.files_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
        self.copy_button = wx.Button(box, label="Co&py the folder path")
        self.copy_button.Bind(wx.EVT_BUTTON, lambda e: self.copy_path())
        sizer.Add(self.copy_button, 0, wx.ALL, self.FromDIP(8))
        outer.Add(sizer, 0, wx.EXPAND | wx.LEFT | wx.RIGHT | wx.BOTTOM, gap)

        # ---- Step 3
        box, sizer = self._group(panel, "Step 3: Add it to your browser")
        grid = wx.FlexGridSizer(cols=2, vgap=self.FromDIP(6), hgap=self.FromDIP(8))
        grid.AddGrowableCol(1, 1)
        label = wx.StaticText(box, label="&Browser:")
        self.browser_choice = wx.Choice(box)
        grid.Add(label, 0, wx.ALIGN_CENTER_VERTICAL)
        grid.Add(self.browser_choice, 1, wx.EXPAND)
        self.profile_label = wx.StaticText(box, label="P&rofile:")
        self.profile_choice = wx.Choice(box)
        grid.Add(self.profile_label, 0, wx.ALIGN_CENTER_VERTICAL)
        grid.Add(self.profile_choice, 1, wx.EXPAND)
        sizer.Add(grid, 0, wx.EXPAND | wx.ALL, self.FromDIP(8))
        self.browser_choice.Bind(wx.EVT_CHOICE, lambda e: self._browser_changed())
        self.profile_choice.Bind(wx.EVT_CHOICE, lambda e: self._show_steps())
        self.profile_label.Hide()
        self.profile_choice.Hide()

        self._label(box, "&Steps:", sizer)
        self.steps_field = wx.TextCtrl(box, value="", style=wx.TE_READONLY | wx.TE_MULTILINE,
                                       size=self.FromDIP(wx.Size(-1, 200)))
        sizer.Add(self.steps_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
        self.open_extensions = wx.Button(box, label="Open the &extensions page in Chrome")
        self.open_extensions.Bind(wx.EVT_BUTTON, lambda e: self.open_extensions_page())
        sizer.Add(self.open_extensions, 0, wx.ALL, self.FromDIP(8))
        self._label(box, "Stat&us:", sizer)
        self.added_field = wx.TextCtrl(box, value="Checking...",
                                       style=wx.TE_READONLY | wx.TE_MULTILINE,
                                       size=self.FromDIP(wx.Size(-1, 64)))
        sizer.Add(self.added_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
        self.added_button = wx.Button(box, label="Check if it is &added")
        self.added_button.Bind(wx.EVT_BUTTON, lambda e: self.refresh(say=True))
        sizer.Add(self.added_button, 0, wx.ALL, self.FromDIP(8))
        outer.Add(sizer, 0, wx.EXPAND | wx.LEFT | wx.RIGHT | wx.BOTTOM, gap)

        # ---- Step 4
        box, sizer = self._group(panel, "Step 4: Use it")
        self._label(box, "&Keys on TikTok:", sizer)
        self.keys_field = wx.TextCtrl(box, value=steps.keys_text(),
                                      style=wx.TE_READONLY | wx.TE_MULTILINE,
                                      size=self.FromDIP(wx.Size(-1, 64)))
        sizer.Add(self.keys_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
        self.tiktok_button = wx.Button(box, label="Open &TikTok in Chrome")
        self.tiktok_button.Bind(wx.EVT_BUTTON, lambda e: self.open_tiktok())
        sizer.Add(self.tiktok_button, 0, wx.ALL, self.FromDIP(8))
        outer.Add(sizer, 0, wx.EXPAND | wx.LEFT | wx.RIGHT | wx.BOTTOM, gap)

        # ---- Step 5. HOOK: Access for TikTok LIVE Studio (ttaccess/nvdaaddon.py).
        # Made only when an .nvda-addon file came with the program; none does
        # yet, so today the window has four steps.
        self.addon_field = self.addon_button = None
        if self.addon_path:
            box, sizer = self._group(panel, "Step 5: NVDA add-on for TikTok LIVE Studio")
            self._label(box, "Li&ve Studio add-on:", sizer)
            self.addon_field = wx.TextCtrl(box, value=nvdaaddon.describe(self.addon_path),
                                           style=wx.TE_READONLY | wx.TE_MULTILINE,
                                           size=self.FromDIP(wx.Size(-1, 48)))
            sizer.Add(self.addon_field, 0, wx.EXPAND | wx.LEFT | wx.RIGHT, self.FromDIP(8))
            self.addon_button = wx.Button(box, label="&Install the NVDA add-on")
            self.addon_button.Bind(wx.EVT_BUTTON, lambda e: self.install_addon())
            sizer.Add(self.addon_button, 0, wx.ALL, self.FromDIP(8))
            outer.Add(sizer, 0, wx.EXPAND | wx.LEFT | wx.RIGHT | wx.BOTTOM, gap)

        panel.SetSizer(outer)
        panel.SetupScrolling(scroll_x=False, scrollToTop=True)
        self.needs.SetFocus()

    def _fit_to_screen(self):
        area = wx.Display(max(0, wx.Display.GetFromWindow(self))).GetClientArea()
        width, height = self.GetSize()
        self.SetSize(min(width, area.width), min(height, area.height))

    # --------------------------------------------------------------- speech
    @property
    def level(self):
        return self.settings.get("speech", "all")

    def set_speech_level(self, key):
        self.settings["speech"] = key
        save_settings(self.settings)
        self.status.SetStatusText("Spoken feedback: %s." % dict(SPEECH_LEVELS)[key])

    def is_active(self):
        if self.IsActive():
            return True
        return any(isinstance(w, wx.Dialog) and w.IsActive() for w in wx.GetTopLevelWindows())

    def announce(self, text):
        """What you cannot otherwise know. Silent only at Nothing."""
        self.status.SetStatusText(text)
        if self.level != "none" and self.is_active():
            self.speaker.say(text, interrupt=False)

    def announce_help(self, text):
        """A confirmation of something you just did. Spoken only at Everything."""
        self.status.SetStatusText(text)
        if self.level == "all" and self.is_active():
            self.speaker.say(text, interrupt=False)

    # ----------------------------------------------------- what is on screen
    def _show_extension_result(self):
        result = self.extension_result
        if result is None:
            version = extinstall.installed_version(self.folder)
            text = ("The extension files are in place, version %s." % version if version
                    else "The extension files are not in place yet.")
        else:
            text = result.message
        self.files_field.SetValue(text)
        self.status.SetStatusText(text)

    def refresh(self, say=False):
        """Look at the computer again, off the window's thread."""
        if self._scanning or self.closing:
            return
        self._scanning = True
        if self.extension_result is not None and not self.extension_result.ok:
            # A failed copy at start is tried again with every check.
            from . import lifecycle
            self.extension_result = lifecycle.refresh_extension()
            self._show_extension_result()

        def work():
            try:
                result = self.scan(self.folder)
            except Exception as exc:
                result = exc
            wx.CallAfter(self._scanned, result, say)
        threading.Thread(target=work, daemon=True).start()

    def _scanned(self, result, say):
        self._scanning = False
        if self.closing or not self:
            return
        if isinstance(result, Exception):
            self.announce("Could not check this computer: %s" % result)
            return
        report, browsers = result
        first = self.report is None
        self.report, self.browsers = report, browsers
        self._show_needs()
        if first or self._choices_stale():
            self._fill_browsers()
        self._show_steps()
        self._show_addon()
        changed = self._show_added()
        line = self._added_line()
        if say:
            self.announce("%s %s" % (report.summary(), line))
        elif changed and not first:
            # The answer changed by itself (Chrome saved its settings). Said
            # now if this window is in front, else when it comes back.
            if self.is_active():
                self.announce(line)
            else:
                self._pending_speech = line
                self.status.SetStatusText(line)
        elif first:
            self.status.SetStatusText("%s %s" % (report.summary(), line))

    def _show_needs(self):
        """Fill the list, touching only what changed. The list is read again
        every few seconds, and rewriting the focused row would make the
        screen reader say it again each time."""
        rows = [(f.name, f.status, f.sentence, ICON_FOR_STATUS.get(f.status, 3))
                for f in self.report.items]
        if rows != getattr(self, "_rows", None):
            if self.needs.GetItemCount() != len(rows):
                self.needs.DeleteAllItems()
                for index, (name, status, sentence, image) in enumerate(rows):
                    self.needs.InsertItem(index, name, image)
                    self.needs.SetItem(index, 1, status)
                    self.needs.SetItem(index, 2, sentence)
                self.needs.Focus(0)
                self.needs.Select(0)
            else:
                old = getattr(self, "_rows", None) or [None] * len(rows)
                for index, row in enumerate(rows):
                    if row != old[index]:
                        self.needs.SetItem(index, 0, row[0], row[3])
                        self.needs.SetItem(index, 1, row[1])
                        self.needs.SetItem(index, 2, row[2])
            self._rows = rows
        layout = False
        for button, found in ((self.get_nvda, self.report.nvda),
                              (self.get_chrome, self.report.chrome)):
            if button.IsShown() != found.needs_download:
                button.Show(found.needs_download)
                layout = True
        if layout:
            self.panel.Layout()
            self.panel.SetupScrolling(scroll_x=False, scrollToTop=False)

    def _browser_keys(self):
        """The browsers offered in the Browser choice: the supported ones,
        Chrome first; if neither is supported, whichever are installed."""
        keys = [f.key for f in self.report.browsers]
        if not keys:
            keys = [f.key for f in (self.report.chrome, self.report.edge) if f.installed]
        return keys or ["chrome"]

    def _choices_stale(self):
        """Whether the Browser or Profile choice no longer matches the
        computer (a browser installed, a profile added)."""
        if self._browser_keys() != getattr(self, "browser_keys", None):
            return True
        status = self.browsers.get(self.browser_key)
        return [p.folder for p in (status.profiles if status else [])] != self.profile_folders

    def _fill_browsers(self):
        keep_browser = self.browser_key if getattr(self, "browser_keys", None) else None
        keep_profile = self.profile_folder
        self.browser_keys = self._browser_keys()
        self.browser_choice.Set([browserprefs.BROWSERS[k].name for k in self.browser_keys])
        index = (self.browser_keys.index(keep_browser)
                 if keep_browser in self.browser_keys else 0)
        self.browser_choice.SetSelection(index)
        self._browser_changed(announce=False, keep_profile=keep_profile)

    @property
    def browser_key(self):
        index = self.browser_choice.GetSelection()
        keys = getattr(self, "browser_keys", ["chrome"])
        return keys[index] if 0 <= index < len(keys) else keys[0]

    @property
    def browser(self):
        return browserprefs.BROWSERS[self.browser_key]

    def _browser_changed(self, announce=True, keep_profile=""):
        b = self.browser
        self.open_extensions.SetLabel("Open the &extensions page in %s" % b.short)
        self.tiktok_button.SetLabel("Open &TikTok in %s" % b.short)
        status = self.browsers.get(self.browser_key)
        profiles = status.profiles if status else []
        self.profile_folders = [p.folder for p in profiles]
        self.profile_choice.Set([p.name for p in profiles])
        if profiles:
            self.profile_choice.SetSelection(
                self.profile_folders.index(keep_profile)
                if keep_profile in self.profile_folders else 0)
        many = len(profiles) > 1
        self.profile_label.Show(many)
        self.profile_choice.Show(many)
        self.panel.Layout()
        self._show_steps()

    @property
    def profile_folder(self):
        index = self.profile_choice.GetSelection()
        if 0 <= index < len(self.profile_folders):
            return self.profile_folders[index]
        return ""

    def _developer_mode(self):
        status = self.browsers.get(self.browser_key)
        if not status:
            return None
        for finding in status.findings:
            if finding.profile.folder == self.profile_folder:
                return finding.developer_mode
        return None

    def _show_steps(self):
        text = steps.add_steps(self.browser.short, self.browser.extensions_url,
                               self.folder, developer_mode=self._developer_mode())
        if self.steps_field.GetValue() != text:
            self.steps_field.SetValue(text)

    def _sentences(self):
        lines = []
        for key in ("chrome", "edge"):
            status = self.browsers.get(key)
            found = getattr(self.report, key, None)
            if not status or not found or not found.installed:
                continue
            lines.extend(status.sentences())
        return lines or ["Neither Chrome nor Edge was found, so it cannot be added yet."]

    def _show_added(self):
        """Write the Status field. Returns True if the chosen browser's
        answer changed since it was last shown."""
        text = "\n".join(self._sentences())
        if self.added_field.GetValue() != text:
            self.added_field.SetValue(text)
        line = self._added_line()
        changed = self._heard.get(self.browser_key) not in (None, line)
        self._heard[self.browser_key] = line
        return changed

    def _added_line(self):
        status = self.browsers.get(self.browser_key)
        if not status:
            return "Not added to %s yet." % self.browser.short
        return " ".join(status.sentences())

    # -------------------------------------------------------------- actions
    def copy_path(self):
        board = self.clipboard
        if board.Open():
            try:
                board.SetData(wx.TextDataObject(self.folder))
                board.Flush()
            finally:
                board.Close()
            self.announce_help("Copied the folder path.")
        else:
            self.announce("Could not copy. Another program is using the clipboard; "
                          "try again.")

    def _browser_exe(self):
        found = getattr(self.report, self.browser_key, None) if self.report else None
        return found.path if found and found.path else ""

    def browser_command(self, url):
        """The command that opens url in the chosen browser and profile."""
        exe = self._browser_exe()
        if not exe:
            return None
        command = [exe]
        if self.profile_folder and len(self.profile_folders) > 1:
            command.append("--profile-directory=%s" % self.profile_folder)
        command.append(url)
        return command

    def open_extensions_page(self):
        command = self.browser_command(self.browser.extensions_url)
        if not command:
            self.announce("%s was not found, so its extensions page cannot be opened."
                          % self.browser.name)
            return
        try:
            self.launch(command)
            self.announce_help("Opening the extensions page in %s." % self.browser.short)
        except Exception as exc:
            self.announce("Could not open %s: %s" % (self.browser.short, exc))

    def open_tiktok(self):
        command = self.browser_command(C.TIKTOK_URL) if self.report else None
        try:
            if command:
                self.launch(command)
                self.announce_help("Opening TikTok in %s." % self.browser.short)
            else:
                self.open_target(C.TIKTOK_URL)
                self.announce_help("Opening TikTok in your web browser.")
        except Exception as exc:
            self.announce("Could not open TikTok: %s" % exc)

    def install_addon(self):
        """HOOK: Access for TikTok LIVE Studio. Opens the bundled add-on file
        with NVDA's own installer, which asks the person; nothing more."""
        ok, sentence = nvdaaddon.offer_install(self.addon_path, opener=self.open_target,
                                               nvda_version=self._nvda_version())
        if ok:
            self.announce_help(sentence)
        else:
            self.announce(sentence)

    def _nvda_version(self):
        """This computer's NVDA version as the last check found it, or None."""
        nvda = self.report.nvda if self.report is not None else None
        return nvda.version if nvda is not None and nvda.installed else None

    def _show_addon(self):
        if self.addon_field is not None:
            text = nvdaaddon.describe(self.addon_path, nvda_version=self._nvda_version())
            if self.addon_field.GetValue() != text:
                self.addon_field.SetValue(text)

    def open_download(self, key):
        url = C.NVDA_DOWNLOAD_URL if key == "nvda" else C.CHROME_DOWNLOAD_URL
        try:
            self.open_target(url)
            self.announce_help("Opening %s in your web browser." % url)
        except Exception as exc:
            self.announce("Could not open the web page: %s" % exc)

    # -------------------------------------------------------------- dialogs
    def show_help(self):
        dialog = TextDialog(self, "%s help" % C.APP_NAME,
                            steps.help_text(self.folder, C.APP_VERSION), label="&Help")
        dialog.ShowModal()
        dialog.Destroy()

    def show_uninstall(self):
        def extensions(_e):
            self.open_extensions_page()

        def installed_apps(_e):
            try:
                self.open_target("ms-settings:appsfeatures")
            except Exception as exc:
                self.announce("Could not open Settings: %s" % exc)

        dialog = TextDialog(self, "How to uninstall %s" % C.APP_NAME,
                            steps.uninstall_text(self.folder), label="&Steps",
                            buttons=(("Open the &extensions page", extensions),
                                     ("Open &Installed apps", installed_apps)))
        dialog.ShowModal()
        dialog.Destroy()

    def about_text(self):
        version = extinstall.installed_version(self.folder) or "not in place yet"
        return ("%s %s\nA free TG Studios program.\n\n"
                "Extension files: version %s, in\n%s\n\n"
                "%s\n\n%s\nQuestions and problems: %s\n\n%s"
                % (C.APP_NAME, C.APP_VERSION, version, self.folder,
                   plain_channel(self.updater.channel_state()), C.HOME_URL,
                   C.FEEDBACK_EMAIL, NOT_AFFILIATED))

    def show_about(self):
        show_note(self, "About %s" % C.APP_NAME, self.about_text())

    # -------------------------------------------------------------- updates
    def check_updates(self):
        """Help, Check for updates now. Always answers in a dialog."""
        if self._checking:
            return
        self._checking = True
        self.status.SetStatusText("Checking for updates...")

        def work():
            try:
                result = self.updater.check()
            except Exception as exc:
                result = (False, None, "The check failed. %s" % exc)
            wx.CallAfter(self._checked, result, True)
        threading.Thread(target=work, daemon=True).start()

    def auto_check(self):
        """The quiet daily check. Only an installed copy checks; it says
        nothing unless there is an update, and then it asks."""
        if os.environ.get("TTA_NO_UPDATE_CHECK") == "1":
            return

        def work():
            try:
                available, info, message = self.updater.auto_check(paths.config_dir())
            except Exception:
                return
            if available:
                wx.CallAfter(self._checked, (available, info, message), False)
        threading.Thread(target=work, daemon=True).start()

    def _checked(self, result, asked):
        self._checking = False
        if self.closing:
            return
        available, info, message = result
        if available:
            version = (info or {}).get("version", "")
            self.status.SetStatusText("Version %s is available." % version)
            choice = updatedialog.ask_about_update(
                self, C.APP_NAME, C.APP_VERSION, new_version=version,
                notes=(info or {}).get("notes", ""))
            if choice == updatedialog.UPDATE:
                self._download(info)
            return
        failed = not (message or "").startswith("You have the newest")
        if failed:
            message = plain_problem(message)
        self.status.SetStatusText(message or "")
        if asked:
            updatedialog.ask_about_update(self, C.APP_NAME, C.APP_VERSION,
                                          problem=message if failed else "")

    def _download(self, info):
        progress = updatedialog.DownloadProgressDialog(
            self, self, "%s %s" % (C.APP_NAME, info.get("version", "")))
        progress.Show()
        outcome = {}

        def step(done, total):
            if progress.cancelled:
                raise appupdate.Stopped()
            progress.step(done, total)

        def work():
            outcome["token"], outcome["message"] = self.updater.download(info, progress=step)
            wx.CallAfter(finish)

        def finish():
            if progress:
                progress.Destroy()
            token = outcome.get("token")
            if not token:
                message = outcome.get("message", "")
                if "stopped" not in message.lower():
                    message = plain_problem(message)
                show_note(self, "%s updates" % C.APP_NAME, message)
                return
            ok, message = self.updater.run_installer(
                token, before_restart=lambda: save_settings(self.settings))
            if not ok:
                show_note(self, "%s updates" % C.APP_NAME, plain_problem(message))
        threading.Thread(target=work, daemon=True).start()

    # ------------------------------------------------------------ the loop
    def _on_poll(self, _event):
        # Chrome's files are read again only while this window is in front;
        # coming back to it checks at once (_on_activate).
        if self.IsActive() and not self.closing:
            self.refresh(say=False)

    def _on_activate(self, event):
        if event.GetActive() and not self.closing:
            wx.CallLater(150, self.refresh, False)
            if self._pending_speech:
                line, self._pending_speech = self._pending_speech, ""
                # After the screen reader has said where focus landed.
                wx.CallLater(900, self.announce, line)
        event.Skip()

    def _on_close(self, event):
        self.closing = True
        self.poll.Stop()
        self.reader_timer.Stop()
        save_settings(self.settings)
        event.Skip()
