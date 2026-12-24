//! Analytic validation of the Abbe path: closed forms and an independent f64
//! reference decide, not OPC Studio (D-15, D-17, PHYS-05).
//!
//! Every test records its measured value and tolerance through
//! `support::summary::record` before asserting, so a failing run still leaves
//! its numbers in `target/validation/summary.json`.

mod support;

use litho_core::optics::{
    SOURCE_ANGLES_ISOLATED, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_ISOLATED, SOURCE_RINGS_PERIODIC,
};
use litho_core::{
    Complex64, GridSpec, Mask, OpticalConditions, Rect, SourcePoint, abbe_aerial, annular_points,
    mask_spectrum,
};
use support::reference_f64 as rf;
use support::summary::{self, Entry};
use support::tolerances as tol;

const O: OpticalConditions = OpticalConditions::ICCAD13;
const REQ: &str = "PHYS-05";

/// Pixel-centre coordinate relative to the tile centre (C-04), written out
/// here on purpose so the tests do not lean on the engine's own phase helper.
fn centre(i: usize, l: f64, n: usize) -> f64 {
    -l / 2.0 + (i as f64 + 0.5) * l / n as f64
}

/// A mask pattern as plain numbers; it is turned into an engine `Mask` and,
/// separately, into a reference mask that shares no code with the engine.
#[derive(Clone, Debug)]
struct Pat {
    bg: f64,
    /// `(x0, y0, x1, y1, value)` in nm relative to the cell centre.
    rects: Vec<(f64, f64, f64, f64, f64)>,
}

impl Pat {
    fn engine(&self, cell: (f64, f64)) -> Mask {
        let rects = self
            .rects
            .iter()
            .map(|&(x0, y0, x1, y1, v)| Rect::new(x0, y0, x1, y1, Complex64::new(v, 0.0)))
            .collect();
        Mask::new(Complex64::new(self.bg, 0.0), rects, cell).expect("pattern is valid")
    }

    fn reference(&self, cell: (f64, f64)) -> rf::RefMask {
        rf::RefMask {
            background: self.bg,
            rects: self
                .rects
                .iter()
                .map(|&(x0, y0, x1, y1, value)| rf::RefRect {
                    x0,
                    y0,
                    x1,
                    y1,
                    value,
                })
                .collect(),
            cell,
        }
    }
}

/// The unit cell of a grid: the tile divided by its repeats.
fn cell_of(grid: &GridSpec) -> (f64, f64) {
    let (rx, ry) = grid.repeats();
    (grid.lx_nm() / rx as f64, grid.ly_nm() / ry as f64)
}

fn engine_sources(n_r: usize, n_phi: usize) -> Vec<SourcePoint> {
    annular_points(O.sigma_in, O.sigma_out, n_r, n_phi, O.pupil_radius())
}

/// Source points handed to the f64 reference as plain numbers.
fn as_ref_sources(points: &[SourcePoint]) -> Vec<rf::Src> {
    points
        .iter()
        .map(|p| rf::Src {
            fx: p.fx,
            fy: p.fy,
            w: p.w,
        })
        .collect()
}

fn engine_image(grid: &GridSpec, pat: &Pat, n_r: usize, n_phi: usize) -> Vec<f32> {
    let mask = pat.engine(cell_of(grid));
    let spectrum = mask_spectrum(&mask, grid, &O);
    abbe_aerial(&spectrum, grid, &engine_sources(n_r, n_phi), &O)
}

fn periodic_image(grid: &GridSpec, pat: &Pat) -> Vec<f32> {
    engine_image(grid, pat, SOURCE_RINGS_PERIODIC, SOURCE_ANGLES_PERIODIC)
}

fn isolated_image(grid: &GridSpec, pat: &Pat) -> Vec<f32> {
    engine_image(grid, pat, SOURCE_RINGS_ISOLATED, SOURCE_ANGLES_ISOLATED)
}

/// Dense chrome line, bright background: line centred on the origin, full cell height.
fn dense_ls(pitch: f64, cd: f64) -> Pat {
    Pat {
        bg: 1.0,
        rects: vec![(-cd / 2.0, -pitch / 2.0, cd / 2.0, pitch / 2.0, 0.0)],
    }
}

/// Pixel indices `0, step, 2 step, ...` with at most `max` entries.
fn pixel_stride(n: usize, max: usize) -> Vec<usize> {
    let step = n.div_ceil(max);
    (0..n).step_by(step).collect()
}

fn max_abs(a: impl Iterator<Item = f64>) -> f64 {
    a.fold(0.0, f64::max)
}

mod clear_field {
    //! O-1: a clear field images to exactly 1, a dark field to exactly 0.
    //! see docs/CONVENTIONS.md C-02 (normalization) and C-08 (source weights).
    use super::*;

    const SOURCE_SETS: [(usize, usize); 3] = [(6, 24), (8, 24), (12, 64)];

    fn grids() -> Vec<GridSpec> {
        vec![
            GridSpec::periodic(120.0, &O).unwrap(),
            GridSpec::periodic(1000.0, &O).unwrap(),
            GridSpec::isolated(&O).unwrap(),
        ]
    }

    /// Worst deviation from `target` of the engine (f32) and the reference (f64)
    /// over every tile and source set.
    fn worst(bg: f64, target: f64) -> (f64, f64) {
        let pat = Pat { bg, rects: vec![] };
        let (mut w32, mut w64) = (0.0f64, 0.0f64);
        for grid in grids() {
            for (n_r, n_phi) in SOURCE_SETS {
                let image = engine_image(&grid, &pat, n_r, n_phi);
                w32 = w32.max(max_abs(image.iter().map(|&v| (v as f64 - target).abs())));

                let pts: Vec<(f64, f64)> = [0, grid.nx() / 3, grid.nx() / 2, grid.nx() - 1]
                    .iter()
                    .map(|&i| {
                        (
                            centre(i, grid.lx_nm(), grid.nx()),
                            centre(i, grid.ly_nm(), grid.ny()),
                        )
                    })
                    .collect();
                let src = rf::annular_points_f64(O.sigma_in, O.sigma_out, O.pupil_radius(), n_r, n_phi);
                let r = rf::aerial_at(
                    &pat.reference(cell_of(&grid)),
                    &rf::Optics::ICCAD13,
                    &src,
                    &pts,
                );
                w64 = w64.max(max_abs(r.iter().map(|v| (v - target).abs())));
            }
        }
        (w32, w64)
    }

    #[test]
    fn clear_field_is_one_c02_c08() {
        let (w32, w64) = worst(1.0, 1.0);
        summary::record(Entry::at_most(
            "clear_field_f64",
            REQ,
            "max |I - 1|, f64 reference, 3 tiles x 3 source sets",
            w64,
            tol::CLEAR_FIELD_F64,
            "O-1 clear field; measured 1.4e-15 in the research prototype",
        ));
        summary::record(Entry::at_most(
            "clear_field_f32",
            REQ,
            "max |I - 1|, f32 engine, 3 tiles x 3 source sets",
            w32,
            tol::CLEAR_FIELD_F32,
            "O-1 clear field, f32 rounding",
        ));
        assert!(w64 <= tol::CLEAR_FIELD_F64, "f64 reference: {w64:e}");
        assert!(w32 <= tol::CLEAR_FIELD_F32, "f32 engine: {w32:e}");
    }

    #[test]
    fn dark_field_is_zero_c02() {
        let (w32, w64) = worst(0.0, 0.0);
        summary::record(Entry::at_most(
            "clear_field_dark_zero",
            REQ,
            "max |I|, all-dark mask, engine and f64 reference",
            w32.max(w64),
            tol::CLEAR_FIELD_F64,
            "O-1: nothing transmitted gives no light",
        ));
        assert!(w32 <= tol::CLEAR_FIELD_F64 && w64 <= tol::CLEAR_FIELD_F64);
    }
}

mod cutoff {
    //! O-2: below lambda/(NA(1+sigma_out)) only the 0th order passes, so the
    //! image is uniform with mean `(1 - CD/P)^2`. see docs/CONVENTIONS.md C-05.
    use super::*;

    fn contrast_and_mean(pitch: f64) -> (f64, f64) {
        let grid = GridSpec::periodic(pitch, &O).unwrap();
        let image = periodic_image(&grid, &dense_ls(pitch, pitch / 2.0));
        let (mut lo, mut hi, mut sum) = (f64::MAX, f64::MIN, 0.0f64);
        for &v in &image {
            lo = lo.min(v as f64);
            hi = hi.max(v as f64);
            sum += v as f64;
        }
        (hi - lo, sum / image.len() as f64)
    }

    #[test]
    fn blocked_pitches_are_uniform_c05() {
        for pitch in [60.0, 70.0, 75.0] {
            let (contrast, mean) = contrast_and_mean(pitch);
            summary::record(Entry::at_most(
                &format!("cutoff_p{pitch:.0}_contrast"),
                REQ,
                &format!("max - min of the engine image, P = {pitch} nm, CD = P/2"),
                contrast,
                tol::CUTOFF_CONTRAST,
                "O-2: first order cannot enter the pupil (cutoff 75.24 nm, D-09)",
            ));
            summary::record(Entry::at_most(
                &format!("cutoff_p{pitch:.0}_mean"),
                REQ,
                &format!("|mean - 0.25|, P = {pitch} nm, CD = P/2"),
                (mean - 0.25).abs(),
                tol::CUTOFF_CONTRAST,
                "O-2: image equals a0^2 = (1 - CD/P)^2 = 0.25",
            ));
            assert!(contrast <= tol::CUTOFF_CONTRAST, "P {pitch}: {contrast:e}");
            assert!((mean - 0.25).abs() <= tol::CUTOFF_CONTRAST, "P {pitch}: {mean}");
        }
    }

    #[test]
    fn blocked_pitches_are_uniform_in_f64_reference_c05() {
        let src = rf::annular_points_f64(O.sigma_in, O.sigma_out, O.pupil_radius(), 24, 360);
        let mut worst = 0.0f64;
        for pitch in [60.0, 70.0, 75.0] {
            let mask = dense_ls(pitch, pitch / 2.0).reference((pitch, pitch));
            let pts: Vec<(f64, f64)> = (0..16)
                .map(|i| (-pitch / 2.0 + (i as f64 + 0.5) * pitch / 16.0, 0.0))
                .collect();
            let r = rf::aerial_at(&mask, &rf::Optics::ICCAD13, &src, &pts);
            worst = worst.max(max_abs(r.iter().map(|v| (v - 0.25).abs())));
        }
        summary::record(Entry::at_most(
            "cutoff_f64_reference",
            REQ,
            "max |I - 0.25| of the f64 reference, P = 60, 70, 75 nm",
            worst,
            tol::CLEAR_FIELD_F64,
            "O-2: contrast measured 2e-14 in the research prototype",
        ));
        assert!(worst <= tol::CLEAR_FIELD_F64, "{worst:e}");
    }

    #[test]
    fn pitch_above_the_cutoff_has_contrast_c05() {
        // The sampled source reaches radius 0.877 (not 0.9), so the first order
        // starts to enter at 76.2 nm; 80 nm is clearly above (RESEARCH).
        let (contrast, _) = contrast_and_mean(80.0);
        summary::record(Entry::at_least(
            "cutoff_p80_contrast",
            REQ,
            "max - min of the engine image, P = 80 nm, CD = 40 nm",
            contrast,
            0.01,
            "O-2: just above the cutoff the image must show contrast",
        ));
        assert!(contrast > 0.01, "contrast at P=80: {contrast}");
    }
}

mod two_beam {
    //! O-3: for P in [80, 140] nm each source point sees the 0th order and at
    //! most one first order, which has a closed form.
    //! see docs/CONVENTIONS.md C-01 (sign), C-04 (sample position).
    use super::*;

    const CASES: [(f64, f64); 5] = [
        (90.0, 45.0),
        (100.0, 50.0),
        (120.0, 60.0),
        (130.0, 40.0),
        (140.0, 70.0),
    ];

    #[test]
    fn engine_matches_the_closed_form_c01_c04() {
        for (pitch, cd) in CASES {
            let grid = GridSpec::periodic(pitch, &O).unwrap();
            let (nx, ny) = (grid.nx(), grid.ny());
            let image = periodic_image(&grid, &dense_ls(pitch, cd));
            let mut worst = 0.0f64;
            for iy in 0..ny {
                for ix in 0..nx {
                    let x = centre(ix, grid.lx_nm(), nx);
                    let want = rf::two_beam_closed_form(pitch, cd, x, &rf::Optics::ICCAD13);
                    worst = worst.max((image[iy * nx + ix] as f64 - want).abs());
                }
            }
            summary::record(Entry::at_most(
                &format!("two_beam_p{pitch:.0}_cd{cd:.0}"),
                REQ,
                &format!("max |engine - closed form|, P = {pitch} nm, CD = {cd} nm, S = 768"),
                worst,
                tol::TWO_BEAM_ABS,
                "O-3 three-beam closed form; S = 768 quadrature error <= 9e-4",
            ));
            assert!(worst <= tol::TWO_BEAM_ABS, "P {pitch} CD {cd}: {worst:e}");
        }
    }

    #[test]
    fn f64_reference_matches_the_closed_form_c01() {
        // The reference is anchored on the closed form first (priority: closed
        // form, f64 reference, engine), with its own S = 8640 quadrature.
        let src = rf::annular_points_f64(O.sigma_in, O.sigma_out, O.pupil_radius(), 24, 360);
        for (pitch, cd) in CASES {
            let mask = dense_ls(pitch, cd).reference((pitch, pitch));
            let xs: Vec<f64> = (0..64)
                .map(|i| -pitch / 2.0 + (i as f64 + 0.5) * pitch / 64.0)
                .collect();
            let pts: Vec<(f64, f64)> = xs.iter().map(|&x| (x, 0.0)).collect();
            let r = rf::aerial_at(&mask, &rf::Optics::ICCAD13, &src, &pts);
            let worst = max_abs(
                r.iter()
                    .zip(&xs)
                    .map(|(v, &x)| (v - rf::two_beam_closed_form(pitch, cd, x, &rf::Optics::ICCAD13)).abs()),
            );
            summary::record(Entry::at_most(
                &format!("two_beam_ref_p{pitch:.0}_cd{cd:.0}"),
                REQ,
                &format!("max |f64 reference - closed form|, P = {pitch} nm, CD = {cd} nm, S = 8640"),
                worst,
                tol::TWO_BEAM_ABS,
                "O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype",
            ));
            assert!(worst <= tol::TWO_BEAM_ABS, "P {pitch} CD {cd}: {worst:e}");
        }
    }

    #[test]
    fn f32_engine_matches_f64_reference_on_the_same_source_points() {
        let points = engine_sources(SOURCE_RINGS_PERIODIC, SOURCE_ANGLES_PERIODIC);
        let src = as_ref_sources(&points);
        for (pitch, cd) in CASES {
            let grid = GridSpec::periodic(pitch, &O).unwrap();
            let (nx, ny) = (grid.nx(), grid.ny());
            let pat = dense_ls(pitch, cd);
            let image = periodic_image(&grid, &pat);
            let ix_list = pixel_stride(nx, 64);
            let iy = ny / 2;
            let pts: Vec<(f64, f64)> = ix_list
                .iter()
                .map(|&ix| (centre(ix, grid.lx_nm(), nx), centre(iy, grid.ly_nm(), ny)))
                .collect();
            let r = rf::aerial_at(&pat.reference((pitch, pitch)), &rf::Optics::ICCAD13, &src, &pts);
            let worst = max_abs(
                ix_list
                    .iter()
                    .zip(&r)
                    .map(|(&ix, v)| (image[iy * nx + ix] as f64 - v).abs()),
            );
            summary::record(Entry::at_most(
                &format!("two_beam_f32_vs_f64_p{pitch:.0}_cd{cd:.0}"),
                REQ,
                &format!("max |f32 engine - f64 reference|, same 768 source points, P = {pitch} nm"),
                worst,
                tol::F32_VS_F64,
                "f32 FFT and sum rounding; reference shares no code with the engine",
            ));
            assert!(worst <= tol::F32_VS_F64, "P {pitch} CD {cd}: {worst:e}");
        }
    }
}

mod summary_selftest {
    //! The recorder keeps every entry and writes the documented schema.
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn record_twice_keeps_two_entries_with_all_fields() {
        // A scratch directory, so the selftest does not pollute the real summary.
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("target")
            .join("validation-selftest");
        let _ = std::fs::remove_dir_all(&dir);
        summary::record_in(
            &dir,
            Entry::at_most("selftest_a", REQ, "metric a", 1e-9, 1e-6, "basis a"),
        );
        summary::record_in(
            &dir,
            Entry::at_least("selftest_b", REQ, "metric b", 0.5, 0.1, "basis b"),
        );
        let text = std::fs::read_to_string(dir.join("summary.json")).expect("summary.json");
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["schema_version"], 1);
        assert!(v["generated_at"].as_str().unwrap().ends_with('Z'));
        assert!(v["git_sha"].is_string());
        let tests = v["tests"].as_array().unwrap();
        assert_eq!(tests.len(), 2);
        for t in tests {
            for key in [
                "id",
                "requirement",
                "kind",
                "metric",
                "value",
                "tolerance",
                "basis",
                "status",
            ] {
                assert!(t.get(key).is_some(), "missing {key} in {t}");
            }
            assert_eq!(t["status"], "pass");
            assert_eq!(t["kind"], "pass_fail");
        }
        // Recording the same id again replaces it instead of duplicating it.
        summary::record_in(
            &dir,
            Entry::at_most("selftest_a", REQ, "metric a", 1.0, 1e-6, "basis a"),
        );
        let v: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("summary.json")).unwrap())
                .unwrap();
        let tests = v["tests"].as_array().unwrap();
        assert_eq!(tests.len(), 2);
        let a = tests.iter().find(|t| t["id"] == "selftest_a").unwrap();
        assert_eq!(a["status"], "fail");
    }
}
