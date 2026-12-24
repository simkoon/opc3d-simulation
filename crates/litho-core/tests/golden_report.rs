//! Abbe path against OPC Studio golden data: a report, not a pass criterion (D-15, D-17).
//! see docs/CONVENTIONS.md C-09, C-11
//!
//! The Abbe path is judged by the analytic solutions. The golden images come from the SOCS
//! kernels of OpenILT, whose physical tile length, source and pupil are not known (the
//! metadata of OPC Studio is documentation, not input). To get a comparison at all, the
//! zero-guard-padded 384 x 384 raster of each fixture is *assumed* to be a periodic tile of
//! 1536 nm (4 nm per pixel), the Abbe path images it under the ICCAD-13 conditions, and the
//! central 256 x 256 is compared with the golden image divided by its clear field. The
//! assumed length is arbitrary (assumption A10): the numbers describe how far apart two
//! different models are under one possible reading, and nothing here fails because they
//! are large. The only failures are a missing file or a value that is not finite.

mod support;

use litho_core::optics::{SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_PERIODIC};
use litho_core::{
    GridSpec, OpticalConditions, TileKind, abbe_aerial, annular_points, fourier_upsample,
    spectrum_from_raster,
};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use support::summary::{self, Entry};

const O: OpticalConditions = OpticalConditions::ICCAD13;

/// The assumed physical length of the padded tile, in nm. Arbitrary (A10).
const ASSUMED_TILE_NM: f64 = 1536.0;
/// Samples of the Abbe grid per side; the display up-sampling of 4 gives the 384 px of the raster.
const ABBE_N: usize = 96;
const UPSAMPLE: usize = 4;
/// Row shifts (in 4 nm pixels) tried when looking for the offset that fits best.
const SHIFT_RANGE: i64 = 3;

const BASIS: &str = "보고 전용(D-15): 가정한 물리 길이 1536 nm는 임의 가정이다(가정 A10). \
SOCS 커널이 전제하는 타일 길이는 풀리지 않았으므로 이 비교는 설명용이고 통과 기준이 아니다";

fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/golden")
}

fn int(v: &Value) -> usize {
    v.as_u64().expect("an unsigned integer in the manifest") as usize
}

/// Row centroid of `|I - mean(I)|` over an `h x w` image, in rows.
fn row_centroid(a: &[f64], h: usize, w: usize) -> f64 {
    let mean = a.iter().sum::<f64>() / a.len() as f64;
    let (mut num, mut den) = (0.0, 0.0);
    for y in 0..h {
        for x in 0..w {
            let weight = (a[y * w + x] - mean).abs();
            num += weight * y as f64;
            den += weight;
        }
    }
    num / den
}

/// RMS difference after moving the golden image by `dy` rows (compared on the rows both have).
fn rms_at_shift(abbe: &[f64], gold: &[f64], h: usize, w: usize, dy: i64) -> f64 {
    let (mut sum, mut n) = (0.0, 0usize);
    for y in 0..h as i64 {
        let gy = y + dy;
        if gy < 0 || gy >= h as i64 {
            continue;
        }
        for x in 0..w {
            let d = abbe[y as usize * w + x] - gold[gy as usize * w + x];
            sum += d * d;
            n += 1;
        }
    }
    (sum / n as f64).sqrt()
}

#[test]
fn abbe_against_the_golden_images_is_reported_not_judged_d15() {
    let text = fs::read_to_string(golden_dir().join("manifest.json")).expect("manifest.json");
    let m: Value = serde_json::from_str(&text).expect("manifest.json is valid JSON");
    let g = &m["grid"];
    let (h, w, guard) = (int(&g["mask_h"]), int(&g["mask_w"]), int(&g["guard"]));
    let clear = m["clear_field_reference"]
        .as_f64()
        .expect("clear field reference");
    let (ph, pw) = (h + 2 * guard, w + 2 * guard);
    assert_eq!(
        ph,
        ABBE_N * UPSAMPLE,
        "the padded canvas must be the up-sampled Abbe grid"
    );

    let grid = GridSpec::new(
        ASSUMED_TILE_NM,
        ASSUMED_TILE_NM,
        ABBE_N,
        ABBE_N,
        TileKind::Periodic,
        &O,
    )
    .expect("a valid Abbe grid");
    let sources = annular_points(
        O.sigma_in,
        O.sigma_out,
        SOURCE_RINGS_PERIODIC,
        SOURCE_ANGLES_PERIODIC,
        O.pupil_radius(),
    );

    for f in m["fixtures"].as_array().expect("fixtures") {
        let name = f["name"].as_str().unwrap();
        let (bg, value) = (
            f["background"].as_f64().unwrap() as f32,
            f["rects"][0]["value"].as_f64().unwrap() as f32,
        );

        // The mask on the padded canvas: zero guard, then the drawn shapes.
        let mut canvas = vec![0.0f32; ph * pw];
        for y in 0..h {
            for x in 0..w {
                canvas[(guard + y) * pw + guard + x] = bg;
            }
        }
        for r in f["rects"].as_array().unwrap() {
            let (x0, y0, x1, y1) = (int(&r["x0"]), int(&r["y0"]), int(&r["x1"]), int(&r["y1"]));
            for y in y0..y1 {
                for x in x0..x1 {
                    canvas[(guard + y) * pw + guard + x] = value;
                }
            }
        }

        let spectrum = spectrum_from_raster(&canvas, pw, ph, &grid, &O);
        let low = abbe_aerial(&spectrum, &grid, &sources, &O);
        let up = fourier_upsample(&low, ABBE_N, ABBE_N, UPSAMPLE);
        assert_eq!(up.len(), ph * pw);
        let abbe: Vec<f64> = (0..h)
            .flat_map(|y| (0..w).map(move |x| (y, x)))
            .map(|(y, x)| up[(guard + y) * pw + guard + x] as f64)
            .collect();

        let bytes = fs::read(golden_dir().join(f["output"]["file"].as_str().unwrap()))
            .expect("a golden image");
        assert_eq!(bytes.len(), h * w * 4, "{name}: file size");
        let gold: Vec<f64> = bytes
            .chunks_exact(4)
            .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]) as f64 / clear)
            .collect();
        assert!(
            abbe.iter().chain(&gold).all(|v| v.is_finite()),
            "{name}: a value is not finite"
        );

        let max_abs = abbe
            .iter()
            .zip(&gold)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f64::max);
        let rms = (abbe
            .iter()
            .zip(&gold)
            .map(|(a, b)| (a - b) * (a - b))
            .sum::<f64>()
            / abbe.len() as f64)
            .sqrt();
        let centroid = row_centroid(&abbe, h, w) - row_centroid(&gold, h, w);
        let best_shift = (-SHIFT_RANGE..=SHIFT_RANGE)
            .min_by(|a, b| {
                rms_at_shift(&abbe, &gold, h, w, *a)
                    .total_cmp(&rms_at_shift(&abbe, &gold, h, w, *b))
            })
            .unwrap();
        for v in [max_abs, rms, centroid] {
            assert!(v.is_finite(), "{name}: a comparison value is not finite");
        }

        let rec = |suffix: &str, metric: &str, value: f64| {
            summary::record(Entry::report(
                &format!("abbe_vs_golden.{name}.{suffix}"),
                "PHYS-05",
                metric,
                value,
                BASIS,
            ));
        };
        rec(
            "max_abs",
            "max |Abbe - golden / clear field|, clear field = 1",
            max_abs,
        );
        rec(
            "rms",
            "RMS(Abbe - golden / clear field), clear field = 1",
            rms,
        );
        rec(
            "row_centroid_px",
            "row centroid of |I - mean| (Abbe minus golden), 4 nm pixels",
            centroid,
        );
        rec(
            "best_row_shift_px",
            "row shift of the golden image (4 nm pixels) with the smallest RMS against Abbe",
            best_shift as f64,
        );
    }
}
