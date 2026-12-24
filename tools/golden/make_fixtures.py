"""Generate the OPC Studio golden aerial images for the SOCS kernel path.

Builds seven synthetic binary masks (256 x 256 px), runs OPC Studio's canonical
``aerial()`` on each with guard 64, 24 kernels, dose 1.0 and the "focus" bank, and
writes the 256 x 256 result as raw little-endian float32 next to a manifest::

    tests/golden/<name>.f32
    tests/golden/manifest.json

The masks are drawn by hand (D-16); they are not ICCAD-13 layouts.

Run it with the OPC Studio virtual environment, which has the package installed in
editable mode (never installs anything)::

    "$OPC_STUDIO_PYTHON" -I -B tools/golden/make_fixtures.py          # write
    "$OPC_STUDIO_PYTHON" -I -B tools/golden/make_fixtures.py --check  # compare

``--check`` writes nothing: it recomputes every image and exits 1 unless the largest
absolute difference to the committed file is at most 1e-7 x peak. CI does not run
this script; it only reads the committed files.

What the golden data verifies: the conventions of the index space (FFT sign,
normalization, axis and row order, rasterization, kernel placement). Pixel size in
nm never enters the computation, so the nm scale is verified by the analytic tests,
not by these files.

No path of this machine is written to any output file.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
from pathlib import Path

import numpy as np
import torch

SCRIPT = "tools/golden/make_fixtures.py"
ROOT = Path(__file__).resolve().parents[2]
GOLDEN = ROOT / "tests" / "golden"
BANK_BIN = GOLDEN / "kernels" / "focus_n24.bin"
BANK_JSON = GOLDEN / "kernels" / "focus_n24.json"
MANIFEST = GOLDEN / "manifest.json"

H = W = 256
GUARD = 64
PX_NM = 4
N_KERNELS = 24
DOSE = 1.0
CHECK_REL_PEAK = 1e-7

VERIFICATION_SCOPE = (
    "These fixtures verify the conventions of the index space (FFT sign, normalization, "
    "axis and row order, rasterization, kernel placement); the nm scale (f = m/L, cutoff "
    "pitch, interference period) is not verified by them and belongs to the analytic tests."
)
PX_NM_NOTE = (
    "px_nm is only a label of this repository and is not used by the computation; "
    "the OPC Studio metadata calls a pixel 1 nm, and neither value enters the kernel path."
)

# Rectangles are half-open pixel ranges [x0, x1) x [y0, y1); arrays are [row = y][col = x].
FIXTURES = [
    {
        "name": "dense_ls",
        "background": 1,
        "value": 0,
        "rects": [(1 + 30 * k, 0, 1 + 30 * k + 15, 256) for k in range(9)],
        "dims_nm": "9 vertical chrome lines, CD 60 nm (15 px), pitch 120 nm (30 px), full height",
        "note": "bright field, dense lines and spaces",
    },
    {
        "name": "iso_line",
        "background": 1,
        "value": 0,
        "rects": [(121, 0, 136, 256)],
        "dims_nm": "one vertical chrome line, CD 60 nm (15 px), full height",
        "note": "bright field, isolated line",
    },
    {
        "name": "line_end",
        "background": 1,
        "value": 0,
        "rects": [(121, 0, 136, 115), (121, 140, 136, 256)],
        "dims_nm": "two collinear chrome lines, CD 60 nm (15 px), tip-to-tip gap 100 nm (25 px)",
        "note": "bright field, tip-to-tip",
    },
    {
        "name": "contact_array",
        "background": 0,
        "value": 1,
        "rects": [(x, y, x + 15, y + 15) for y in (76, 106, 136, 166) for x in (76, 106, 136, 166)],
        "dims_nm": "4 x 4 clear holes, 60 nm (15 px) square, pitch 120 nm (30 px)",
        "note": "dark field, contact array",
    },
    {
        "name": "l_shape",
        "background": 1,
        "value": 0,
        "rects": [(113, 128, 128, 253), (113, 113, 190, 128)],
        "dims_nm": (
            "L of two chrome rectangles: vertical arm 60 x 500 nm (15 x 125 px), "
            "horizontal arm 308 x 60 nm (77 x 15 px)"
        ),
        "note": (
            "bright field. The app default for the horizontal arm is 250 nm, which is not a whole "
            "multiple of the 4 nm pixel, so the horizontal arm extends 248 nm (62 px) beyond the "
            "vertical arm; a golden fixture must be a binary mask with integer pixel edges, and "
            "the kernel path only checks conventions, so the difference does not change the meaning"
        ),
    },
    {
        "name": "l_shape_asym",
        "background": 1,
        "value": 0,
        "rects": [(85, 60, 100, 210), (85, 45, 175, 60)],
        "dims_nm": (
            "off-centre L: vertical arm 60 x 600 nm (15 x 150 px), "
            "horizontal arm 360 x 60 nm (90 x 15 px)"
        ),
        "note": "bright field, asymmetric about both axes so that row flip and transpose are detectable",
    },
    {
        "name": "line_end_offcentre",
        "background": 1,
        "value": 0,
        "rects": [(61, 0, 76, 150)],
        "dims_nm": "one chrome line, CD 60 nm (15 px), rows 0 to 150 (600 nm from the -y tile edge, then a tip), left of centre",
        "note": "bright field, single line end, off-centre in x and y",
    },
]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def draw(fx: dict) -> np.ndarray:
    mask = np.full((H, W), float(fx["background"]), dtype=np.float32)
    for x0, y0, x1, y1 in fx["rects"]:
        mask[y0:y1, x0:x1] = float(fx["value"])
    return mask


def opc_studio_commit() -> tuple[str, bool]:
    """Commit SHA of the OPC Studio checkout and whether its tracked files are unmodified.

    Only reads: GIT_OPTIONAL_LOCKS=0 stops git from refreshing the index of that repository.
    """
    import opc_studio

    pkg = Path(opc_studio.__file__).resolve().parent
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0")

    def git(*args: str) -> str:
        r = subprocess.run(
            ["git", "-C", str(pkg), *args], capture_output=True, text=True, env=env, check=False
        )
        if r.returncode != 0:
            sys.exit("STOP: cannot read the OPC Studio git state")
        return r.stdout.strip()

    sha = git("rev-parse", "HEAD")
    clean = git("status", "--porcelain", "--untracked-files=no") == ""
    return sha, clean


def compute() -> dict[str, np.ndarray]:
    from opc_studio.ilt.optics import Kernels, aerial

    bank = Kernels.load_default("focus")
    if bank.n_kernels < N_KERNELS:
        sys.exit("STOP: focus bank has fewer kernels than needed")
    out: dict[str, np.ndarray] = {}
    with torch.no_grad():
        for fx in FIXTURES:
            m = torch.from_numpy(draw(fx))
            a = aerial(m, bank, n_kernels=N_KERNELS, dose=DOSE, guard=GUARD)
            arr = a.detach().cpu().numpy().astype("<f4")
            if arr.shape != (H, W) or not np.isfinite(arr).all():
                sys.exit(f"STOP: unexpected aerial for {fx['name']}")
            out[fx["name"]] = np.ascontiguousarray(arr)
    return out


def read_bank_meta() -> tuple[str, float]:
    if not BANK_BIN.is_file() or not BANK_JSON.is_file():
        sys.exit("STOP: run tools/golden/export_kernels.py first")
    meta = json.loads(BANK_JSON.read_text(encoding="utf-8"))
    digest = sha256(BANK_BIN.read_bytes())
    if digest != meta["output"]["sha256"]:
        sys.exit("STOP: focus_n24.bin does not match focus_n24.json")
    return digest, float(meta["clear_field_reference"])


def build_manifest(images: dict[str, np.ndarray]) -> dict:
    bank_sha, clear = read_bank_meta()
    commit, clean = opc_studio_commit()
    fixtures = []
    for fx in FIXTURES:
        arr = images[fx["name"]]
        fixtures.append(
            {
                "name": fx["name"],
                "background": fx["background"],
                "rects": [
                    {"x0": x0, "y0": y0, "x1": x1, "y1": y1, "value": fx["value"]}
                    for (x0, y0, x1, y1) in fx["rects"]
                ],
                "dims_nm": fx["dims_nm"],
                "note": fx["note"],
                "output": {
                    "file": f"{fx['name']}.f32",
                    "shape": [H, W],
                    "dtype": "float32",
                    "endian": "little",
                    "sha256": sha256(arr.tobytes()),
                    "peak": float(arr.max()),
                    "min": float(arr.min()),
                },
            }
        )
    return {
        "schema_version": 1,
        "verification_scope": VERIFICATION_SCOPE,
        "synthetic": "hand-drawn binary masks, not ICCAD-13 layouts",
        "rect_convention": "half-open pixel ranges [x0, x1) x [y0, y1); arrays are [row = y][col = x]",
        "grid": {
            "mask_h": H,
            "mask_w": W,
            "guard": GUARD,
            "padded": H + 2 * GUARD,
            "px_nm": PX_NM,
            "px_nm_note": PX_NM_NOTE,
        },
        "kernel": {
            "bank": "kernels/focus_n24.bin",
            "n_kernels": N_KERNELS,
            "sha256": bank_sha,
        },
        "dose": DOSE,
        "clear_field_reference": clear,
        "generator": {
            "script": SCRIPT,
            "opc_studio_commit": commit,
            "opc_studio_tracked_files_clean": clean,
            "torch": torch.__version__,
            "numpy": np.__version__,
            "python": platform.python_version(),
        },
        "fixtures": fixtures,
    }


def check(images: dict[str, np.ndarray]) -> int:
    ok = True
    if not MANIFEST.is_file():
        print("MISSING: tests/golden/manifest.json")
        return 1
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    by_name = {f["name"]: f for f in manifest.get("fixtures", [])}
    bank_sha, _ = read_bank_meta()
    if manifest["kernel"]["sha256"] != bank_sha:
        print("MISMATCH: manifest kernel sha256 differs from focus_n24.bin")
        ok = False
    for fx in FIXTURES:
        name = fx["name"]
        path = GOLDEN / f"{name}.f32"
        entry = by_name.get(name)
        if not path.is_file() or entry is None:
            print(f"MISSING: {name}")
            ok = False
            continue
        old = np.frombuffer(path.read_bytes(), dtype="<f4")
        new = images[name].ravel()
        if old.shape != new.shape:
            print(f"MISMATCH: {name} has {old.size} values, expected {new.size}")
            ok = False
            continue
        peak = float(np.abs(new).max())
        diff = float(np.abs(old.astype(np.float64) - new.astype(np.float64)).max())
        rel = diff / peak
        status = "ok" if rel <= CHECK_REL_PEAK else "MISMATCH"
        print(f"{status}: {name} max |diff| / peak = {rel:.3e}")
        if rel > CHECK_REL_PEAK:
            ok = False
        if entry["output"]["sha256"] != sha256(path.read_bytes()):
            print(f"MISMATCH: manifest sha256 of {name} differs from the committed file")
            ok = False
        if [list(r.values()) for r in entry["rects"]] != [
            [x0, y0, x1, y1, fx["value"]] for (x0, y0, x1, y1) in fx["rects"]
        ]:
            print(f"MISMATCH: manifest rects of {name} differ from this script")
            ok = False
    return 0 if ok else 1


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="compare with the committed files, write nothing")
    args = ap.parse_args()
    images = compute()
    if args.check:
        return check(images)
    manifest = build_manifest(images)
    GOLDEN.mkdir(parents=True, exist_ok=True)
    for fx in FIXTURES:
        (GOLDEN / f"{fx['name']}.f32").write_bytes(images[fx["name"]].tobytes())
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(FIXTURES)} fixtures and tests/golden/manifest.json")
    for fx in FIXTURES:
        a = images[fx["name"]]
        print(f"  {fx['name']}: peak {a.max():.6f} min {a.min():.6f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
