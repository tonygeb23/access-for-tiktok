# Access for TikTok LIVE Studio: fast reads of LIVE Studio's accessibility tree.
#
# Making a full NVDA object for every item is slow, and NVDA cannot speak while
# it works. These nodes talk to Chromium's IAccessible2 interface directly and
# only read what the rules need: tag, class, id, role, name, parent, children.
# Same shape as livenode.LiveNode, so rules.py works on either.

import threading
import time

import IAccessibleHandler
from comInterfaces import IAccessible2Lib as IA2

_ROLES = IAccessibleHandler.IAccessibleRolesToNVDARoles
_STATES = IAccessibleHandler.IAccessibleStatesToNVDAStates

# Element -> (parent's id, parent, when). Asking LIVE Studio for a parent is the
# slowest read there is (about 8 ms, against 1 ms for anything else), and an
# element keeps its parent, so parents are remembered across reads. Everything
# else (classes, names, children) is still read afresh each time.
# Each thread keeps its own memory: a COM pointer belongs to the thread that
# got it, and the add-on watches LIVE Studio from a thread of its own.
_local = threading.local()
_PARENT_SECONDS = 120.0
_PARENTS_MAX = 6000


def _parents():
	p = getattr(_local, "parents", None)
	if p is None:
		p = _local.parents = {}
	return p


def _remember_parent(uid, pnode):
	if uid is None or pnode is None or pnode._uid is None:
		return
	p = _parents()
	if len(p) >= _PARENTS_MAX:
		p.clear()
	p[uid] = (pnode._uid, pnode.pacc, time.monotonic())


def forget_parents():
	"""Forget this thread's parents (LIVE Studio restarted: its ids start again)."""
	_parents().clear()


class RawNode:
	def __init__(self, pacc, factory, uid=None):
		self.pacc = pacc
		self._uid = uid
		self._f = factory
		self._a = None
		self._parent = factory
		self._children = None
		self._name = None
		self._role = None
		self.child_error = None

	def _attrs(self):
		if self._a is None:
			try:
				a = IAccessibleHandler.splitIA2Attribs(self.pacc.attributes or "")
				self._a = {k: a[k] for k in ("tag", "class", "id", "xml-roles", "haspopup") if a.get(k)}
			except Exception:
				self._a = {}
		return self._a

	@property
	def tag(self):
		return self._attrs().get("tag", "")

	@property
	def classes(self):
		return self._attrs().get("class", "").split()

	@property
	def id(self):
		return self._attrs().get("id", "")

	@property
	def xmlRoles(self):
		return self._attrs().get("xml-roles", "")

	@property
	def attrs(self):
		"""tag, class, id, xml-roles and haspopup, read once."""
		return self._attrs()

	@property
	def alive(self):
		return bool(self._attrs())

	def still_alive(self):
		"""Read again now: Chromium empties a removed element's attributes."""
		try:
			if not (self.pacc.attributes or ""):
				return False
			return self.pacc.accLocation(0) is not None
		except Exception:
			return False

	def fresh(self):
		"""The same element with nothing cached, for values that change."""
		return Factory().node(self.pacc, self._uid)

	@property
	def focusable(self):
		try:
			return bool(self.pacc.accState(0) & 0x100000)  # STATE_SYSTEM_FOCUSABLE
		except Exception:
			return False

	@property
	def unavailable(self):
		try:
			return bool(self.pacc.accState(0) & 0x1)  # STATE_SYSTEM_UNAVAILABLE
		except Exception:
			return False

	@property
	def role(self):
		if self._role is None:
			self._role = self._read_role()
		return self._role

	def _read_role(self):
		try:
			r = self.pacc.role()
		except Exception:
			try:
				r = self.pacc.accRole(0)
			except Exception:
				return "?"
		nv = _ROLES.get(r)
		# The role's fixed English key (STATICTEXT -> "statictext"), never the
		# translated display name, so the rules work in every NVDA language.
		return nv.name.lower() if nv is not None else str(r)

	@property
	def name(self):
		if self._name is None:
			try:
				self._name = self.pacc.accName(0) or ""
			except Exception:
				self._name = ""
		return self._name

	@property
	def value(self):
		try:
			return self.pacc.accValue(0) or ""
		except Exception:
			return ""

	@property
	def states(self):
		out = []
		try:
			bits = self.pacc.accState(0)
		except Exception:
			return out
		for bit, st in _STATES.items():
			if bits & bit:
				out.append(st.displayString)
		return sorted(out)

	@property
	def location(self):
		try:
			loc = self.pacc.accLocation(0)
			return tuple(int(x) for x in loc)
		except Exception:
			return None

	@property
	def uid(self):
		if self._uid is None:
			try:
				self._uid = self.pacc.uniqueID
			except Exception:
				return None
		return self._uid

	@property
	def parent(self):
		if self._parent is self._f:
			known = _parents().get(self._uid) if self._uid is not None else None
			if known is not None and time.monotonic() - known[2] < _PARENT_SECONDS:
				self._parent = self._f.node(known[1], known[0])
			else:
				p = None
				if self.tag != "#document":
					try:
						d = self.pacc.accParent
						if d is not None:
							p = IAccessibleHandler.normalizeIAccessible(d)
					except Exception:
						p = None
				self._parent = self._f.node(p) if p is not None else None
				_remember_parent(self._uid, self._parent)
			p = self._parent
			if p is not None and p._children is not None and self not in p._children:
				# The parent's child list was read before this element was made (the
				# Campaigns header is redrawn every few seconds): read it again.
				p._children = None
		return self._parent

	@property
	def children(self):
		if self._children is None:
			kids = []
			# Text has no tag and, in Chromium, no children: skip the read (1 ms or more each).
			# A read can fail while Chromium redraws (the level meters): try once
			# more, at once. No waiting: this runs on NVDA's own thread too.
			for attempt in range(2 if self.tag else 0):
				try:
					n = self.pacc.accChildCount
					kids = IAccessibleHandler.accessibleChildren(self.pacc, 0, n) if n else []
					self.child_error = None
					break
				except Exception as e:
					self.child_error = e
			nodes = []
			for k in kids:
				pacc, child_id = k if isinstance(k, tuple) else (k, 0)
				if child_id != 0 or pacc is None:
					continue  # simple MSAA children: Chromium does not use them
				nodes.append(self._f.node(pacc))
			self._children = nodes
			for c in nodes:
				if c._parent is c._f:
					c._parent = self
				_remember_parent(c._uid, self)
		return self._children

	# actions -------------------------------------------------------------

	def press(self):
		self.pacc.accDoDefaultAction(0)

	def scroll_into_view(self):
		self.pacc.scrollTo(IA2.IA2_SCROLL_TYPE_ANYWHERE)

	def nvda_object(self):
		from NVDAObjects.IAccessible import IAccessible
		return IAccessible(IAccessibleObject=self.pacc, IAccessibleChildID=0)


class Factory:
	def __init__(self):
		self._by_key = {}

	def node(self, pacc, uid=None):
		"""uid: the element's IAccessible2 unique ID when already known (pacc is
		then already an IAccessible2 pointer), which saves a read."""
		if uid is None:
			try:
				pacc = IAccessibleHandler.normalizeIAccessible(pacc)
			except Exception:
				pass
			try:
				uid = pacc.uniqueID
			except Exception:
				uid = None
		key = uid if uid is not None else ("p", id(pacc))
		n = self._by_key.get(key)
		if n is None:
			n = self._by_key[key] = RawNode(pacc, self, uid)
		return n

	def __len__(self):
		return len(self._by_key)

	def from_object(self, obj):
		return self.node(obj.IAccessibleObject)
