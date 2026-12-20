"""Make the web-size site images from the full-size originals saved from the GoDaddy site.

Usage: python3 -I site/tools/images.py <folder with the originals>
Writes WebP files into assets/img/. Crops copy GoDaddy's own crop settings (cr=t,l,w,h in %),
so every photo is framed the way it is on moonautodetailing.com.
"""
import sys, os, json
from PIL import Image, ImageOps

SRC = sys.argv[1]
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "assets", "img")
os.makedirs(OUT, exist_ok=True)
MANIFEST = json.load(open(os.path.join(ROOT, "site", "images.json")))

def crop(im, c):
    if not c:
        return im
    t, l, w, h = c
    W, H = im.size
    return im.crop((round(W * l / 100), round(H * t / 100), round(W * (l + w) / 100), round(H * (t + h) / 100)))

made = {}
for name, spec in MANIFEST.items():
    src = spec["src"]
    im = Image.open(os.path.join(ROOT, src[5:]) if src.startswith("repo:") else os.path.join(SRC, src))
    im = ImageOps.exif_transpose(im)
    # keep see-through parts of PNGs (GoDaddy shows them on the page background)
    keep_alpha = spec.get("alpha", False) or im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
    im = im.convert("RGBA" if keep_alpha else "RGB")
    im = crop(im, spec.get("crop"))
    if spec.get("trim"):
        im = im.crop(im.getchannel("A").getbbox())  # GoDaddy shows the logo cropped to its edges
    sizes = []
    for w in spec["widths"]:
        w = min(w, im.size[0])
        if w in sizes:
            continue
        h = round(im.size[1] * w / im.size[0])
        if spec.get("aspect"):
            h = round(w / spec["aspect"])
            r = im.copy()
            # centre-crop to the aspect GoDaddy shows
            sw, sh = r.size
            if sw / sh > spec["aspect"]:
                nw = round(sh * spec["aspect"]); r = r.crop(((sw - nw) // 2, 0, (sw - nw) // 2 + nw, sh))
            else:
                nh = round(sw / spec["aspect"]); r = r.crop((0, (sh - nh) // 2, sw, (sh - nh) // 2 + nh))
            out = r.resize((w, h), Image.LANCZOS)
        else:
            out = im.resize((w, h), Image.LANCZOS)
        fmt = spec.get("fmt", "webp")
        fn = f"{name}-{w}.{fmt}"
        if fmt == "webp":
            out.save(os.path.join(OUT, fn), "WEBP", quality=spec.get("q", 80), method=6)
        elif fmt == "jpg":
            out.convert("RGB").save(os.path.join(OUT, fn), "JPEG", quality=spec.get("q", 82), optimize=True, progressive=True)
        else:
            out.save(os.path.join(OUT, fn), "PNG", optimize=True)
        sizes.append(w)
        last = (w, h)
    made[name] = {"widths": sizes, "w": last[0], "h": last[1]}
    print(name, sizes, last)
json.dump(made, open(os.path.join(ROOT, "site", "images.built.json"), "w"), indent=1)
