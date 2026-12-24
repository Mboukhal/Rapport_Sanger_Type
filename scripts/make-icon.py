#!/usr/bin/env python3
"""Builds the Rapport Sanger app icons.

The icon is a document glyph (the Sanger report) with the HUB de
Médecine de Précision mark as a small badge overflowing the bottom-right corner.

Usage: python3 scripts/make-icon.py [--logo path/to/hub-symbol.png]
Writes src-tauri/icons/*.png, icon.ico (multi-size) and icon.icns.
"""

import argparse
import os
import struct
import zlib

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS = os.path.join(ROOT, "src-tauri", "icons")
DEFAULT_LOGO = os.path.join(ROOT, "resources", "hub-mark.png")

# Palette shared with the interface and the PDF template (green, grey, black).
TEAL = (48, 110, 62, 255)
TEAL_DARK = (36, 86, 47, 255)
WHITE = (255, 255, 255, 255)
GREEN = (17, 17, 17, 255)
BG_TOP = (235, 243, 237, 255)
BG_BOTTOM = (217, 226, 219, 255)

SCALE = 1024  # render size, downsampled for every output


def document_glyph(size):
    """White report sheet on a teal rounded square."""
    base = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(base)

    # Rounded square with a soft vertical gradient.
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size - 1, size - 1), radius=int(size * 0.22), fill=255
    )
    gradient = Image.new("RGBA", (size, size))
    gdraw = ImageDraw.Draw(gradient)
    for y in range(size):
        t = y / max(size - 1, 1)
        gdraw.line(
            [(0, y), (size, y)],
            fill=tuple(
                int(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * t) for i in range(4)
            ),
        )
    base.paste(gradient, (0, 0), mask)

    margin = int(size * 0.15)
    sheet_left = margin + int(size * 0.03)
    sheet_right = size - margin - int(size * 0.03)
    sheet_top = margin - int(size * 0.02)
    sheet_bottom = size - margin + int(size * 0.06)
    radius = int(size * 0.035)

    # Sheet shadow.
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (sheet_left + int(size * 0.012), sheet_top + int(size * 0.014),
         sheet_right + int(size * 0.012), sheet_bottom + int(size * 0.014)),
        radius=radius,
        fill=(11, 100, 120, 70),
    )
    base.alpha_composite(shadow)

    # Sheet body.
    draw.rounded_rectangle(
        (sheet_left, sheet_top, sheet_right, sheet_bottom),
        radius=radius,
        fill=WHITE,
    )

    # Text lines (the report fields).
    line_x0 = sheet_left + int(size * 0.055)
    line_x1 = sheet_right - int(size * 0.055)
    line_y = sheet_top + int(size * 0.085)
    line_h = int(size * 0.028)
    gap = int(size * 0.062)
    lengths = [1.0, 0.86, 0.72, 0.94, 0.6]
    for index, factor in enumerate(lengths):
        y = line_y + index * gap
        if y + line_h > sheet_bottom - int(size * 0.05):
            break
        color = TEAL_DARK if index == 0 else TEAL
        width = int((line_x1 - line_x0) * factor)
        draw.rounded_rectangle(
            (line_x0, y, line_x0 + width, y + line_h),
            radius=line_h // 2,
            fill=color if index == 0 else (color[0], color[1], color[2], 150),
        )

    # Accent bar on the sheet's left edge (brand green).
    draw.rounded_rectangle(
        (sheet_left, sheet_top + int(size * 0.03), sheet_left + int(size * 0.022),
         sheet_top + int(size * 0.30)),
        radius=int(size * 0.011),
        fill=GREEN,
    )
    return base


def badge(logo, size):
    """Circular white badge with the HUB mark inside."""
    diameter = int(size * 0.40)
    circle = Image.new("RGBA", (diameter, diameter), (0, 0, 0, 0))
    ring = ImageDraw.Draw(circle)
    ring.ellipse((0, 0, diameter - 1, diameter - 1), fill=WHITE)
    # Thin brand ring so the badge reads on a light sheet.
    ring.ellipse(
        (0, 0, diameter - 1, diameter - 1),
        outline=TEAL,
        width=max(2, diameter // 46),
    )

    inner = int(diameter * 0.66)
    mark = logo.copy()
    # Trim the logo to its ink so the mark is centred in the badge.
    bbox = mark.split()[-1].getbbox()
    if bbox:
        mark = mark.crop(bbox)
    ratio = min(inner / mark.width, inner / mark.height)
    mark = mark.resize(
        (max(1, int(mark.width * ratio)), max(1, int(mark.height * ratio))),
        Image.LANCZOS,
    )
    circle.alpha_composite(
        mark, ((diameter - mark.width) // 2, (diameter - mark.height) // 2)
    )
    return circle


def compose(logo):
    base = document_glyph(SCALE)
    small = badge(logo, SCALE)
    # Overflowing the sheet's bottom-right corner: the badge sits past the
    # document edge but stays fully inside the canvas, with a small margin.
    margin = int(SCALE * 0.035)
    x = SCALE - small.width - margin
    y = SCALE - small.height - margin
    base.alpha_composite(small, (x, y))
    return base


def save_pngs(icon):
    sizes = {
        "32x32.png": 32,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
    }
    for name, size in sizes.items():
        icon.resize((size, size), Image.LANCZOS).save(os.path.join(ICONS, name))

    # Windows .ico with the standard sizes.
    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [icon.resize((s, s), Image.LANCZOS) for s in ico_sizes]
    frames[-1].save(
        os.path.join(ICONS, "icon.ico"),
        format="ICO",
        sizes=[(s, s) for s in ico_sizes],
        append_images=frames[:-1],
    )

    # macOS .icns: PNG payloads for the usual slots.
    write_icns(icon, os.path.join(ICONS, "icon.icns"))


ICNS_TYPES = [
    (b"ic07", 128),
    (b"ic08", 256),
    (b"ic09", 512),
    (b"ic10", 1024),
    (b"ic11", 32),
    (b"ic12", 64),
    (b"ic13", 256),
    (b"ic14", 512),
]


def write_icns(icon, path):
    chunks = []
    for code, size in ICNS_TYPES:
        frame = icon.resize((size, size), Image.LANCZOS)
        png = os.path.join(ICONS, f".tmp-{size}-{code.decode()}.png")
        frame.save(png)
        with open(png, "rb") as handle:
            data = handle.read()
        os.remove(png)
        chunks.append(code + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    with open(path, "wb") as handle:
        handle.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--logo", default=DEFAULT_LOGO)
    args = parser.parse_args()

    logo = Image.open(args.logo).convert("RGBA")
    icon = compose(logo)
    save_pngs(icon)
    print("wrote icons to", ICONS)


if __name__ == "__main__":
    main()
