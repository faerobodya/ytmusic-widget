import math
import os
from PIL import Image, ImageDraw, ImageFilter

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "src", "assets")
os.makedirs(OUT_DIR, exist_ok=True)


def render_icon(size: int) -> Image.Image:
    # Supersample 4x for crisp antialiasing
    s = size * 4
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded squircle base with subtle dark gradient
    pad = int(s * 0.06)
    rad = int(s * 0.24)
    base = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    bdraw = ImageDraw.Draw(base)
    bdraw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=rad, fill=(14, 14, 22, 255))

    # Vibrant ambient glow inside the squircle (crimson -> magenta -> violet)
    glow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    gdraw = ImageDraw.Draw(glow)
    gdraw.ellipse([int(s * 0.02), int(s * -0.05), int(s * 0.78), int(s * 0.72)], fill=(255, 45, 85, 190))
    gdraw.ellipse([int(s * 0.28), int(s * 0.30), int(s * 1.05), int(s * 1.05)], fill=(120, 75, 255, 150))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=s * 0.16))

    # Mask glow to squircle
    mask = Image.new("L", (s, s), 0)
    mdraw = ImageDraw.Draw(mask)
    mdraw.rounded_rectangle([pad, pad, s - pad, s - pad], radius=rad, fill=255)

    img = Image.alpha_composite(img, base)
    glow_masked = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    glow_masked.paste(glow, (0, 0), mask)
    img = Image.alpha_composite(img, glow_masked)

    # Subtle glass rim highlight
    rim = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    rdraw = ImageDraw.Draw(rim)
    rdraw.rounded_rectangle(
        [pad + int(s * 0.01), pad + int(s * 0.01), s - pad - int(s * 0.01), s - pad - int(s * 0.01)],
        radius=rad - int(s * 0.01),
        outline=(255, 255, 255, 72),
        width=max(2, int(s * 0.018)),
    )
    img = Image.alpha_composite(img, rim)

    # Vinyl / disc center ring
    cx, cy = s / 2, s / 2
    r_outer = s * 0.295
    r_mid = s * 0.215
    d = ImageDraw.Draw(img)

    # Disc shadow
    d_shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ds = ImageDraw.Draw(d_shadow)
    ds.ellipse([cx - r_outer, cy - r_outer + s * 0.02, cx + r_outer, cy + r_outer + s * 0.02], fill=(0, 0, 0, 120))
    d_shadow = d_shadow.filter(ImageFilter.GaussianBlur(radius=s * 0.04))
    img = Image.alpha_composite(img, d_shadow)

    d = ImageDraw.Draw(img)
    # Outer white-glass ring
    d.ellipse([cx - r_outer, cy - r_outer, cx + r_outer, cy + r_outer], fill=(255, 32, 68, 255))
    d.ellipse([cx - r_mid, cy - r_mid, cx + r_mid, cy + r_mid], outline=(255, 255, 255, 235), width=max(2, int(s * 0.03)))

    # Crisp centered Play triangle
    tri_r = s * 0.125
    offset_x = s * 0.018
    pts = [
        (cx - tri_r * 0.62 + offset_x, cy - tri_r * 0.9),
        (cx - tri_r * 0.62 + offset_x, cy + tri_r * 0.9),
        (cx + tri_r * 0.98 + offset_x, cy),
    ]
    d.polygon(pts, fill=(255, 255, 255, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main():
    icon_256 = render_icon(256)
    icon_256.save(os.path.join(OUT_DIR, "icon.png"))

    tray_32 = render_icon(32)
    tray_32.save(os.path.join(OUT_DIR, "tray.png"))

    sizes = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
    icon_256.save(os.path.join(OUT_DIR, "icon.ico"), format="ICO", sizes=sizes)
    print("Generated icon.png, tray.png, icon.ico in", OUT_DIR)


if __name__ == "__main__":
    main()
