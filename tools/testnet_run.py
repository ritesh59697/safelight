"""Plays a cheating sale and an honest sale against the deployed contract.

testnet_run.py --config-dir DIR --contract ID --price STROOPS --reveal SEC --dispute SEC --out receipts.json
               --cheat SEALED.json --honest SEALED.json [--network testnet]
Needs `photographer` and `client` identities in DIR. Prints addresses and hashes only.
"""
import argparse, hashlib, json, re, subprocess, time

p = argparse.ArgumentParser()
for f in ("config-dir", "contract", "out", "cheat", "honest"): p.add_argument("--" + f, required=True)
for f in ("price", "reveal", "dispute"): p.add_argument("--" + f, type=int, required=True)
p.add_argument("--network", default="testnet")
a = p.parse_args()
base = ["stellar", "--config-dir", a.config_dir]
log = []

def run(*args):
    r = subprocess.run(base + list(args), capture_output=True, text=True)
    return r.returncode, r.stdout.strip(), r.stderr

def must(*args):
    code, out, err = run(*args)
    if code: raise SystemExit(err[-1500:])
    return out

def call(who, step, fn, *args, contract=None, expect_error=None, read=False):
    send = ["--send", "no"] if read else ["--send", "yes"]
    code, out, err = run("contract", "invoke", "--id", contract or a.contract, "--source", who, "--network", a.network, *send, "--", fn, *args)
    if expect_error:
        found = re.search(r"Error\(Contract, #(\d+)\)", err)
        assert code and found and int(found[1]) == expect_error, err[-1500:]
        print(f"  {step}: refused with contract error #{found[1]}"); log.append({"step": step, "refused": int(found[1])}); return
    if code: raise SystemExit(f"{step} failed\n{err[-2500:]}")
    if not read:
        h = re.search(r"\b[0-9a-f]{64}\b", err)
        print(f"  {step}: {h[0] if h else 'no hash found'}"); log.append({"step": step, "tx": h and h[0]})
    return json.loads(out) if out and out != "null" else None

addr = {n: must("keys", "address", n) for n in ("photographer", "client")}
token = must("contract", "id", "asset", "--asset", "native", "--network", a.network)
held = lambda: int(call("client", "", "balance", "--id", a.contract, contract=token, read=True))

def open_sale(name, f):
    print(name)
    terms = dict(seller=addr["photographer"], buyer=addr["client"], token=token, price=str(a.price), root=f["root"],
                 key_hash=hashlib.sha256(bytes.fromhex(f["key"])).hexdigest(), tiles=len(f["tiles"]), side=f["side"],
                 reveal_window=a.reveal, dispute_window=a.dispute)
    i = str(call("photographer", f"{name}: list", "list", "--terms", json.dumps(terms)))
    call("client", f"{name}: pay", "pay", "--id", i)
    assert held() == a.price, "price is not locked"
    call("photographer", f"{name}: reveal key", "reveal", "--id", i, "--key", f["key"])
    return i

def dispute(step, f, i, tile, **kw):
    t = f["tiles"][tile]
    call("client", step, "dispute", "--id", i, "--index", str(tile), "--preview", t["preview"], "--tile_key_hash", t["key_hash"],
         "--cipher", t["cipher"], "--path", json.dumps(t["path"]), **kw)

def close(i, state):
    s = call("client", "", "sale", "--id", i, read=True)
    assert s["state"] == state and held() == 0, s
    print(f"  final state: {state}, contract holds 0")

cheat, honest = json.load(open(a.cheat)), json.load(open(a.honest))
i = open_sale("cheating sale", cheat)
dispute("cheating sale: refund", cheat, i, cheat["bad"][0]); close(i, "Refunded")

i = open_sale("honest sale", honest)
dispute("honest sale: false complaint", honest, i, len(honest["tiles"]) // 2, expect_error=9)
call("photographer", "honest sale: collect too early", "settle", "--id", i, expect_error=6)
deadline = int(call("client", "", "sale", "--id", i, read=True)["deadline"])
time.sleep(max(0, deadline - time.time()) + 10)
call("photographer", "honest sale: photographer paid", "settle", "--id", i); close(i, "Settled")
json.dump({"network": a.network, "contract": a.contract, "token": token, **addr, "price_stroops": a.price, "steps": log}, open(a.out, "w"), indent=1)
