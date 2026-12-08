# Access for TikTok LIVE Studio: a view of NVDA objects that rules.py can read.
#
# Chromium sometimes fails a child read while the page redraws (the level
# meters in the audio group redraw all the time). Reading all children in one
# call, with a retry, keeps those items instead of quietly dropping them.

import controlTypes


def kids(obj, tries=2):
	"""All children of obj, or (partial list, last error)."""
	err = None
	for attempt in range(tries):
		try:
			return list(obj.children or ()), None
		except Exception as e:  # COM errors while Chromium redraws: try again at once
			err = e
	out = []
	try:
		c = obj.firstChild
		while c is not None:
			out.append(c)
			c = c.next
	except Exception as e:
		err = e
	return out, err


def attrs_of(obj):
	try:
		a = obj.IA2Attributes
	except Exception:
		return {}
	return {k: a[k] for k in ("tag", "class", "id", "xml-roles", "haspopup") if k in a and a[k]}


class LiveNode:
	"""One NVDA object, read lazily. Made only through a Factory, so the same
	object always gives the same LiveNode and rules can compare with 'is'."""

	def __init__(self, obj, factory):
		self.obj = obj
		self._f = factory
		self._a = None
		self._parent = factory
		self._children = None
		self.child_error = None

	def _attrs(self):
		if self._a is None:
			self._a = attrs_of(self.obj)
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
	def role(self):
		# The raw role, not obj.role: the add-on's own overlay changes obj.role,
		# and reading it here would ask the rules again (a loop).
		o = self.obj
		try:
			import IAccessibleHandler
			r = IAccessibleHandler.IAccessibleRolesToNVDARoles.get(o.IAccessibleRole)
			if r is not None:
				return r.name.lower()
		except Exception:
			pass
		try:
			return o.role.name.lower()
		except Exception:
			return "?"

	@property
	def name(self):
		o = self.obj
		try:
			return o.IAccessibleObject.accName(o.IAccessibleChildID) or ""
		except Exception:
			pass
		try:
			return o.name or ""
		except Exception:
			return ""

	@property
	def location(self):
		try:
			return tuple(self.obj.location) if self.obj.location else None
		except Exception:
			return None

	@property
	def parent(self):
		if self._parent is self._f:
			p = None
			try:
				if self.obj.role != controlTypes.Role.DOCUMENT:
					p = self.obj.parent
			except Exception:
				p = None
			self._parent = self._f.node(p) if p is not None else None
		return self._parent

	@property
	def children(self):
		if self._children is None:
			objs, self.child_error = kids(self.obj)
			self._children = [self._f.node(c) for c in objs]
			for c in self._children:
				if c._parent is c._f:  # parent not read yet: it is this node
					c._parent = self
		return self._children


class Factory:
	def __init__(self):
		self._by_key = {}

	def node(self, obj):
		try:
			key = obj.IA2UniqueID
		except Exception:
			key = None
		if key is None:
			try:
				key = (obj.windowHandle, obj.IAccessibleChildID, id(obj.IAccessibleObject))
			except Exception:
				key = id(obj)
		n = self._by_key.get(key)
		if n is None:
			n = self._by_key[key] = LiveNode(obj, self)
		return n
