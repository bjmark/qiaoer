#!/usr/bin/env python3
"""Generate the quiet paper-and-ink icons for 巧儿.

Run with a Python that has Pillow:
    python3 scripts/make_assets.py

(The bundled Python in this session has Pillow. On macOS the Songti font is
at /System/Library/Fonts/Supplemental/Songti.ttc.)
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public"
OUT.mkdir(exist_ok=True)

SONGTI = "/System/Library/Fonts/Supplemental/Songti.ttc"

PAPER = (243, 240, 230, 255)
INK = (65, 86, 72, 255)
RING = (166, 184, 168, 160)
RING_SOFT = (190, 205, 191, 130)
SEAL = (178, 100, 78, 255)


def make_icon(size, filename):
    """A rice-paper tile: one soft, unfinished ink circle and the word 巧."""
    scale = 3
    W = size * scale
    img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img, "RGBA")

    # A rounded paper tile. Solid, calm, legible even at 48 px.
    radius = int(W * 0.217)
    d.rounded_rectangle((0, 0, W - 1, W - 1), radius=radius, fill=PAPER)

    # A hand-drawn-feeling enso. The gap sits at the upper right; the two
    # passes are slightly different, like a brush that was not quite full.
    box = (W * 0.145, W * 0.152, W * 0.855, W * 0.862)
    d.arc(box, start=34, end=325, fill=RING, width=max(3, int(W * 0.0065)))
    soft = (W * 0.151, W * 0.158, W * 0.849, W * 0.856)
    d.arc(soft, start=48, end=248, fill=RING_SOFT, width=max(2, int(W * 0.0022)))

    # One small cinnabar dot, like a tiny sun behind the paper.
    cx, cy, r = W * 0.723, W * 0.255, W * 0.030
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=SEAL)

    # 宋体「巧」, centred optically inside the ring.
    font = ImageFont.truetype(SONGTI, int(W * 0.47), index=1)
    glyph = "巧"
    bbox = d.textbbox((0, 0), glyph, font=font)
    gw, gh = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (W - gw) / 2 - bbox[0]
    y = (W - gh) / 2 - bbox[1] + W * 0.004
    d.text((x, y), glyph, font=font, fill=INK)

    # Re-apply the rounded silhouette so the paper corners stay clean.
    silhouette = Image.new("L", (W, W), 0)
    ImageDraw.Draw(silhouette).rounded_rectangle(
        (0, 0, W - 1, W - 1), radius=radius, fill=255
    )
    img.putalpha(silhouette)

    img.resize((size, size), Image.Resampling.LANCZOS).save(
        OUT / filename, optimize=True
    )


make_icon(192, "icon-192.png")
make_icon(512, "icon-512.png")
print("paper icons written to", OUT)
