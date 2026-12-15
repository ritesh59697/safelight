#!/usr/bin/env bash
# Regenerates the sealed files the Rust tests use, from the small committed images in testvectors/.
set -euo pipefail
cd "$(dirname "$0")/.."
out=testvectors/contract; mkdir -p "$out"
seal() { python3 tools/seal.py "$@"; }
seal testvectors/a.bmp testvectors/a.bmp 16 $out/honest_16.json
seal testvectors/a.bmp testvectors/b.bmp 16 $out/swap_16.json
seal testvectors/a.bmp testvectors/b.bmp 8 $out/swap_8.json
seal testvectors/a.bmp testvectors/b.bmp 32 $out/swap_32.json
seal testvectors/a.bmp testvectors/a.bmp 16 $out/noise_16.json --noise 0.5
seal testvectors/a.bmp testvectors/a.bmp 16 $out/rogue_16.json --rogue-keys
