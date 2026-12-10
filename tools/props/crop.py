"""Trim the rendered props to their pixels and shift props.json coordinates.

    uv run --project tools/keying python tools/props/crop.py public/props
"""
import json
import sys
from pathlib import Path

from PIL import Image

d = Path(sys.argv[1])
meta = json.loads((d / "props.json").read_text())


def crop(entry, files, pad=4):
    if entry.get("cropped"):            # build_props.py writes a fresh entry when it re-renders
        return 0, 0
    entry["cropped"] = True
    ims = [Image.open(d / f) for f in files]
    boxes = [im.getchannel("A").point(lambda a: 255 if a > 40 else 0).getbbox() for im in ims]
    x0 = max(0, min(b[0] for b in boxes) - pad)
    y0 = max(0, min(b[1] for b in boxes) - pad)
    x1 = min(ims[0].width, max(b[2] for b in boxes) + pad)
    y1 = min(ims[0].height, max(b[3] for b in boxes) + pad)
    for im, f in zip(ims, files):
        im = im.crop((x0, y0, x1, y1))
        # Soft shadows reach past the crop: shift alpha down by whatever is
        # left at the border, so they fade to nothing instead of ending in a box.
        a = im.getchannel("A")
        w, h = a.size
        rim = max(a.crop(b).getextrema()[1] for b in ((0, 0, w, 1), (0, h - 1, w, h), (0, 0, 1, h), (w - 1, 0, w, h)))
        if 0 < rim < 200:
            im.putalpha(a.point(lambda v, r=rim: max(0, round((v - r) * 255 / (255 - r)))))
        im.save(d / f, optimize=True)
    entry["size"] = [x1 - x0, y1 - y0]
    return x0, y0


kb = meta["keyboard"]
ox, oy = crop(kb, [kb["file"], kb["pressed"]])
for k in kb["keys"]:
    for field in ("center",):
        k[field] = [k[field][0] - ox, k[field][1] - oy]
    for field in ("top", "hull"):
        k[field] = [[p[0] - ox, p[1] - oy] for p in k[field]]
crop(meta["mouse"], [meta["mouse"]["file"]])
crop(meta["bed"], [meta["bed"]["file"], meta["bed"]["blanket"], meta["bed"]["front"]])
(d / "props.json").write_text(json.dumps(meta, indent=1) + "\n")
print({k: v["size"] for k, v in meta.items() if isinstance(v, dict)})
