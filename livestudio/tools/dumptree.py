"""Read an NVDA dump (a saved text file of what NVDA sees in LIVE Studio) back
into a tree, so the add-on's rules can be tested without NVDA or LIVE Studio.

python dumptree.py <dump.txt>          print every unnamed control and its label
"""
import ast
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "nvda-addon", "globalPlugins", "tiktokAccessLiveStudio"))
import rules  # noqa: E402

ATTR_KEYS = ("tag", "class", "id", "xml-roles", "haspopup", "keyshortcuts")
LINE = re.compile(r"^(?P<ind> *)(?:\[(?P<path>[\d.]+)\] )?(?P<role>[^|]+?) \| (?P<name>'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\")(?P<rest>.*)$")


class Node:
	def __init__(self, role, name, attrs, states, loc, path, depth):
		self.role = role
		self.name = name
		self.tag = attrs.get("tag", "")
		self.classes = attrs.get("class", "").split()
		self.id = attrs.get("id", "")
		self.xmlRoles = attrs.get("xml-roles", "")
		self.states = states
		self.location = loc
		self.path = path
		self.depth = depth
		self.parent = None
		self.children = []

	def __repr__(self):
		return f"<{self.role} {self.name!r} {self.tag} {' '.join(self.classes)}>"


def _attrs(s):
	m = re.search(r"\{(.*)\}", s)
	if not m:
		return {}
	body = m.group(1)
	keys = list(re.finditer(r"(?:^| )(" + "|".join(re.escape(k) for k in ATTR_KEYS) + r")=", body))
	out = {}
	for i, k in enumerate(keys):
		end = keys[i + 1].start() if i + 1 < len(keys) else len(body)
		out[k.group(1)] = body[k.end():end].strip()
	return out


def parse(path):
	roots = []
	stack = []
	with open(path, encoding="utf-8") as f:
		for raw in f:
			raw = raw.rstrip("\n")
			m = LINE.match(raw)
			if not m:
				continue
			depth = len(m.group("ind")) // 2
			try:
				name = ast.literal_eval(m.group("name"))
			except Exception:
				name = m.group("name")[1:-1]
			rest = m.group("rest")
			st = re.search(r" \[([^\]]*)\]", rest.split("{")[0])
			states = st.group(1).split(",") if st else []
			loc = re.search(r"@\((-?\d+), (-?\d+), (-?\d+), (-?\d+)\)", rest)
			loc = tuple(int(x) for x in loc.groups()) if loc else None
			n = Node(m.group("role").strip(), name, _attrs(rest), states, loc, m.group("path"), depth)
			while stack and stack[-1].depth >= depth:
				stack.pop()
			if stack:
				n.parent = stack[-1]
				stack[-1].children.append(n)
			else:
				roots.append(n)
			stack.append(n)
	return roots


def walk(n):
	yield n
	for c in n.children:
		yield from walk(c)


def main():
	roots = parse(sys.argv[1])
	fields_only = "--fields" in sys.argv
	named = unnamed = 0
	for r in roots:
		for n in walk(r):
			lab = None if n.name else rules.label_for(n)
			fix = None if lab is not None else rules.role_fix(n)
			nums = rules.live_numbers(n)
			if nums:
				print(f"{n.path or ''} NUMBERS {nums}")
			if n.tag == "input" or n.xmlRoles == "switch":
				val = rules.value_for(n)
				name = n.name or (fix[1] if fix else None)
				print(f"{n.path or ''} FIELD {n.xmlRoles or n.tag}: {name!r}" + (f" value {val!r}" if val else ""))
				if name:
					named += 1
				else:
					unnamed += 1
				continue
			if fields_only:
				continue
			if lab is not None:
				named += 1
				print(f"{n.path or ''} {n.role} {n.name!r} {' '.join(n.classes)} -> {lab.name} [{lab.risk}]")
			elif fix is not None and fix[1]:
				print(f"{n.path or ''} {fix[0]} -> {fix[1]!r}")
			elif n.tag == "button" and not n.name and not rules.text_of(n):
				unnamed += 1
				print(f"{n.path or ''} UNNAMED {n.role} {' '.join(n.classes)} parent={n.parent and ' '.join(n.parent.classes)}")
	print()
	print(f"named {named}, still unnamed {unnamed}")


if __name__ == "__main__":
	main()
