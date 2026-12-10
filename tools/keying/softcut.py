"""Cut her out of one photo with soft fur edges.

    uv run softcut.py PHOTO OUT.png [--crop x0 y0 x1 y1] [--band PX]

BiRefNet finds her; then closed-form matting solves the real transparency in
a band around the outline (individual hairs stay see-through), and the
background's colour is removed from those hairs so there's no halo. The
output is trimmed to the same box as a plain BiRefNet cut, so coordinates
measured on one fit the other.
"""

import argparse
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps
from pymatting import estimate_alpha_cf, estimate_foreground_ml
from rembg import new_session, remove

from key import largest_component


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("photo", type=Path)
    ap.add_argument("out", type=Path)
    ap.add_argument("--crop", type=int, nargs=4, metavar=("X0", "Y0", "X1", "Y1"))
    ap.add_argument("--band", type=int, default=10, help="half-width of the soft band, px (default 10)")
    args = ap.parse_args()

    im = ImageOps.exif_transpose(Image.open(args.photo)).convert("RGB")
    if args.crop:
        im = im.crop(tuple(args.crop))
    rgb = np.array(im)
    mask = largest_component(np.array(remove(im, session=new_session("birefnet-general"),
                                             only_mask=True, post_process_mask=False)))
    ys, xs = np.nonzero(mask)
    box = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)

    k = np.ones((3, 3), np.uint8)
    solid = (mask > 127).astype(np.uint8)
    # Where the photo's edge cuts her off there is no outline to soften.
    padded = cv2.copyMakeBorder(solid, args.band, args.band, args.band, args.band, cv2.BORDER_REPLICATE)
    inner = cv2.erode(padded, k, iterations=args.band)[args.band:-args.band, args.band:-args.band]
    outer = cv2.dilate(solid, k, iterations=args.band)
    trimap = np.where(inner > 0, 1.0, np.where(outer > 0, 0.5, 0.0))

    img = rgb.astype(np.float64) / 255
    alpha = estimate_alpha_cf(img, trimap)
    alpha = np.clip((alpha - 0.04) / 0.92, 0, 1)            # drop faint haze, keep hairs
    fg = np.clip(estimate_foreground_ml(img, alpha), 0, 1)
    a8 = largest_component((alpha * 255).astype(np.uint8))
    rgba = np.dstack([(fg * 255).astype(np.uint8), a8])
    Image.fromarray(rgba, "RGBA").crop(box).save(args.out)
    soft = ((a8 > 8) & (a8 < 247)).sum() / max(1, (a8 > 8).sum())
    print(f"{args.out.name}: {box[2] - box[0]}x{box[3] - box[1]}, {soft:.1%} of her pixels are soft edge")


if __name__ == "__main__":
    main()
