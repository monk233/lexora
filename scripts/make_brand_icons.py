"""Taste-era Lexora brand icons (vermilion tile + white wiring glyph).

Matches the in-app BrandMark SVG: viewBox 32, rounded tile radius 9, white
corner brackets and centre diamond. Run with Pillow available:
    python scripts/make_brand_icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
SIZE = 1024
SCALE = SIZE / 32.0

img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(img)
draw.rounded_rectangle(
    (0, 0, SIZE - 1, SIZE - 1), radius=int(9 * SCALE), fill=(216, 30, 30, 255)
)

stroke = int(round(2.2 * SCALE))
white = (255, 250, 245, 255)

def point(x: float, y: float) -> tuple[int, int]:
    return (int(round(x * SCALE)), int(round(y * SCALE)))

def polyline(points: list[tuple[float, float]], closed: bool = False) -> None:
    pts = [point(x, y) for x, y in points]
    if closed:
        pts.append(pts[0])
    draw.line(pts, fill=white, width=stroke, joint="curve")
    radius = stroke // 2
    for x, y in pts:
        draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=white)

polyline([(9.5, 13.5), (9.5, 9.5), (13.5, 9.5)])
polyline([(18.5, 9.5), (22.5, 9.5), (22.5, 13.5)])
polyline([(22.5, 18.5), (22.5, 22.5), (18.5, 22.5)])
polyline([(13.5, 22.5), (9.5, 22.5), (9.5, 18.5)])
polyline([(16, 12.4), (19.6, 16), (16, 19.6), (12.4, 16)], closed=True)

ICONS.mkdir(parents=True, exist_ok=True)
img.resize((256, 256), Image.Resampling.LANCZOS).save(ICONS / "icon.png")
img.resize((128, 128), Image.Resampling.LANCZOS).save(ICONS / "128x128.png")
img.resize((32, 32), Image.Resampling.LANCZOS).save(ICONS / "32x32.png")
img.save(
    ICONS / "icon.ico",
    format="ICO",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("brand icons written to", ICONS)
