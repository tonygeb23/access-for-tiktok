"""The version written inside a Windows program file, read with version.dll.

Only reads. Returns None for anything it cannot read, never raises.
"""
import ctypes
from ctypes import wintypes


class _FixedFileInfo(ctypes.Structure):
    _fields_ = [("dwSignature", wintypes.DWORD), ("dwStrucVersion", wintypes.DWORD),
                ("dwFileVersionMS", wintypes.DWORD), ("dwFileVersionLS", wintypes.DWORD),
                ("dwProductVersionMS", wintypes.DWORD), ("dwProductVersionLS", wintypes.DWORD),
                ("dwFileFlagsMask", wintypes.DWORD), ("dwFileFlags", wintypes.DWORD),
                ("dwFileOS", wintypes.DWORD), ("dwFileType", wintypes.DWORD),
                ("dwFileSubtype", wintypes.DWORD), ("dwFileDateMS", wintypes.DWORD),
                ("dwFileDateLS", wintypes.DWORD)]


def _block(path):
    try:
        version = ctypes.windll.version
    except Exception:
        return None
    version.GetFileVersionInfoSizeW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(wintypes.DWORD)]
    version.GetFileVersionInfoSizeW.restype = wintypes.DWORD
    version.GetFileVersionInfoW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                            ctypes.c_void_p]
    version.GetFileVersionInfoW.restype = wintypes.BOOL
    size = version.GetFileVersionInfoSizeW(path, None)
    if not size:
        return None
    buf = ctypes.create_string_buffer(size)
    if not version.GetFileVersionInfoW(path, 0, size, buf):
        return None
    return buf


def _query(buf, sub_block):
    version = ctypes.windll.version
    version.VerQueryValueW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR,
                                       ctypes.POINTER(ctypes.c_void_p),
                                       ctypes.POINTER(wintypes.UINT)]
    version.VerQueryValueW.restype = wintypes.BOOL
    pointer = ctypes.c_void_p()
    length = wintypes.UINT()
    if not version.VerQueryValueW(buf, sub_block, ctypes.byref(pointer), ctypes.byref(length)):
        return None, 0
    if not pointer.value or not length.value:
        return None, 0
    return pointer.value, length.value


def file_version(path):
    """"158.0.8127.108", from the fixed version block. None if unreadable."""
    try:
        buf = _block(path)
        if buf is None:
            return None
        pointer, length = _query(buf, "\\")
        if not pointer or length < ctypes.sizeof(_FixedFileInfo):
            return None
        info = _FixedFileInfo.from_address(pointer)
        if info.dwSignature != 0xFEEF04BD:
            return None
        ms, ls = info.dwFileVersionMS, info.dwFileVersionLS
        return "%d.%d.%d.%d" % (ms >> 16, ms & 0xFFFF, ls >> 16, ls & 0xFFFF)
    except Exception:
        return None


def product_version_string(path):
    """The ProductVersion text, which can carry words the numbers cannot
    ("2026.3.1rc1"). None if unreadable."""
    try:
        buf = _block(path)
        if buf is None:
            return None
        pointer, length = _query(buf, "\\VarFileInfo\\Translation")
        pairs = []
        if pointer and length >= 4:
            words = (ctypes.c_uint16 * (length // 2)).from_address(pointer)
            for i in range(0, len(words) - 1, 2):
                pairs.append((words[i], words[i + 1]))
        pairs += [(0x0409, 0x04B0), (0x0409, 0x04E4), (0x0000, 0x04B0)]
        for lang, codepage in pairs:
            pointer, length = _query(
                buf, "\\StringFileInfo\\%04x%04x\\ProductVersion" % (lang, codepage))
            if pointer and length:
                text = ctypes.wstring_at(pointer, length).rstrip("\x00").strip()
                if text:
                    return text
        return None
    except Exception:
        return None
