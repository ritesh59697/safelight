"""Independent buyer side: check a sealed photo BEFORE paying.

inspect_tiles.py SEALED.json --at X,Y [--at X,Y ...] --radius R --random N [--bmp OUT.bmp]

X,Y are fractions of the photo (0.5,0.5 is the centre), like a tap on the preview.
The buyer code sees only public data plus the tile keys the seller opens.
The check proves the opened tiles are the committed ones. Whether they look like
a sharp photo is judged by a person, so the result is also drawn as a picture.
"""
import argparse, hashlib, json, secrets, struct

def sha(b): return hashlib.sha256(b).digest()

def root_of(tiles):
    level = [sha(b"\x00" + struct.pack(">I", i) + p + k + c) for i, (p, k, c) in enumerate(tiles)]
    while len(level) > 1:
        if len(level) % 2: level.append(bytes(32))
        level = [sha(b"\x01" + level[i] + level[i + 1]) for i in range(0, len(level), 2)]
    return level[0]

def check(tiles, root, side, picks, open_tile):
    """Returns the opened tiles, or raises if the seller cheated or refused."""
    if root_of(tiles) != root: raise SystemExit("STOP: the files do not match the on-chain root")
    if any(len(c) != side * side * 3 for _, _, c in tiles): raise SystemExit("STOP: a tile has the wrong size")
    out = {}
    for i in picks:
        preview, key_hash, cipher = tiles[i]
        key = open_tile(i)
        if sha(key) != key_hash: raise SystemExit(f"STOP: tile {i} was opened with the wrong key")
        stream = b"".join(sha(key + struct.pack(">I", n)) for n in range((len(cipher) + 31) // 32))
        plain = bytes(a ^ b for a, b in zip(cipher, stream))
        if bytes(sum(plain[c::3]) // (side * side) for c in range(3)) != preview:
            raise SystemExit(f"STOP: tile {i} does not match its preview")
        out[i] = plain
    return out

def draw(path, tiles, opened, side, cols):
    rows = len(tiles) // cols
    w, h = cols * side, rows * side
    body = bytearray()
    for y in range(h - 1, -1, -1):
        line = bytearray()
        for c in range(cols):
            i = y // side * cols + c
            o = y % side * side * 3
            line += opened[i][o:o + side * 3] if i in opened else tiles[i][0] * side
        line[0::3], line[2::3] = line[2::3], line[0::3]
        body += line + bytes(-len(line) % 4)
    open(path, "wb").write(b"BM" + struct.pack("<IHHI", 54 + len(body), 0, 0, 54)
                           + struct.pack("<IiiHHIIiiII", 40, w, h, 1, 24, 0, len(body), 0, 0, 0, 0) + body)

if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("sealed"); a.add_argument("--at", action="append", default=[])
    a.add_argument("--radius", type=int, default=0); a.add_argument("--random", type=int, default=0); a.add_argument("--bmp")
    a = a.parse_args()
    f = json.load(open(a.sealed))
    h = bytes.fromhex
    tiles = [(h(t["preview"]), h(t["key_hash"]), h(t["cipher"])) for t in f["tiles"]]
    cols, rows = f["columns"], len(tiles) // f["columns"]
    picks = set()
    for spot in a.at:
        fx, fy = map(float, spot.split(","))
        cx, cy = min(int(fx * cols), cols - 1), min(int(fy * rows), rows - 1)
        picks |= {y * cols + x for y in range(max(0, cy - a.radius), min(rows, cy + a.radius + 1))
                  for x in range(max(0, cx - a.radius), min(cols, cx + a.radius + 1))}
    rng = secrets.SystemRandom()
    picks |= set(rng.sample([i for i in range(len(tiles)) if i not in picks], a.random))
    opened = check(tiles, h(f["root"]), f["side"], sorted(picks), lambda i: h(f["tile_keys"][i]))
    hit = len(picks & set(f["junk"]))
    print(f"{a.sealed}: opened {len(opened)} of {len(tiles)} tiles ({len(opened)/len(tiles):.1%}), all committed. Scrambled ones shown to the buyer: {hit}")
    if a.bmp: draw(a.bmp, tiles, opened, f["side"], cols)
