"""Build her typing rig from two photos and split it into animatable parts.

    uv run parts.py            # writes public/dog/rig/ (parts + rig.json)

Torso and forelegs: footage/parts/full_img24.png (img24, sitting upright, whole
torso visible). Head: footage/parts/full_img03.png (img03, facing the camera),
scaled down, colour-matched to the sunlit torso and set on her neck. Both are
BiRefNet cut-outs (scratch cut.py / key.py). Coordinates below are pixels in
the img24 cut-out. Parts overlap a little so moving one never opens a gap.
"""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
TORSO = ROOT / "footage" / "parts" / "full_img24.png"
HEADSRC = ROOT / "footage" / "parts" / "full_img03.png"
OUT = ROOT / "public" / "dog" / "rig"
SCALE = 0.5            # stored size vs img24 pixels (still ~2x what the strip shows)

# img03: head is everything above this jaw curve; chin centre for placement.
JAW_Y, JAW_CX, JAW_HALF, JAW_DIP = 1000, 330, 210, 45
CHIN_03 = (330, 1030)
# img24: where her chin goes, how big the head is, and where the torso is cut.
HEAD_SCALE = 0.58
CHIN_24 = (318, 470)
NECK_CUT_Y = 320       # torso above this (her own upturned head) is dropped
# Forelegs: elbow pivot and paw centre (img24), and the columns each occupies.
LEG_TOP = 760
LEGS = {
    "leg_l": {"cols": (230, 410), "pivot": (335, 775), "paw": (300, 1012)},
    "leg_r": {"cols": (410, 548), "pivot": (468, 775), "paw": (468, 1062)},
}


def feather(alpha: np.ndarray, y: int, top: bool, width: int = 16) -> np.ndarray:
    ramp = np.clip((np.arange(alpha.shape[0]) - y) / width, 0, 1)
    ramp = ramp if top else 1 - ramp
    return (alpha.astype(float) * ramp[:, None]).astype(np.uint8)


def match_fur(src: np.ndarray, ref: np.ndarray, amount: float = 0.7) -> np.ndarray:
    """Move src's tan fur toward ref's in Lab (mean and spread), keeping darks."""
    def tan(a):
        lab = cv2.cvtColor(np.ascontiguousarray(a[..., :3]), cv2.COLOR_RGB2LAB).astype(float)
        m = (a[..., 3] > 200) & (lab[..., 0] > 90) & (lab[..., 2] > 140)
        return lab, m
    sl, sm = tan(src)
    rl, rm = tan(ref)
    out = sl.copy()
    for c in range(3):
        s_mu, s_sd = sl[..., c][sm].mean(), sl[..., c][sm].std() + 1e-6
        r_mu, r_sd = rl[..., c][rm].mean(), rl[..., c][rm].std() + 1e-6
        moved = (sl[..., c] - s_mu) * (r_sd / s_sd) + r_mu
        out[..., c] = sl[..., c] * (1 - amount) + moved * amount
    rgb = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    return np.dstack([rgb, src[..., 3]])


def save(arr: np.ndarray, name: str, origin: tuple[float, float]) -> dict:
    """Crop to content, downscale, save; return the part's box in rig units."""
    ys, xs = np.nonzero(arr[..., 3] > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    img = Image.fromarray(arr[y0:y1, x0:x1], "RGBA")
    w, h = round(img.width * SCALE), round(img.height * SCALE)
    img.resize((w, h), Image.LANCZOS).save(OUT / f"{name}.png", optimize=True)
    return {"file": f"{name}.png", "x": (x0 + origin[0]) * SCALE, "y": (y0 + origin[1]) * SCALE, "w": w, "h": h}


def build_rig() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("paw_*.png"):
        old.unlink()
    torso = np.array(Image.open(TORSO).convert("RGBA"))
    H, W = torso.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    a = torso[..., 3]

    # Head from img03, cut at the jaw, colour-matched, scaled.
    h03 = np.array(Image.open(HEADSRC).convert("RGBA"))
    hy, hx = np.mgrid[0:h03.shape[0], 0:h03.shape[1]]
    jaw = JAW_Y + JAW_DIP * np.clip(1 - ((hx - JAW_CX) / JAW_HALF) ** 2, 0, 1)
    keep = ~((hx > 560) & (hy > 640))                        # drop her tail
    fade = np.clip((jaw - hy) / 40.0, 0, 1)                   # soft jaw line over the neck
    h03[..., 3] = (np.where(keep, h03[..., 3], 0) * fade).astype(np.uint8)
    h03 = match_fur(h03, torso)
    hw, hh = round(h03.shape[1] * HEAD_SCALE), round(h03.shape[0] * HEAD_SCALE)
    head = np.array(Image.fromarray(h03, "RGBA").resize((hw, hh), Image.LANCZOS))
    # Head origin in img24 coordinates (may be above the torso: negative y).
    hox = CHIN_24[0] - CHIN_03[0] * HEAD_SCALE
    hoy = CHIN_24[1] - CHIN_03[1] * HEAD_SCALE

    parts: dict[str, dict] = {}
    parts["head"] = save(head, "head", (hox, hoy))
    parts["head"]["neck"] = [CHIN_24[0] * SCALE, (CHIN_24[1] - 40) * SCALE]

    # Body: neck down to haunches, minus her own head, minus the lower forelegs
    # (kept a little past LEG_TOP and faded, so legs blend in on top).
    body = torso.copy()
    alpha = feather(np.where(yy >= NECK_CUT_Y, a, 0), NECK_CUT_Y, top=True, width=70)
    alpha = np.where((yy < NECK_CUT_Y + 60) & (xx > 470), 0, alpha)   # her upturned ear
    in_legs = np.zeros_like(alpha, bool)
    for leg in LEGS.values():
        c0, c1 = leg["cols"]
        in_legs |= (xx >= c0) & (xx < c1)
    faded = feather(alpha, LEG_TOP + 25, top=False, width=30)
    alpha = np.where(in_legs, faded, alpha)
    body[..., 3] = alpha
    parts["body"] = save(body, "body", (0, 0))

    for name, leg in LEGS.items():
        c0, c1 = leg["cols"]
        part = torso.copy()
        m = (yy >= LEG_TOP - 10) & (xx >= c0) & (xx < c1)
        part[..., 3] = feather(np.where(m, a, 0), LEG_TOP - 10, top=True, width=24)
        info = save(part, name, (0, 0))
        info["pivot"] = [leg["pivot"][0] * SCALE, leg["pivot"][1] * SCALE]
        info["paw"] = [leg["paw"][0] * SCALE, leg["paw"][1] * SCALE]
        parts[name] = info

    top = min(p["y"] for p in parts.values())
    rig = {
        "sources": {"torso": "footage/src/img24.jpg", "head": "footage/src/img03.jpg"},
        "top": top,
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
