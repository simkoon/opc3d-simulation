"""Export the OpenILT ICCAD-13 SOCS focus kernels into the LKB1 test-data format.

Reads the two ``.pt`` files that the OPC Studio package ships (kernels and
scales of the "focus" bank), checks their SHA256 against the table in the
package's ``PROVENANCE.md``, and writes

    tests/golden/kernels/focus_n24.bin    little-endian, see below
    tests/golden/kernels/focus_n24.json   provenance and checksums

LKB1 layout (all little-endian)::

    magic   4 bytes  "LKB1"
    n, h, w 3 x u32  (24, 35, 35)
    scales  n x f32
    data    n x h x w x (re f32, im f32), row-major, DC at (h // 2, w // 2)

Run it with the OPC Studio virtual environment (never installs anything)::

    "$OPC_STUDIO_PYTHON" -I -B tools/golden/export_kernels.py          # write
    "$OPC_STUDIO_PYTHON" -I -B tools/golden/export_kernels.py --check  # compare

``--check`` writes nothing: it recomputes the bank and exits 1 unless the
committed ``.bin`` is byte-identical. CI does not run this script; it only reads
the committed files.

Security: the ``.pt`` files are pickle based, so they are read with
``torch.load(..., weights_only=True)`` only, from bytes whose SHA256 was
compared with ``PROVENANCE.md`` first. No path of this machine is written to
any output file.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import struct
import sys
from importlib.resources import files
from pathlib import Path

import numpy as np
import torch

SCRIPT = "tools/golden/export_kernels.py"
ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "tests" / "golden" / "kernels"
BIN_NAME = "focus_n24.bin"
JSON_NAME = "focus_n24.json"

N_KERNELS = 24
KERNEL_HW = 35
UPSTREAM_REPO = "https://github.com/OpenOPC/OpenILT"
UPSTREAM_COMMIT = "dabb97c6ca3dfd159362e48273c436444c77353b"
KERNELS_PT = "focus.pt"
SCALES_PT = "scales_focus.pt"


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def provenance_hashes(text: str) -> dict[str, str]:
    """Shipped-file SHA256 values of PROVENANCE.md (rows that start with the bare file name)."""
    found: dict[str, str] = {}
    for line in text.splitlines():
        m = re.match(r"^\|\s*`([A-Za-z_]+\.pt)`\s*\|\s*`([0-9a-f]{64})`\s*\|\s*$", line)
        if m:
            found[m.group(1)] = m.group(2)
    return found


def upstream_hashes(text: str) -> dict[str, str]:
    """Upstream raw-file SHA256 values listed in PROVENANCE.md (not recomputable here)."""
    found: dict[str, str] = {}
    for line in text.splitlines():
        m = re.match(r"^\|\s*`(kernel/[a-z]+/[A-Za-z_]+\.pt)`\s*\|\s*`([0-9a-f]{64})`\s*\|\s*$", line)
        if m:
            found[m.group(1)] = m.group(2)
    return found


def load_tensor(raw: bytes) -> torch.Tensor:
    # weights_only=True is mandatory: the files are pickle based (T-01-16).
    return torch.load(io.BytesIO(raw), map_location="cpu", weights_only=True)


def build() -> tuple[bytes, dict]:
    data_dir = files("opc_studio.ilt.optics") / "data"
    prov = (data_dir / "PROVENANCE.md").read_text(encoding="utf-8")
    expected = provenance_hashes(prov)
    upstream = upstream_hashes(prov)
    raw_k = (data_dir / KERNELS_PT).read_bytes()
    raw_s = (data_dir / SCALES_PT).read_bytes()
    for name, raw in ((KERNELS_PT, raw_k), (SCALES_PT, raw_s)):
        want = expected.get(name)
        got = sha256(raw)
        if want is None:
            sys.exit(f"STOP: PROVENANCE.md has no SHA256 row for {name}")
        if want != got:
            sys.exit(f"STOP: SHA256 of {name} differs from PROVENANCE.md ({got} != {want})")

    k = load_tensor(raw_k)
    s = load_tensor(raw_s)
    if k.dtype != torch.complex64 or tuple(k.shape[1:]) != (KERNEL_HW, KERNEL_HW):
        sys.exit(f"STOP: unexpected kernel tensor {k.dtype} {tuple(k.shape)}")
    if s.dtype != torch.float32 or s.ndim != 1 or s.shape[0] != k.shape[0]:
        sys.exit(f"STOP: unexpected scales tensor {s.dtype} {tuple(s.shape)}")
    if k.shape[0] < N_KERNELS:
        sys.exit(f"STOP: bank holds {k.shape[0]} kernels, need {N_KERNELS}")
    kn = np.ascontiguousarray(k[:N_KERNELS].numpy())
    sn = np.ascontiguousarray(s[:N_KERNELS].numpy())
    if not (np.isfinite(kn.real).all() and np.isfinite(kn.imag).all() and np.isfinite(sn).all()):
        sys.exit("STOP: kernels or scales contain NaN or Inf")

    header = b"LKB1" + struct.pack("<III", N_KERNELS, KERNEL_HW, KERNEL_HW)
    body_s = sn.astype("<f4").tobytes()
    body_k = kn.astype("<c8").view("<f4").tobytes()  # (re, im) interleaved, row-major
    blob = header + body_s + body_k
    expected_len = 16 + 4 * N_KERNELS + 8 * N_KERNELS * KERNEL_HW * KERNEL_HW
    assert len(blob) == expected_len, (len(blob), expected_len)

    c = KERNEL_HW // 2
    clear = float(np.sum(sn.astype(np.float64) * np.abs(kn[:, c, c].astype(np.complex128)) ** 2))
    meta = {
        "schema_version": 1,
        "format": "LKB1",
        "format_note": (
            "little-endian: magic 'LKB1', u32 n, h, w, f32 scales[n], "
            "f32 (re, im) data[n][h][w] row-major, DC at (h // 2, w // 2)"
        ),
        "source": {
            "repository": UPSTREAM_REPO,
            "commit": UPSTREAM_COMMIT,
            "license": "MIT",
            "copyright": "Copyright (c) 2023 Stanley Zheng",
            "derived_from": [KERNELS_PT, SCALES_PT],
            "conversion": (
                "first 24 kernels of the focus bank, re-serialized from torch "
                "complex64 [N,35,35] and float32 [N] tensors to the LKB1 byte layout; "
                "values are copied unchanged"
            ),
        },
        "source_sha256": {
            "shipped_kernels": sha256(raw_k),
            "shipped_scales": sha256(raw_s),
            "shipped_note": "recomputed by this script and equal to the values in PROVENANCE.md",
            "upstream_kernels": upstream.get("kernel/kernels/focus.pt"),
            "upstream_scales": upstream.get("kernel/scales/focus.pt"),
            "upstream_note": (
                "copied from PROVENANCE.md; the upstream raw files are not available here "
                "and were not recomputed"
            ),
        },
        "output": {
            "file": BIN_NAME,
            "sha256": sha256(blob),
            "size_bytes": len(blob),
            "shape": [N_KERNELS, KERNEL_HW, KERNEL_HW],
            "dtype": "complex64 kernels, float32 scales",
            "endian": "little",
        },
        "clear_field_reference": clear,
        "clear_field_formula": "sum_i scale_i * |K_i(DC)|^2 with DC at (17, 17)",
        "generator": {"script": SCRIPT, "torch": torch.__version__, "numpy": np.__version__},
    }
    return blob, meta


def dumps(meta: dict) -> str:
    return json.dumps(meta, indent=2) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="compare with the committed files, write nothing")
    args = ap.parse_args()
    blob, meta = build()
    bin_path = OUT_DIR / BIN_NAME
    json_path = OUT_DIR / JSON_NAME
    if args.check:
        ok = True
        if not bin_path.is_file() or bin_path.read_bytes() != blob:
            print(f"MISMATCH: tests/golden/kernels/{BIN_NAME} differs from the recomputed bank")
            ok = False
        if not json_path.is_file():
            print(f"MISSING: tests/golden/kernels/{JSON_NAME}")
            ok = False
        else:
            old = json.loads(json_path.read_text(encoding="utf-8"))
            for key in ("source", "source_sha256", "output", "clear_field_reference", "format"):
                if old.get(key) != meta[key]:
                    print(f"MISMATCH: {JSON_NAME} key {key!r}")
                    ok = False
        if ok:
            print(f"OK: kernel bank identical ({len(blob)} bytes, sha256 {meta['output']['sha256'][:12]}...)")
        return 0 if ok else 1
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    bin_path.write_bytes(blob)
    json_path.write_text(dumps(meta), encoding="utf-8")
    print(f"wrote tests/golden/kernels/{BIN_NAME} ({len(blob)} bytes) and {JSON_NAME}")
    print(f"clear field reference {meta['clear_field_reference']:.6f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
