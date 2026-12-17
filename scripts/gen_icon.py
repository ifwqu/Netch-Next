#!/usr/bin/env python3
"""Generate the Netch Next icon set from the upstream Netch icon (scripts/netch-icon.png)
without any third-party deps.

The source is the original Netch artwork (blue shutter + yellow lightning bolt, 256x256 RGBA).
Pure-Python PNG decode -> premultiplied area resampling -> PNGs, a multi-size Windows .ico
(PNG for 256px, 32-bit DIB below), the README logo and the UI favicon / in-app logo.
"""
import os
import struct
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "src-tauri", "icons")
DOCS_DIR = os.path.join(ROOT, "docs")
UI_DIR = os.path.join(ROOT, "ui")
SOURCE = os.path.join(ROOT, "scripts", "netch-icon.png")


def read_png(path):
    data = open(path, "rb").read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos = 8
    idat = b""
    w = h = ctype = 0
    while pos < len(data):
        ln = struct.unpack(">I", data[pos:pos + 4])[0]
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + ln]
        pos += 12 + ln
        if tag == b"IHDR":
            w, h, depth, ctype, _c, _f, inter = struct.unpack(">IIBBBBB", body)
            assert depth == 8 and ctype == 6 and inter == 0, "expected 8-bit RGBA non-interlaced PNG"
        elif tag == b"IDAT":
            idat += body
        elif tag == b"IEND":
            break
    raw = zlib.decompress(idat)
    ch = 4
    stride = w * ch
    rows = []
    prev = bytes(stride)
    i = 0
    for _y in range(h):
        ft = raw[i]
        i += 1
        line = bytearray(raw[i:i + stride])
        i += stride
        if ft == 1:
            for x in range(ch, stride):
                line[x] = (line[x] + line[x - ch]) & 255
        elif ft == 2:
            for x in range(stride):
                line[x] = (line[x] + prev[x]) & 255
        elif ft == 3:
            for x in range(stride):
                a = line[x - ch] if x >= ch else 0
                line[x] = (line[x] + ((a + prev[x]) >> 1)) & 255
        elif ft == 4:
            for x in range(stride):
                a = line[x - ch] if x >= ch else 0
                b = prev[x]
                c = prev[x - ch] if x >= ch else 0
                pa = abs(b - c)
                pb = abs(a - c)
                pc = abs(a + b - 2 * c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[x] = (line[x] + pr) & 255
        rows.append(bytes(line))
        prev = rows[-1]
    return w, h, b"".join(rows)


def resize_area(src, sw, sh, size):
    """Premultiplied area (box) filter resize from sw x sh RGBA to size x size RGBA."""
    out = bytearray(size * size * 4)
    fx = sw / float(size)
    fy = sh / float(size)
    for dy in range(size):
        y0 = dy * fy
        y1 = (dy + 1) * fy
        sy0 = int(y0)
        sy1 = min(sh, int(y1) + (0 if y1 == int(y1) else 1))
        wy = []
        for sy in range(sy0, sy1):
            ov = min(y1, sy + 1.0) - max(y0, float(sy))
            if ov > 0:
                wy.append((sy, ov))
        for dx in range(size):
            x0 = dx * fx
            x1 = (dx + 1) * fx
            sx0 = int(x0)
            sx1 = min(sw, int(x1) + (0 if x1 == int(x1) else 1))
            sa_sum = 0.0
            pr = pg = pb = 0.0
            for sy, oy in wy:
                row = sy * sw * 4
                for sx in range(sx0, sx1):
                    ox = min(x1, sx + 1.0) - max(x0, float(sx))
                    if ox <= 0:
                        continue
                    w = ox * oy
                    si = row + sx * 4
                    a = src[si + 3]
                    if a:
                        wa = w * a
                        sa_sum += wa
                        pr += src[si] * wa
                        pg += src[si + 1] * wa
                        pb += src[si + 2] * wa
            oi = (dy * size + dx) * 4
            if sa_sum > 0.0:
                out[oi] = min(255, max(0, int(round(pr / sa_sum))))
                out[oi + 1] = min(255, max(0, int(round(pg / sa_sum))))
                out[oi + 2] = min(255, max(0, int(round(pb / sa_sum))))
                out[oi + 3] = min(255, max(0, int(round(sa_sum / (fx * fy)))))
    return bytes(out)


def png_bytes(size, rgba):
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(rgba[y * stride:(y + 1) * stride])
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )


def dib_bytes(size, rgba):
    """32-bit BGRA bottom-up DIB + AND mask for ICO."""
    header = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0, 0, 0, 0, 0, 0)
    xor = bytearray()
    for y in range(size - 1, -1, -1):
        row = rgba[y * size * 4:(y + 1) * size * 4]
        for x in range(size):
            r, g, b, a = row[x * 4:x * 4 + 4]
            xor.extend((b, g, r, a))
    mask_stride = ((size + 31) // 32) * 4
    mask = bytes(mask_stride * size)
    return header + bytes(xor) + mask


def ico_bytes(images):
    """images: list of (size, png_or_dib_bytes, is_png)."""
    count = len(images)
    out = bytearray(struct.pack("<HHH", 0, 1, count))
    offset = 6 + 16 * count
    entries = []
    for size, data, _is_png in images:
        w = 0 if size >= 256 else size
        entries.append(struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(data), offset))
        offset += len(data)
    for e in entries:
        out.extend(e)
    for _size, data, _is_png in images:
        out.extend(data)
    return bytes(out)


def main():
    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(DOCS_DIR, exist_ok=True)
    sw, sh, src = read_png(SOURCE)
    cache = {}

    def get(size):
        if size not in cache:
            cache[size] = src if (size == sw == sh) else resize_area(src, sw, sh, size)
        return cache[size]

    for name, size in [("32x32.png", 32), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)]:
        path = os.path.join(ICON_DIR, name)
        with open(path, "wb") as f:
            f.write(png_bytes(size, get(size)))
        print("wrote", os.path.relpath(path, ROOT), f"{size}x{size}")

    with open(os.path.join(DOCS_DIR, "logo.png"), "wb") as f:
        f.write(png_bytes(256, get(256)))
    print("wrote docs/logo.png 256x256")

    with open(os.path.join(UI_DIR, "favicon.png"), "wb") as f:
        f.write(png_bytes(32, get(32)))
    with open(os.path.join(UI_DIR, "logo.png"), "wb") as f:
        f.write(png_bytes(256, get(256)))
    print("wrote ui/favicon.png 32x32 + ui/logo.png 256x256")

    images = []
    for size in (256, 128, 64, 48, 32, 16):
        rgba = get(size)
        if size >= 256:
            images.append((size, png_bytes(size, rgba), True))
        else:
            images.append((size, dib_bytes(size, rgba), False))
    with open(os.path.join(ICON_DIR, "icon.ico"), "wb") as f:
        f.write(ico_bytes(images))
    print("wrote src-tauri/icons/icon.ico (256..16)")


if __name__ == "__main__":
    main()
