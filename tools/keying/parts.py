"""Build her typing rig from three photos and split it into animatable parts.

    uv run parts.py            # writes public/dog/rig/ (parts + rig.json)

Torso: img10 (sitting in the alley, whole body), colour-corrected toward
img24's sunlit fur. Heads: five photos, one per direction she looks. Forelegs: img24's right
foreleg, complete to the nails, mirrored for the other side so both paws face
the same way. All are soft-edged cut-outs in footage/parts/ (softcut.py).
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
TORSO = PARTS / "soft_img10.png"
NECK_CUT_Y = 128       # her own (upturned) head is above this
NECK_FADE = 40
NECK = (186, 172)      # where every head joins the neck, and turns
OLD_LEGS = (118, 245, 318)   # x0, x1, y0 of her own forelegs (cut off by the photo)
# Heads: one photo per direction she can look, all facing the viewer's left
# (the overlay mirrors them for the right). yaw/pitch: where she's looking, in
# degrees (left and up negative/positive). joint: the neck point in the photo
# that lands on NECK. keep: outline of head and neck; its edge is faded.
HEADS = {
    "front": dict(src="03", scale=0.215, joint=(330, 1045), yaw=0, pitch=0, fade=26,
                  keep=[(-40, -40), (700, -40), (700, 560), (560, 640), (540, 900), (500, 975), (430, 1020), (330, 1050),
                        (230, 1020), (150, 975), (60, 880), (-40, 500)]),
    "down": dict(src="12", scale=0.40, joint=(205, 535), yaw=0, pitch=-32, fade=14,
                 keep=[(-20, -20), (350, -20), (338, 250), (335, 430), (310, 490), (262, 535), (205, 552), (148, 535),
                       (90, 495), (40, 430), (20, 250)]),
    "side": dict(src="14", scale=0.37, joint=(400, 610), yaw=-62, pitch=0, fade=18,
                 keep=[(-30, 350), (-30, 570), (215, 552), (262, 600), (330, 632), (430, 640), (530, 620), (580, 560),
                       (545, 470), (520, 300), (480, -30), (180, -30)]),
    "side-down": dict(src="15", scale=0.36, joint=(335, 590), yaw=-48, pitch=-30, fade=18,
                      keep=[(-30, 450), (-30, 650), (150, 650), (205, 600), (260, 605), (330, 625), (420, 625),
                            (470, 560), (425, 450), (418, 300), (430, -30), (80, -30)]),
    "side-up": dict(src="04", scale=0.31, joint=(380, 600), yaw=-55, pitch=28, fade=24, flip=True,
                    keep=[(-30, -30), (790, -30), (790, 540), (580, 540), (530, 585), (450, 625), (380, 635),
                          (300, 620), (230, 560), (150, 400)]),
}
HEAD_CONTRAST, HEAD_BLUR = 0.84, 0.66    # the alley photo is soft; match it
# Forelegs: img24's right foreleg (complete paw, nails and all), used for both
# sides (mirrored for the other one) so both paws face the same way.
LEGSRC = PARTS / "soft_img24.png"
LEG_BOX = (410, 742, 548, 1098)          # x0, y0, x1, y1 in img24
LEG_PIVOT, LEG_PAW = (468, 775), (468, 1062)
LEG_SCALE = 0.5
# Legs hinge at the shoulder, under the chest layer, so their cut tops never
# show and spreading the paws doesn't fan fur out. img10 cut, viewer's left/right.
SHOULDERS = {"leg_l": (157, 267), "leg_r": (213, 267)}
CHEST_TOP, CHEST_BOTTOM = 215, 350   # chest layer, drawn over the leg tops
# Colour target: img24's sunlit fur.
GRADE_REF = PARTS / "soft_img24.png"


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


def clean_edges(src: np.ndarray, band: int = 9) -> np.ndarray:
    """For the small, heavily compressed alley photo: smooth its blocky colour
    (not its detail), replace light that spilled onto her outline with nearby
    fur colour, and round off the stair-stepped alpha."""
    lab = cv2.cvtColor(np.ascontiguousarray(src[..., :3]), cv2.COLOR_RGB2LAB).astype(np.float32)
    a = src[..., 3].astype(np.float32) / 255
    def spread(w, sigma):                       # weighted blur that ignores the background
        den = cv2.GaussianBlur(w, (0, 0), sigma)[..., None] + 1e-4
        return cv2.GaussianBlur(lab * w[..., None], (0, 0), sigma) / den
    lab[..., 1:] = np.where(a[..., None] > 0.05, spread(a, 2.5)[..., 1:], lab[..., 1:])
    solid = np.pad((a > 0.6).astype(np.uint8), 1)
    solid[-1] = solid[-2]                       # the photo's bottom edge isn't an outline
    dist = cv2.distanceTransform(solid, cv2.DIST_L2, 5)[1:-1, 1:-1]
    deep = spread((dist > band * 0.7).astype(np.float32) + 1e-3 * a, 7)
    near = np.clip(1 - dist / band, 0, 1)[..., None]
    spill = np.clip((lab[..., :1] - deep[..., :1]) / 25, 0, 1)      # only where too bright
    lab = lab * (1 - near * spill) + deep * near * spill
    rgb = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    soft = cv2.GaussianBlur(a, (0, 0), 1.5, borderType=cv2.BORDER_REPLICATE)
    soft = np.clip((soft - 0.2) / 0.8, 0, 1)
    return np.dstack([rgb, (soft * 255).astype(np.uint8)])


def blank_hidden(arr: np.ndarray) -> np.ndarray:
    """Black out fully transparent pixels, or the photo's background would
    still be in the file, only invisible."""
    arr = arr.copy()
    arr[arr[..., 3] == 0] = 0
    return arr


def save(arr: np.ndarray, name: str, origin: tuple[float, float]) -> dict:
    """Crop to content, scale, save; return the part's box in rig units."""
    ys, xs = np.nonzero(arr[..., 3] > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    img = Image.fromarray(arr[y0:y1, x0:x1], "RGBA")
    w, h = round(img.width * SCALE), round(img.height * SCALE)
    img = Image.fromarray(blank_hidden(np.array(img.resize((w, h), Image.LANCZOS))), "RGBA")
    img.save(OUT / f"{name}.png", optimize=True)
    return {"file": f"{name}.png", "x": (x0 + origin[0]) * SCALE, "y": (y0 + origin[1]) * SCALE, "w": w, "h": h}


def calm_torso(t: np.ndarray) -> np.ndarray:
    """The brightened alley photo is blotchy and golden: even out its blocks,
    ease the contrast and highlights, and turn the tan toward her red-brown."""
    rgb = cv2.bilateralFilter(np.ascontiguousarray(t[..., :3]), 7, 22, 3)
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
    L = lab[..., 0]
    m = t[..., 3] > 200
    mid = np.median(L[m])
    L = mid + (L - mid) * 0.82
    L = np.where(L > 150, 150 + (L - 150) * 0.45, L)
    lab[..., 0] = L
    lab[..., 1] += 3
    lab[..., 2] = 128 + (lab[..., 2] - 128) * 0.86
    return np.dstack([cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB), t[..., 3]])


def add_fur(t: np.ndarray, donor: np.ndarray, gain: float = 0.42) -> np.ndarray:
    """Lay real fur grain (only the fine light/dark detail) from the ruff in
    img24 over the torso, which is too small and compressed to have its own."""
    patch = cv2.cvtColor(np.ascontiguousarray(donor[360:560, 290:520, :3]), cv2.COLOR_RGB2LAB)[..., 0].astype(np.float32)
    patch = cv2.resize(patch, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA)
    patch -= cv2.GaussianBlur(patch, (0, 0), 4)
    tile = np.vstack([np.hstack([patch, patch[:, ::-1]]), np.hstack([patch, patch[:, ::-1]])[::-1]])
    H, W = t.shape[:2]
    grain = np.tile(tile, (H // tile.shape[0] + 1, W // tile.shape[1] + 1))[:H, :W]
    lab = cv2.cvtColor(np.ascontiguousarray(t[..., :3]), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab[..., 0] += grain * gain * np.clip(lab[..., 0] / 110, 0.25, 1)
    return np.dstack([cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB), t[..., 3]])


def match_head(h: np.ndarray, torso: np.ndarray) -> np.ndarray:
    """Give a head the torso's light: same tan, gentler contrast, softer blacks."""
    def tan(a):
        lab = cv2.cvtColor(np.ascontiguousarray(a[..., :3]), cv2.COLOR_RGB2LAB).astype(np.float32)
        return lab, (a[..., 3] > 200) & (lab[..., 0] > 70) & (lab[..., 2] > 138)
    hl, hm = tan(h)
    tl, tm = tan(torso)
    target = np.median(tl[tm], axis=0)
    now = np.median(hl[hm], axis=0)
    hl += (target - now) * np.array([0.75, 0.8, 0.8], np.float32)
    mid = target[0]
    hl[..., 0] = mid + (hl[..., 0] - mid) * HEAD_CONTRAST
    hl[..., 0] = np.where(hl[..., 0] < 30, 30 - (30 - hl[..., 0]) * 0.6, hl[..., 0])
    cool = hl[..., 2] < 128                                    # sky-blue sheen on black fur
    hl[..., 2] = np.where(cool, 128 + (hl[..., 2] - 128) * 0.3, hl[..., 2])
    hl[..., 1:] = 128 + (hl[..., 1:] - 128) * 0.9
    rgb = cv2.cvtColor(np.clip(hl, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    return np.dstack([rgb, h[..., 3]])


def blur_rgba(img: np.ndarray, sigma: float) -> np.ndarray:
    """Blur with premultiplied alpha, so edges don't pick up background."""
    f = img.astype(np.float32) / 255
    f[..., :3] *= f[..., 3:]
    f = cv2.GaussianBlur(f, (0, 0), sigma)
    f[..., :3] /= np.maximum(f[..., 3:], 1e-4)
    return (np.clip(f, 0, 1) * 255).astype(np.uint8)


def build_head(name: str, h: dict, torso: np.ndarray) -> dict:
    src = np.array(Image.open(PARTS / f"soft_img{h['src']}.png").convert("RGBA"))
    pad = 24
    src = np.pad(src, ((pad, pad), (pad, pad), (0, 0)))
    poly = np.zeros(src.shape[:2], np.uint8)
    cv2.fillPoly(poly, [np.array(h["keep"], np.int32) + pad], 255)
    poly = cv2.GaussianBlur(poly, (0, 0), h["fade"] / 2).astype(np.float32) / 255
    poly = np.clip((poly - 0.5) * 2, 0, 1)                     # fades inward from the outline
    src[..., 3] = (src[..., 3] * poly).astype(np.uint8)
    src = match_head(src, torso)
    jx, jy = h["joint"][0] + pad, h["joint"][1] + pad
    if h.get("flip"):
        src, jx = src[:, ::-1].copy(), src.shape[1] - jx
    k = h["scale"]
    pm = src.astype(np.float32)
    pm[..., :3] *= pm[..., 3:] / 255
    size = (round(src.shape[1] * k), round(src.shape[0] * k))
    pm = cv2.resize(pm, size, interpolation=cv2.INTER_AREA)
    pm[..., :3] /= np.maximum(pm[..., 3:] / 255, 1e-4)
    out = blur_rgba(np.clip(pm, 0, 255).astype(np.uint8), HEAD_BLUR)
    info = save(out, f"head-{name}", (NECK[0] - jx * k, NECK[1] - jy * k))
    return {**info, "yaw": h["yaw"], "pitch": h["pitch"]}


def build_rig() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    ref = np.array(Image.open(GRADE_REF).convert("RGBA"))
    torso = clean_edges(grade(np.array(Image.open(TORSO).convert("RGBA")), ref, 0.9))
    torso = add_fur(calm_torso(torso), ref)
    Image.fromarray(torso, "RGBA").save(PARTS / "img10_graded.png")
    H, W = torso.shape[:2]
    yy, xx = np.mgrid[0:H, 0:W]
    a = torso[..., 3]
    parts: dict[str, dict] = {}

    heads = {name: build_head(name, h, torso) for name, h in HEADS.items()}

    # Body: neck to haunches and tail. Her own forelegs (cut off by the photo)
    # stay as dim, soft shapes in her shadow, so there is always fur, never a
    # hole, behind the moving legs.
    body = torso.copy()
    x0, x1, y0 = OLD_LEGS
    soft = cv2.GaussianBlur(np.ascontiguousarray(torso[..., :3]), (0, 0), 2.5).astype(float)
    inside = np.clip((np.minimum(xx - x0, x1 - xx) + 6) / 20.0, 0, 1) * np.clip((yy - y0) / 30.0, 0, 1)
    body[..., :3] = (torso[..., :3] * (1 - inside[..., None]) + soft * 0.42 * inside[..., None]).astype(np.uint8)
    alpha = feather(np.where(yy >= NECK_CUT_Y, a, 0), NECK_CUT_Y, top=True, width=NECK_FADE)
    muzzle = np.clip((132 - xx) / 8.0, 0, 1) * np.clip((172 - yy) / 12.0, 0, 1)   # her own, turned away
    alpha = (alpha * (1 - muzzle)).astype(np.uint8)
    alpha = feather(alpha, H - 26, top=False, width=26)       # the photo's edge, normally behind the keyboard
    body[..., 3] = alpha
    parts["body"] = save(body, "body", (0, 0))

    # Chest: the same fur again, drawn over the tops of the legs. Its lower
    # edge is ragged and soft, like the fringe of a chest, not a straight cut.
    chest = torso.copy()
    rng = np.random.default_rng(3)
    strands = cv2.GaussianBlur(rng.normal(size=(1, W)).astype(np.float32), (0, 0), 1.6)[0]
    clumps = cv2.GaussianBlur(rng.normal(size=(1, W)).astype(np.float32), (0, 0), 7)[0]
    cx, half = (x0 + x1) / 2, (x1 - x0) / 2
    round_ = 1 - np.clip(np.abs(np.arange(W) - cx) / half, 0, 1) ** 2.2
    edge = CHEST_BOTTOM - 46 + 46 * round_ + 7 * strands / strands.std() * 0.5 + 6 * clumps / clumps.std() * 0.6
    low = np.clip((edge[None, :] - yy) / 16.0, 0, 1)
    high = np.clip((yy - CHEST_TOP) / 20.0, 0, 1)
    chest[..., 3] = (a * low * high).astype(np.uint8)
    parts["chest"] = save(chest, "chest", (0, 0))

    # Forelegs from img24, graded, scaled, one mirrored.
    src = np.array(Image.open(LEGSRC).convert("RGBA"))
    lx0, ly0, lx1, ly1 = LEG_BOX
    leg = src[ly0:ly1, lx0:lx1].copy()
    leg[..., 3] = feather(leg[..., 3], 0, top=True, width=60)
    leg = grade(leg, ref, 0.3)
    lw, lh = round(leg.shape[1] * LEG_SCALE), round(leg.shape[0] * LEG_SCALE)
    leg = blur_rgba(np.array(Image.fromarray(leg, "RGBA").resize((lw, lh), Image.LANCZOS)), 0.6)
    piv = ((LEG_PIVOT[0] - lx0) * LEG_SCALE, (LEG_PIVOT[1] - ly0) * LEG_SCALE)
    paw = ((LEG_PAW[0] - lx0) * LEG_SCALE, (LEG_PAW[1] - ly0) * LEG_SCALE)
    for name, (ex, ey) in SHOULDERS.items():
        img, px, qx = leg, piv[0], paw[0]
        if name == "leg_l":                                  # mirror for her other leg
            img, px, qx = leg[:, ::-1].copy(), lw - piv[0], lw - paw[0]
        ox, oy = ex - px, ey - piv[1]
        info = save(img, name, (ox, oy))
        info["pivot"] = [ex * SCALE, ey * SCALE]
        info["paw"] = [(ox + qx) * SCALE, (oy + paw[1]) * SCALE]
        parts[name] = info

    top = min(p["y"] for p in [*parts.values(), *heads.values()])
    rig = {
        "sources": {"torso": "footage/src/img10.jpg", "heads": {n: f"footage/src/img{h['src']}.jpg" for n, h in HEADS.items()},
                    "legs": "footage/src/img24.jpg (right foreleg, mirrored for the left)"},
        "top": top,
        "bodyBottom": H * SCALE,
        "width": W * SCALE,
        "height": H * SCALE,
        "deskY": 375 * SCALE,          # the keyboard's far edge sits here
        "drawOrder": ["body", "leg_l", "leg_r", "chest"],
        "parts": parts,
        "neck": [NECK[0] * SCALE, NECK[1] * SCALE],
        "heads": heads,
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


# Wake-up scene: just her face, outlined in cut pixels. The flat bottom sits on
# the screen's edge, so she looks like she's popping up from behind it.
WAKE_FACE = [(-20, 130), (120, -20), (265, -20), (290, 12), (345, 6), (400, -20), (590, -20), (590, 470),
             (100, 470), (86, 425), (62, 368), (-20, 345)]
WAKE_BOTTOM = 438


def build_wake() -> None:
    src = np.array(Image.open(PARTS / "soft_wake.png").convert("RGBA"))
    mask = np.zeros(src.shape[:2], np.uint8)
    cv2.fillPoly(mask, [np.array(WAKE_FACE, np.int32)], 255)
    mask = cv2.GaussianBlur(mask, (0, 0), 4).astype(np.float32) / 255
    src[..., 3] = (src[..., 3] * np.clip((mask - 0.5) * 2, 0, 1)).astype(np.uint8)
    lab = cv2.cvtColor(np.ascontiguousarray(src[..., :3]), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab[..., 0] = 255 * (lab[..., 0] / 255) ** 0.88            # she's in shade: lift it a little
    src[..., :3] = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    face = Image.fromarray(blank_hidden(src[:WAKE_BOTTOM]), "RGBA")
    face.save(ROOT / "public/scenes/wake-hello/face.png", optimize=True)


if __name__ == "__main__":
    build_rig()
    build_library()
    build_wake()
