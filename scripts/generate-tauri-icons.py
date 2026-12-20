"""Generate razor-sharp, artifact-free Tauri v2 master icons from logo.svg geometry.

Uses 4x supersampling (4096x4096) with Lanczos downsampling so every circle,
rounded corner, and pill score line renders crisp on Windows, macOS, iOS, and Android.
"""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

BG_HEX = (0, 85, 164, 255)      # #0055A4
FG_HEX = (220, 244, 162, 255)   # #DCF4A2
WHITE = (255, 255, 255, 255)
TRANSPARENT = (0, 0, 0, 0)

# Exact geometry from logo.svg (viewBox 116 x 98)
SVG_W = 116.0
SVG_H = 98.0
TOP_LINE = ((28, 14), (88, 14))
CIRCLES = [
    (26, 40, (20.343, 34.343), (31.657, 45.657)),
    (58, 40, (58, 33.5), (58, 46.5)),
    (90, 40, (84.343, 45.657), (95.657, 34.343)),
    (26, 72, (20.343, 66.343), (31.657, 77.657)),
    (58, 72, (58, 65.5), (58, 78.5)),
    (90, 72, (84.343, 77.657), (95.657, 66.343)),
]


def draw_round_line(draw: ImageDraw.ImageDraw, p1, p2, width, color):
    x1, y1 = p1
    x2, y2 = p2
    r = width / 2.0
    draw.line([p1, p2], fill=color, width=max(1, round(width)))
    draw.ellipse([x1 - r, y1 - r, x1 + r, y1 + r], fill=color)
    draw.ellipse([x2 - r, y2 - r, x2 + r, y2 + r], fill=color)


def draw_glyph(draw: ImageDraw.ImageDraw, cx, cy, scale, fg_color, slot_color):
    """Draw the Mr. Capsules blister glyph centered at (cx, cy)."""
    def tx(x):
        return cx + (x - SVG_W / 2.0) * scale

    def ty(y):
        return cy + (y - SVG_H / 2.0) * scale

    draw_round_line(
        draw,
        (tx(TOP_LINE[0][0]), ty(TOP_LINE[0][1])),
        (tx(TOP_LINE[1][0]), ty(TOP_LINE[1][1])),
        4.0 * scale,
        fg_color,
    )

    r = 12.0 * scale
    for ccx, ccy, s1, s2 in CIRCLES:
        px, py = tx(ccx), ty(ccy)
        draw.ellipse([px - r, py - r, px + r, py + r], fill=fg_color)
        draw_round_line(
            draw,
            (tx(s1[0]), ty(s1[1])),
            (tx(s2[0]), ty(s2[1])),
            3.0 * scale,
            slot_color,
        )


def make_desktop_master(size=1024) -> Image.Image:
    """Rounded-square icon with subtle HIG padding for macOS Dock & Windows Taskbar."""
    hi = size * 4
    img = Image.new("RGBA", (hi, hi), TRANSPARENT)
    draw = ImageDraw.Draw(img)

    # Apple HIG body occupies ~80.5% (824 / 1024), centered nicely on both OSes
    body = hi * 0.84
    margin = (hi - body) / 2.0
    radius = body * 0.225
    draw.rounded_rectangle(
        [margin, margin, margin + body, margin + body],
        radius=radius,
        fill=BG_HEX,
    )

    scale = (body * 0.86) / SVG_W
    draw_glyph(draw, hi / 2.0, hi / 2.0, scale, FG_HEX, BG_HEX)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def make_fullbleed_master(size=1024) -> Image.Image:
    """Full-bleed opaque RGB square (Apple iOS App Store requires no alpha)."""
    hi = size * 4
    img = Image.new("RGBA", (hi, hi), BG_HEX)
    draw = ImageDraw.Draw(img)
    scale = (hi * 0.72) / SVG_W
    draw_glyph(draw, hi / 2.0, hi / 2.0, scale, FG_HEX, BG_HEX)
    return img.resize((size, size), Image.Resampling.LANCZOS).convert("RGB")


def make_android_foreground(size=1024, mono=False) -> Image.Image:
    """Transparent foreground centered inside Android adaptive icon 66% safe zone."""
    hi = size * 4
    img = Image.new("RGBA", (hi, hi), TRANSPARENT)
    draw = ImageDraw.Draw(img)
    # Keep glyph comfortably inside the 66dp inner circle of a 108dp canvas (~56% width)
    scale = (hi * 0.56) / SVG_W
    if mono:
        # Build L-mode mask so slot lines truly punch out transparent holes
        mask = Image.new("L", (hi, hi), 0)
        mdraw = ImageDraw.Draw(mask)
        draw_glyph(mdraw, hi / 2.0, hi / 2.0, scale, 255, 0)
        img = Image.new("RGBA", (hi, hi), WHITE)
        img.putalpha(mask)
    else:
        draw_glyph(draw, hi / 2.0, hi / 2.0, scale, FG_HEX, BG_HEX)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def make_android_background(size=1024) -> Image.Image:
    return Image.new("RGB", (size, size), BG_HEX[:3])


def main():
    desktop = make_desktop_master(1024)
    fullbleed = make_fullbleed_master(1024)
    android_fg = make_android_foreground(1024, mono=False)
    android_mono = make_android_foreground(1024, mono=True)
    android_bg = make_android_background(1024)

    # Master sources for CI `tauri icon` / platform packaging
    desktop.save(OUT / "icon-master-desktop.png")
    fullbleed.save(OUT / "icon-master-ios.png")
    android_fg.save(OUT / "android-foreground.png")
    android_mono.save(OUT / "android-monochrome.png")
    android_bg.save(OUT / "android-background.png")

    # Standard desktop icons committed directly so builds stay deterministic
    desktop.resize((32, 32), Image.Resampling.LANCZOS).save(OUT / "32x32.png")
    desktop.resize((128, 128), Image.Resampling.LANCZOS).save(OUT / "128x128.png")
    desktop.resize((256, 256), Image.Resampling.LANCZOS).save(OUT / "128x128@2x.png")
    desktop.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "icon.png")

    # Multi-resolution Windows ICO (sharp at 16, 24, 32, 48, 64, 128, 256 px)
    ico_sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    desktop.save(OUT / "icon.ico", format="ICO", sizes=ico_sizes)

    # Also refresh crisp 512/192/180 tray icon PNG
    desktop.resize((64, 64), Image.Resampling.LANCZOS).save(OUT / "tray-icon.png")

    print("Generated Tauri v2 icons in", OUT)


if __name__ == "__main__":
    main()
