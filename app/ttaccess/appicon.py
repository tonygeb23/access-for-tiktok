"""The Access for TikTok mark: a play button that speaks, on the TG Studios ink.

A cream play triangle with peach sound arcs beside it, on the ink tile with
a one pixel grey rim (the rim keeps the tile's edge on a dark taskbar, as
in Bearings' mark). Deliberately nothing of TikTok's own logo, shapes or
colours: this is a TG Studios program, not TikTok's.

Colours are TG Studios' own (tgstudios.app site.css): ink #16171a,
cream #fdfdfc, peach #ff9e6b. At 16 and 20 pixels one arc; from 24 two.

    python -m ttaccess.appicon      rewrite assets/tiktok-access.ico

The running program only loads the .ico; it never needs Pillow.
"""
import os

INK = (0x16, 0x17, 0x1A)
CREAM = (0xFD, 0xFD, 0xFC)
PEACH = (0xFF, 0x9E, 0x6B)
RIM = (0x5C, 0x5F, 0x66)
SIZES = (16, 20, 24, 32, 40, 48, 64, 128, 256)
ICON_NAME = "tiktok-access.ico"


def icon_path():
    from . import paths
    for candidate in (paths.resource("assets", ICON_NAME),
                      os.path.join(paths.app_folder(), "assets", ICON_NAME)):
        if os.path.exists(candidate):
            return candidate
    return ""


def bundle():
    """A wx.IconBundle with every size in the .ico."""
    import wx
    path = icon_path()
    if path:
        icons = wx.IconBundle(path, wx.BITMAP_TYPE_ICO)
        if icons.GetIconCount():
            return icons
    return wx.IconBundle()


def bitmap(size):
    """The mark at one size as a wx.Bitmap, for the window's header."""
    import wx
    path = icon_path()
    if path:
        icons = wx.IconBundle(path, wx.BITMAP_TYPE_ICO)
        icon = icons.GetIcon(wx.Size(size, size), wx.IconBundle.FALLBACK_NEAREST_LARGER)
        if icon.IsOk():
            bmp = wx.Bitmap()
            bmp.CopyFromIcon(icon)
            if bmp.GetWidth() != size:
                image = bmp.ConvertToImage().Scale(size, size, wx.IMAGE_QUALITY_HIGH)
                bmp = wx.Bitmap(image)
            return bmp
    return wx.Bitmap(size, size)


def draw(size):
    """One square RGBA picture of the mark at exactly size pixels."""
    from PIL import Image, ImageDraw
    scale = 8
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    radius = int(s * (0.22 if size >= 32 else 0.19))
    d.rounded_rectangle((0, 0, s - 1, s - 1), radius=radius, fill=RIM + (255,))
    rim = scale
    d.rounded_rectangle((rim, rim, s - 1 - rim, s - 1 - rim), radius=max(1, radius - rim),
                        fill=INK + (255,))
    small = size < 24
    # The play triangle, a little left of centre so the arcs have room.
    left = s * (0.19 if small else 0.20)
    height = s * (0.50 if small else 0.44)
    top = (s - height) / 2.0
    width = height * 0.87
    d.polygon([(left, top), (left + width, s / 2.0), (left, top + height)],
              fill=CREAM + (255,))
    # Sound arcs, centred on the triangle's tip.
    cx = left + width * 0.55
    cy = s / 2.0
    stroke = max(scale, int(s * (0.075 if small else 0.06)))
    radii = (0.38,) if small else (0.32, 0.46)
    for r in radii:
        rr = s * r
        d.arc((cx - rr, cy - rr, cx + rr, cy + rr), start=-42, end=42,
              fill=PEACH + (255,), width=stroke)
    return img.resize((size, size), Image.LANCZOS)


def write_ico(path):
    """Every size, each drawn for itself, in one .ico."""
    images = [draw(n) for n in SIZES]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    images[-1].save(path, format="ICO", sizes=[(n, n) for n in SIZES],
                    append_images=images[:-1])
    return path


def write_preview(path):
    """A strip of every size on light and dark grounds, to look at."""
    from PIL import Image
    width = sum(SIZES) + 12 * (len(SIZES) + 1)
    strip = Image.new("RGBA", (width, 2 * (256 + 24)), (255, 255, 255, 255))
    dark = Image.new("RGBA", (width, 256 + 24), (0x1C, 0x1C, 0x1C, 255))
    strip.paste(dark, (0, 256 + 24))
    x = 12
    for n in SIZES:
        icon = draw(n)
        strip.paste(icon, (x, 12), icon)
        strip.paste(icon, (x, 256 + 24 + 12), icon)
        x += n + 12
    strip.save(path)
    return path


if __name__ == "__main__":
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    print(write_ico(os.path.join(here, "assets", ICON_NAME)))
