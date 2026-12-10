"""Build her typing rig from three photos and split it into animatable parts.

    uv run parts.py            # writes public/dog/rig/ (parts + rig.json)

Torso: img10 (sitting in the alley, whole body), colour-corrected toward
img24's sunlit fur. Head: img03 (facing the camera). Forelegs: img24's right
foreleg, complete to the nails, mirrored for the other side so both paws face
the same way. All are BiRefNet cut-outs in footage/parts/ (scratch cut.py).
"""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
PARTS = ROOT / "footage" / "parts"
OUT = ROOT / "public" / "dog" / "rig"
SCALE = 1.0            # stored size vs img10 cut-out pixels (~1.8x what the strip shows)

# Torso: img10 (sitting in the alley, whole body, facing the camera).
TORSO = PARTS / "full_img10.png"
NECK_CUT_Y = 128       # her own (upturned) head is above this
NECK_FADE = 40
CHIN = (186, 168)      # where the new head's chin goes
OLD_LEGS = (118, 245, 318)   # x0, x1, y0 of her own forelegs (cut off by the photo)
# Head: img03 (facing the camera), cut at the jaw.
HEADSRC = PARTS / "full_img03.png"
JAW_Y, JAW_CX, JAW_HALF, JAW_DIP = 1000, 330, 210, 45
CHIN_03 = (330, 1030)
HEAD_SCALE = 0.215
# Forelegs: img24's right foreleg (complete paw, nails and all), used for both
# sides (mirrored for the other one) so both paws face the same way.
LEGSRC = PARTS / "full_img24.png"
LEG_BOX = (410, 742, 548, 1098)          # x0, y0, x1, y1 in img24
LEG_PIVOT, LEG_PAW = (468, 775), (468, 1062)
LEG_SCALE = 0.5
ELBOWS = {"leg_l": (156, 330), "leg_r": (214, 330)}   # in img10 cut, viewer's left/right
# Colour target: img24's sunlit fur.
GRADE_REF = PARTS / "full_img24.png"


def feather(alpha: np.ndarray, y: int, top: bool, width: int = 16) -> np.ndarray:
    ramp = np.clip((np.arange(alpha.shape[0]) - y) / width, 0, 1)
    ramp = ramp if top else 1 - ramp
    return (alpha.astype(float) * ramp[:, None]).astype(np.uint8)


def grade(src: np.ndarray, ref: np.ndarray, amount: float = 0.85, tan_only: bool = False) -> np.ndarray:
    """Move src's fur colour toward ref's in Lab (mean and spread)."""
    def stats(a):
        lab = cv2.cvtColor(np.ascontiguousarray(a[..., :3]), cv2.COLOR_RGB2LAB).astype(float)
        m = a[..., 3] > 200
        if tan_only:
            m &= (lab[..., 0] > 90) & (lab[..., 2] > 140)
        return lab, m
    sl, sm = stats(src)
    rl, rm = stats(ref)
    out = sl.copy()
    for c in range(3):
        s_mu, s_sd = sl[..., c][sm].mean(), sl[..., c][sm].std() + 1e-6
        r_mu, r_sd = rl[..., c][rm].mean(), rl[..., c][rm].std() + 1e-6
        moved = (sl[..., c] - s_mu) * (r_sd / s_sd) + r_mu
        out[..., c] = sl[..., c] * (1 - amount) + moved * amount
    rgb = cv2.cvtColor(np.clip(out, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    return np.dstack([rgb, src[..., 3]])


def save(arr: np.ndarray, name: str, origin: tuple[float, float]) -> dict:
    """Crop to content, scale, save; return the part's box in rig units."""
    ys, xs = np.nonzero(arr[..., 3] > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    img = Image.fromarray(arr[y0:y1, x0:x1], "RGBA")
    w, h = round(img.width * SCALE), round(img.height * SCALE)
    img.resize((w, h), Image.LANCZOS).save(OUT / f"{name}.png", optimize=True)
    return {"file": f"{name}.png", "x": (x0 + origin[0]) * SCALE, "y": (y0 + origin[1]) * SCALE, "w": w, "h": h}


def build_rig() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ref = np.array(Image.open(GRADE_REF).convert("RGBA"))
    torso = grade(np.array(Image.open(TORSO).convert("RGBA")), ref, 0.9)
    Image.fromarray(torso, "RGBA").save(PARTS / "img10_graded.png")
    H, W = torso.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    a = torso[..., 3]
    parts: dict[str, dict] = {}

    # Head from img03, cut at the jaw (soft), graded the same way, scaled.
    h03 = np.array(Image.open(HEADSRC).convert("RGBA"))
    hy, hx = np.mgrid[0:h03.shape[0], 0:h03.shape[1]]
    jaw = JAW_Y + JAW_DIP * np.clip(1 - ((hx - JAW_CX) / JAW_HALF) ** 2, 0, 1)
    keep = ~((hx > 560) & (hy > 640))                        # drop her tail
    fade = np.clip((jaw - hy) / 40.0, 0, 1)
    h03[..., 3] = (np.where(keep, h03[..., 3], 0) * fade).astype(np.uint8)
    h03 = grade(h03, ref, 0.6, tan_only=True)
    hw, hh = round(h03.shape[1] * HEAD_SCALE), round(h03.shape[0] * HEAD_SCALE)
    head = np.array(Image.fromarray(h03, "RGBA").resize((hw, hh), Image.LANCZOS))
    hox, hoy = CHIN[0] - CHIN_03[0] * HEAD_SCALE, CHIN[1] - CHIN_03[1] * HEAD_SCALE
    parts["head"] = save(head, "head", (hox, hoy))
    parts["head"]["neck"] = [CHIN[0] * SCALE, (CHIN[1] - 10) * SCALE]

    # Body: neck to haunches and tail. Her own forelegs (cut off by the photo)
    # are removed: the chest fades out where they were, so between the new
    # legs you see through, as you would between a sitting dog's forelegs.
    body = torso.copy()
    x0, x1, y0 = OLD_LEGS
    cx, half = (x0 + x1) / 2, (x1 - x0) / 2
    across = np.clip((half - np.abs(xx - cx)) / 22.0, 0, 1)          # soft sides
    down = np.clip((yy - y0) / 38.0, 0, 1)                            # soft top
    gone = across * down
    alpha = feather(np.where(yy >= NECK_CUT_Y, a, 0), NECK_CUT_Y, top=True, width=NECK_FADE)
    alpha = np.where((xx < 132) & (yy < 166), 0, alpha)       # her own muzzle, turned away
    body[..., 3] = (alpha * (1 - gone)).astype(np.uint8)
    parts["body"] = save(body, "body", (0, 0))

    # Forelegs from img24, graded, scaled, one mirrored.
    src = np.array(Image.open(LEGSRC).convert("RGBA"))
    lx0, ly0, lx1, ly1 = LEG_BOX
    leg = src[ly0:ly1, lx0:lx1].copy()
    leg[..., 3] = feather(leg[..., 3], 0, top=True, width=26)
    leg = grade(leg, ref, 0.3)
    lw, lh = round(leg.shape[1] * LEG_SCALE), round(leg.shape[0] * LEG_SCALE)
    leg = np.array(Image.fromarray(leg, "RGBA").resize((lw, lh), Image.LANCZOS))
    piv = ((LEG_PIVOT[0] - lx0) * LEG_SCALE, (LEG_PIVOT[1] - ly0) * LEG_SCALE)
    paw = ((LEG_PAW[0] - lx0) * LEG_SCALE, (LEG_PAW[1] - ly0) * LEG_SCALE)
    for name, (ex, ey) in ELBOWS.items():
        img, px, qx = leg, piv[0], paw[0]
        if name == "leg_l":                                  # mirror for her other leg
            img, px, qx = leg[:, ::-1].copy(), lw - piv[0], lw - paw[0]
        ox, oy = ex - px, ey - piv[1]
        info = save(img, name, (ox, oy))
        info["pivot"] = [ex * SCALE, ey * SCALE]
        info["paw"] = [(ox + qx) * SCALE, (oy + paw[1]) * SCALE]
        parts[name] = info

    top = min(p["y"] for p in parts.values())
    rig = {
        "sources": {"torso": "footage/src/img10.jpg", "head": "footage/src/img03.jpg",
                    "legs": "footage/src/img24.jpg (right foreleg, mirrored for the left)"},
        "top": top,
        "bodyBottom": H * SCALE,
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
