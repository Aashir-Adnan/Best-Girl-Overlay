"""Cut the dog out of a clip and pack it into a sprite sheet for the overlay.

    uv run key.py ~/Videos/sleep.mp4 --name sleep --start 2 --end 6
    uv run key.py ~/Videos/walk.mp4  --name walk  --start 10.4 --end 11.6 --facing left
    uv run key.py ~/Pictures/sit-rest.jpg --name pose-rest      # photos work too
    uv run key.py a.jpg b.jpg c.jpg --name sleep --fps 2        # several photos = frames

Writes public/dog/<name>/{sheet.png,manifest.json,preview.webp} and keeps the
raw cut-out frames in tools/keying/work/<name>/ so you can hand-fix any frame
and re-pack with --repack.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT_ROOT = ROOT / "public" / "dog"
WORK_ROOT = Path(__file__).resolve().parent / "work"


def extract_frames(video: Path, dest: Path, fps: float, start: float | None, end: float | None) -> list[Path]:
    dest.mkdir(parents=True, exist_ok=True)
    cmd = ["ffmpeg", "-loglevel", "error", "-y"]
    if start is not None:
        cmd += ["-ss", str(start)]
    if end is not None:
        cmd += ["-to", str(end)]
    cmd += ["-i", str(video), "-vf", f"fps={fps}", str(dest / "f_%04d.png")]
    subprocess.run(cmd, check=True)
    return sorted(dest.glob("f_*.png"))


IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".bmp", ".tif", ".tiff"}


def is_image(p: Path) -> bool:
    return p.suffix.lower() in IMAGE_EXTS


def import_photos(photos: list[Path], dest: Path, max_side: int = 1600) -> list[Path]:
    """Photos become frames in the order given. Phone photos are rotated per EXIF
    and shrunk so matting stays fast."""
    from PIL import ImageOps

    dest.mkdir(parents=True, exist_ok=True)
    out = []
    for i, p in enumerate(photos):
        img = ImageOps.exif_transpose(Image.open(p)).convert("RGB")
        img.thumbnail((max_side, max_side), Image.LANCZOS)
        f = dest / f"f_{i + 1:04d}.png"
        img.save(f)
        out.append(f)
    return out


def largest_component(alpha: np.ndarray) -> np.ndarray:
    """Keep only the biggest blob (her), dropping stray bits of background."""
    binary = (alpha > 32).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(binary, 8)
    if n <= 1:
        return alpha
    biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    keep = cv2.dilate((labels == biggest).astype(np.uint8), np.ones((5, 5), np.uint8))
    return (alpha * keep).astype(np.uint8)


def soften(rgba: np.ndarray, sigma: float = 1.3) -> np.ndarray:
    """Soften the cut line inward, so fur ends gradually and no background shows."""
    a = rgba[..., 3].astype(np.float32) / 255
    soft = cv2.GaussianBlur(a, (0, 0), sigma, borderType=cv2.BORDER_REPLICATE)
    out = rgba.copy()
    out[..., 3] = (np.minimum(a, np.clip((soft - 0.3) / 0.65, 0, 1)) * 255).astype(np.uint8)
    return out


def matte(frames: list[Path], model: str, smooth: bool) -> list[np.ndarray]:
    from rembg import new_session, remove

    session = new_session(model)
    rgba: list[np.ndarray] = []
    for i, f in enumerate(frames):
        img = Image.open(f).convert("RGB")
        mask = np.array(remove(img, session=session, only_mask=True, post_process_mask=True))
        rgba.append(np.dstack([np.array(img), mask]))
        print(f"\r  matting {i + 1}/{len(frames)}", end="", flush=True)
    print()

    if smooth and len(rgba) >= 3:
        # Temporal median on alpha kills single-frame flicker (good for sleeping,
        # can blur fast legs, so off by default for walking).
        alphas = np.stack([f[..., 3] for f in rgba])
        padded = np.concatenate([alphas[:1], alphas, alphas[-1:]])
        med = np.median(np.stack([padded[:-2], padded[1:-1], padded[2:]]), axis=0).astype(np.uint8)
        for f, a in zip(rgba, med):
            f[..., 3] = a

    for f in rgba:
        f[..., 3] = largest_component(f[..., 3])
    return rgba


def save_cutouts(rgba: list[np.ndarray], dest: Path) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    for i, f in enumerate(rgba):
        Image.fromarray(f, "RGBA").save(dest / f"c_{i:04d}.png")


def pack(cutout_dir: Path, name: str, height: int, fps: float, facing: str, align: str, pad: int = 8) -> Path:
    """align: union = one crop for all frames (still camera, she stays put)
              track = follow her sideways (she walks across the camera frame)
              each  = crop every frame to her own outline (separate photos)"""
    frames = [soften(np.array(Image.open(p).convert("RGBA"))) for p in sorted(cutout_dir.glob("c_*.png"))]
    if not frames:
        sys.exit(f"no cut-out frames in {cutout_dir}")

    if align == "each":
        return pack_each(frames, name, height, fps, facing, pad)

    # One crop box for all frames so she doesn't jitter between frames.
    ys, xs = np.nonzero(np.max(np.stack([f[..., 3] for f in frames]), axis=0) > 16)
    if len(xs) == 0:
        sys.exit("matting found nothing: try another --model or a different clip")
    h0, w0 = frames[0].shape[:2]
    x0, x1 = max(0, xs.min() - pad), min(w0, xs.max() + pad)
    y0, y1 = max(0, ys.min() - pad), min(h0, ys.max() + 1)  # bottom flush: feet on the ground

    # track: she moves across the camera frame (walking), so follow her
    # horizontally per frame instead of using one wide union box.
    boxes = []
    for f in frames:
        fx = np.nonzero(f[..., 3].max(axis=0) > 16)[0]
        boxes.append((fx.min(), fx.max()) if len(fx) else (x0, x1))
    if align == "track":
        half = max(b - a for a, b in boxes) // 2 + pad
        crops = []
        for a, b in boxes:
            c = (a + b) // 2
            crops.append((c - half, c + half))
    else:
        crops = [(x0, x1)] * len(frames)

    scale = height / (y1 - y0)
    fw, fh = max(1, round((crops[0][1] - crops[0][0]) * scale)), height
    cols = max(1, min(len(frames), 4096 // fw))
    rows = math.ceil(len(frames) / cols)

    sheet = Image.new("RGBA", (cols * fw, rows * fh), (0, 0, 0, 0))
    previews = []
    for i, f in enumerate(frames):
        cx0, cx1 = crops[i]
        padded = np.pad(f, ((0, 0), (max(0, -cx0), max(0, cx1 - w0)), (0, 0)))
        off = max(0, -cx0)
        tile = Image.fromarray(padded[y0:y1, cx0 + off:cx1 + off], "RGBA").resize((fw, fh), Image.LANCZOS)
        sheet.paste(tile, ((i % cols) * fw, (i // cols) * fh))
        bg = checkerboard(fw, fh)
        bg.alpha_composite(tile)
        previews.append(bg.convert("RGB"))

    return write_sheet(sheet, previews, name, fw, fh, len(frames), cols, fps, facing)


def pack_each(frames: list[np.ndarray], name: str, height: int, fps: float, facing: str, pad: int) -> Path:
    """Each photo framed differently: crop each to her outline, scale to the same
    height, stand her on the bottom edge, centred."""
    tiles = []
    for f in frames:
        ys, xs = np.nonzero(f[..., 3] > 16)
        if len(xs) == 0:
            sys.exit("matting found nothing in one of the photos")
        x0, x1 = max(0, xs.min() - pad), min(f.shape[1], xs.max() + pad)
        y0, y1 = max(0, ys.min() - pad), ys.max() + 1
        crop = Image.fromarray(f[y0:y1, x0:x1], "RGBA")
        w = max(1, round(crop.width * height / crop.height))
        tiles.append(crop.resize((w, height), Image.LANCZOS))
    fw, fh = max(t.width for t in tiles), height
    cols = max(1, min(len(tiles), 4096 // fw))
    rows = math.ceil(len(tiles) / cols)
    sheet = Image.new("RGBA", (cols * fw, rows * fh), (0, 0, 0, 0))
    previews = []
    for i, t in enumerate(tiles):
        cell = Image.new("RGBA", (fw, fh), (0, 0, 0, 0))
        cell.paste(t, ((fw - t.width) // 2, 0))
        sheet.paste(cell, ((i % cols) * fw, (i // cols) * fh))
        bg = checkerboard(fw, fh)
        bg.alpha_composite(cell)
        previews.append(bg.convert("RGB"))
    return write_sheet(sheet, previews, name, fw, fh, len(tiles), cols, fps, facing)


def write_sheet(sheet: Image.Image, previews: list[Image.Image], name: str, fw: int, fh: int,
                frames: int, cols: int, fps: float, facing: str) -> Path:
    out = OUT_ROOT / name
    out.mkdir(parents=True, exist_ok=True)
    sheet.save(out / "sheet.png", optimize=True)
    manifest = {"frameWidth": fw, "frameHeight": fh, "frames": frames, "columns": cols,
                "fps": fps, "facing": facing}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    previews[0].save(out / "preview.webp", save_all=True, append_images=previews[1:],
                     duration=int(1000 / fps), loop=0)
    return out


def checkerboard(w: int, h: int, cell: int = 12) -> Image.Image:
    yy, xx = np.mgrid[0:h, 0:w]
    v = np.where(((xx // cell) + (yy // cell)) % 2 == 0, 200, 150).astype(np.uint8)
    return Image.fromarray(np.dstack([v, v, v, np.full_like(v, 255)]), "RGBA")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", type=Path, nargs="*", help="one video, or one or more photos (omit with --repack)")
    ap.add_argument("--name", required=True,
                    help="sleep, walk, pose-rest, pose-left, pose-right, pose-both (or sit, paw-left, paw-right)")
    ap.add_argument("--start", type=float, help="clip start, seconds")
    ap.add_argument("--end", type=float, help="clip end, seconds (pick one clean loop)")
    ap.add_argument("--fps", type=float, default=12, help="sprite frame rate (default 12)")
    ap.add_argument("--height", type=int, default=320, help="frame height in px (default 320)")
    ap.add_argument("--model", default="birefnet-general",
                    help="rembg model: birefnet-general (best), birefnet-general-lite, isnet-general-use, u2netp (tiny, for tests)")
    ap.add_argument("--smooth", action="store_true", help="temporal median on the matte (good for sleeping)")
    ap.add_argument("--facing", choices=["left", "right"], default="right", help="which way she faces in the clip")
    ap.add_argument("--align", choices=["union", "track", "each"],
                    help="cropping: union (still camera), track (walk clips), each (separate photos). Default picks for you")
    ap.add_argument("--mirror", action="store_true", help="draw her mirrored in the app")
    ap.add_argument("--pingpong", action="store_true", help="loop forward then backward (short clips that don't loop cleanly)")
    ap.add_argument("--dock", choices=["left", "right"],
                    help="she is cut off by the camera frame on this side: the app puts that side flush with the screen edge")
    ap.add_argument("--repack", action="store_true", help="re-pack existing work/<name>/cutout frames (after hand edits)")
    ap.add_argument("--out", type=Path,
                    help="put the <name> sprite folder in this folder instead of public/dog/ (e.g. a scene folder)")
    args = ap.parse_args()
    if args.out:
        global OUT_ROOT
        OUT_ROOT = args.out.expanduser().resolve()

    work = WORK_ROOT / args.name
    cutouts = work / "cutout"
    if not args.repack:
        if not args.inputs:
            ap.error("give a video or photos")
        missing = [p for p in args.inputs if not p.exists()]
        if missing:
            ap.error(f"not found: {', '.join(map(str, missing))}")
        photos = all(is_image(p) for p in args.inputs)
        if not photos and len(args.inputs) > 1:
            ap.error("give one video, or only photos")
        raw = work / "raw"
        if raw.exists():
            shutil.rmtree(raw)
        if photos:
            frames = import_photos(args.inputs, raw)
            print(f"  {len(frames)} photo(s)")
        else:
            frames = extract_frames(args.inputs[0], raw, args.fps, args.start, args.end)
            print(f"  {len(frames)} frames from {args.inputs[0].name}")
        (work / "source").write_text("photos" if photos else "video")
        save_cutouts(matte(frames, args.model, args.smooth), cutouts)
    source = (work / "source").read_text() if (work / "source").exists() else "video"
    align = args.align or ("each" if source == "photos" else "track" if args.name == "walk" else "union")
    out = pack(cutouts, args.name, args.height, args.fps, args.facing, align)
    if args.mirror or args.dock or args.pingpong:
        m = json.loads((out / "manifest.json").read_text())
        if args.mirror:
            m["mirror"] = True
        if args.dock:
            m["dock"] = args.dock
        if args.pingpong:
            m["pingpong"] = True
        (out / "manifest.json").write_text(json.dumps(m, indent=2) + "\n")
    print(f"  wrote {out.relative_to(ROOT)}  (check preview.webp)")


if __name__ == "__main__":
    main()
