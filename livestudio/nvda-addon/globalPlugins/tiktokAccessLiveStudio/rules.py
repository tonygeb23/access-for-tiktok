# Access for TikTok LIVE Studio: names for LIVE Studio's unlabeled controls.
#
# LIVE Studio (version 1.41.2) draws most of its icon buttons with no name, so
# NVDA says only "button". These rules recognise each control by its web
# attributes (tag, class, id) and its place on the screen, and give it the name
# a sighted user sees in the tooltip. Source: livestudio/LIVE_STUDIO_MAP.md and
# labels.json, checked against NVDA dumps of LIVE Studio.
#
# The module has no NVDA imports, so it can be tested against saved dumps.
# A "node" is anything with: tag, classes (list), id, xmlRoles, role (str),
# name, parent, children (list), and optional location.

import re

HASH = r"[A-Za-z0-9_]{6}"
SAFE = "safe"
DANGER = "danger"

_prefix_cache = {}


def _prefix_re(p):
	r = _prefix_cache.get(p)
	if r is None:
		r = _prefix_cache[p] = re.compile(re.escape(p) + "-" + HASH + r"\Z")
	return r


def has_prefix(node, p):
	r = _prefix_re(p)
	return any(r.match(c) for c in node.classes)


def has_class(node, c):
	return c in node.classes


def has_plugin(node, p):
	return any(c.startswith(p) for c in node.classes)


def classless(node):
	"""No class of its own: only the UI kit's tt-live-* classes, or none."""
	return all(c.startswith("tt-live-") for c in node.classes)


def ancestors(node, limit=30):
	n = node.parent
	while n is not None and limit > 0:
		yield n
		if n.tag == "#document":
			return
		n = n.parent
		limit -= 1


def anc_with_prefix(node, p):
	for a in ancestors(node):
		if has_prefix(a, p):
			return a
	return None


def anc_with_id(node, i):
	for a in ancestors(node):
		if a.id == i:
			return a
	return None


def descendants(node, limit=400):
	"""Document order, depth first, not including node."""
	stack = list(reversed(node.children))
	n = 0
	while stack and n < limit:
		d = stack.pop()
		n += 1
		yield d
		stack.extend(reversed(d.children))


def has_desc_tag(node, tag, limit=40):
	return any(d.tag == tag for d in descendants(node, limit))


def role_is(node, *keys):
	"""Role test that works with NVDA's role names in any form: "static text",
	"STATICTEXT" or "text" all match the key "text"."""
	r = (node.role or "").lower().replace(" ", "")
	if r == "statictext":
		r = "text"
	return r in keys


def is_focusable(node):
	f = getattr(node, "focusable", None)
	if f is not None:
		return bool(f)
	return "focusable" in (getattr(node, "states", None) or ())


def is_text(node):
	return role_is(node, "text") and bool(node.name and node.name.strip())


def text_of(node, limit=60):
	bits = []
	for d in descendants(node, limit):
		if is_text(d):
			bits.append(d.name)
	return " ".join(bits).strip()


class Label:
	__slots__ = ("name", "risk", "role", "note")

	def __init__(self, name, risk=SAFE, role=None, note=""):
		self.name = name
		self.risk = risk
		self.role = role
		self.note = note

	def __repr__(self):
		return f"Label({self.name!r}, {self.risk})"


# ---------------------------------------------------------------- the rules
# Each rule takes a node and returns a Label or None. Cheap tests on the node
# itself come first, so most nodes are rejected before any ancestor is read.


def _title_bar(node):
	if node.tag != "button" or not classless(node):
		return None
	end = anc_with_prefix(node, "title-end")
	if end is None:
		return None
	buttons = [d for d in descendants(end, 120) if d.tag == "button" and classless(d)]
	acct = next((i for i, b in enumerate(buttons) if has_desc_tag(b, "img", 6)), None)
	if acct is None or node not in buttons:
		return None
	i = buttons.index(node)
	if i == acct:
		return Label("Your account")
	if i < acct:
		return Label(["Support and feedback", "Settings"][i] if i < 2 else "Title bar button")
	after = buttons[acct + 1:]
	j = i - acct - 1
	if j == len(after) - 1:
		return Label("Close LIVE Studio", DANGER)
	if j == 0:
		return Label("Minimize")
	return Label("Maximize or restore")


def _notice(node):
	if node.tag == "button" and has_prefix(node, "notice-container"):
		return Label("Notification center")
	if node.tag == "div" and has_class(node, "tt-live-tooltipV2"):
		for c in node.children:
			if has_prefix(c, "notice-wrapper"):
				return Label("Notification center", role="button")
	return None


def _studio_assistant(node):
	if node.tag == "button" and has_prefix(node, "button") and node.parent is not None \
			and has_prefix(node.parent, "wrapper") and anc_with_prefix(node, "title-end"):
		return Label("Studio Assistant")
	return None


def _orientation(node):
	if node.tag != "div" or not has_class(node, "tt-live-SegmentedItemV4"):
		return None
	if anc_with_id(node, "SourceSlot") is None:
		return None
	sibs = [s for s in (node.parent.children if node.parent else []) if has_class(s, "tt-live-SegmentedItemV4")]
	names = ["Portrait", "Landscape", "Dual layout"]
	i = sibs.index(node) if node in sibs else -1
	return Label(names[i] if 0 <= i < 3 else "Orientation", DANGER, role="tab")


def _source_row(node):
	if node.tag != "button":
		return None
	row = anc_with_prefix(node, "source-item")
	if row is None:
		return None
	if has_class(node, "tt-live-btnv2"):
		return Label("Source settings")
	if not classless(node):
		return None
	bs = [d for d in descendants(row, 60) if d.tag == "button" and classless(d) and not has_class(d, "tt-live-btnv2")]
	if len(bs) >= 2:
		return Label("Hide or show source", DANGER) if node is bs[0] else Label("Lock or unlock source")
	return Label("Show or unlock source", DANGER)


def _scenes_popover(node):
	if node.tag != "button" or not classless(node):
		return None
	panel = anc_with_prefix(node, "scene-source-panel")
	if panel is None:
		return None
	bs = [d for d in descendants(panel, 80) if d.tag == "button" and classless(d)]
	if node is bs[-1]:
		return Label("Add scene")
	if len(bs) == 2 and node is bs[0]:
		return Label("List or grid view")
	return None





def _streaming_options(node):
	if node.tag == "div" and not any(h in " ".join(node.classes) for h in ("tt-live-tooltipV2", "effect-icon-wrapper-")):
		return None
	opts = anc_with_id(node, "streaming-options")
	if opts is None:
		return None
	if node.tag == "button":
		if has_prefix(node, "controller-button"):
			return Label("Enhance with effects, makeup, and more")
		if has_prefix(node, "effect-icon"):
			return Label("Sound effects")
		if has_prefix(node, "highlight-btn"):
			return Label("Instant replay" if has_prefix(opts, "operation-wrapper-with-replay") else "Highlight")
		if has_prefix(node, "replay-btn"):
			return Label("Recording gallery")
		if has_prefix(node, "live-btn"):
			return None  # already named: Go LIVE, or the LIVE timer
		if classless(node):
			if node.parent is not None and has_prefix(node.parent, "more-anchor"):
				return Label("More")
			if anc_with_id(node, "audio-sliders-group") is not None:
				return _audio_group(node)
			return _preview_or_record(node)
		if anc_with_id(node, "audio-sliders-group") is not None:
			return _audio_group(node)
	if node.tag == "div":
		if has_prefix(node, "effect-icon-wrapper"):
			return Label("Dynamic effects", role="button")
		if has_class(node, "tt-live-tooltipV2"):
			for d in descendants(node, 8):
				lab = _streaming_options(d) if d.tag in ("button", "div") else None
				if lab:
					return Label(lab.name, lab.risk, role="button")
	return None


def _preview_or_record(node):
	"""The bar's two class-less tools (map 3.6). A narrow bar moves tools into
	More, and Mobile preview is not drawn in Dual layout or with guests, so
	their order alone cannot tell them apart."""
	kids = node.parent.children if node.parent is not None else []
	sibs = [s for s in kids if s.tag == "button" and classless(s)]
	if len(sibs) >= 2:
		return Label("Mobile preview" if node is sibs[0] else "Record")
	if any(has_prefix(s, "highlight-btn") for s in kids):
		return Label("Record")  # Record leaves the bar before Mobile preview, after Highlight
	# One left: Record's icon is the larger (31 px wide against 27, in a 49 px button).
	loc = _loc(node)
	icon = next((c for c in node.children if c.tag == "svg"), None)
	il = _loc(icon) if icon is not None else None
	if loc is not None and il is not None and loc[2] > 0:
		return Label("Record" if il[2] / float(loc[2]) > 0.59 else "Mobile preview")
	return Label("Mobile preview or Record")


def mute_buttons(grp):
	"""[speaker mute, microphone mute] from #audio-sliders-group, or None when
	that cannot be told for sure. The group's own children are, in order: the
	Audio mixer button (inside a tooltip container), speaker mute, its meter,
	microphone mute, its meter (map 3.7). A failed read could drop one button
	and swap the two, so anything but exactly two buttons is refused."""
	kids = grp.children
	if getattr(grp, "child_error", None) is not None:
		return None
	bs = [c for c in kids if c.tag == "button"]
	return bs if len(bs) == 2 else None


def _audio_group(node):
	# The Audio mixer button sits in a tooltip (and its container); the mute
	# buttons are the group's own children.
	in_tip = node.parent is not None and has_class(node.parent, "tt-live-tooltipV2")
	if in_tip or anc_with_prefix(node, "tooltip-container") is not None:
		return Label("Audio mixer")
	grp = anc_with_id(node, "audio-sliders-group")
	if grp is None or node.parent is not grp:
		return None
	bs = mute_buttons(grp)
	if bs and node in bs:
		return [Label("Speaker mute, on or off", DANGER), Label("Microphone mute, on or off", DANGER)][bs.index(node)]
	return Label("Mute or unmute", DANGER)


def _notification_header(node):
	if node.tag != "button" or not has_prefix(node, "overlay-icon"):
		return None
	right = anc_with_prefix(node, "overlay-header-right")
	if right is None:
		return None
	bs = [d for d in descendants(right, 30) if d.tag == "button" and has_prefix(d, "overlay-icon")]
	if node is bs[-1]:
		return Label("Close notifications")
	return Label("Mark all as read")


def _chat_header(node):
	if node.tag != "button" or anc_with_id(node, "live-chat") is None:
		return None
	if has_class(node, "tt-live-btnv2") and anc_with_prefix(node, "liveChatOptionsEnd"):
		return Label("Star Comments")
	if not has_prefix(node, "title-action-button"):
		return None
	end = anc_with_prefix(node, "liveChatOptionsEnd")
	scope = end if end is not None else node.parent
	bs = [d for d in descendants(scope, 40) if d.tag == "button" and has_prefix(d, "title-action-button")]
	i = bs.index(node) if node in bs else 0
	floating = anc_with_prefix(node, "liveChatTitle") is not None
	names = ["Lock or unlock chat window", "Chat settings", "Dock chat", "Close chat"] if floating \
		else ["Chat settings", "Detach chat", "Close chat"]
	return Label(names[i] if i < len(names) else "Chat button")


def _chat_body(node):
	if node.tag == "button" and has_prefix(node, "menu-icon") and anc_with_id(node, "comment-list"):
		return Label("Message options")
	if node.tag == "div" and has_prefix(node, "delete-btn") and anc_with_prefix(node, "pin-comment-card"):
		return Label("Unpin comment", DANGER, role="button")
	if node.tag == "button" and has_prefix(node, "icon-wrapper"):
		rw = anc_with_prefix(node, "retry-wrapper")
		if rw is not None:
			bs = [d for d in descendants(rw, 20) if d.tag == "button" and has_prefix(d, "icon-wrapper")]
			return Label("Resend message", DANGER) if node is bs[0] else Label("Dismiss failed message")
	if has_class(node, "tt-live-comment-input-emoji-button"):
		return Label("Add emoji", role="button")
	if has_class(node, "tt-live-editor-textarea"):
		return Label("Add comment", DANGER)
	return None


def _data_panels(node):
	if node.tag != "button":
		return None
	if has_prefix(node, "detachBtn") and anc_with_id(node, "liveDataSlot"):
		return Label("Detach LIVE data")
	if has_prefix(node, "noDrag"):
		return Label("Back")
	ext = anc_with_prefix(node, "title-extension")
	if ext is not None:
		bs = [d for d in descendants(ext, 40) if d.tag == "button"]
		names = ["Lock or unlock data window", "Expand or minimize", "Data window settings", "Dock data window"]
		i = bs.index(node) if node in bs else 0
		return Label(names[i] if i < 4 else "Data window button")
	return None


def _dialogs(node):
	if node.tag == "button" and has_class(node, "tt-live-contentHeaderV4__corner__button"):
		return Label("Close dialog")
	if node.tag == "button" and has_prefix(node, "ai-generate-btn"):
		return Label("Generate title with AI")
	if node.tag == "div" and has_prefix(node, "cover-radio-item") and anc_with_id(node, "ready-to-go-live-container"):
		sibs = [s for s in (node.parent.children if node.parent else []) if has_prefix(s, "cover-radio-item")]
		i = sibs.index(node) if node in sibs else 0
		return Label(["Cover: auto-capture after you go LIVE", "Cover: choose an image from your computer"][min(i, 1)], role="radio button")
	if node.tag == "button" and (has_plugin(node, "_title-bar-buttons_") or
			(node.parent is not None and has_plugin(node.parent, "_title-bar-buttons_"))):
		return Label("Close summary")
	if node.tag == "button" and has_prefix(node, "clearBtn"):
		row = _hotkey_row(node)
		if row is not None or anc_with_prefix(node, "field") is not None:
			what = _hotkey_name(row) if row is not None else (text_of(node.parent, 8) if node.parent is not None else "")
			return Label("Clear hotkey" + (": " + what if what else ""))
	if node.tag == "button" and has_prefix(node, "helpCenterIcon"):
		return Label("Help")
	if node.tag == "button" and has_prefix(node, "faq-icon"):
		what = _text_before_sibling(node)
		return Label("Help: " + what if what else "Help")
	if node.tag == "button" and has_prefix(node, "test-info"):
		return Label("More info")
	if node.tag == "button" and classless(node) and node.parent is not None and node.parent.id == "sel-container-v4":
		return Label("Preview transition")
	if node.tag == "button" and classless(node) and node.parent is not None and has_class(node.parent, "rc-tooltip-inner"):
		return Label("Close tip")
	if node.tag == "button" and anc_with_prefix(node, "operation-group"):
		if has_prefix(node, "audio-icon"):
			return Label("Mute or unmute this device", DANGER)
		if has_prefix(node, "setting-icon"):
			return Label("Device settings")
	return None


def _misc(node):
	if node.tag == "button" and has_prefix(node, "live-info-upgrade-text-view"):
		return Label("LIVE title and settings")
	if node.tag == "button" and has_prefix(node, "sceneMoreActionButton"):
		return Label("Scene options")
	if node.tag == "button" and has_prefix(node, "settingsMenuButton"):
		return Label("Preview options")
	if node.tag == "button" and has_plugin(node, "_carouselNext_"):
		return Label("Next")
	if node.tag == "button" and has_plugin(node, "_carouselPrev_"):
		return Label("Previous")
	if node.tag == "button" and classless(node) and node.parent is not None \
			and any(has_prefix(s, "titleWrapper") for s in node.parent.children):
		bs = [s for s in node.parent.children if s.tag == "button" and classless(s)]
		what = text_of(next(s for s in node.parent.children if has_prefix(s, "titleWrapper"))) or "item"
		if len(bs) < 2:
			# LIVE Studio always draws both arrows, side by side at the right, so
			# one alone means a child list that lost the other: which arrow this
			# is cannot be told, and a wrong direction would mislead.
			return Label((what.lower().rstrip("s") + " arrow").capitalize())
		return Label(("Previous " if node is bs[0] else "Next ") + what.lower().rstrip("s"))
	if node.tag == "button" and has_plugin(node, "_activity-container__page-btn_"):
		sibs = [s for s in (node.parent.children if node.parent else []) if has_plugin(s, "_activity-container__page-btn_")]
		return Label("Previous event" if sibs and node is sibs[0] else "Next event")
	return None


def _mixer_row_name(mute):
	"""A mixer row's source, read from the row itself. Rows are flat siblings:
	title part (or plain text), mute button, slider, value, "%", options."""
	sibs = mute.parent.children if mute.parent is not None else []
	i = next((k for k, c in enumerate(sibs) if c is mute), None)
	if not i:
		return ""
	prev = sibs[i - 1]
	if has_prefix(prev, "pro-title-part"):
		return text_of(prev, 8)
	return prev.name.strip() if is_text(prev) else ""


def _row_mute(node):
	"""The mute button of the mixer row node is in, walking back no further
	than the previous row's options button."""
	sibs = node.parent.children if node.parent is not None else []
	i = next((k for k, c in enumerate(sibs) if c is node), None)
	if i is None:
		return None
	for c in reversed(sibs[:i]):
		if has_prefix(c, "pro-icon-button2"):
			return None
		if has_prefix(c, "pro-mute-btn"):
			return c
	return None


def _mixer_source(node):
	"""The audio source an options button or slider belongs to, or ""."""
	mute = _row_mute(node)
	return _mixer_row_name(mute) if mute is not None else ""


def _mixer(node):
	t = node.tag
	if not ((t == "button" and has_prefix(node, "pro-mute-btn")) or
			(t == "div" and (has_prefix(node, "pro-icon-button2") or has_prefix(node, "header-icon-btn")))):
		return None
	if anc_with_id(node, "audio-mixer-pro") is None and anc_with_prefix(node, "audio-add-pro") is None:
		return None
	if node.tag == "button" and has_prefix(node, "pro-mute-btn"):
		what = _mixer_row_name(node)
		return Label("Mute or unmute " + what if what else "Mute or unmute", DANGER)
	if node.tag == "div" and has_prefix(node, "pro-icon-button2"):
		what = _mixer_source(node)
		return Label("Options for " + what if what else "Source options", role="button")
	if node.tag == "div" and has_prefix(node, "header-icon-btn"):
		# Chromium flattens the header: the icons sit beside the title text.
		# The one right after the title is Help; the right-hand group is the
		# options menu (or Unlock, when locked) and, in its own window, Close.
		head = node.parent
		sibs = head.children if head is not None else []
		i = next((k for k, c in enumerate(sibs) if c is node), 0)
		if (head is not None and has_prefix(head, "header-left")) or (i > 0 and is_text(sibs[i - 1])):
			return Label("Help", role="button")
		mixer = anc_with_id(node, "audio-mixer-pro")
		right = [c for k, c in enumerate(sibs) if has_prefix(c, "header-icon-btn") and not (k > 0 and is_text(sibs[k - 1]))]
		if mixer is None or (len(right) > 1 and node is right[-1]):
			return Label("Close", role="button")
		if has_prefix(mixer, "lock-mode"):
			return Label("Unlock audio mixer", role="button")
		return Label("Audio mixer options", role="button")
	return None


RULES = (
	_notice, _studio_assistant, _title_bar, _orientation, _streaming_options,
	_source_row, _scenes_popover, _notification_header, _chat_header, _chat_body,
	_data_panels, _dialogs, _mixer, _misc,
)

# Classes that mark a control the add-on may need to name. Anything without one
# of these, and that is not a class-less button or a known div, is skipped fast.
_INTERESTING_TAGS = ("button", "div")


def label_for(node):
	"""The Label for an unnamed LIVE Studio control, or None."""
	if node.tag not in _INTERESTING_TAGS:
		return None
	for rule in RULES:
		try:
			lab = rule(node)
		except (AttributeError, IndexError, ValueError, TypeError):
			lab = None
		if lab is not None:
			return lab
	return None


# ------------------------------------------------------------- role fixes
# Controls that have text but no usable role (LIVE Studio draws them as plain
# divs). Returns (role, name) or None; name None means "keep the text".


def _text_before_sibling(node):
	"""The nearest text just before node among its siblings, or ""."""
	p = node.parent
	sibs = p.children if p is not None else []
	i = next((k for k, c in enumerate(sibs) if c is node), 0)
	for c in reversed(sibs[:i]):
		if is_text(c):
			return c.name.strip()
		if c.tag in ("button", "input", "textarea"):
			break
	return ""


def _box_label(node):
	"""Names for LIVE Studio text boxes that have no label of their own."""
	if node.parent is not None and has_prefix(node.parent, "title-input"):
		return "LIVE title"
	if anc_with_id(node, "about-me-container") is not None:
		return "About me"
	return None


def role_fix(node):
	t = node.tag
	if t not in ("div", "li", "button", "input", "textarea"):
		return None
	if t in ("input", "textarea"):
		if node.name:
			return None
		known = _box_label(node)
		if known:
			return (None, known)
		row = _hotkey_row(node)
		if row is not None:
			what = _hotkey_name(row)
			return (None, (what + " hotkey") if what else "Hotkey")
		return (None, field_label(node))
	if t == "button" and node.xmlRoles == "switch":
		return ("switch", field_label(node))
	if t == "li" and has_prefix(node, "list-item") and anc_with_prefix(node, "overlay-body"):
		return ("button", None)
	if t != "div":
		return None
	if not node.classes and node.parent is not None and _is_slider(node.parent) and is_focusable(node):
		if anc_with_id(node, "audio-mixer-pro") is not None:
			what = _mixer_source(node.parent)
			return ("slider", (what + " volume") if what else "Volume")
		return ("slider", field_label(node.parent))
	if has_prefix(node, "pro-title-part"):
		return ("button", None)
	if has_prefix(node, "tip-btn"):
		return ("button", None)
	if has_class(node, "tt-live-modalV4") and node.xmlRoles == "dialog":
		# The title is the first text in the dialog's header.
		head = next((d for d in descendants(node, 30) if has_class(d, "tt-live-contentHeaderV4__main")), None)
		title = next((d.name.strip() for d in descendants(head, 20) if is_text(d)), None) if head is not None else None
		return ("dialog", title or None)
	if has_prefix(node, "tool-item") or has_plugin(node, "_tool-item_"):
		return ("button", None)
	if has_prefix(node, "modeTitle"):
		return ("button", None)
	if has_prefix(node, "title") and anc_with_id(node, "SourceSlot") and any(is_text(c) for c in node.children):
		return ("button", "Scene: " + text_of(node))
	if has_prefix(node, "source-item"):
		return ("list item", None)
	if has_prefix(node, "scene-item"):
		return ("list item", None)
	if has_prefix(node, "overlay-back"):
		return ("button", None)
	if has_class(node, "tt-live-dropdown-option") or has_class(node, "tt-live-dropdown-v4-option"):
		return ("menu item", None)
	if has_prefix(node, "item") and anc_with_prefix(node, "menu-container"):
		return ("menu item", None)
	if has_prefix(node, "dropdown-item") and anc_with_prefix(node, "source-context-menu"):
		return ("menu item", None)
	if has_prefix(node, "topic-display"):
		return ("button", "Topic: " + (text_of(node) or "none"))
	if has_prefix(node, "title-item") and anc_with_id(node, "liveDataSlot"):
		return ("tab", text_of(node) or _icon_tab_name(node))
	if has_plugin(node, "_stat-item_"):
		return ("button", None)
	if has_plugin(node, "_container_") and anc_with_id(node, "pollnvote-select-modal"):
		return ("menu item", None)
	if has_prefix(node, "menuItem") and anc_with_id(node, "setting-panel"):
		return ("tab", None)
	if has_prefix(node, "collapseHeader"):
		return ("button", None)
	if has_prefix(node, "rating-item"):
		return ("radio button", None)
	if has_prefix(node, "choice-item"):
		return ("check box", None)
	if has_prefix(node, "platform") and anc_with_id(node, "live-share-modal"):
		return ("button", None)
	return None


_ON = re.compile(r"(?:^| )(?:active|selected|checked)-" + HASH + r"(?= |$)")


def is_on(class_str):
	"""LIVE Studio marks the chosen cover, tab or choice with a class such as
	active-FRDCP2. For items the add-on gives a radio, check box or tab role."""
	return bool(_ON.search(class_str or ""))


def _icon_tab_name(node):
	"""LIVE data tabs drawn as an icon only. The tab at index i shows body item i."""
	sibs = [c for c in (node.parent.children if node.parent else []) if has_prefix(c, "title-item")]
	i = next((k for k, c in enumerate(sibs) if c is node), 0)
	known = (("live-rank", "Top viewers"), ("guardian-rank", "Guardian"), ("contributor", "Contributors"),
		("creator-camp", "Creator Camp"))
	head = next((a for a in ancestors(node, 4) if has_prefix(a, "header")), None)
	body = None
	if head is not None and head.parent is not None:
		sib = head.parent.children
		k = next((j for j, c in enumerate(sib) if c is head), None)
		if k is not None and k + 1 < len(sib) and has_prefix(sib[k + 1], "body"):
			body = sib[k + 1]
	if body is not None:
		items = [c for c in body.children if has_prefix(c, "body-item")]
		if i < len(items):
			for d in descendants(items[i], 4):
				for key, name in known:
					if any(c.startswith(key) for c in d.classes):
						return name
	return ["Top viewers", "Guardian", "Contributors", "Creator Camp"][i] if i < 4 else "Tab"


def _hotkey_row(node):
	for a in ancestors(node, 6):
		if a.id.startswith("hot-key-"):
			return a
	return None


def _hotkey_name(row):
	for d in descendants(row, 12):
		if is_text(d):
			return d.name.strip()
	return ""


# --------------------------------------------------------------- form fields
# Switches, lists (combo boxes) and text boxes in Settings have no name: their
# label is a text drawn just before them, level with them on screen. Walk back
# from the field in document order, stopping at the previous field, and take
# the first text that sits level with it (or ends just above it).


class _Stop(Exception):
	pass


_FIELD_ROLES = ("switch", "combobox", "slider", "spinbutton", "checkbox", "radio", "textbox")
_FIELD_CLASSES = ("rc-select", "tt-live-switch", "tt-live-slider", "tt-live-select", "tt-live-checkbox",
	"tt-live-radio", "tt-live-input", "tt-live-progressbar")


def _is_field(node):
	if node.xmlRoles in _FIELD_ROLES or node.tag in ("input", "textarea", "select"):
		return True
	return any(c.lower().startswith(_FIELD_CLASSES) for c in node.classes)


def _rev(node, out, budget):
	if _is_field(node):
		raise _Stop
	for c in reversed(node.children):
		_rev(c, out, budget)
	out.append(node)
	if len(out) >= budget:
		raise _Stop


def _texts_before(node, budget=80, levels=8):
	out = []
	n = node
	try:
		for _ in range(levels):
			p = n.parent
			if p is None or p.tag == "#document":
				break
			sibs = p.children
			i = next((k for k, c in enumerate(sibs) if c is n), None)
			if i is None:
				break
			for c in reversed(sibs[:i]):
				_rev(c, out, budget)
			if has_class(p, "tt-live-ScrollableV4-wrapper") or role_is(p, "dialog", "document"):
				break
			n = p
	except _Stop:
		pass
	out.reverse()
	return [d for d in out if is_text(d)]


def _loc(node):
	try:
		loc = node.location
	except Exception:
		return None
	if not loc or len(loc) < 4 or loc[3] <= 0:
		return None
	return loc


def field_label(node):
	"""The visible label of a switch, list or text box, or None."""
	texts = _texts_before(node)
	if not texts:
		return None
	loc = _loc(node)
	if loc is not None:
		top, bottom = loc[1], loc[1] + loc[3]
		slack = loc[3] / 2.0
		for t in texts:
			tl = _loc(t)
			if tl is not None and tl[1] < bottom and tl[1] + tl[3] > top - slack:
				return t.name.strip()
	short = [t for t in texts if len(t.name) <= 60]
	return (short[-1] if short else texts[-1]).name.strip()


# Controls that have a name, but a useless one: a list's "Select" placeholder,
# a number box named by its own number, a "0/30" letter count, or the LIVE
# numbers button named only by digits.
_RENAME_HINTS = (
	"rc-select-creatable-input", "tt-live-inputNumberV4-inputBox-input", "live-data-inner-",
	"live-info-upgrade-text-view-",
)
_COUNT = re.compile(r"\d+\s*/\s*\d+\Z")
_BADGE = re.compile(r"\d+\+?\Z")


def may_rename(tag, class_str, name):
	if any(h in class_str for h in _RENAME_HINTS):
		return True
	name = (name or "").strip()
	if tag == "div" and "tt-live-tooltipV2" in class_str.split():
		return bool(_BADGE.match(name))  # Notification center, named only by its unread count
	if tag == "button":
		return name.lower() == "edit"
	return tag in ("input", "textarea") and bool(_COUNT.match(name))


def rename(node):
	"""A better name for a control with a useless one, or None."""
	if has_prefix(node, "live-data-inner"):
		return live_numbers(node)
	if node.tag == "div" and has_class(node, "tt-live-tooltipV2"):
		if _notice(node) is None:
			return None
		count = (node.name or "").strip()
		return "Notification center, " + count + " unread" if count else "Notification center"
	if node.tag == "button" and has_prefix(node, "live-info-upgrade-text-view"):
		# The title bar button that shows the LIVE title and opens LIVE settings.
		return "LIVE title and settings: " + node.name if node.name else "LIVE title and settings"
	if node.tag == "button" and (node.name or "").strip().lower() == "edit":
		what = _text_before_sibling(node)
		return "Edit " + what[:1].lower() + what[1:] if what else None
	if node.tag == "textarea":
		return _box_label(node) or field_label(node)
	if node.tag != "input":
		return None
	if has_class(node, "tt-live-inputNumberV4-inputBox-input"):
		box = next((a for a in ancestors(node, 3) if has_class(a, "tt-live-inputNumberV4-inputBox-label")), node.parent)
		sibs = box.parent.children if box is not None and box.parent is not None else []
		i = next((k for k, c in enumerate(sibs) if c is box), None)
		if i:
			for c in reversed(sibs[:i]):
				if any("slider" in k.lower() for k in c.classes):
					return field_label(c)
		return field_label(box) if box is not None else None
	return field_label(node)


def _is_slider(node):
	return any("sliderv4" in c.lower() for c in node.classes)


def slider_value(handle):
	"""The number shown after a slider, such as "100 %", or None."""
	bar = handle.parent
	if bar is None or bar.parent is None:
		return None
	sibs = bar.parent.children
	i = next((k for k, c in enumerate(sibs) if c is bar), None)
	if i is None:
		return None
	bits = []
	hl = _loc(handle)
	for c in sibs[i + 1:i + 4]:
		cl = _loc(c)
		if hl is not None and cl is not None and not (cl[1] < hl[1] + hl[3] and cl[1] + cl[3] > hl[1]):
			break  # the next row, not this slider's number
		t = c.name.strip() if is_text(c) else text_of(c, 6)
		if not t:
			break
		bits.append(t)
	return " ".join(bits) or None


def value_for(node):
	"""What a LIVE Studio list (combo box) shows as chosen, or None."""
	if node.tag == "div" and not node.classes and node.parent is not None and _is_slider(node.parent) \
			and is_focusable(node):
		return slider_value(node)
	if node.tag != "input" or node.xmlRoles != "combobox":
		return None
	box = node.parent
	if box is None:
		return None
	for c in box.children:
		if any(k in ("rc-select-selection-item", "rc-select-selection-placeholder") for k in c.classes):
			return text_of(c) or c.name or None
	sel = next((a for a in ancestors(node, 3) if has_class(a, "rc-select-selector")), None)
	if sel is None or sel is box:
		return None
	items = [d for d in descendants(sel, 60) if has_class(d, "rc-select-selection-item")]
	bits = [text_of(d) or d.name for d in items] if items else [d.name for d in sel.children if is_text(d)]
	bits = [b.strip() for b in bits if b and b.strip()]
	return ", ".join(bits) or None


def live_numbers(node, values=True):
	"""A spoken name for the compact LIVE numbers button, which shows only digits.
	values=False: the labels alone, in the order shown, for browse mode, which
	reads the digits after the name anyway."""
	if node.tag != "button" or not has_prefix(node, "live-data-inner"):
		return None
	vals = [c.name.strip() for c in node.children if is_text(c)]
	if not vals:
		return None
	names = ["Diamonds", "Viewers", "New followers", "Likes", "Gifters"]
	if len(vals) == 6 or any(v[:1] in "$\u00a3\u20ac" for v in vals):
		names.insert(1, "Estimated earnings this LIVE")
	if not values:
		return "LIVE numbers: " + ", ".join(names[:len(vals)])
	parts = [f"{n} {v}" for n, v in zip(names, vals)]
	return "LIVE numbers: " + ", ".join(parts)


# Fast first test, from the attributes of one object alone: could this object
# need a name or a role from this module? Everything else is left alone.


_HINT_PREFIXES = (
	"effect-icon-wrapper", "delete-btn", "cover-radio-item", "tool-item", "modeTitle", "title", "source-item",
	"scene-item", "overlay-back", "item", "dropdown-item", "topic-display", "menuItem", "collapseHeader",
	"rating-item", "choice-item", "platform", "list-item", "pro-icon-button2", "header-icon-btn",
	"pro-title-part", "title-item", "tip-btn",
)
_HINT_RE = re.compile(r"(?:^| )(?:" + "|".join(re.escape(p) for p in _HINT_PREFIXES) + r")-" + HASH + r"(?= |$)")
_HINT_CLASSES = (
	"tt-live-tooltipV2", "tt-live-SegmentedItemV4", "tt-live-dropdown-option", "tt-live-dropdown-v4-option",
	"tt-live-modalV4",
	"tt-live-comment-input-emoji-button",
	"tt-live-editor-textarea",
)
_HINT_PLUGIN = ("_stat-item_", "_container_", "_tool-item_")


def might_need(tag, class_str):
	if tag in ("button", "input", "textarea"):
		return True
	if tag in ("div", "li") and class_str:
		if _HINT_RE.search(class_str):
			return True
		cs = class_str.split()
		return any(c in _HINT_CLASSES for c in cs) or any(c.startswith(_HINT_PLUGIN) for c in cs)
	return False


# Known dangerous controls that already have a name. For development checks
# only: the add-on's keys do not consult it. They never go LIVE or open the
# End menu on one press (two are needed), and LIVE Studio still asks before
# ending.
DANGER_WORDS = re.compile(
	r"go\s*live|end\s*live|end now|end streaming|pause|resume|share|co-?host|multi-?guest|guest|"
	r"send|post\b|publish|buy|purchase|recharge|coins?\b|pay\b|delete|remove|sign\s*out|log\s*out|"
	r"switch accounts|confirm|start|invite|accept|decline|apply|submit|report|block|mute account|"
	r"pin comment|say hi|wave|agree",
	re.I,
)

# Proven safe although the words look dangerous. The start page's "Go LIVE"
# only opens the studio (plugins/launch/Launch.js: goToMain, no stream starts).
SAFE_DESPITE_WORDS = ("_go-live-button_",)


def is_dangerous(node, label=None, text=""):
	if label is None:
		label = label_for(node)
	if label is not None and label.risk == DANGER:
		return True
	words = " ".join([node.name or "", text, label.name if label else "", " ".join(node.classes), node.id or ""])
	if any(has_plugin(node, p) for p in SAFE_DESPITE_WORDS):
		return False
	return bool(DANGER_WORDS.search(words)) or has_prefix(node, "live-btn")
