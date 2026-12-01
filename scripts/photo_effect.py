"""Degrades a clean page render so it looks like a phone photo or a scan.

    python3 scripts/photo_effect.py in.png out.jpg <preset> <seed>

Presets: scan, skew, blur, lowlight. Deterministic for a given seed.
Needs Pillow and numpy. Only used when regenerating the hard eval invoices.
"""
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

PRESETS = {
    # Flatbed-ish scan of a marked-up page: slightly crooked, soft, grey.
    "scan": dict(rotate=1.2, warp=0.012, shadow=0.10, blob=0.0, blur=0.7, noise=5, brightness=0.97, contrast=0.92, warm=0.02, quality=78, desk=(214, 212, 206)),
    # Photo taken at an angle near a window.
    "skew": dict(rotate=4.5, warp=0.06, shadow=0.38, blob=0.20, blur=0.9, noise=6, brightness=0.95, contrast=0.95, warm=0.05, quality=72, desk=(92, 68, 48)),
    # Slightly out of focus and tilted the other way.
    "blur": dict(rotate=-6.5, warp=0.08, shadow=0.30, blob=0.15, blur=1.7, noise=7, brightness=0.96, contrast=0.90, warm=0.03, quality=62, desk=(58, 60, 66)),
    # Dim back room: dark, noisy, the phone's own shadow across the page.
    "lowlight": dict(rotate=8.0, warp=0.10, shadow=0.45, blob=0.50, blur=1.2, noise=13, brightness=0.66, contrast=0.88, warm=0.10, quality=55, desk=(40, 33, 28)),
}


def perspective_coeffs(src, dst):
    """Coefficients mapping output (dst) points back to input (src) points."""
    rows = []
    for (x, y), (u, v) in zip(dst, src):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    a = np.array(rows, dtype=float)
    b = np.array(src, dtype=float).reshape(8)
    return np.linalg.solve(a, b).tolist()


def main(src_path, out_path, preset, seed):
    p = PRESETS[preset]
    rng = np.random.default_rng(seed)
    # sips renders PDFs with a transparent background; flatten onto white.
    raw = Image.open(src_path).convert("RGBA")
    page = Image.new("RGB", raw.size, (255, 255, 255))
    page.paste(raw, mask=raw.split()[3])
    pw, ph = page.size

    # Paper is never pure white.
    page = Image.fromarray((np.asarray(page, dtype=float) * (np.array([250, 248, 242]) / 255.0)).astype("uint8"))

    # Put the page on a desk with a margin, so the warp has room.
    margin = int(pw * 0.14)
    cw, ch = pw + 2 * margin, ph + 2 * margin
    desk = np.full((ch, cw, 3), p["desk"], dtype=float) + rng.normal(0, 6, (ch, cw, 1))
    canvas = Image.fromarray(np.clip(desk, 0, 255).astype("uint8")).filter(ImageFilter.GaussianBlur(1.5))
    canvas.paste(page, (margin, margin))

    # Perspective: jitter each corner, then rotate.
    corners = [(0, 0), (cw, 0), (cw, ch), (0, ch)]
    jitter = p["warp"] * cw
    moved = [(x + rng.uniform(-jitter, jitter), y + rng.uniform(-jitter, jitter)) for x, y in corners]
    canvas = canvas.transform((cw, ch), Image.PERSPECTIVE, perspective_coeffs(corners, moved), Image.BICUBIC, fillcolor=p["desk"])
    canvas = canvas.rotate(p["rotate"], resample=Image.BICUBIC, expand=False, fillcolor=p["desk"])

    # Lighting: a gradient falling off to one corner, plus a soft shadow blob.
    yy, xx = np.mgrid[0:ch, 0:cw]
    angle = rng.uniform(0, 2 * np.pi)
    ramp = (np.cos(angle) * (xx / cw - 0.5) + np.sin(angle) * (yy / ch - 0.5)) + 0.5
    light = 1.0 - p["shadow"] * np.clip(ramp, 0, 1)
    if p["blob"] > 0:
        mask = Image.new("L", (cw, ch), 0)
        cx, cy = rng.uniform(0.25, 0.75) * cw, rng.uniform(0.55, 0.9) * ch
        rx, ry = rng.uniform(0.25, 0.4) * cw, rng.uniform(0.2, 0.35) * ch
        ImageDraw.Draw(mask).ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=255)
        mask = mask.filter(ImageFilter.GaussianBlur(cw * 0.07))
        light = light * (1.0 - p["blob"] * np.asarray(mask, dtype=float) / 255.0)

    arr = np.asarray(canvas, dtype=float) * light[..., None]
    arr[..., 0] *= 1 + p["warm"]
    arr[..., 2] *= 1 - p["warm"]
    canvas = Image.fromarray(np.clip(arr, 0, 255).astype("uint8"))

    canvas = canvas.filter(ImageFilter.GaussianBlur(p["blur"]))
    canvas = ImageEnhance.Brightness(canvas).enhance(p["brightness"])
    canvas = ImageEnhance.Contrast(canvas).enhance(p["contrast"])

    arr = np.asarray(canvas, dtype=float) + rng.normal(0, p["noise"], (ch, cw, 3))
    canvas = Image.fromarray(np.clip(arr, 0, 255).astype("uint8"))

    # Crop most of the desk away, like a person framing the page, and downscale.
    crop = int(margin * 0.45)
    canvas = canvas.crop((crop, crop, cw - crop, ch - crop))
    canvas.thumbnail((1500, 1500), Image.LANCZOS)
    canvas.save(out_path, "JPEG", quality=p["quality"])


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]))
