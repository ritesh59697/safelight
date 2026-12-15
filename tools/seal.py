"""Independent seller side: seals 24-bit BMP photos into test fixtures.

seal.py PREVIEW.bmp SENT.bmp SIDE OUT.json [--noise]
PREVIEW and SENT are the same file for an honest seller. --noise keeps every
tile's average but scrambles its pixels (the known limit of the check).
"""
import argparse, hashlib, json, os, random, struct

def sha(b): return hashlib.sha256(b).digest()

def read_bmp(path):
    d = open(path, "rb").read()
    off, (w, h), bpp = struct.unpack_from("<I", d, 10)[0], struct.unpack_from("<ii", d, 18), struct.unpack_from("<H", d, 28)[0]
    n = bpp // 8
    assert n in (3, 4), f"unsupported depth {bpp}"
    stride, H = (w * n + 3) // 4 * 4, abs(h)
    row = lambda y: off + (H - 1 - y if h > 0 else y) * stride
    return w, H, lambda x, y: bytes(d[row(y) + x * n + c] for c in (2, 1, 0))

def tiles(path, side):
    w, h, px = read_bmp(path)
    return [b"".join(px(x + i, y + j) for j in range(side) for i in range(side))
            for y in range(0, h - side + 1, side) for x in range(0, w - side + 1, side)]

def average(t): return bytes(sum(t[c::3]) // (len(t) // 3) for c in range(3))

def scramble(t):
    p = [t[i:i + 3] for i in range(0, len(t), 3)]
    random.shuffle(p)
    return b"".join(p)

def encrypt(key, i, t):
    s = b"".join(sha(key + struct.pack(">II", i, c)) for c in range((len(t) + 31) // 32))
    return bytes(a ^ b for a, b in zip(t, s))

def levels(leaves):
    out = [leaves]
    while len(out[-1]) > 1:
        l = out[-1]
        if len(l) % 2: l = l + [bytes(32)]; out[-1] = l
        out.append([sha(b"\x01" + l[i] + l[i + 1]) for i in range(0, len(l), 2)])
    return out

a = argparse.ArgumentParser()
a.add_argument("preview"); a.add_argument("sent"); a.add_argument("side", type=int); a.add_argument("out"); a.add_argument("--noise", action="store_true")
a = a.parse_args()
shown, sent = tiles(a.preview, a.side), tiles(a.sent, a.side)
assert len(shown) == len(sent), "photos must be the same size"
if a.noise: sent = [scramble(t) for t in sent]
key = os.urandom(32)
prev = [average(t) for t in shown]
ciph = [encrypt(key, i, t) for i, t in enumerate(sent)]
tree = levels([sha(b"\x00" + struct.pack(">I", i) + p + c) for i, (p, c) in enumerate(zip(prev, ciph))])
path = lambda i: [l[(i >> d) ^ 1].hex() for d, l in enumerate(tree[:-1])]
bad = [i for i, t in enumerate(sent) if average(t) != prev[i]]
json.dump({"side": a.side, "key": key.hex(), "root": tree[-1][0].hex(), "bad": bad,
           "tiles": [{"preview": p.hex(), "cipher": c.hex(), "path": path(i)} for i, (p, c) in enumerate(zip(prev, ciph))]}, open(a.out, "w"))
print(f"{a.out}: {len(sent)} tiles, {len(bad)} provably wrong")
