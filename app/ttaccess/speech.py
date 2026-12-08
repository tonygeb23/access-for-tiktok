"""Speaking through the running screen reader, and only through it.

Copied from Bearings' speech.py (itself shaped after TG Imprint's). The
only changes: the kill switch is TTA_NO_SPEECH, and these notes. As in
Bearings there is NO SAPI fallback: accessible_output2's Auto output falls
through to SAPI 5 when no screen reader is running, and this program is for
people running one. With nobody to speak through, nothing is spoken and the
status bar still carries every message.

Which screen readers:

- NVDA, through its controller client. Speech and braille.
- JAWS, through its COM API. Speech and braille.
- Narrator is not reported. accessible_output2 has no Narrator output.

Tests never let this module reach a real screen reader: they set
`enabled = False` (nothing is spoken, ever) and hand in a fake through
`set_backend`.
"""
from __future__ import annotations

import os

#: The kill switch. False means speak, braille and silence do nothing at all.
#: TTA_NO_SPEECH=1 sets it from outside, for tests that start the whole
#: program as a separate process.
enabled = os.environ.get("TTA_NO_SPEECH") != "1"
#: Everything asked to be spoken, newest last. Read by tests.
spoken_log = []


class _RealBackend:
    """The screen readers that are really on this machine."""

    def __init__(self):
        self._nvda = None
        self._jaws = None
        self._nvda_failed = False
        self._jaws_failed = False

    def _get_nvda(self):
        if self._nvda is None and not self._nvda_failed:
            try:
                from accessible_output2.outputs.nvda import NVDA
                self._nvda = NVDA()
            except Exception:
                self._nvda_failed = True
        return self._nvda

    def _get_jaws(self):
        if self._jaws is None and not self._jaws_failed:
            try:
                from accessible_output2.outputs.jaws import Jaws
                self._jaws = Jaws()
            except Exception:
                self._jaws_failed = True
        return self._jaws

    def detect(self):
        """'NVDA', 'JAWS' or ''. Asks without saying anything."""
        nvda = self._get_nvda()
        if nvda is not None:
            try:
                if nvda.lib.nvdaController_testIfRunning() == 0:
                    return "NVDA"
            except Exception:
                pass
        try:
            import win32gui
            if win32gui.FindWindow("JFWUI2", "JAWS"):
                return "JAWS"
        except Exception:
            pass
        return ""

    def output_for(self, name):
        if name == "NVDA":
            return self._get_nvda()
        if name == "JAWS":
            return self._get_jaws()
        return None

    def speak(self, name, text, interrupt):
        out = self.output_for(name)
        if out is None:
            return False
        try:
            if name == "JAWS":
                out.speak(text, interrupt=interrupt)
            else:
                if interrupt:
                    out.silence()
                out.speak(text)
        except Exception:
            return False
        try:
            out.braille(text)
        except Exception:
            pass
        return True

    def silence(self, name):
        out = self.output_for(name)
        if out is None:
            return False
        try:
            if name == "JAWS":
                # JAWS's API has no cancel call; an empty interrupting
                # string stops what it is saying.
                out.speak("", interrupt=True)
            else:
                out.silence()
            return True
        except Exception:
            return False


_backend = None


def set_backend(backend):
    """Tests hand in a fake with detect(), speak(name, text, interrupt),
    braille(name, text) and silence(name). None restores the real one."""
    global _backend
    _backend = backend


def _get_backend():
    global _backend
    if _backend is None:
        _backend = _RealBackend()
    return _backend


def detect():
    """The screen reader running now: 'NVDA', 'JAWS' or ''."""
    try:
        return _get_backend().detect() or ""
    except Exception:
        return ""


class Speaker:
    """What the window talks to. Remembers which screen reader it found."""

    def __init__(self):
        self.reader = ""

    def refresh(self):
        """Look again. Returns True when the answer changed."""
        found = detect()
        changed = found != self.reader
        self.reader = found
        return changed

    @property
    def available(self):
        return bool(self.reader)

    def say(self, text, interrupt=True):
        text = (text or "").strip()
        if not text:
            return False
        spoken_log.append((text, bool(interrupt)))
        if not enabled or not self.reader:
            return False
        try:
            return bool(_get_backend().speak(self.reader, text, bool(interrupt)))
        except Exception:
            return False

    def silence(self):
        if not enabled or not self.reader:
            return False
        try:
            return bool(_get_backend().silence(self.reader))
        except Exception:
            return False


def library_status():
    """For the selftest: import the library and build the two outputs'
    classes, without speaking. Returns (ok, sentence)."""
    try:
        import accessible_output2  # noqa: F401
        from accessible_output2.outputs import nvda as _n, jaws as _j  # noqa: F401
        nvda = _n.NVDA()
        has_dll = nvda.lib is not None
        return True, ("accessible_output2 imports; NVDA controller %s"
                      % ("loaded" if has_dll else "MISSING"))
    except Exception as exc:
        return False, "accessible_output2 is unusable: %r" % exc
