"""Render the Sunday orb (radial gradient #FFFFFF → #FFC2B0 → #FF4D3D → #6E0F0A + red glow) to PNGs.
Pure numpy + zlib; no image libraries needed."""
import struct
import sys
import zlib
from pathlib import Path

import numpy as np

STOPS = [(0.0, (255, 255, 255)), (0.28, (255, 194, 176)), (0.62, (255, 77, 61)), (1.0, (110, 15, 10))]


def grad(t):
    t = np.clip(t, 0, 1)
    out = np.zeros(t.shape + (3,))
    for (a, ca), (b, cb) in zip(STOPS, STOPS[1:]):
        m = (t >= a) & (t <= b)
        f = ((t - a) / (b - a))[..., None]
        out[m] = (np.array(ca) * (1 - f) + np.array(cb) * f)[m]
    return out


def orb(size, glow=True, pad=0.16):
    y, x = np.mgrid[0:size, 0:size] + 0.5
    c = size / 2
    r = size * (0.5 - pad) if glow else size * 0.47
    # light source upper-left
    d_core = np.hypot(x - (c - r * 0.32), y - (c - r * 0.38)) / (r * 1.25)
    d = np.hypot(x - c, y - c)
    rgb = grad(d_core)
    alpha = np.clip(r + 0.5 - d, 0, 1)
    if glow:
        g = np.exp(-((d - r).clip(0) / (size * 0.11)) ** 2) * 0.55
        ga = np.where(d > r, g, 0)
        rgb = np.where((d > r)[..., None], np.array([255, 69, 58]), rgb)
        alpha = np.maximum(alpha, ga)
    img = np.dstack([rgb, alpha[..., None] * 255]).astype(np.uint8)
    return img


def png(img, path):
    h, w, _ = img.shape
    raw = b"".join(b"\x00" + img[i].tobytes() for i in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + \
        chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    Path(path).write_bytes(data)


out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
for name, s in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)]:
    png(orb(s), out / name)
png(orb(44, glow=False), out / "tray.png")
png(orb(256), out / "orb-notify.png")
print("icons written")
