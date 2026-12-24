//! The SOCS kernel path against OPC Studio golden data (PHYS-05, D-14, D-16, D-17).
//! see docs/CONVENTIONS.md C-09, C-11
//!
//! `tests/golden/` holds seven synthetic masks and the aerial images that OPC Studio's
//! `aerial()` computed from them (guard 64, 24 kernels, dose 1, focus bank), plus the
//! kernel bank in `LKB1` form. CI reads these committed files; it does not run the
//! generator. Everything below uses repository-relative paths and explicit
//! little-endian parsing, so it behaves the same on every machine.
//!
//! What a match proves: the conventions of the index space (FFT sign, normalization,
//! axis and row order, rasterization, kernel placement). Pixel size in nm never enters
//! the kernel path, so the nm scale (frequency `m/L`, cutoff pitch, interference period)
//! is not proven here; the analytic tests (cutoff, two_beam, C-05) own it.
//!
//! The mutation tests prove that the match has teeth: a wrong guard, a wrong kernel
//! count, flipped rows or a transposed mask each disagree with the golden image by far
//! more than the match tolerance, so the same comparison fails for them.

mod support;

use litho_core::{Complex64, KernelBank, Mask, Rect, rasterize, socs_aerial};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
use support::summary::{self, Entry};
use support::tolerances::{GOLDEN_ATOL_REL_PEAK, GOLDEN_RTOL};

const BASIS_SCOPE: &str = "인덱스 공간의 규약 검증(FFT 부호, 정규화, 축, 래스터화, 커널 배치). \
nm 스케일은 analytic 테스트가 검증";

/// Fixtures that break the symmetry of the kernel bank (RESEARCH): an off-centre L and an
/// off-centre line end.
const ASYMMETRIC: [&str; 2] = ["l_shape_asym", "line_end_offcentre"];

/// Wrong guard (128 instead of 64) must move the central image by more than this fraction of
/// the peak. Measured here over the whole 256 x 256: 17.8% (L) and 20.2% (line end); the
/// research probe measured 22.5% and 27.9% on the central region.
const WRONG_GUARD_MIN_REL_PEAK: f64 = 1e-2;
/// 20 kernels instead of 24. Measured here: 6.5e-3 (L) and 5.9e-3 (line end); the research
/// probe measured 2.6e-3 and 1.6e-3.
const WRONG_KERNEL_COUNT_MIN_REL_PEAK: f64 = 5e-4;
/// Rows flipped before and after. Measured here: 7.0% (L) and 6.8% (line end); the research
/// probe measured 8.0% and 6.8%.
const ROW_FLIP_MIN_REL_PEAK: f64 = 1e-2;
/// Transposed before and after. Measured here: 4.2% (L) and 4.1% (line end); the research
/// probe measured 6.0% and 4.7%.
const TRANSPOSE_MIN_REL_PEAK: f64 = 1e-2;
/// Columns flipped before and after: this bank cannot tell (measured 7.0e-7 and 6.5e-7).
/// An x mirror error is guarded by the direction test of C-03 in analytic.rs.
const COLUMN_FLIP_MAX_REL_PEAK: f64 = 1e-5;
/// The clear-field value computed from the bank against the manifest reference.
const CLEAR_FIELD_ABS: f64 = 1e-6;

fn golden_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../tests/golden")
}

fn manifest() -> Value {
    let path = golden_dir().join("manifest.json");
    let text = fs::read_to_string(&path).unwrap_or_else(|e| panic!("read manifest.json: {e}"));
    serde_json::from_str(&text).expect("manifest.json is valid JSON")
}

fn int(v: &Value) -> i64 {
    v.as_i64().expect("an integer in the manifest")
}

struct Fixture {
    name: String,
    background: f32,
    value: f32,
    /// `[x0, y0, x1, y1]`, half-open pixel ranges.
    rects: Vec<[i64; 4]>,
    file: String,
    sha256: String,
    peak: f64,
}

struct Setup {
    h: usize,
    w: usize,
    guard: usize,
    px_nm: f64,
    n_kernels: usize,
    dose: f32,
    clear_field_reference: f64,
    bank_file: String,
    bank_sha256: String,
    fixtures: Vec<Fixture>,
}

fn setup() -> Setup {
    let m = manifest();
    let grid = &m["grid"];
    let fixtures = m["fixtures"]
        .as_array()
        .expect("fixtures array")
        .iter()
        .map(|f| {
            let rects: Vec<[i64; 4]> = f["rects"]
                .as_array()
                .expect("rects")
                .iter()
                .map(|r| [int(&r["x0"]), int(&r["y0"]), int(&r["x1"]), int(&r["y1"])])
                .collect();
            let value = f["rects"][0]["value"].as_f64().expect("rect value") as f32;
            assert!(
                f["rects"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .all(|r| r["value"].as_f64().unwrap() as f32 == value),
                "every rectangle of a fixture has the same value"
            );
            Fixture {
                name: f["name"].as_str().unwrap().to_string(),
                background: f["background"].as_f64().unwrap() as f32,
                value,
                rects,
                file: f["output"]["file"].as_str().unwrap().to_string(),
                sha256: f["output"]["sha256"].as_str().unwrap().to_string(),
                peak: f["output"]["peak"].as_f64().unwrap(),
            }
        })
        .collect();
    Setup {
        h: int(&grid["mask_h"]) as usize,
        w: int(&grid["mask_w"]) as usize,
        guard: int(&grid["guard"]) as usize,
        px_nm: grid["px_nm"].as_f64().unwrap(),
        n_kernels: int(&m["kernel"]["n_kernels"]) as usize,
        dose: m["dose"].as_f64().unwrap() as f32,
        clear_field_reference: m["clear_field_reference"].as_f64().unwrap(),
        bank_file: m["kernel"]["bank"].as_str().unwrap().to_string(),
        bank_sha256: m["kernel"]["sha256"].as_str().unwrap().to_string(),
        fixtures,
    }
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn bank(s: &Setup) -> KernelBank {
    let bytes = fs::read(golden_dir().join(&s.bank_file)).expect("read the kernel bank");
    KernelBank::from_bytes(&bytes).expect("the committed bank parses")
}

/// The golden image, parsed as explicit little-endian f32.
fn golden(s: &Setup, f: &Fixture) -> Vec<f32> {
    let bytes = fs::read(golden_dir().join(&f.file)).expect("read a golden image");
    assert_eq!(bytes.len(), s.h * s.w * 4, "{}: file size", f.name);
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

/// The mask drawn straight into an array, `[row = y][col = x]`.
fn direct_mask(s: &Setup, f: &Fixture) -> Vec<f32> {
    let mut a = vec![f.background; s.h * s.w];
    for [x0, y0, x1, y1] in &f.rects {
        for y in *y0 as usize..*y1 as usize {
            for x in *x0 as usize..*x1 as usize {
                a[y * s.w + x] = f.value;
            }
        }
    }
    a
}

/// The same shapes as a [`Mask`] in nm about the tile centre: `x_nm = (x_px - w/2) * px`.
fn nm_mask(s: &Setup, f: &Fixture) -> Mask {
    let (cx, cy) = ((s.w / 2) as f64, (s.h / 2) as f64);
    let rects = f
        .rects
        .iter()
        .map(|[x0, y0, x1, y1]| {
            Rect::new(
                (*x0 as f64 - cx) * s.px_nm,
                (*y0 as f64 - cy) * s.px_nm,
                (*x1 as f64 - cx) * s.px_nm,
                (*y1 as f64 - cy) * s.px_nm,
                Complex64::new(f.value as f64, 0.0),
            )
        })
        .collect();
    Mask::new(
        Complex64::new(f.background as f64, 0.0),
        rects,
        (s.w as f64 * s.px_nm, s.h as f64 * s.px_nm),
    )
    .expect("fixture rectangles do not overlap")
}

fn run(s: &Setup, b: &KernelBank, mask: &[f32], n_kernels: usize, guard: usize) -> Vec<f32> {
    socs_aerial(mask, s.h, s.w, b, n_kernels, s.dose, guard).expect("the SOCS path computes")
}

fn max_diff_rel_peak(a: &[f32], b: &[f32], peak: f64) -> f64 {
    assert_eq!(a.len(), b.len());
    a.iter()
        .zip(b)
        .map(|(x, y)| (*x as f64 - *y as f64).abs())
        .fold(0.0, f64::max)
        / peak
}

/// The golden criterion, pixel by pixel: `|diff| <= atol * peak + rtol * |golden|`.
fn within_golden(result: &[f32], golden: &[f32], peak: f64) -> bool {
    result.iter().zip(golden).all(|(r, g)| {
        (*r as f64 - *g as f64).abs()
            <= GOLDEN_ATOL_REL_PEAK * peak + GOLDEN_RTOL * (*g as f64).abs()
    })
}

fn flip_rows(a: &[f32], h: usize, w: usize) -> Vec<f32> {
    (0..h)
        .rev()
        .flat_map(|y| a[y * w..(y + 1) * w].to_vec())
        .collect()
}

fn flip_columns(a: &[f32], h: usize, w: usize) -> Vec<f32> {
    (0..h)
        .flat_map(|y| (0..w).rev().map(move |x| (y, x)))
        .map(|(y, x)| a[y * w + x])
        .collect()
}

fn transpose(a: &[f32], n: usize) -> Vec<f32> {
    (0..n)
        .flat_map(|y| (0..n).map(move |x| (y, x)))
        .map(|(y, x)| a[x * n + y])
        .collect()
}

fn by_name<'a>(s: &'a Setup, name: &str) -> &'a Fixture {
    s.fixtures
        .iter()
        .find(|f| f.name == name)
        .unwrap_or_else(|| panic!("fixture {name}"))
}

#[test]
fn the_manifest_lists_the_seven_fixtures_c09() {
    let s = setup();
    let names: Vec<&str> = s.fixtures.iter().map(|f| f.name.as_str()).collect();
    assert_eq!(
        names,
        [
            "dense_ls",
            "iso_line",
            "line_end",
            "contact_array",
            "l_shape",
            "l_shape_asym",
            "line_end_offcentre"
        ]
    );
    assert_eq!((s.h, s.w, s.guard, s.n_kernels), (256, 256, 64, 24));
    let m = manifest();
    assert!(
        m["verification_scope"]
            .as_str()
            .unwrap()
            .contains("nm scale")
    );
    assert!(m["grid"]["px_nm_note"].as_str().is_some());
}

#[test]
fn the_committed_files_have_the_hashes_of_the_manifest_c09() {
    let s = setup();
    let bank_bytes = fs::read(golden_dir().join(&s.bank_file)).unwrap();
    assert_eq!(hex(&bank_bytes), s.bank_sha256, "kernel bank");
    for f in &s.fixtures {
        let bytes = fs::read(golden_dir().join(&f.file)).unwrap();
        assert_eq!(hex(&bytes), f.sha256, "{}", f.name);
    }
}

#[test]
fn the_rasterizer_reproduces_the_fixture_masks_exactly_c09_c11() {
    // The mask the kernel path sees is the area-coverage raster of the shapes. With
    // integer pixel edges it must equal the array drawn directly: row and column
    // order of the rasterizer is the convention under test.
    let s = setup();
    for f in &s.fixtures {
        let raster = rasterize(
            &nm_mask(&s, f),
            s.w as f64 * s.px_nm,
            s.h as f64 * s.px_nm,
            s.w,
            s.h,
        );
        assert_eq!(raster, direct_mask(&s, f), "{}", f.name);
    }
}

#[test]
fn the_kernel_path_matches_opc_studio_on_all_seven_fixtures_c09() {
    let s = setup();
    let b = bank(&s);
    assert_eq!((b.n(), b.h(), b.w()), (24, 35, 35));
    for f in &s.fixtures {
        let mask = rasterize(
            &nm_mask(&s, f),
            s.w as f64 * s.px_nm,
            s.h as f64 * s.px_nm,
            s.w,
            s.h,
        );
        let gold = golden(&s, f);
        let ours = run(&s, &b, &mask, s.n_kernels, s.guard);
        let peak = gold.iter().cloned().fold(f32::MIN, f32::max) as f64;
        assert!(
            (peak - f.peak).abs() <= 1e-6 * f.peak,
            "{}: peak {peak} vs manifest {}",
            f.name,
            f.peak
        );
        let worst = max_diff_rel_peak(&ours, &gold, peak);
        summary::record(Entry::at_most(
            &format!("golden_socs.{}", f.name),
            "PHYS-05",
            "max |SOCS - OPC Studio| / peak",
            worst,
            GOLDEN_ATOL_REL_PEAK + GOLDEN_RTOL,
            BASIS_SCOPE,
        ));
        assert!(
            within_golden(&ours, &gold, peak),
            "{}: max |diff| / peak = {worst:e}",
            f.name
        );
    }
}

#[test]
fn the_clear_field_of_the_bank_matches_the_reference_c09() {
    let s = setup();
    let b = bank(&s);
    let dc = (b.h() / 2) * b.w() + b.w() / 2;
    let clear: f64 = (0..b.n())
        .map(|i| b.scales()[i] as f64 * b.kernel(i)[dc].norm_sqr() as f64)
        .sum();
    let diff = (clear - s.clear_field_reference).abs();
    summary::record(Entry::at_most(
        "golden_bank.clear_field",
        "PHYS-05",
        "|sum scale_i |K_i(DC)|^2 - manifest clear field|",
        diff,
        CLEAR_FIELD_ABS,
        "SOCS 경로의 clear field는 1이 아니라 약 0.9515다. 경로는 정규화하지 않고 OPC Studio를 그대로 재현한다(C-09)",
    ));
    assert!(
        diff <= CLEAR_FIELD_ABS,
        "clear field {clear} vs {}",
        s.clear_field_reference
    );
    assert!((clear - 0.9515).abs() < 1e-3, "clear field {clear}");
}

/// Measure one wrong-convention image of an asymmetric fixture against the golden image,
/// record the number and require that it is far above the match tolerance.
fn require_detected(
    id: &str,
    wrong: &[f32],
    gold: &[f32],
    peak: f64,
    min_rel_peak: f64,
    what: &str,
) {
    let d = max_diff_rel_peak(wrong, gold, peak);
    summary::record(Entry::at_least(
        id,
        "PHYS-05",
        &format!("max |{what} - OPC Studio| / peak"),
        d,
        min_rel_peak,
        "변이 검사: 규약을 틀리게 준 결과가 골든 일치 허용오차보다 훨씬 크게 어긋난다 \
(골든 일치가 이 오류를 실제로 잡는다)",
    ));
    assert!(
        !within_golden(wrong, gold, peak),
        "{what} must fail the golden comparison"
    );
    assert!(d >= min_rel_peak, "{what}: {d:e} < {min_rel_peak:e}");
}

#[test]
fn a_wrong_guard_kernel_count_row_order_or_transpose_fails_the_comparison_c09() {
    let s = setup();
    let b = bank(&s);
    for name in ASYMMETRIC {
        let f = by_name(&s, name);
        let mask = direct_mask(&s, f);
        let gold = golden(&s, f);
        let peak = f.peak;

        // The unmutated computation passes, so the failures below are caused by the mutation.
        assert!(within_golden(
            &run(&s, &b, &mask, s.n_kernels, s.guard),
            &gold,
            peak
        ));

        let guard128 = run(&s, &b, &mask, s.n_kernels, 128);
        require_detected(
            &format!("golden_mutation.{name}.guard_128"),
            &guard128,
            &gold,
            peak,
            WRONG_GUARD_MIN_REL_PEAK,
            "guard 128",
        );

        let k20 = run(&s, &b, &mask, 20, s.guard);
        require_detected(
            &format!("golden_mutation.{name}.kernels_20"),
            &k20,
            &gold,
            peak,
            WRONG_KERNEL_COUNT_MIN_REL_PEAK,
            "20 kernels",
        );

        let rows = flip_rows(
            &run(&s, &b, &flip_rows(&mask, s.h, s.w), s.n_kernels, s.guard),
            s.h,
            s.w,
        );
        require_detected(
            &format!("golden_mutation.{name}.row_flip"),
            &rows,
            &gold,
            peak,
            ROW_FLIP_MIN_REL_PEAK,
            "row flip",
        );

        assert_eq!(s.h, s.w, "the transpose mutation needs a square mask");
        let tr = transpose(
            &run(&s, &b, &transpose(&mask, s.h), s.n_kernels, s.guard),
            s.h,
        );
        require_detected(
            &format!("golden_mutation.{name}.transpose"),
            &tr,
            &gold,
            peak,
            TRANSPOSE_MIN_REL_PEAK,
            "transpose",
        );
    }
}

#[test]
fn the_bank_cannot_tell_a_column_flip_so_the_direction_test_owns_x_c03_c09() {
    // This bank is mirror symmetric in x, so a mirrored mask gives the mirrored image and
    // flipping the result back changes nothing. An x mirror error therefore cannot be
    // caught here; analytic.rs guards it with an off-centre rectangle (C-03).
    let s = setup();
    let b = bank(&s);
    for name in ASYMMETRIC {
        let f = by_name(&s, name);
        let mask = direct_mask(&s, f);
        let plain = run(&s, &b, &mask, s.n_kernels, s.guard);
        let flipped = flip_columns(
            &run(&s, &b, &flip_columns(&mask, s.h, s.w), s.n_kernels, s.guard),
            s.h,
            s.w,
        );
        let d = max_diff_rel_peak(&flipped, &plain, f.peak);
        summary::record(Entry::at_most(
            &format!("golden_mutation.{name}.column_flip_is_invisible"),
            "PHYS-05",
            "max |column-flipped - plain| / peak",
            d,
            COLUMN_FLIP_MAX_REL_PEAK,
            "이 커널 뱅크는 x 거울에 대칭이라 열 뒤집기를 구별하지 못한다. x 방향 오류는 analytic의 방향 테스트(C-03)가 지킨다",
        ));
        assert!(d <= COLUMN_FLIP_MAX_REL_PEAK, "{name}: {d:e}");
    }
}

/// Intensity centroid `(row, column)` of an image, in pixels.
fn centroid(a: &[f32], w: usize) -> (f64, f64) {
    let (mut sr, mut sc, mut s) = (0.0, 0.0, 0.0);
    for (i, v) in a.iter().enumerate() {
        let v = *v as f64;
        sr += v * (i / w) as f64;
        sc += v * (i % w) as f64;
        s += v;
    }
    (sr / s, sc / s)
}

#[test]
fn the_golden_image_is_shifted_along_the_row_axis_but_not_the_column_axis_c09() {
    // The kernel phase has a linear term along y: an OPC Studio image is moved along the row
    // axis (toward +y, C-03), and the kernel path reproduces that because it uses the same
    // data. The contact array is dark field with intensity concentrated at its holes, so the
    // difference of the two centroids measures the shift directly. x has none.
    // Measured on this array: +1.459 rows, -0.0023 columns (RESEARCH: +1.06 rows for one
    // contact in the tile centre; the array's neighbours add to the row shift).
    let s = setup();
    let f = by_name(&s, "contact_array");
    let (mr, mc) = centroid(&direct_mask(&s, f), s.w);
    let (gr, gc) = centroid(&golden(&s, f), s.w);
    let (dr, dc) = (gr - mr, gc - mc);
    for (suffix, metric, v) in [
        (
            "row_px",
            "row centroid of the image minus that of the mask, px",
            dr,
        ),
        (
            "column_px",
            "column centroid of the image minus that of the mask, px",
            dc,
        ),
    ] {
        summary::record(Entry::report(
            &format!("golden_shift.contact_array.{suffix}"),
            "PHYS-05",
            metric,
            v,
            "OPC Studio 영상은 커널 위상 때문에 행 방향(+y)으로 이동해 있다(C-09). 커널 경로는 같은 데이터를 쓰므로 그대로 재현한다. 보고 전용",
        ));
    }
    assert!((dr - 1.459).abs() < 0.05, "row shift {dr}");
    assert!(dc.abs() < 0.02, "column shift {dc}");
}
