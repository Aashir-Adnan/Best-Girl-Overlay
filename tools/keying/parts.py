"""Split her full-body cut-out into animatable parts and build the rig.

    uv run parts.py            # writes public/dog/rig/ (parts + rig.json)

Input is footage/parts/full_img03.png (BiRefNet cut-out of img03: sitting,
facing the camera, ears to paws). Parts overlap a little so that moving one
never opens a gap. Coordinates below are pixels in that cut-out.

Also builds a parts library from the other photos (extra heads and paws) in
footage/parts/library/, for future interactions.
"""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
FULL = ROOT / "footage" / "parts" / "full_img03.png"
OUT = ROOT / "public" / "dog" / "rig"
SCALE = 0.5  # parts are stored at half the source resolution (still 2x what the strip shows)

# --- where things are in full_img03.png -----------------------------------
NECK_Y = 1000          # head ends around her jaw; body starts above it (overlap)
BODY_TOP = 900
LEG_TOP = 1095         # forelegs start just above where they leave the chest
BODY_BOTTOM = 1140     # chest ends just below where the forelegs start
LEG_SPLIT_X = 322      # between her two forelegs
# Elbow pivots (top centre of each foreleg) and paw centres, from the grid.
PIVOT_L, PAW_L = (232, 1105), (215, 1290)   # her right leg, viewer's left
PIVOT_R, PAW_R = (418, 1105), (425, 1290)   # her left leg, viewer's right


def save(arr: np.ndarray, name: str, origin: tuple[int, int]) -> dict:
    """Crop to content, downscale, save; return the part's box in rig units."""
    ys, xs = np.nonzero(arr[..., 3] > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    img = Image.fromarray(arr[y0:y1, x0:x1], "RGBA")
    w, h = round(img.width * SCALE), round(img.height * SCALE)
    img.resize((w, h), Image.LANCZOS).save(OUT / f"{name}.png", optimize=True)
    ox, oy = origin
    return {"file": f"{name}.png", "x": (x0 + ox) * SCALE, "y": (y0 + oy) * SCALE, "w": w, "h": h}


def feather_edge(alpha: np.ndarray, axis_cut: int, top: bool, width: int = 14) -> np.ndarray:
    """Soften a straight cut so overlapping parts blend instead of showing a seam."""
    a = alpha.astype(float)
    ramp = np.clip((np.arange(a.shape[0]) - axis_cut) / width, 0, 1)
    ramp = ramp if top else 1 - ramp
    return (a * ramp[:, None]).astype(np.uint8)


def build_rig() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    full = np.array(Image.open(FULL).convert("RGBA"))
    H, W = full.shape[:2]
    a = full[..., 3]
    parts: dict[str, dict] = {}

    # Head: everything above the jaw line. Curved so the chin stays with the head.
    head = full.copy()
    yy, xx = np.mgrid[0:H, 0:W]
    jaw = NECK_Y + 45 * np.clip(1 - ((xx - 330) / 210.0) ** 2, 0, 1)
    head[..., 3] = np.where(yy < jaw, a, 0)
    head[..., 3] = np.where((xx > 560) & (yy > 640), 0, head[..., 3])   # tail belongs to the body
    parts["head"] = save(head, "head", (0, 0))

    # Body: neck, chest and tail. The part hidden under her head is filled with
    # surrounding fur (inpainted) so a moving head never shows a second muzzle.
    body = full.copy()
    tail = (xx > 560) & (yy > 640) & (yy < 820)
    under_head = (yy < jaw - 25) & (a > 0) & ~tail
    # Fill from fur only: the transparent background is masked too, so its
    # (pavement-coloured) RGB is never used as a source.
    fill = (under_head | (a < 128)).astype(np.uint8) * 255
    inpainted = cv2.inpaint(np.ascontiguousarray(full[..., :3]), fill, 9, cv2.INPAINT_TELEA)
    body[..., :3] = np.where(under_head[..., None], inpainted, full[..., :3])
    body[..., 3] = np.where((yy >= BODY_TOP) & (yy < BODY_BOTTOM), a, 0)
    body[..., 3] = np.where(tail, a, body[..., 3])
    body[..., 3] = feather_edge(body[..., 3], BODY_BOTTOM - 14, top=False)
    parts["body"] = save(body, "body", (0, 0))

    # Forelegs, elbow down, one per side, with a soft top so stretching blends.
    for side, (x0, x1), pivot, paw in (
        ("leg_l", (0, LEG_SPLIT_X), PIVOT_L, PAW_L),
        ("leg_r", (LEG_SPLIT_X, W), PIVOT_R, PAW_R),
    ):
        leg = full.copy()
        m = (yy >= LEG_TOP) & (xx >= x0) & (xx < x1)
        leg[..., 3] = np.where(m, a, 0)
        leg[..., 3] = feather_edge(leg[..., 3], LEG_TOP, top=True, width=18)
        info = save(leg, side, (0, 0))
        info["pivot"] = [pivot[0] * SCALE, pivot[1] * SCALE]
        info["paw"] = [paw[0] * SCALE, paw[1] * SCALE]
        parts[side] = info

    # Paws alone (bottom of each foreleg), for press/squash animation.
    for side, (x0, x1), paw in (("paw_l", (0, LEG_SPLIT_X), PAW_L), ("paw_r", (LEG_SPLIT_X, W), PAW_R)):
        p = full.copy()
        p[..., 3] = np.where((yy >= paw[1] - 75) & (xx >= x0) & (xx < x1), a, 0)
        p[..., 3] = feather_edge(p[..., 3], paw[1] - 75, top=True, width=12)
        info = save(p, side, (0, 0))
        info["center"] = [paw[0] * SCALE, paw[1] * SCALE]
        parts[side] = info

    rig = {
        "source": "footage/src/img03.jpg",
        "width": W * SCALE,
        "height": H * SCALE,
        "drawOrder": ["body", "head", "leg_l", "leg_r"],
        "parts": parts,
    }
    (OUT / "rig.json").write_text(json.dumps(rig, indent=2) + "\n")
    print(f"rig: {len(parts)} parts -> {OUT.relative_to(ROOT)}")


# --- library: parts from the other photos -----------------------------------
LIBRARY = {
    # name: (source cut-out in footage/picks, crop box in that image or None)
    "head_lying_tongue": ("body_img12.png", (0, 0, 520, 600)),
}


def build_library() -> None:
    lib = ROOT / "footage" / "parts" / "library"
    lib.mkdir(parents=True, exist_ok=True)
    picks = ROOT / "footage" / "picks"
    for name, (src, box) in LIBRARY.items():
        p = picks / src
        if not p.exists():
            continue
        im = Image.open(p)
        if box:
            im = im.crop(box)
        im = im.crop(im.getbbox())
        im.save(lib / f"{name}.png")
    if (picks / "paw.png").exists():
        Image.open(picks / "paw.png").save(lib / "paw_img22_foreleg.png")
    print(f"library: {len(list(lib.glob('*.png')))} parts -> {lib.relative_to(ROOT)}")


if __name__ == "__main__":
    build_rig()
    build_library()
