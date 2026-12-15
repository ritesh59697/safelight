"""Independent seller side: seals 24-bit BMP photos into test fixtures.

seal.py PREVIEW.bmp SENT.bmp SIDE OUT.json [--noise SHARE] [--rogue-keys] [--key HEX]
PREVIEW and SENT are the same file for an honest seller. Cheats:
  --noise SHARE   scramble the pixels of that share of tiles, keeping their averages
  --rogue-keys    commit to tile keys the master key does not produce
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

def encrypt(tile_key, t):
    s = b"".join(sha(tile_key + struct.pack(">I", c)) for c in range((len(t) + 31) // 32))
    return bytes(a ^ b for a, b in zip(t, s))

def levels(leaves):
    out = [leaves]
    while len(out[-1]) > 1:
        l = out[-1]
        if len(l) % 2: l = l + [bytes(32)]; out[-1] = l
        out.append([sha(b"\x01" + l[i] + l[i + 1]) for i in range(0, len(l), 2)])
    return out

a = argparse.ArgumentParser()
a.add_argument("preview"); a.add_argument("sent"); a.add_argument("side", type=int); a.add_argument("out"); a.add_argument("--noise", type=float, default=0); a.add_argument("--rogue-keys", action="store_true"); a.add_argument("--key", help="32-byte master key as hex (default: random)")
a = a.parse_args()
shown, sent = tiles(a.preview, a.side), tiles(a.sent, a.side)
assert len(shown) == len(sent), "photos must be the same size"
junk = set(random.sample(range(len(sent)), round(len(sent) * a.noise)))
sent = [scramble(t) if i in junk else t for i, t in enumerate(sent)]
key = bytes.fromhex(a.key) if a.key else os.urandom(32)
prev = [average(t) for t in shown]
tkeys = [os.urandom(32) if a.rogue_keys else sha(key + struct.pack(">I", i)) for i in range(len(sent))]
ciph = [encrypt(k, t) for k, t in zip(tkeys, sent)]
tree = levels([sha(b"\x00" + struct.pack(">I", i) + p + sha(k) + c) for i, (p, k, c) in enumerate(zip(prev, tkeys, ciph))])
path = lambda i: [l[(i >> d) ^ 1].hex() for d, l in enumerate(tree[:-1])]
bad = [i for i, t in enumerate(sent) if a.rogue_keys or average(t) != prev[i]]
width = read_bmp(a.preview)[0] // a.side
json.dump({"side": a.side, "columns": width, "junk": sorted(junk), "tile_keys": [k.hex() for k in tkeys], "key": key.hex(), "root": tree[-1][0].hex(), "bad": bad,
           "tiles": [{"preview": p.hex(), "key_hash": sha(k).hex(), "cipher": c.hex(), "path": path(i)} for i, (p, k, c) in enumerate(zip(prev, tkeys, ciph))]}, open(a.out, "w"))
print(f"{a.out}: {len(sent)} tiles, {len(bad)} provably wrong")
