# Access for TikTok LIVE Studio: an NVDA add-on for TikTok LIVE Studio.
#
# What it does:
# - Names LIVE Studio's unlabeled buttons, in browse mode and with Tab, so NVDA
#   says "Settings button" instead of "button" (rules.py).
# - Gives plain text items the role they act as (Tools items are buttons).
# - Says when you go LIVE, pause and end.
# - Reads new chat messages, gifts and follows aloud, with NVDA or a Windows voice.
# - Keys, while LIVE Studio is in front: Alt+Shift+H lists them.
#
# LIVE Studio is watched from a thread of its own (Watcher), so NVDA never
# waits for it. Only keys and naming read LIVE Studio on NVDA's own thread.
#
# Safety: the add-on never goes LIVE or ends a LIVE by itself. Alt+Shift+G must
# be pressed twice (a key held down counts once), and LIVE Studio's own dialogs
# still ask before ending.

import ctypes
import ctypes.wintypes as wt
import os
import re
import threading
import time
from collections import deque

import addonHandler
import api
import config
import controlTypes
import globalPluginHandler
import gui
import inputCore
import queueHandler
import speech
import ui
import wx
from gui import guiHelper
from gui.settingsDialogs import NVDASettingsDialog, SettingsPanel
from logHandler import log
from NVDAObjects.IAccessible import IAccessible
from scriptHandler import script

from . import rawnode, rules

addonHandler.initTranslation()

APP = "tiktok live studio"
EXE = APP + ".exe"
CONF = "tiktokAccessLiveStudio"
config.conf.spec[CONF] = {
	"readChat": "boolean(default=True)",
	"readGifts": "boolean(default=True)",
	"readFollows": "boolean(default=True)",
	"readShares": "boolean(default=True)",
	"readSubs": "boolean(default=True)",
	"readJoins": "boolean(default=False)",
	"readOther": "boolean(default=False)",
	"announceLive": "boolean(default=True)",
	"readAlerts": "boolean(default=True)",
	"voice": "string(default=nvda)",
	"rate": "integer(default=0, min=-10, max=10)",
}

ROLE = {
	"button": controlTypes.Role.BUTTON,
	"tab": controlTypes.Role.TAB,
	"list item": controlTypes.Role.LISTITEM,
	"menu item": controlTypes.Role.MENUITEM,
	"switch": controlTypes.Role.SWITCH,
	"radio button": controlTypes.Role.RADIOBUTTON,
	"check box": controlTypes.Role.CHECKBOX,
	"slider": controlTypes.Role.SLIDER,
	"dialog": controlTypes.Role.DIALOG,
}
CHECKABLE = ("radio button", "check box")

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
OBJID_CLIENT = -4


def conf():
	return config.conf[CONF]


def setting(key):
	"""One on/off setting. NVDA keeps each settings section as it was when NVDA
	started, so a setting added by an update loaded without a restart is not
	there yet: it then has its default."""
	try:
		return bool(conf()[key])
	except KeyError:
		return "default=True" in config.conf.spec[CONF].get(key, "")


# ------------------------------------------------------------ finding things


def _pid_of(hwnd):
	pid = wt.DWORD()
	user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
	return pid.value


def _exe_of(hwnd):
	h = kernel32.OpenProcess(0x1000, False, _pid_of(hwnd))
	if not h:
		return ""
	try:
		buf = ctypes.create_unicode_buffer(1024)
		size = wt.DWORD(1024)
		if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
			return os.path.basename(buf.value).lower()
		return ""
	finally:
		kernel32.CloseHandle(h)


def studio_windows():
	found = []

	@ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
	def cb(hwnd, _):
		if user32.IsWindowVisible(hwnd) and _exe_of(hwnd) == EXE:
			found.append(int(hwnd))
		return True

	user32.EnumWindows(cb, 0)
	return found


def is_studio(obj):
	try:
		return obj is not None and obj.appModule is not None and obj.appModule.appName == APP
	except Exception:
		return False


def _render_windows(hwnd):
	"""Chromium draws each page in a child window of this class."""
	found = []
	buf = ctypes.create_unicode_buffer(64)

	@ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)
	def cb(h, _):
		user32.GetClassNameW(h, buf, 64)
		if buf.value == "Chrome_RenderWidgetHostHWND":
			found.append(int(h))
		return True

	user32.EnumChildWindows(hwnd, cb, 0)
	return found


def document_of(hwnd):
	"""The web document in a LIVE Studio window, as a raw node. Reads COM only,
	so it works on the watcher's thread as well as on NVDA's. The window's own
	object lists no children: the page hangs off Chromium's child window."""
	import IAccessibleHandler
	for h in _render_windows(hwnd) + [hwnd]:
		try:
			pacc, child = IAccessibleHandler.accessibleObjectFromEvent(h, OBJID_CLIENT, 0)
		except Exception:
			continue
		if pacc is None:
			continue
		f = rawnode.Factory()
		queue = deque([(f.node(pacc), 0)])
		seen = 0
		while queue and seen < 20:
			n, depth = queue.popleft()
			seen += 1
			if n.role == "document":
				return n.fresh()
			if depth < 3:
				queue.extend((k, depth + 1) for k in n.children)
	return None


def warm_ia2(hwnds):
	"""NVDA's thread only: read one LIVE Studio page through IAccessible2.
	NVDA sets IAccessible2 up for its own thread, and once that thread has read
	one element this way, the watcher's thread can read them too. Reads only."""
	import IAccessibleHandler
	for hwnd in hwnds:
		for h in _render_windows(hwnd) + [hwnd]:
			try:
				got = IAccessibleHandler.accessibleObjectFromEvent(h, OBJID_CLIENT, 0)
			except Exception:
				continue
			if got is not None and isinstance(got[0], rawnode.IA2.IAccessible2):
				return True
	return False


def raw(obj):
	"""A raw node for an NVDA object. Raw nodes read Chromium directly and are
	about thirty times quicker than NVDA objects (rawnode.py)."""
	return rawnode.Factory().from_object(obj)


def alive(n):
	"""False once Chromium has removed the element."""
	return n is not None and n.still_alive()


def find(root, test, budget=1500, skip_ids=()):
	"""Breadth-first search under a raw node for the first node whose
	attributes pass test(attrs)."""
	if root is None:
		return None
	queue = deque([root])
	seen = 0
	while queue and seen < budget:
		n = queue.popleft()
		seen += 1
		a = n.attrs
		if test(a):
			return n
		if a.get("id") in skip_ids:
			continue
		queue.extend(n.children)
	return None


def find_all(root, test, budget=600, depth=12, prune=None):
	"""Every (node, attrs) under root that passes test, in document order.
	prune(attrs): True to leave that node's children unread."""
	out = []
	if root is None:
		return out
	stack = [(root, 0)]
	seen = 0
	while stack and seen < budget:
		n, d = stack.pop()
		seen += 1
		a = n.attrs
		if test(a):
			out.append((n, a))
		if d < depth and not (prune is not None and prune(a)):
			stack.extend((k, d + 1) for k in reversed(n.children))
	return out


def find_first(root, test, budget=40, depth=6, prune=None):
	"""The first (node, attrs) under root, in document order, that passes test."""
	if root is None:
		return None
	stack = [(root, 0)]
	seen = 0
	while stack and seen < budget:
		n, d = stack.pop()
		seen += 1
		a = n.attrs
		if test(a):
			return (n, a)
		if d < depth and not (prune is not None and prune(a)):
			stack.extend((k, d + 1) for k in reversed(n.children))
	return None


def by_id(i):
	return lambda a: a.get("id") == i


def cls_prefix(p):
	r = re.compile(r"(?:^| )" + re.escape(p) + r"-[A-Za-z0-9_]{6}(?: |$)")
	return lambda a: bool(r.search(a.get("class", "")))


def text_under(n, limit=80):
	return rules.text_of(n, limit) or n.name


def activate(n, click=False):
	"""Press a raw node: its default action, or a mouse click on it. Runs on
	NVDA's own thread only (the mouse)."""
	if not click:
		try:
			n.press()
			return True
		except Exception:
			pass
	try:
		import mouseHandler
		import winUser
		try:
			n.scroll_into_view()
		except Exception:
			pass
		x, y, w, h = n.location
		old = winUser.getCursorPos()
		winUser.setCursorPos(x + w // 2, y + h // 2)
		mouseHandler.doPrimaryClick()
		winUser.setCursorPos(*old)
		return True
	except Exception:
		log.debugWarning("Access for TikTok: could not activate", exc_info=True)
		return False


# ------------------------------------------------------------ naming controls

_cache = {}
_busy = set()
_CACHE_SECONDS = 5.0
_shared = {"factory": None, "at": 0.0}


def shared_factory():
	"""One set of raw nodes shared by everything named within 15 seconds, so
	neighbouring controls read their common parents from LIVE Studio once."""
	now = time.monotonic()
	f = _shared["factory"]
	if f is None or now - _shared["at"] > 15.0 or len(f) > 4000:
		_shared["factory"] = rawnode.Factory()
		_shared["at"] = now
	return _shared["factory"]


def reset_caches():
	"""LIVE Studio restarted: its element ids start again, so forget them all.
	NVDA's thread only."""
	_cache.clear()
	_shared["factory"] = None
	rawnode.forget_parents()


def compute(n):
	"""(name, role, source) for one raw node. source says where the name came
	from: "label", "fix" or "rename"."""
	name = role = source = None
	own = n.name
	if not own:
		lab = rules.label_for(n)
		if lab is not None:
			name, role, source = lab.name, lab.role, "label"
	if source is None:
		fix = rules.role_fix(n)
		if fix is not None:
			role = fix[0]
			if not own:
				name, source = fix[1], "fix"  # None: the control's own text is its name
	if own and rules.may_rename(n.tag, " ".join(n.classes), own):
		better = rules.rename(n)
		if better:
			name, source = better, "rename"
			if role is None:
				lab = rules.label_for(n)
				role = lab.role if lab is not None else None
	return (name, role, source)


def _cached(key, make, empty=(None, None, None)):
	now = time.monotonic()
	if key is not None:
		hit = _cache.get(key)
		if hit and now - hit[0] < _CACHE_SECONDS:
			return hit[1]
	if key in _busy:
		return empty
	_busy.add(key)
	info = empty
	try:
		info = make()
	except Exception:
		log.debugWarning("Access for TikTok: rule failed", exc_info=True)
	finally:
		_busy.discard(key)
	if key is not None:
		if len(_cache) > 5000:
			_cache.clear()
		_cache[key] = (now, info)
	return info


def tta_info(obj):
	"""(name, role, source) for one LIVE Studio NVDA object. The key holds the
	element's own name and class, so a changed title or a tab that becomes
	the active one is named afresh at once."""
	try:
		own = obj.IAccessibleObject.accName(obj.IAccessibleChildID) or ""
	except Exception:
		own = ""
	try:
		cls = obj.IA2Attributes.get("class", "")
	except Exception:
		cls = ""
	try:
		key = ("o", obj.IA2UniqueID, obj.windowHandle, own, cls)
	except Exception:
		key = None
	return _cached(key, lambda: compute(shared_factory().from_object(obj)))


def _pacc_for(doc, ID):
	"""The element browse mode calls (doc, ID), without making an NVDA object."""
	import IAccessibleHandler
	try:
		pacc, child = IAccessibleHandler.accessibleObjectFromEvent(doc, OBJID_CLIENT, ID)
		if child != 0:
			return None  # already removed from the page
		return IAccessibleHandler.normalizeIAccessible(pacc)
	except Exception:
		return None


def _add_states(states, role, cls):
	if "-option--disabled" in cls:
		states.add(controlTypes.State.UNAVAILABLE)
	if rules.is_on(cls):
		if role in CHECKABLE:
			states.add(controlTypes.State.CHECKED)
		elif role == "tab":
			states.add(controlTypes.State.SELECTED)


class LSControl(IAccessible):
	"""Overlay for LIVE Studio controls that may need a name, role or value."""

	def _get_name(self):
		name = super()._get_name()
		try:
			if "live-data-inner-" in self.IA2Attributes.get("class", ""):
				return rules.live_numbers(raw(self)) or name
		except Exception:
			pass
		better, role, source = tta_info(self)
		if better and (not name or source == "rename"):
			return better
		if not name and source == "fix":
			try:
				return text_under(raw(self)) or name
			except Exception:
				pass
		return name

	def _get_role(self):
		role = super()._get_role()
		r = tta_info(self)[1]
		return ROLE.get(r, role) if r else role

	def _get_states(self):
		states = super()._get_states()
		try:
			_add_states(states, tta_info(self)[1], self.IA2Attributes.get("class", ""))
		except Exception:
			pass
		return states

	def _get_value(self):
		value = super()._get_value()
		if value:
			return value
		try:
			a = self.IA2Attributes
			combo = a.get("tag") == "input" and a.get("xml-roles") == "combobox"
			handle = a.get("tag") == "div" and not a.get("class")
			if combo or handle:
				return rules.value_for(raw(self)) or value
		except Exception:
			pass
		return value


class LSWrapper(LSControl):
	"""LIVE Studio's tooltip wrapper: a focusable div around a button. Tab stops
	on it before the button inside, and LIVE Studio ignores Enter on it, so
	Enter, Space and NVDA's default action press the button inside. Only for
	the wrappers the rules name (the bar's picture buttons, Notification
	center): the same wrapper also opens popups around other things, such as a
	guest's seat name, which holds a Follow button that must not be pressed."""

	# Focus on the button inside says its name once, not the wrapper's too.
	isPresentableFocusAncestor = False

	def _inner(self):
		"""The button inside to press, or None to press the wrapper itself."""
		n = raw(self)
		if tta_info(self)[2] != "label" and rules.label_for(n) is None:
			return None
		for d in rules.descendants(n, 12):
			if d.tag == "button" or rules.has_prefix(d, "effect-icon-wrapper"):
				# A button with a name of its own is not the wrapper's picture button.
				return None if d.name else d
		return None

	def doAction(self, index=None):
		inner = self._inner()
		if inner is None:
			return super().doAction(index)
		# A div (Dynamic effects) only answers a mouse click.
		activate(inner, click=inner.tag != "button")

	@script(gestures=["kb:enter", "kb:space"])
	def script_pressInner(self, gesture):
		try:
			inner = self._inner()
		except Exception:
			inner = None
		if inner is None:
			gesture.send()
			return
		activate(inner, click=inner.tag != "button")


_vbuf_class = None


def vbuf_class():
	"""Chromium's browse mode, with LIVE Studio's names and roles added."""
	global _vbuf_class
	if _vbuf_class is None:
		from NVDAObjects.IAccessible import chromium

		class LSTextInfo(chromium.ChromeVBufTextInfo):
			def _normalizeControlField(self, a):
				a = super()._normalizeControlField(a)
				try:
					fix_field(self.obj, a)
				except Exception:
					log.debugWarning("Access for TikTok: browse mode fix failed", exc_info=True)
				return a

		class LSVBuf(chromium.ChromeVBuf):
			TextInfo = LSTextInfo

		_vbuf_class = LSVBuf
	return _vbuf_class


def fix_field(vbuf, a):
	tag = a.get("IAccessible2::attribute_tag", "")
	cls = a.get("IAccessible2::attribute_class", "")
	if not rules.might_need(tag, cls):
		return
	if "tt-live-tooltipV2" in cls.split():
		return  # a wrapper: the button inside it is named, and naming both reads it twice
	have = a.get("name")
	switch = a.get("IAccessible2::attribute_xml-roles") == "switch"
	if have and tag in ("button", "input", "textarea") and not switch and not rules.may_rename(tag, cls, have):
		return
	try:
		doc = int(a["controlIdentifier_docHandle"])
		ID = int(a["controlIdentifier_ID"])
	except (KeyError, ValueError):
		return
	if "live-data-inner-" in cls:
		# The labels only: browse mode reads the numbers shown after them.
		pacc = _pacc_for(doc, ID)
		nums = rules.live_numbers(rawnode.Factory().node(pacc), values=False) if pacc is not None else None
		if nums:
			a["name"] = nums
			a["alwaysReportName"] = True
		return

	def make():
		pacc = _pacc_for(doc, ID)
		# None: gone already. LIVE Studio rebuilds some parts (the Campaigns
		# carousel) every few seconds; browse mode catches up on its own.
		if pacc is None:
			return (None, None, None, False)
		n = shared_factory().node(pacc)
		name, role, source = compute(n)
		# Does the control show text of its own? Then browse mode reads that text.
		shows_text = bool(name) and source in ("label", "fix") and bool(rules.text_of(n, 12))
		return (name, role, source, shows_text)

	# The class is in the key: a tab's active- class changes when it is chosen,
	# and only the active tab shows its text.
	name, role, source, shows_text = _cached(("v", doc, ID, have or "", cls), make, empty=(None, None, None, False))
	if role:
		a["role"] = ROLE.get(role, a.get("role"))
	st = a.get("states")
	if isinstance(st, set):
		_add_states(st, role, cls)
	if not name or (shows_text and source in ("label", "fix")):
		return  # its own text already says it: a name would repeat it
	# A button's text is read in browse mode anyway: a new name would repeat it.
	if (source == "rename" and tag != "button") or (not have and (
			source == "label" or tag in ("button", "input", "textarea") or role in ("tab", "dialog"))):
		a["name"] = name
		# NVDA speaks a field's name only on focus and quick navigation unless
		# told otherwise. These names are a picture's tooltip, shown nowhere
		# as text, so arrowing onto the control must say them too.
		if source == "label" or (source == "fix" and role == "tab"):
			a["alwaysReportName"] = True


class LSDocument(IAccessible):
	def _get_treeInterceptorClass(self):
		cls = super()._get_treeInterceptorClass()
		try:
			from NVDAObjects.IAccessible import chromium
			if cls is chromium.ChromeVBuf:
				return vbuf_class()
		except Exception:
			log.debugWarning("Access for TikTok: no browse mode fix", exc_info=True)
		return cls


# ------------------------------------------------------------ speaking


class Voice:
	"""NVDA's own speech, or a Windows (SAPI 5) voice that runs alongside it.
	NVDA's thread only."""

	SPEAK_ASYNC = 1
	PURGE = 2
	NOT_XML = 16  # viewers' text is never read as voice commands
	WAITING = 5  # chat lines waiting for NVDA's voice; beyond that the oldest is dropped

	def __init__(self):
		self._sapi = None
		self._sapi_id = None
		# NVDA's voice gets one chat line at a time: NVDA never drops speech it
		# was given, so a busy chat would leave it minutes behind.
		self._waiting = deque()
		self._skipped = 0
		self._busy = None  # (when, how long it may take) for the line being spoken

	@staticmethod
	def windows_voices():
		try:
			import comtypes.client
			v = comtypes.client.CreateObject("SAPI.SpVoice")
			toks = v.GetVoices()
			return [(toks.Item(i).Id, toks.Item(i).GetDescription()) for i in range(toks.Count)]
		except Exception:
			log.debugWarning("Access for TikTok: no Windows voices", exc_info=True)
			return []

	def say(self, text, chat=False, priority=None):
		if not text:
			return
		voice = conf()["voice"]
		if not chat:
			ui.message(text, speechPriority=priority)
			return
		if voice == "nvda":
			self._nvda(text)
			return
		try:
			if self._sapi is None:
				import comtypes.client
				self._sapi = comtypes.client.CreateObject("SAPI.SpVoice")
			if self._sapi_id != voice:
				toks = self._sapi.GetVoices()
				for i in range(toks.Count):
					if toks.Item(i).Id == voice:
						self._sapi.Voice = toks.Item(i)
						break
				self._sapi_id = voice
			self._sapi.Rate = int(conf()["rate"])
			flags = self.SPEAK_ASYNC | self.NOT_XML
			try:
				st = self._sapi.Status
				if st.LastStreamNumberQueued - st.CurrentStreamNumber > 8:
					flags |= self.PURGE  # far behind a busy chat: drop what is waiting
			except Exception:
				pass
			self._sapi.Speak(text, flags)
		except Exception:
			log.debugWarning("Access for TikTok: Windows voice failed, using NVDA", exc_info=True)
			self._nvda(text)

	def _nvda(self, text):
		if self._paced():
			self._queue(text)
		else:
			# Speech off, beeps, on-demand or no voice: NVDA never says when a
			# line is done, so each line goes to braille at once, as before.
			self.canceled()
			ui.message(text)

	@staticmethod
	def _paced():
		"""True only when NVDA really speaks and will say when each line is done:
		speech mode is talk and the voice is not "No speech"."""
		try:
			sp = speech if hasattr(speech, "getState") and hasattr(speech, "SpeechMode") else speech.speech
			if sp.getState().speechMode != sp.SpeechMode.talk:
				return False
			import synthDriverHandler
			synth = synthDriverHandler.getSynth()
			return synth is not None and synth.name != "silence"
		except Exception:
			return False

	def _queue(self, text):
		if len(self._waiting) >= self.WAITING:
			self._waiting.popleft()
			self._skipped += 1
		self._waiting.append(text)
		busy = self._busy
		if busy is not None and time.monotonic() - busy[0] > busy[1]:
			busy = None  # NVDA never said it was done (speech off, or a lost line): go on
		if busy is None:
			self._next()

	def _next(self):
		"""Speak the next waiting line. NVDA calls _done when it has said it."""
		self._busy = None
		if not self._waiting:
			return
		text = self._waiting.popleft()
		if self._skipped:
			text = _("{n} skipped.").format(n=self._skipped) + " " + text
			self._skipped = 0
		self._busy = (time.monotonic(), min(30.0, 3.0 + len(text) / 8.0))
		try:
			speech.speak([text, speech.commands.CallbackCommand(self._done, name="tiktokAccessChat")])
		except Exception:
			log.debugWarning("Access for TikTok: could not speak chat", exc_info=True)
			self._busy = None
		try:
			import braille  # shown on a braille display too, as ui.message did
			braille.handler.message(text)
		except Exception:
			log.debugWarning("Access for TikTok: could not show chat in braille", exc_info=True)

	def _done(self):
		"""NVDA's main thread: NVDA has said the line."""
		self._next()

	def canceled(self):
		"""NVDA stopped speaking (a key press, for example). The waiting lines go
		too, as NVDA's own speech does; they stay in the chat history."""
		self._busy = None
		self._waiting.clear()
		self._skipped = 0

	def stop(self):
		self.canceled()
		try:
			if self._sapi is not None:
				self._sapi.Speak("", self.SPEAK_ASYNC | self.PURGE)
		except Exception:
			pass


# ------------------------------------------------------------ LIVE Studio's parts

MSG_ID = re.compile(r"^(mobile-)?(activity-)?-(\w+?Msg)-(\S+)$")
KIND = {
	"ChatMsg": "readChat", "EmoteChatMsg": "readChat", "GiftMsg": "readGifts", "FollowMsg": "readFollows",
	"ShareMsg": "readShares", "EnterRoomMsg": "readJoins", "MemberMsg": "readJoins", "SubNotifyMsg": "readSubs",
}
# Searches stay out of the big parts of the page that cannot hold what is sought.
BAR_SKIP = ("leftSlot", "rightSlot", "canvasSlot", "SourceSlot", "toolsSlot")
CHAT_SKIP = ("leftSlot", "mainSlot", "SourceSlot", "toolsSlot", "liveDataSlot", "notification-root")


def is_msg(a):
	return bool(MSG_ID.match(a.get("id", "")))


def may_hold_chat(url):
	"""Only the main window and the popped-out chat hold the chat (map section
	2). A window whose address is not known is searched too."""
	u = url.lower()
	return "/html/main" in u or "livechatfloat" in u or "/html/" not in u


def reading_on():
	"""The settings for what is read aloud that are on (readChat, readGifts
	and so on). NVDA's thread only: the watcher gets a copy."""
	return frozenset(k for k in set(KIND.values()) | {"readOther"} if setting(k))


# Parts of the chat list that never hold a message id: the Campaigns carousel
# shown before LIVE, the pinned comment, pictures. Their insides are not read.
_NOT_ROWS = re.compile(r"(?:^| )(?:banner|titleWrapper|pin-comment-container|description|actions|tag|text)-[A-Za-z0-9_]{6}(?: |$)")


def not_rows(a):
	return a.get("tag") in ("svg", "img", "h2") or bool(_NOT_ROWS.search(a.get("class", "")))


class Studio:
	"""Keeps track of LIVE Studio's windows and the parts the add-on reads.
	Each thread has its own: a COM pointer belongs to the thread that got it."""

	def __init__(self, on_restart=None):
		self.windows = []
		self.pid = None
		self._on_restart = on_restart
		self._windows_at = 0
		self._main_doc = None
		self._nodes = {}
		self._missed = {}
		self._misses = {}
		self._start = None

	def forget(self):
		self._main_doc = None
		self._nodes = {}
		self._missed = {}
		self._misses = {}
		self._start = None

	def _may_search(self, key, every=10.0):
		"""Searching LIVE Studio's page is slow. After a search finds nothing,
		wait before searching again."""
		last = self._missed.get(key)
		return last is None or time.monotonic() - last > every

	def _miss(self, key, found):
		if found is None:
			self._missed[key] = time.monotonic()
			self._misses[key] = self._misses.get(key, 0) + 1
		else:
			self._missed.pop(key, None)
			self._misses.pop(key, None)
		return found

	def misses(self, key):
		"""How many searches in a row found nothing."""
		return self._misses.get(key, 0)

	def retry(self, *keys):
		"""Search for these parts at the next call, whatever the wait."""
		for k in keys:
			self._missed.pop(k, None)
			self._misses.pop(k, None)

	def refresh(self, force=False):
		now = time.monotonic()
		if force:
			if self._start is not None and not self._on_start_page():
				self.left_start_page()  # the start page has gone: the studio may be open
			# A key press looks again for what was not found, but not more than
			# once in 2 seconds: a part that is not there costs a long search,
			# and NVDA says nothing while it runs.
			for k in [k for k, t in self._missed.items() if now - t > 2.0]:
				del self._missed[k]
		if not (force or now - self._windows_at > 5):
			return
		self._windows_at = now
		self.windows = studio_windows()
		pid = _pid_of(self.windows[0]) if self.windows else None
		if pid != self.pid:
			restarted = self.pid is not None
			self.pid = pid
			self.forget()
			if restarted and self._on_restart is not None:
				self._on_restart()
		if not self.windows:
			self.forget()
			return
		if not alive(self._main_doc):
			self._main_doc = None
			first = None
			for h in self.windows:
				d = document_of(h)
				if d is None:
					continue
				url = d.value
				if "/html/main" in url:
					self._main_doc = d
					break
				# Older or unknown builds: the first window with LIVE Studio's #root.
				if first is None and find(d, by_id("root"), budget=6):
					first = d
			if self._main_doc is None:
				self._main_doc = first

	@property
	def main_doc(self):
		"""The main window's document, read afresh (raw nodes keep what they read)."""
		return self._main_doc.fresh() if self._main_doc is not None else None

	def _keep(self, key, search, every=10.0, check=None):
		"""A part of the page, found once and kept while it is still there.
		Kept nodes are fresh copies, so a search's other nodes are let go."""
		n = self._nodes.get(key)
		if alive(n):
			f = n.fresh()
			if check is None or check(f):
				return f
		self._nodes.pop(key, None)
		if not self._may_search(key, every):
			return None
		found = None
		try:
			found = search()
		except Exception:
			log.debugWarning("Access for TikTok: search failed", exc_info=True)
		if found is not None:
			self._nodes[key] = found.fresh()
		return self._miss(key, found)

	def streaming_options(self):
		if "opts" not in self._nodes and self._on_start_page():
			return None  # the start page shows: the studio's bar is not there
		doc = self.main_doc
		return self._keep("opts", lambda: find(doc, by_id("streaming-options"), budget=900, skip_ids=BAR_SKIP)
			if doc is not None else None, every=15.0)

	def live_button(self):
		def search():
			opts = self.streaming_options()
			if opts is None:
				return None
			for c in opts.children:
				if c.tag == "button" and rules.has_prefix(c, "live-btn"):
					return c
			hits = find_all(opts, cls_prefix("live-btn"), budget=120, depth=4)
			return next((o for o, a in hits if a.get("tag") == "button"), None)
		return self._keep("live", search, check=lambda n: "live-btn-" in n.attrs.get("class", ""))

	def audio_group(self):
		def search():
			opts = self.streaming_options()
			if opts is None:
				return None
			return next((c for c in opts.children if c.id == "audio-sliders-group"), None) \
				or find(opts, by_id("audio-sliders-group"), budget=80)
		return self._keep("audio", search)

	def start_page_go_live(self):
		"""The start page's Go LIVE button, which opens the studio, or None."""
		doc = self.main_doc
		if doc is None:
			return None
		hit = find_first(doc, lambda a: "_go-live-button_" in a.get("class", ""), budget=400, depth=10)
		self._start = (hit[0].fresh(), time.monotonic()) if hit else None
		return hit[0] if hit else None

	def _on_start_page(self):
		"""True while the start page's Go LIVE button, found in the last 10
		seconds, is still there."""
		s = self._start
		return s is not None and time.monotonic() - s[1] < 10.0 and alive(s[0])

	def left_start_page(self):
		"""The start page's Go LIVE was pressed: the studio opens, so look for
		its parts again at once."""
		self._start = None
		self.retry("opts", "live", "audio")

	def live_state(self):
		"""'live', 'paused', 'idle', or None (the LIVE button was not found)."""
		btn = self.live_button()
		if btn is None:
			return None
		c = btn.attrs.get("class", "")
		if not re.search(r"(?:^| )living-", c):
			return "idle"
		if find_all(btn, lambda a: "paused-" in a.get("class", ""), budget=20, depth=3):
			return "paused"
		return "live"

	def chat_list(self, every=5.0):
		"""The chat's message list: docked in the main window, or popped out
		into a window of its own, or (inferred, untested) the Mobile view's."""
		def search():
			docs = []
			main = self.main_doc
			if main is not None:
				docs.append(main)
			main_uid = main.uid if main is not None else None
			for h in self.windows:
				d = document_of(h)
				if d is not None and d.uid != main_uid and may_hold_chat(d.value):
					docs.append(d)
			for d in docs:
				cl = find(d, by_id("comment-list"), budget=800, skip_ids=CHAT_SKIP)
				if cl is not None:
					return cl
			if main is not None:
				canvas = find(main, by_id("canvasSlot"), budget=300, skip_ids=BAR_SKIP[:2] + BAR_SKIP[3:])
				if canvas is not None:
					return find(canvas, cls_prefix("message-list-layer"), budget=200)
			return None
		return self._keep("chat", search, every=every)

	def keep(self, key, search, every=10.0):
		return self._keep(key, search, every)


_TOAST_LAYOUTS = ("tt-live-toastV3-layout", "tt-live-toastV4-layout")


def toast_panels(doc):
	"""Each toast and notification card on screen, read afresh (map section
	13.15). LIVE Studio's toasts go to the UI kit's layout divs, which it adds
	to the page's body and removes when empty; #notification-root holds the
	notification cards. Both sit at the document's top level."""
	panels = []
	if doc is None:
		return panels
	for c in doc.children:
		for g in [c] + (c.children if c.tag == "body" else []):
			if g.id == "notification-root":
				panels.extend(card for box in g.children for card in box.children)
			elif any(t in g.classes for t in _TOAST_LAYOUTS):
				panels.extend(g.children)
	return panels


def panel_text(panel):
	return rules.text_of(panel, 80).strip()


def msg_words(content):
	"""A chat message's words. A message of emotes only (pictures, no text)
	says "emote", the emote's own name, or "3 emotes"."""
	text = rules.text_of(content, 40) or content.name
	if text:
		return text
	pics = [d for d in rules.descendants(content, 40) if d.tag == "img"]
	if not pics:
		# Still loading: the emote's box is there, its picture not yet.
		pics = [d for d in rules.descendants(content, 40) if rules.has_class(d, "emote-icon-wrapper")]
	if len(pics) == 1:
		return pics[0].name.strip() if pics[0].tag == "img" and pics[0].name.strip() else _("emote")
	if pics:
		return _("{n} emotes").format(n=len(pics))
	return ""


# A gift's own words: who, "sent Rose" (one span, or a span per word), "x 3".
_GIFT_PARTS = ("sender", "action", "action-word", "gift-num")


def gift_text(row):
	"""'Sam sent Rose x3', without the badges and tags. '' when the parts are
	not found (an unknown gift layout): the caller reads the whole row."""
	bits = []
	for d in rules.descendants(row, 80):
		for p in _GIFT_PARTS:
			if rules.has_prefix(d, p):
				t = rules.text_of(d, 8) or d.name
				bits.append(t.replace(" ", "") if p == "gift-num" else t)
	return " ".join(b.strip() for b in bits if b.strip())


def message_text(obj, kind):
	"""Words for one chat row: "name: message" for chat, the row text otherwise."""
	if kind in ("ChatMsg", "EmoteChatMsg") and rules.has_prefix(obj, "user-info"):
		# The id is on user-info (badges, then username); msg-content sits beside it.
		user = msg = ""
		for c in obj.children:
			if rules.has_prefix(c, "username"):
				user = rules.text_of(c, 8) or c.name
		sibs = obj.parent.children if obj.parent is not None else []
		for c in sibs:
			if rules.has_prefix(c, "msg-content"):
				msg = msg_words(c)
		if user and msg:
			return f"{user}: {msg}"
	row = obj
	for a in rules.ancestors(obj, 6):
		if rules.has_prefix(a, "menu-wrapper"):
			row = a
			break
	if kind in ("ChatMsg", "EmoteChatMsg"):
		user = msg = ""
		content = None
		for d in rules.descendants(row, 80):
			if not user and rules.has_prefix(d, "username"):
				user = rules.text_of(d, 10) or d.name
			elif content is None and rules.has_prefix(d, "msg-content"):
				content = d
		if content is not None:
			msg = msg_words(content)
		if user or msg:
			return f"{user}: {msg}".strip(": ")
	if kind == "GiftMsg":
		words = gift_text(row)
		if words:
			return words
	return rules.text_of(row, 60)


def _common_parent(a, b):
	"""The nearest element holding both a and b."""
	chain = {n.uid for n in [a] + list(rules.ancestors(a, 14)) if n.uid is not None}
	for n in [b] + list(rules.ancestors(b, 14)):
		if n.uid in chain:
			return n
	return None


def msg_key(ident):
	"""The same message has the same key in every list: "GiftMsg-123"."""
	m = MSG_ID.match(ident or "")
	return m.group(3) + "-" + m.group(4) if m else None


def rows_in(parent):
	"""The element that holds a message list's rows, even with no rows yet.
	The list (class rolling-full, or gift-rolling-short while loading) holds
	a spacer, then a class-less div with the rows (map section 10)."""
	for c in parent.children:
		if any(rules.has_prefix(c, p) for p in ("rolling-full", "rolling-short", "gift-rolling-short")):
			kids = c.children
			if getattr(c, "child_error", None) is None and len(kids) >= 2 and not kids[-1].classes:
				return kids[-1]
	return None


def activity_rows(chat):
	"""The activity section's rows (gifts), beside the chat's list under
	#live-chat-msg-wrapper: top > gifts > the list. None while the section is
	off, and in the Mobile view, which keeps everything in its one list."""
	wrap = next((a for a in rules.ancestors(chat, 3) if a.id == "live-chat-msg-wrapper"), None)
	if wrap is None:
		return None
	for c in wrap.children:
		if rules.has_prefix(c, "top"):
			for g in c.children:
				if rules.has_prefix(g, "gifts"):
					return rows_in(g)
	return None


def event_kind(row, area):
	"""(kind, part to read) for a new row with no message id, from its classes
	(map section 10), or (None, None) for a row that is not a message (the
	Campaigns banner, or anything unknown):
	- a join: container > content > msg: "EnterRoomMsg";
	- a new Super Fan (super-fan-rolling): "SubNotifyMsg";
	- the social row (container > content > message): in the activity section
	  only subscriptions use it, so "SubNotifyMsg". In the chat it is a like,
	  a treasure box, a subscription or a battle card, which its classes do
	  not tell apart: "other";
	- LIVE Studio's other event rows: "other"."""
	kids = row.children
	top = kids[0] if kids else None
	if top is None:
		return None, None
	if rules.has_prefix(top, "super-fan-rolling"):
		return "SubNotifyMsg", top
	if rules.has_prefix(top, "ai-summary-msg") or rules.has_prefix(top, "liveGoalMsg"):
		return "other", top
	if not rules.has_prefix(top, "container"):
		return None, None
	for c in top.children:
		if rules.has_prefix(c, "content"):
			for m in c.children:
				if rules.has_prefix(m, "msg"):
					return "EnterRoomMsg", m
				if rules.has_prefix(m, "message"):
					return ("SubNotifyMsg" if area == "activity" else "other"), m
			break
	return "other", top


# Parts of an event row that are not its words: badges (level numbers),
# viewer tags, pictures, the join's "Say hi" button and its "You waved" line.
_NOT_WORDS = re.compile(r"(?:^| )(?:badge|combine-badge|badge-text|badge-img|super-fan-badge|super-fan-avatar"
	r"|viewer-tag-line|wave-msg|wave-button|icon|avatar)-[A-Za-z0-9_]{6}(?: |$)")


def event_text(node, limit=60):
	"""The words of an event row, without its badges, tags and buttons."""
	bits = []
	stack = list(reversed(node.children))
	seen = 0
	while stack and seen < limit:
		d = stack.pop()
		seen += 1
		if d.tag:
			if d.tag in ("button", "img", "svg") or _NOT_WORDS.search(" ".join(d.classes)):
				continue
			stack.extend(reversed(d.children))
		elif rules.is_text(d):
			bits.append(d.name.strip())
	return " ".join(b for b in bits if b)


# ------------------------------------------------------------ the watcher


class Rows:
	"""A message list the watcher follows: the chat's, or the activity
	section's (gifts). The watcher's thread only."""

	def __init__(self, area):
		self.area = area
		self.primed = False  # False: the rows on screen when it is found are not read
		self.at = 0.0  # when it was last searched for
		self.forget()

	def forget(self):
		self.node = None  # the element that holds the rows
		self.keys = {}  # each row's uid: its message id, or "" for a row with none
		self.retry = {}  # uid of a row with no words yet: how many more looks it gets
		self.refound = True  # the next pass is the first since the list was (re)found
		self.words = {}  # uid of a row with no message id: its (kind, words)


class Watcher(threading.Thread):
	"""Reads LIVE Studio about once a second on a thread of its own, so NVDA
	never waits for it, even if LIVE Studio stops answering. It only reads.
	What it finds goes to NVDA's thread through post(what, *args)."""

	def __init__(self, post):
		super().__init__(name="TikTokAccessLiveStudio", daemon=True)
		self._post = post
		self._halt = threading.Event()
		self.studio = None
		self.last_ms = 0.0
		self._errors = 0
		# The settings for what is read aloud that are on: rows of other kinds
		# are not read. Replaced as a whole from NVDA's thread (reading_on()).
		self.enabled = frozenset(set(KIND.values()) | {"readOther"})
		self._ia2_at = None
		self._ia2_logged = False
		self._clear()

	def _clear(self):
		self._seen = set()
		self._seen_order = deque()
		self._events = {}  # (kind, words) of a row with no message id: when it was read
		self._lost_at = None
		self._chat = Rows("chat")
		self._gifts = Rows("activity")
		self._chat_ctx = None
		self._last_state = None
		self._toasts = set()  # the toast texts on screen at the last look
		self._alert_said = {}

	def stop(self):
		self._halt.set()

	def run(self):
		try:
			import comtypes
			comtypes.CoInitializeEx(comtypes.COINIT_MULTITHREADED)
		except Exception:
			log.error("Access for TikTok: the LIVE Studio watcher could not start", exc_info=True)
			return
		try:
			self.studio = Studio(on_restart=self._restarted)
			while not self._halt.wait(1.0):
				t0 = time.monotonic()
				try:
					self._tick()
					self._errors = 0
				except Exception:
					self._errors += 1
					if self._errors in (1, 10) or self._errors % 300 == 0:
						log.warning("Access for TikTok: watcher error, %d in a row" % self._errors, exc_info=True)
				self.last_ms = (time.monotonic() - t0) * 1000
				if self.last_ms > 1000:
					log.debug("Access for TikTok: watching LIVE Studio took %.0f ms" % self.last_ms)
		finally:
			self.studio = None
			self._chat.forget()
			self._gifts.forget()
			rawnode.forget_parents()

	def _restarted(self):
		rawnode.forget_parents()
		self._clear()
		self._post("reset")

	def _tick(self):
		self.studio.refresh()
		if not self.studio.windows:
			self._clear()
			return
		if self._no_ia2():
			return
		# The chat search can be slow: LIVE state and alerts come first.
		self._watch_live()
		self._watch_alerts()
		self._watch_chat()

	def _no_ia2(self):
		"""NVDA sets up IAccessible2 for its own thread only. Until NVDA's
		thread has read one IAccessible2 element (it does when LIVE Studio or a
		web browser is in front), this thread gets plain MSAA: no tags, classes
		or children, so nothing could be found. Then ask NVDA's thread to read
		one, at most every 10 seconds. Once it has, reading works here too."""
		doc = self.studio._main_doc
		if doc is None or isinstance(doc.pacc, rawnode.IA2.IAccessible2):
			return False
		if not self._ia2_logged:
			self._ia2_logged = True
			log.info("Access for TikTok: LIVE Studio cannot be read from the watcher yet; asking NVDA to read it once")
		now = time.monotonic()
		if self._ia2_at is None or now - self._ia2_at >= 10.0:
			self._ia2_at = now
			self._post("ia2", tuple(self.studio.windows))
		return True

	def _watch_live(self):
		state = self.studio.live_state()
		if state is None:
			return  # not found this time (it redraws while going LIVE): keep what we knew
		prev, self._last_state = self._last_state, state
		if prev is None or state == prev:
			return
		words = {
			("idle", "live"): _("You are LIVE."),
			("paused", "live"): _("LIVE resumed."),
			("live", "paused"): _("LIVE paused."),
			("live", "idle"): _("LIVE ended."),
			("paused", "idle"): _("LIVE ended."),
		}.get((prev, state))
		if words:
			self._post("live", words)

	def _remember(self, key):
		self._seen.add(key)
		self._seen_order.append(key)
		if len(self._seen_order) > 3000:
			for _i in range(1000):
				self._seen.discard(self._seen_order.popleft())

	def _take(self, node, ident, out, quiet=False):
		"""A row with a message id. quiet: an older message, remembered but not read."""
		m = MSG_ID.match(ident)
		if not m:
			return
		mobile, activity, kind, num = m.groups()
		key = kind + "-" + num  # the same in the chat's list and the activity section's
		if key in self._seen:
			return
		self._remember(key)
		if quiet:
			return
		if KIND.get(kind, "readOther") not in self.enabled:
			return  # switched off in the settings: its words are not read at all
		try:
			text = message_text(node, kind)
		except Exception:
			text = ""
		if text:
			out.append((kind, text))

	def _take_event(self, row, area, out, quiet=False, gone=(), unseen=False):
		"""A row with no message id: a join, a like, a new subscriber and so on
		(map section 10), told apart by its classes. The same words are not
		read twice in 60 seconds: LIVE Studio redraws its rows when it trims
		its list. quiet: an older row, remembered but not read. gone: the
		words of rows that just left the list: a row with the same words is
		one of them drawn again, never new. unseen: an older row is read all the
		same if its words were never met (it had none yet when it was drawn
		again). Returns (done, key): done False for a row with no words yet, so
		it is looked at again; key its (kind, words), or None."""
		kind, part = event_kind(row, area)
		if kind is None or KIND.get(kind, "readOther") not in self.enabled:
			return True, None
		try:
			text = event_text(part)
		except Exception:
			text = ""
		if not text:
			return quiet, None
		now = time.monotonic()
		key = (kind, text)
		said = self._events.get(key)
		if len(self._events) > 300:
			self._events = {k: t for k, t in self._events.items() if now - t < 60.0}
		self._events[key] = now  # older rows too, so a redraw does not read them
		if quiet and unseen and said is None:
			quiet = False
		if not quiet and key not in gone and (said is None or now - said >= 60.0):
			out.append((kind, text))
		return True, key

	def _watch_chat(self):
		"""New rows only, in the chat's list and in the activity section's
		(gifts and new subscribers). The lists are virtual (map section 10):
		only the rows on screen exist. Each tick reads the rows not met before."""
		live = self._last_state in ("live", "paused")
		# While the chat stays missing, search for it less and less often, and
		# at once again when LIVE Studio's windows or the LIVE state change.
		ctx = (self._last_state, frozenset(self.studio.windows))
		if ctx != self._chat_ctx:
			self._chat_ctx = ctx
			self.studio.retry("chat")
		waits = (5.0, 10.0, 30.0, 60.0) if live else (10.0, 30.0, 60.0)
		src = self.studio.chat_list(every=waits[min(max(self.studio.misses("chat"), 1), len(waits)) - 1])
		now = time.monotonic()
		if src is None:
			self._chat.forget()
			self._gifts.forget()
			if self._lost_at is None:
				self._lost_at = now
			elif now - self._lost_at > 120:
				# Gone for good: do not read its backlog when it is back.
				self._chat.primed = self._gifts.primed = False
			return
		self._lost_at = None
		out = []
		self._read(self._chat, out, live, lambda: self._chat_rows(src, out))
		self._read(self._gifts, out, live, lambda: activity_rows(src))
		if out:
			self._post("chat", out)

	def _chat_rows(self, src, out):
		"""The element that holds the chat's rows: found by the list's layout,
		or else as the nearest element holding two of its messages."""
		rows = rows_in(src)
		if rows is not None:
			return rows
		hits = find_all(src, is_msg, budget=400, depth=10, prune=not_rows)
		if len(hits) >= 2:
			parent = _common_parent(hits[0][0], hits[-1][0])
			if parent is not None and parent.uid != src.uid:
				return parent
		# No list of rows (none, or one message): take what was found.
		for node, a in hits:
			self._take(node, a["id"], out, quiet=not self._chat.primed)
		if hits:
			self._chat.primed = True
		return None

	def _read(self, lst, out, live, search):
		rows = lst.node.fresh() if alive(lst.node) else None
		if rows is None:
			lst.forget()
			now = time.monotonic()
			if now - lst.at < (3.0 if live else 10.0):
				return
			lst.at = now
			rows = search()
			if rows is None:
				return
			lst.node = rows.fresh()
		if self._pass(lst, rows, out):
			lst.primed = True  # only once every row on screen is known

	def _pass(self, lst, rows, out):
		"""Read the rows not met before, in order. A new row above a row met
		before is an older message (a taller chat window shows more, or the
		list was scrolled back): it is remembered, not read. Before the list
		is primed, no row is read. False when the rows could not be read."""
		kids = rows.children
		if rows.child_error is not None:
			return False
		# The list was found again (a pop-out or a redraw): its rows with no
		# message id cannot be told from the ones already read, so they are not read.
		refound = lst.primed and lst.refound
		lst.refound = False
		present = set()
		new = []
		last_known = -1
		unread = False  # a row whose uid could not be read: nothing is forgotten this pass
		for i, k in enumerate(kids):
			uid = k.uid
			if uid is None:
				unread = True
				continue  # being taken down, or not readable yet: looked at next time
			present.add(uid)
			if uid in lst.keys:
				last_known = i
				continue
			if is_msg(k.attrs):
				hit = (k, k.id)
			else:
				found = find_first(k, is_msg, budget=40, depth=5, prune=not_rows)
				hit = (found[0], found[1]["id"]) if found else None
			lst.keys[uid] = hit[1] if hit else ""
			if hit and msg_key(hit[1]) in self._seen:
				last_known = i  # met before, in this list or the other one
			new.append((i, k, hit, uid))
		# Rows with no message id that just left the list: LIVE Studio draws its
		# rows again in new elements when it trims the list.
		gone = set() if unread else {w for u, w in lst.words.items() if u not in present}
		# Rows still waiting for their words that were drawn again: that many older
		# rows whose words were never met are read.
		lost = [] if unread else [u for u in lst.retry if u not in present]
		pending = len(lost)
		for i, k, hit, uid in new:
			old = not lst.primed or i < last_known
			if hit:
				self._take(hit[0], hit[1], out, quiet=old)
				continue
			waited = uid in lst.retry  # a row met with no words: newer rows below it do not make it old
			unseen = old and not refound and pending > 0
			if unseen:
				pending -= 1
			done, key = self._take_event(k, lst.area, out, quiet=refound or (old and not waited), gone=gone, unseen=unseen)
			if key is not None:
				lst.words[uid] = key
			if not done:
				left = lst.retry.get(uid, 3)
				if left > 0:
					lst.retry[uid] = left - 1
					del lst.keys[uid]
					continue
			lst.retry.pop(uid, None)
		if not unread:
			for u in [u for u in lst.keys if u not in present]:
				del lst.keys[u]
			for u in [u for u in lst.words if u not in present]:
				del lst.words[u]
			for u in lost:
				lst.retry.pop(u, None)
		return True

	def _watch_alerts(self):
		"""Each toast and notification card is read once, when it appears.
		They are looked for afresh each time: LIVE Studio removes their
		containers once they are empty."""
		texts = []
		for panel in toast_panels(self.studio.main_doc):
			t = panel_text(panel)
			if t and t not in texts:
				texts.append(t)
		before, self._toasts = self._toasts, set(texts)
		now = time.monotonic()
		for text in texts:
			if text in before:
				continue
			# A toast that counts (a timer, a number going up) is said once in 10 seconds.
			shape = re.sub(r"\d+", "#", text)
			speak = now - self._alert_said.get(shape, -99.0) > 10.0
			if speak:
				if len(self._alert_said) > 50:
					self._alert_said.clear()
				self._alert_said[shape] = now
			self._post("alert", text, speak)


SPI_GETKEYBOARDSPEED = 0x000A
SPI_GETKEYBOARDDELAY = 0x0016
SPI_GETFILTERKEYS = 0x0032
FKF_FILTERKEYSON = 0x0001
STUCK_MARGIN = 0.4  # a held key with no repeat for its repeat gap plus this: its key-up was missed
HELD_MARGIN = 0.3  # with no press counts, a call within the repeat gap plus this is a repeat
CHATTER = 0.1  # no one presses a key twice this fast; a worn switch does
BOUNCE = 0.02  # a key-down this soon after the key's key-up: its switch bounced on release


class FILTERKEYS(ctypes.Structure):
	_fields_ = [("cbSize", wt.UINT), ("dwFlags", wt.DWORD), ("iWaitMSec", wt.DWORD),
		("iDelayMSec", wt.DWORD), ("iRepeatMSec", wt.DWORD), ("iBounceMSec", wt.DWORD)]


_spi = ctypes.WINFUNCTYPE(wt.BOOL, wt.UINT, wt.UINT, ctypes.c_void_p, wt.UINT)(
	("SystemParametersInfoW", user32))
_repeat = (None, 1.0)


def repeat_gap():
	"""The longest time, in seconds, between two key-downs of a key held down:
	Windows' keyboard repeat delay and rate, or Filter Keys' when it is on.
	Read again every 5 seconds, so a change in Windows' settings counts."""
	global _repeat
	now = time.monotonic()
	read_at, gap = _repeat
	if read_at is not None and now - read_at < 5.0:
		return gap
	try:
		n = wt.UINT()
		gap = (min(n.value, 3) + 1) * 0.25 if _spi(SPI_GETKEYBOARDDELAY, 0, ctypes.byref(n), 0) else 1.0
		n = wt.UINT()
		if _spi(SPI_GETKEYBOARDSPEED, 0, ctypes.byref(n), 0):
			gap = max(gap, 1.0 / (2.5 + min(n.value, 31) * 27.5 / 31))
		fk = FILTERKEYS(cbSize=ctypes.sizeof(FILTERKEYS))
		if not _spi(SPI_GETFILTERKEYS, fk.cbSize, ctypes.byref(fk), 0):
			gap = max(gap, 2.0)  # Filter Keys' longest repeat delay and rate
		elif fk.dwFlags & FKF_FILTERKEYSON:
			gap = max(gap, fk.iDelayMSec / 1000.0, fk.iRepeatMSec / 1000.0)
	except Exception:
		gap = 2.0
	_repeat = (now, gap)
	return gap


class KeyTracker:
	"""Counts real presses of each key. A key held down repeats its key-down,
	and those repeats must never count as a second press: only a key-down after
	the key's key-up is a new press. Runs in NVDA's keyboard hook, so it does
	as little as possible."""

	def __init__(self):
		self.down = set()
		self.presses = {}
		self.last = {}
		self.guessed = {}
		self.up = {}  # each key's last key-up
		self.thread = None  # the keyboard hook's thread
		self.vk = None  # the key going down in the hook right now

	def handler(self, vkCode=None, scanCode=None, extended=None, pressed=None, injected=None, **kw):
		try:
			self.thread = threading.get_ident()
			if pressed:
				now = time.monotonic()
				if vkCode not in self.down:
					self.presses[vkCode] = self.presses.get(vkCode, 0) + 1
					# A bounce as the key comes up is not a press: marked as a guess, it never
					# acts. Not for injected keys (NVDA Remote sends a key-up and the next
					# key-down together when NVDA was busy); a switch never bounces those.
					self.guessed[vkCode] = not injected and now - self.up.get(vkCode, -99.0) < BOUNCE
				elif now - self.last.get(vkCode, now) > repeat_gap() + STUCK_MARGIN:
					# Held, but no repeat came in time: its key-up may have been
					# missed. Count a press, marked as a guess; a guess never acts.
					self.presses[vkCode] = self.presses.get(vkCode, 0) + 1
					self.guessed[vkCode] = True
				self.down.add(vkCode)
				self.last[vkCode] = now
				self.vk = vkCode
			else:
				self.down.discard(vkCode)
				self.up[vkCode] = time.monotonic()
				self.vk = None
		except Exception:
			pass
		return True

	def press(self, vk):
		"""For the key the keyboard hook is handling right now: (which real press
		of it this is, whether that press is a guess). Anywhere else, such as an
		emulated key on NVDA's own thread: (None, False)."""
		if vk is None or vk != self.vk or threading.get_ident() != self.thread:
			return None, False
		self.vk = None
		return (vk, self.presses.get(vk)), self.guessed.get(vk, False)

	def fresh(self, press, at):
		"""False for a press whose key has had no key-down for longer than a held
		key's repeats take: that number is out of date."""
		return at - self.last.get(press[0], at - 1e9) <= repeat_gap() + STUCK_MARGIN


# ------------------------------------------------------------ the plugin


class GlobalPlugin(globalPluginHandler.GlobalPlugin):
	scriptCategory = _("Access for TikTok LIVE Studio")

	def __init__(self):
		super().__init__()
		self.studio = Studio(on_restart=reset_caches)
		self.voice = Voice()
		self.history = []
		self.review = None
		self.quiet = False
		self._alerts = []
		self._armed = {}
		self._last_press = {}
		self._spent = None  # the press that last acted, or key chatter: it does nothing more
		self.keys = KeyTracker()
		try:
			inputCore.decide_handleRawKey.register(self.keys.handler)
			inputCore.decide_executeGesture.register(self._stamp)
		except Exception:
			# Alt+Shift+G will not go LIVE or open the End menu: it says why.
			log.warning("Access for TikTok: NVDA did not pass key presses to the add-on", exc_info=True)
			self._unhook()
			self.keys = None
		NVDASettingsDialog.categoryClasses.append(SettingsPanelLS)
		try:
			# A key press stops NVDA's speech: the chat waiting to be read goes too.
			speech.speechCanceled.register(self.voice.canceled)
		except Exception:
			log.debugWarning("Access for TikTok: no speech cancel notice", exc_info=True)
		self.watcher = Watcher(self._post)
		self.sync_reading()
		try:
			config.post_configProfileSwitch.register(self.sync_reading)
		except Exception:
			log.debugWarning("Access for TikTok: no profile switch notice", exc_info=True)
		self.watcher.start()

	def sync_reading(self):
		"""Tell the watcher what is read aloud, so it skips reading the rest.
		NVDA's thread: at start, on a settings save, a profile switch and
		Alt+Shift+C."""
		self.watcher.enabled = reading_on()

	def terminate(self):
		try:
			self.watcher.stop()
			self.watcher.join(2.0)
		except Exception:
			pass
		try:
			config.post_configProfileSwitch.unregister(self.sync_reading)
		except Exception:
			pass
		self._unhook()
		try:
			speech.speechCanceled.unregister(self.voice.canceled)
		except Exception:
			pass
		try:
			NVDASettingsDialog.categoryClasses.remove(SettingsPanelLS)
		except ValueError:
			pass
		self.voice.stop()
		super().terminate()

	def _unhook(self):
		try:
			inputCore.decide_executeGesture.unregister(self._stamp)
		except Exception:
			pass
		if self.keys is not None:
			try:
				inputCore.decide_handleRawKey.unregister(self.keys.handler)
			except Exception:
				pass

	# -- names and roles

	def chooseNVDAObjectOverlayClasses(self, obj, clsList):
		if not isinstance(obj, IAccessible) or not is_studio(obj):
			return
		try:
			role = obj.role
		except Exception:
			return
		if role == controlTypes.Role.DOCUMENT:
			clsList.insert(0, LSDocument)
			return
		try:
			a = obj.IA2Attributes
		except Exception:
			return
		tag, cls = a.get("tag", ""), a.get("class", "")
		if tag == "div" and "tt-live-tooltipV2" in cls.split():
			clsList.insert(0, LSWrapper)
		elif rules.might_need(tag, cls):
			clsList.insert(0, LSControl)
		elif tag == "div" and not cls:
			# A slider's handle: a focusable div with no class inside a slider.
			try:
				n = raw(obj)
				if n.focusable and n.parent is not None and rules._is_slider(n.parent):
					clsList.insert(0, LSControl)
			except Exception:
				pass

	# -- keys: listed in Input Gestures, but they act only in LIVE Studio

	def getScript(self, gesture):
		found = super().getScript(gesture)
		if found is None:
			return None
		try:
			if not is_studio(api.getFocusObject()):
				return None  # the key goes on to the program in front
		except Exception:
			return None
		return found

	def _stamp(self, gesture=None, **kw):
		"""Runs for every gesture just before NVDA looks up its script, so a key
		the user assigned in Input Gestures (which skips getScript) is stamped
		too. Notes when the key went down and, only for the key NVDA's keyboard
		hook is handling right now, which real press of it this is. Emulated keys
		(braille, touch, Input Gestures' emulated keys) run on NVDA's own thread:
		they get no press, and the scripts judge them by time."""
		try:
			gesture._ttaDownAt = time.monotonic()
			if self.keys is not None:
				gesture._ttaPress, gesture._ttaGuess = self.keys.press(getattr(gesture, "vkCode", None))
		except Exception:
			pass
		return True

	def _here(self, gesture):
		"""True in LIVE Studio. A key the user assigned in Input Gestures skips
		getScript, so every script asks too, and elsewhere passes the key on."""
		try:
			if is_studio(api.getFocusObject()):
				return True
		except Exception:
			pass
		try:
			gesture.send()
		except Exception:
			pass
		return False

	def _press_of(self, gesture):
		"""(press, at, guessed): which real press of its key the gesture is (None
		when not known), when its key went down, and whether the press is only a
		guess. A press number whose key stopped repeating long ago is out of
		date, and is dropped so the time rules apply."""
		at = getattr(gesture, "_ttaDownAt", None) or time.monotonic()
		press = getattr(gesture, "_ttaPress", None)
		if press is not None and (self.keys is None or not self.keys.fresh(press, at)):
			press = None
		return press, at, press is not None and bool(getattr(gesture, "_ttaGuess", False))

	def _twice(self, key, gesture, seconds=4.0):
		"""'act' on a second real press within the time, 'first' when this
		press arms it, 'held' (say nothing, stay armed) for the auto-repeat of a
		key held down, for the press that acted, and for anything else that is
		not surely a second press."""
		press, at, guess = self._press_of(gesture)
		armed = self._armed.get(key)
		spent = self._spent
		if press is not None and spent is not None and spent[0] not in (None, press) and at - spent[1] < CHATTER:
			# The switch bounced just after the press that acted.
			self._spent = spent = (press, at)
		if guess or (press is not None and spent is not None and spent[0] == press):
			return "held"
		if press is not None and (armed is None or armed[0] is not None):
			# Known presses: only a key-down after the key's key-up is a new press.
			if armed is not None and press != armed[0]:
				gap = at - armed[1]
				if gap < CHATTER:
					# Faster than any person: the key's switch bounced. This press
					# and its repeats do nothing, and the key stays armed.
					self._spent = (press, at)
					return "held"
				if gap <= seconds:
					self._armed.pop(key, None)
					self._spent = (press, at)
					return "act"
			elif armed is not None:
				return "held"
			self._armed[key] = (press, at)
			return "first"
		# No press counts (an emulated key): judge by time. A held key repeats
		# within Windows' repeat delay or rate; each repeat pushes the window on.
		# Times are taken no earlier than now, and again once the script is done,
		# so repeats that waited while NVDA was busy still count as repeats.
		now = at if press is not None else max(at, time.monotonic())
		window = repeat_gap() + HELD_MARGIN
		queueHandler.queueFunction(queueHandler.eventQueue, self._settle, self._armed, key)
		if spent is not None and spent[0] is None and at - spent[1] <= window:
			self._spent = (None, max(now, spent[1]))
			return "held"
		if armed is not None:
			gap = at - armed[1]
			if gap <= window:
				self._armed[key] = (press, max(now, armed[1]))
				return "held"
			if gap <= seconds:
				self._armed.pop(key, None)
				self._spent = (press, now)
				return "act"
		self._armed[key] = (press, now)
		return "first"

	def _once(self, key, gesture):
		"""True once for each real press. False for the auto-repeat of a key held
		down, for a press that is only a guess, and for key chatter."""
		press, at, guess = self._press_of(gesture)
		last = self._last_press.get(key)  # (press, when, when a press last acted)
		acted = last[2] if last is not None else None
		if guess:
			ok = False
		elif press is not None and (last is None or last[0] is not None):
			ok = (last is None or press != last[0]) and (acted is None or at - acted >= CHATTER)
		else:
			# No press counts (an emulated key): judge by time, as in _twice.
			ok = last is None or at - last[1] > repeat_gap() + HELD_MARGIN
		now = at
		if press is None:
			now = max(at, time.monotonic())
			queueHandler.queueFunction(queueHandler.eventQueue, self._settle, self._last_press, key)
		self._last_press[key] = (press, now, now if ok else acted)
		return ok

	def _settle(self, records, key):
		"""Queued by the time rules, so it runs once the script is done: a key
		held down while NVDA was busy has repeats waiting, and they are timed
		from now."""
		now = time.monotonic()
		v = records.get(key)
		if v is not None and v[0] is None:
			records[key] = (None, max(v[1], now)) + tuple(v[2:])
		if records is self._armed and self._spent is not None and self._spent[0] is None:
			self._spent = (None, max(self._spent[1], now))

	# -- what the watcher found (NVDA's thread)

	def _post(self, what, *args):
		"""Called on the watcher's thread."""
		queueHandler.queueFunction(queueHandler.eventQueue, self._deliver, what, *args)

	def _deliver(self, what, *args):
		try:
			if what == "live":
				if setting("announceLive"):
					# Before any chat waiting to be read.
					self.voice.say(args[0], priority=speech.priorities.Spri.NEXT)
			elif what == "chat":
				self._on_chat(args[0])
			elif what == "alert":
				self._on_alert(*args)
			elif what == "reset":
				reset_caches()
				self.studio.forget()
				self.voice.stop()
			elif what == "ia2":
				warm_ia2(args[0])
		except Exception:
			log.debugWarning("Access for TikTok: could not deliver " + what, exc_info=True)

	def _on_chat(self, batch):
		speak = []
		for kind, text in batch:
			if not setting(KIND.get(kind, "readOther")):
				continue  # switched off: not read aloud, so not kept for Alt+Shift+R either
			self.history.append(text)
			if not self.quiet:
				speak.append(text)
		if len(self.history) > 500:
			del self.history[:100]
			if self.review is not None:
				self.review = max(0, self.review - 100)
		if len(speak) > 4:
			# A flood: say how many were passed over, then the newest three.
			self.voice.say(_("{n} more messages.").format(n=len(speak) - 3), chat=True)
			speak = speak[-3:]
		for text in speak:
			self.voice.say(text, chat=True)

	def _on_alert(self, text, speak):
		self._alerts.append(text)
		if len(self._alerts) > 50:
			del self._alerts[:10]
		if not speak or self.quiet or not setting("readAlerts"):
			return
		# In front, NVDA may already read the alert; in the background it will not.
		if not is_studio(api.getForegroundObject()):
			self.voice.say(_("LIVE Studio: {text}").format(text=text))

	# -- scripts

	@script(description=_("Go LIVE, or open the End and Pause menu while LIVE. Press twice."), gesture="kb:alt+shift+g", speakOnDemand=True)
	def script_goLive(self, gesture):
		if not self._here(gesture):
			return
		self.studio.refresh(force=True)
		state = self.studio.live_state()
		if state is None:
			btn = self.studio.start_page_go_live()
			if btn is None:
				ui.message(_("The Go LIVE button was not found. Open the studio, or make LIVE Studio wider."))
				return
			step = self._twice("start", gesture)
			if step == "act":
				activate(btn)
				self.studio.left_start_page()
				ui.message(_("Opening the studio."))
			elif step == "first":
				ui.message(_("This is the start page. Press again to open the studio. It does not go LIVE yet."))
			return
		if self.keys is None:
			# Without key presses, a key held down could look like two presses.
			ui.message(_("Alt+Shift+G is turned off, because NVDA did not pass key presses to this add-on. Restart NVDA, then try again."))
			return
		btn = self.studio.live_button()
		if btn is None:
			ui.message(_("The Go LIVE button was not found."))
			return
		if btn.unavailable:
			ui.message(_("Go LIVE is unavailable right now."))
			return
		if state == "idle":
			step = self._twice("golive", gesture)
			if step == "act":
				activate(btn)
				ui.message(_("Going LIVE. LIVE Studio may show the LIVE settings first."))
			elif step == "first":
				ui.message(_("You are not LIVE. Press Alt+Shift+G again within 4 seconds to go LIVE."))
		else:
			step = self._twice("endmenu", gesture)
			if step == "act":
				activate(btn)
				ui.message(_("End and Pause menu. Use the arrow keys. Ending still asks you to confirm."))
			elif step == "first":
				what = _("LIVE paused") if state == "paused" else _("LIVE")
				duration = btn.name or ""
				ui.message(_("{what}, {duration}. Press again for the End and Pause menu.").format(what=what, duration=duration))

	@script(description=_("Say whether you are LIVE, the LIVE time, the stream health and the LIVE numbers."),
		gesture="kb:alt+shift+s", speakOnDemand=True)
	def script_status(self, gesture):
		if not self._here(gesture):
			return
		self.studio.refresh(force=True)
		state = self.studio.live_state()
		parts = []
		if state is None:
			if self.studio.start_page_go_live() is not None:
				parts.append(_("LIVE Studio is on its start page."))
			else:
				parts.append(_("The Go LIVE button was not found."))
		elif state == "idle":
			parts.append(_("Not LIVE."))
		else:
			btn = self.studio.live_button()
			parts.append((_("LIVE paused") if state == "paused" else _("LIVE")) + ", " + ((btn.name if btn else "") or ""))
		doc = self.studio.main_doc
		if doc is not None:
			perf = self.studio.keep("perf", lambda: find(doc, cls_prefix("performance-panel"), budget=1500,
				skip_ids=("leftSlot", "rightSlot", "canvasSlot")))
			if perf is not None and perf.name:
				parts.append(perf.name)
			nums = self.studio.keep("nums", lambda: find(
				find(doc, by_id("liveDataSlot"), budget=1500, skip_ids=("leftSlot", "mainSlot")),
				cls_prefix("live-data-inner"), budget=60))
			if nums is not None:
				said = rules.live_numbers(nums)
				if said:
					parts.append(said)
		ui.message(". ".join(p for p in parts if p))

	@script(description=_("Press LIVE Studio's microphone mute button."), gesture="kb:alt+shift+m", speakOnDemand=True)
	def script_micMute(self, gesture):
		if not self._here(gesture):
			return
		self._mute(1, gesture)

	@script(description=_("Press LIVE Studio's speaker mute button (what viewers hear from your computer)."),
		gesture="kb:alt+shift+a", speakOnDemand=True)
	def script_speakerMute(self, gesture):
		if not self._here(gesture):
			return
		self._mute(0, gesture)

	def _mute(self, index, gesture):
		if not self._once(("mute", index), gesture):
			return  # the key is held down: one press, one toggle
		self.studio.refresh(force=True)
		grp = self.studio.audio_group()
		if grp is None:
			ui.message(_("The mute buttons are not on screen. Make LIVE Studio wider, or set a mute hotkey in its Settings."))
			return
		buttons = rules.mute_buttons(grp)
		if buttons is None:
			ui.message(_("Could not tell the mute buttons apart. Nothing was pressed. Try again."))
			return
		btn = buttons[index]
		if btn.unavailable:
			ui.message(_("Mute is unavailable right now. LIVE Studio may have locked the audio settings."))
			return
		if not activate(btn):
			ui.message(_("Could not press the mute button."))
			return
		ui.message(_("Microphone mute pressed.") if index else _("Speaker mute pressed."))
		wx.CallLater(900, self._say_mute_notice)

	def _say_mute_notice(self):
		"""LIVE Studio shows a toast when the microphones are muted."""
		try:
			for panel in toast_panels(self.studio.main_doc):
				text = panel_text(panel)
				if text and re.search(r"mute|microphone|speaker|audio", text, re.I):
					ui.message(text)
					break
		except Exception:
			log.debugWarning("Access for TikTok: no mute notice", exc_info=True)

	@script(description=_("Turn reading chat aloud on or off."), gesture="kb:alt+shift+c", speakOnDemand=True)
	def script_chatReading(self, gesture):
		if not self._here(gesture):
			return
		c = conf()
		c["readChat"] = not c["readChat"]
		self.sync_reading()
		ui.message(_("Reading chat aloud.") if c["readChat"] else _("Not reading chat."))
		if not c["readChat"]:
			self.voice.stop()

	@script(description=_("Quiet: stop reading chat and LIVE Studio alerts aloud, or start again."),
		gesture="kb:alt+shift+q", speakOnDemand=True)
	def script_quiet(self, gesture):
		if not self._here(gesture):
			return
		if not self._once("quiet", gesture):
			return
		self.quiet = not self.quiet
		if self.quiet:
			self.voice.stop()
			speech.cancelSpeech()
			ui.message(_("Quiet. Chat and alerts are not read aloud. Press Alt+Shift+Q to hear them again."))
		else:
			ui.message(_("Reading chat and alerts aloud again."))

	@script(description=_("Read the newest chat message again."), gesture="kb:alt+shift+r", speakOnDemand=True)
	def script_lastChat(self, gesture):
		if not self._here(gesture):
			return
		if not self.history:
			ui.message(_("No chat messages yet."))
			return
		self.review = len(self.history) - 1
		ui.message(self.history[-1])

	@script(description=_("Read the previous chat message."), gesture="kb:alt+shift+upArrow", speakOnDemand=True)
	def script_olderChat(self, gesture):
		if not self._here(gesture):
			return
		self._step(-1)

	@script(description=_("Read the next chat message."), gesture="kb:alt+shift+downArrow", speakOnDemand=True)
	def script_newerChat(self, gesture):
		if not self._here(gesture):
			return
		self._step(1)

	def _step(self, d):
		if not self.history:
			ui.message(_("No chat messages yet."))
			return
		i = len(self.history) - 1 if self.review is None else self.review + d
		if i < 0:
			i = 0
			ui.message(_("Oldest message."))
		elif i >= len(self.history):
			i = len(self.history) - 1
			ui.message(_("Newest message."))
		self.review = i
		ui.message(self.history[i])

	@script(description=_("Move to the chat box, to type a comment. Enter sends it."), gesture="kb:alt+shift+k")
	def script_commentBox(self, gesture):
		if not self._here(gesture):
			return
		self.studio.refresh(force=True)
		def search():
			for h in self.studio.windows:
				d = document_of(h)
				box = find(d, lambda a: "tt-live-editor-textarea" in a.get("class", ""), budget=1500,
					skip_ids=CHAT_SKIP) if d else None
				if box is not None:
					return box
			return None
		box = self.studio.keep("box", search, every=3.0)
		if box is None or box.unavailable:
			if self.studio.live_state() == "idle":
				ui.message(_("You can comment once you are LIVE."))
			else:
				ui.message(_("The chat box is not open."))
			return
		try:
			box.nvda_object().setFocus()
		except Exception:
			ui.message(_("Could not reach the chat box."))

	@script(description=_("List LIVE Studio's Tools (Co-host, Multi-guest, LIVE Goal and more) to open one."),
		gesture="kb:alt+shift+t")
	def script_tools(self, gesture):
		if not self._here(gesture):
			return
		self.studio.refresh(force=True)
		doc = self.studio.main_doc
		slot = self.studio.keep("tools", lambda: find(doc, by_id("toolsSlot"), budget=600, skip_ids=("mainSlot", "rightSlot"))
			if doc is not None else None)
		if slot is None:
			ui.message(_("The Tools panel is not on screen. Open the studio first."))
			return
		items = []
		for obj, a in find_all(slot, lambda a: bool(re.search(r"(?:^| )(tool-item-|_tool-item_)", a.get("class", ""))), budget=400, depth=10):
			name = text_under(obj, 10)
			off = obj.unavailable
			items.append((name + (" " + _("(unavailable)") if off else ""), obj.fresh()))
		if not items:
			ui.message(_("No tools found."))
			return

		def run():
			dlg = wx.SingleChoiceDialog(gui.mainFrame, _("Choose a tool to open:"), _("LIVE Studio Tools"), [n for n, o in items])
			gui.mainFrame.prePopup()
			try:
				ok = dlg.ShowModal() == wx.ID_OK
				sel = dlg.GetSelection()
			finally:
				dlg.Destroy()
				gui.mainFrame.postPopup()
			if ok and sel >= 0:
				wx.CallLater(500, activate, items[sel][1])

		wx.CallAfter(run)

	@script(description=_("Read the top viewers list."), gesture="kb:alt+shift+v", speakOnDemand=True)
	def script_viewers(self, gesture):
		if not self._here(gesture):
			return
		self.studio.refresh(force=True)
		doc = self.studio.main_doc
		rank = self.studio.keep("rank", lambda: find(doc, lambda a: a.get("tag") == "ul" and "live-rank-" in a.get("class", ""),
			budget=2000) if doc is not None else None)
		if rank is None:
			ui.message(_("The top viewers list is not on screen."))
			return
		rows = [text_under(o, 12) for o, a in find_all(rank, lambda a: a.get("tag") == "li", budget=200, depth=3)]
		ui.message(". ".join(r for r in rows if r) or _("No viewers yet."))

	@script(description=_("Read LIVE Studio's last alert again."), gesture="kb:alt+shift+e", speakOnDemand=True)
	def script_lastAlert(self, gesture):
		if not self._here(gesture):
			return
		ui.message(self._alerts[-1] if self._alerts else _("No alerts yet."))

	@script(description=_("List this add-on's keys."), gesture="kb:alt+shift+h", speakOnDemand=True)
	def script_help(self, gesture):
		if not self._here(gesture):
			return
		ui.browseableMessage(HELP, _("Access for TikTok LIVE Studio keys"), isHtml=True)


HELP = """
<h1>Access for TikTok LIVE Studio</h1>
<p>These keys work while TikTok LIVE Studio is in front. Press Escape to close this list.</p>
<ul>
<li>Alt+Shift+G: go LIVE. Press it twice. While LIVE, press it twice for the End and Pause menu. Ending still asks you to confirm.</li>
<li>Alt+Shift+S: whether you are LIVE, the LIVE time, the stream health and the LIVE numbers.</li>
<li>Alt+Shift+M: microphone mute. Alt+Shift+A: speaker mute.</li>
<li>Alt+Shift+C: turn reading chat aloud on or off.</li>
<li>Alt+Shift+Q: quiet. Stops reading chat and alerts aloud until you press it again.</li>
<li>Alt+Shift+R: read the newest chat message again. Alt+Shift+Up and Down Arrow: older and newer messages.</li>
<li>Alt+Shift+K: move to the chat box. Type, then press Enter to send.</li>
<li>Alt+Shift+T: open one of the Tools, such as Co-host or LIVE Goal.</li>
<li>Alt+Shift+V: top viewers.</li>
<li>Alt+Shift+E: LIVE Studio's last alert.</li>
<li>Alt+Shift+H: this list.</li>
</ul>
<p>To change these keys, press NVDA+N, then choose Preferences, then Input gestures, then Access for TikTok LIVE Studio.</p>
<p>Settings: press NVDA+N, then choose Preferences, then Settings, then Access for TikTok LIVE Studio.</p>
"""


class SettingsPanelLS(SettingsPanel):
	title = _("Access for TikTok LIVE Studio")

	def makeSettings(self, sizer):
		h = guiHelper.BoxSizerHelper(self, sizer=sizer)
		c = conf()
		self.boxes = {}
		for key, label in (
			("readChat", _("Read chat messages aloud")),
			("readGifts", _("Read gifts")),
			("readFollows", _("Read new followers")),
			("readSubs", _("Read new subscribers")),
			("readShares", _("Read shares")),
			("readJoins", _("Read people joining")),
			("readOther", _("Read other LIVE events")),
			("announceLive", _("Say when I go LIVE, pause and end")),
			("readAlerts", _("Read LIVE Studio alerts when it is in the background")),
		):
			cb = h.addItem(wx.CheckBox(self, label=label))
			cb.SetValue(setting(key))
			self.boxes[key] = cb
		self.voices = [("nvda", _("NVDA's voice"))] + Voice.windows_voices()
		self.voiceList = h.addLabeledControl(_("Voice for chat:"), wx.Choice, choices=[d for i, d in self.voices])
		ids = [i for i, d in self.voices]
		self.voiceList.SetSelection(ids.index(c["voice"]) if c["voice"] in ids else 0)
		self.rate = h.addLabeledControl(_("Windows voice speed (-10 to 10):"), gui.nvdaControls.SelectOnFocusSpinCtrl,
			min=-10, max=10, initial=int(c["rate"]))

	def onSave(self):
		c = conf()
		for key, cb in self.boxes.items():
			c[key] = cb.GetValue()
		c["voice"] = self.voices[self.voiceList.GetSelection()][0]
		c["rate"] = self.rate.GetValue()
		for p in list(getattr(globalPluginHandler, "runningPlugins", ())):
			if isinstance(p, GlobalPlugin):
				p.sync_reading()
