#!/usr/bin/env python3
"""Generate crisp anti-aliased PNG extension icons (16, 32, 48, 128 px)."""

from pathlib import Path
from PIL import Image, ImageDraw

OUT_DIR = Path(__file__).resolve().parent.parent / "src" / "icons"
SIZES = (16, 32, 48, 128)


def render_master(size: int = 1024) -> Image.Image:
    """Render a high-resolution icon for clean LANCZOS downsampling."""
    s = size / 128.0
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded squircle background with subtle vertical gradient
    bg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    bg_draw = ImageDraw.Draw(bg)
    for y in range(size):
        t = y / max(1, size - 1)
        r = int(255 * (1 - t) + 204 * t)
        g = int(30 * (1 - t) + 0 * t)
        b = int(66 * (1 - t) + 34 * t)
        bg_draw.line([(0, y), (size, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    pad = int(4 * s)
    radius = int(28 * s)
    mask_draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad], radius=radius, fill=255
    )
    img.paste(bg, (0, 0), mask)

    # Notification bell silhouette (clean geometric construction)
    cx = 56 * s
    # Top stem
    draw.ellipse(
        [cx - 5 * s, 24 * s, cx + 5 * s, 34 * s],
        fill=(255, 255, 255, 255),
    )
    # Bell dome (top semicircle + body)
    bell_r = 25 * s
    dome_top = 31 * s
    draw.ellipse(
        [cx - bell_r, dome_top, cx + bell_r, dome_top + 2 * bell_r],
        fill=(255, 255, 255, 255),
    )
    draw.rectangle(
        [cx - bell_r, dome_top + bell_r, cx + bell_r, 76 * s],
        fill=(255, 255, 255, 255),
    )
    # Bell flared lip
    draw.polygon(
        [
            (cx - bell_r, 70 * s),
            (cx + bell_r, 70 * s),
            (cx + 31 * s, 82 * s),
            (cx - 31 * s, 82 * s),
        ],
        fill=(255, 255, 255, 255),
    )
    draw.rounded_rectangle(
        [cx - 32 * s, 79 * s, cx + 32 * s, 86 * s],
        radius=3.5 * s,
        fill=(255, 255, 255, 255),
    )
    # Clapper
    draw.pieslice(
        [cx - 9 * s, 80 * s, cx + 9 * s, 98 * s],
        start=0,
        end=180,
        fill=(255, 255, 255, 255),
    )

    # Watch Later clock badge (bottom-right)
    bx, by = 92 * s, 92 * s
    outer_r = 26.5 * s
    inner_r = 21.5 * s
    draw.ellipse(
        [bx - outer_r, by - outer_r, bx + outer_r, by + outer_r],
        fill=(255, 255, 255, 255),
    )
    draw.ellipse(
        [bx - inner_r, by - inner_r, bx + inner_r, by + inner_r],
        fill=(18, 18, 18, 255),
    )

    # Clock hands (vertical + angled minute hand with rounded caps)
    hand_w = max(2, int(round(5.5 * s)))
    p0 = (bx, by - 12 * s)
    p1 = (bx, by + 0.5 * s)
    p2 = (bx + 9.5 * s, by + 6 * s)
    draw.line([p0, p1], fill=(255, 255, 255, 255), width=hand_w)
    draw.line([p1, p2], fill=(255, 255, 255, 255), width=hand_w)
    cap_r = hand_w / 2.0
    for px, py in (p0, p1, p2):
        draw.ellipse(
            [px - cap_r, py - cap_r, px + cap_r, py + cap_r],
            fill=(255, 255, 255, 255),
        )

    return img


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    master = render_master(1024)
    for size in SIZES:
        resized = master.resize((size, size), Image.Resampling.LANCZOS)
        out_path = OUT_DIR / f"icon-{size}.png"
        resized.save(out_path, format="PNG", optimize=True)
        print(f"Generated {out_path.relative_to(OUT_DIR.parent.parent)} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
