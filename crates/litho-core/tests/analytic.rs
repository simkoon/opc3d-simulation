//! Analytic validation of the Abbe path: closed forms and an independent f64
//! reference decide, not OPC Studio (D-15, D-17, PHYS-05).
//!
//! Every test records its measured value and tolerance through
//! `support::summary::record` before asserting, so a failing run still leaves
//! its numbers in `target/validation/summary.json`.

mod support;

use litho_core::optics::{SOURCES_2D, SOURCES_CONTACT_FINE, SOURCES_LINE};
use litho_core::{
    Complex32, Complex64, DISPLAY_UPSAMPLE, GridSpec, LithoError, Magnification, Mask, MaskNm,
    OpticalConditions, Rect, SourcePoint, TileKind, WaferNm, abbe_aerial, annular_points,
    fft2_forward, fft2_inverse, mask_spectrum, sample_bandlimited, smooth_ceil, source_points,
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

fn engine_image(grid: &GridSpec, pat: &Pat, sources: &[SourcePoint]) -> Vec<f32> {
    let mask = pat.engine(cell_of(grid));
    let spectrum = mask_spectrum(&mask, grid, &O);
    abbe_aerial(&spectrum, grid, sources, &O)
}

// The images below use the source points the engine asks for that kind of mask (C-08).

/// A mask that does not vary along y.
fn line_image(grid: &GridSpec, pat: &Pat) -> Vec<f32> {
    engine_image(grid, pat, &source_points(&O, SOURCES_LINE))
}

/// A mask that varies along x and y on the isolated tile.
fn plane_image(grid: &GridSpec, pat: &Pat) -> Vec<f32> {
    engine_image(grid, pat, &source_points(&O, SOURCES_2D))
}

/// Isolated chrome line of width `cd` on the 4096 nm tile, bright background.
fn isolated_line(cd: f64) -> Pat {
    Pat {
        bg: 1.0,
        rects: vec![(-cd / 2.0, -2048.0, cd / 2.0, 2048.0, 0.0)],
    }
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
                let image = engine_image(&grid, &pat, &engine_sources(n_r, n_phi));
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
                let src =
                    rf::annular_points_f64(O.sigma_in, O.sigma_out, O.pupil_radius(), n_r, n_phi);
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
        let image = line_image(&grid, &dense_ls(pitch, pitch / 2.0));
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
            assert!(
                (mean - 0.25).abs() <= tol::CUTOFF_CONTRAST,
                "P {pitch}: {mean}"
            );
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
        // The sampled source reaches radius 0.897 (not 0.9), so the first order
        // starts to enter at 75.35 nm; 80 nm is clearly above.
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
            let image = line_image(&grid, &dense_ls(pitch, cd));
            let count = source_points(&O, SOURCES_LINE).len();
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
                &format!("max |engine - closed form|, P = {pitch} nm, CD = {cd} nm, S = {count}"),
                worst,
                tol::TWO_BEAM_ABS,
                "O-3 three-beam closed form; the difference is the source quadrature error",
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
            let worst = max_abs(r.iter().zip(&xs).map(|(v, &x)| {
                (v - rf::two_beam_closed_form(pitch, cd, x, &rf::Optics::ICCAD13)).abs()
            }));
            summary::record(Entry::at_most(
                &format!("two_beam_ref_p{pitch:.0}_cd{cd:.0}"),
                REQ,
                &format!(
                    "max |f64 reference - closed form|, P = {pitch} nm, CD = {cd} nm, S = 8640"
                ),
                worst,
                tol::TWO_BEAM_ABS,
                "O-3; measured 1.6e-4 .. 3.8e-4 in the research prototype",
            ));
            assert!(worst <= tol::TWO_BEAM_ABS, "P {pitch} CD {cd}: {worst:e}");
        }
    }

    /// 12 rings x 64 angles. Both sides use the same points, so their number does not
    /// matter to the comparison.
    const SAME_POINTS: (usize, usize) = (12, 64);

    #[test]
    fn f32_engine_matches_f64_reference_on_the_same_source_points() {
        let points = engine_sources(SAME_POINTS.0, SAME_POINTS.1);
        let src = as_ref_sources(&points);
        for (pitch, cd) in CASES {
            let grid = GridSpec::periodic(pitch, &O).unwrap();
            let (nx, ny) = (grid.nx(), grid.ny());
            let pat = dense_ls(pitch, cd);
            let image = engine_image(&grid, &pat, &points);
            let ix_list = pixel_stride(nx, 64);
            let iy = ny / 2;
            let pts: Vec<(f64, f64)> = ix_list
                .iter()
                .map(|&ix| (centre(ix, grid.lx_nm(), nx), centre(iy, grid.ly_nm(), ny)))
                .collect();
            let r = rf::aerial_at(
                &pat.reference((pitch, pitch)),
                &rf::Optics::ICCAD13,
                &src,
                &pts,
            );
            let worst = max_abs(
                ix_list
                    .iter()
                    .zip(&r)
                    .map(|(&ix, v)| (image[iy * nx + ix] as f64 - v).abs()),
            );
            summary::record(Entry::at_most(
                &format!("two_beam_f32_vs_f64_p{pitch:.0}_cd{cd:.0}"),
                REQ,
                &format!(
                    "max |f32 engine - f64 reference|, same 768 source points, P = {pitch} nm"
                ),
                worst,
                tol::F32_VS_F64,
                "f32 FFT rounding, f64 intensity sum; reference shares no code with the engine",
            ));
            assert!(worst <= tol::F32_VS_F64, "P {pitch} CD {cd}: {worst:e}");
        }
    }
}

mod contact_hard_points {
    //! Contact-array sizes where the f32 sum over 768 source points used to leave
    //! the f32-against-f64 cap (01-REVIEW.md, WR-10): wide holes in a small cell,
    //! where many equal unit cells should carry equal values.
    //! see docs/CONVENTIONS.md C-12, C-13.
    use super::*;
    use litho_core::{PresetId, Scenario, simulate};

    /// `(pitch, CD)` in nm.
    const POINTS: [(f64, f64); 4] = [
        (156.0, 137.0),
        (149.0, 136.0),
        (100.0, 98.0),
        (132.0, 127.6),
    ];
    /// Points per side of the first search grid over one unit cell.
    const COARSE: usize = 48;
    /// Local extrema this close to the best first-grid value are refined.
    const WINDOW: f64 = 2e-3;
    /// Refinements, each on a `2 HALF + 1` square that spans one old step each way.
    const ZOOMS: usize = 4;
    const HALF: i64 = 4;

    fn contact(cd: f64) -> Pat {
        let h = cd / 2.0;
        Pat {
            bg: 0.0,
            rects: vec![(-h, -h, h, h, 1.0)],
        }
    }

    /// `[min, max]` of the continuous f64 reference image over one unit cell, on
    /// the given source points. It uses neither engine images nor the engine's
    /// interpolant or refinement.
    fn reference_extrema(pitch: f64, cd: f64, src: &[rf::Src]) -> [f64; 2] {
        let mask = contact(cd).reference((pitch, pitch));
        let at = |pts: &[(f64, f64)]| rf::aerial_at(&mask, &rf::Optics::ICCAD13, src, pts);
        let step = pitch / COARSE as f64;
        let grid: Vec<(f64, f64)> = (0..COARSE * COARSE)
            .map(|k| ((k % COARSE) as f64 * step, (k / COARSE) as f64 * step))
            .collect();
        let values = at(&grid);
        [1.0, -1.0].map(|sign| {
            let v = |i: usize, j: usize| sign * values[(i % COARSE) * COARSE + (j % COARSE)];
            let lowest = values
                .iter()
                .map(|&x| sign * x)
                .fold(f64::INFINITY, f64::min);
            let mut best = lowest;
            for i in 0..COARSE {
                for j in 0..COARSE {
                    let here = v(i, j);
                    let local = [COARSE - 1, 0, 1].iter().all(|&di| {
                        [COARSE - 1, 0, 1]
                            .iter()
                            .all(|&dj| here <= v(i + di, j + dj))
                    });
                    if here > lowest + WINDOW || !local {
                        continue;
                    }
                    let (mut x, mut y, mut found) = (j as f64 * step, i as f64 * step, here);
                    let mut reach = step;
                    for _ in 0..ZOOMS {
                        let fine = reach / HALF as f64;
                        let square: Vec<(f64, f64)> = (-HALF..=HALF)
                            .flat_map(|dy| {
                                (-HALF..=HALF)
                                    .map(move |dx| (x + dx as f64 * fine, y + dy as f64 * fine))
                            })
                            .collect();
                        for (&p, value) in square.iter().zip(at(&square)) {
                            if sign * value < found {
                                (x, y, found) = (p.0, p.1, sign * value);
                            }
                        }
                        reach = fine;
                    }
                    best = best.min(found);
                }
            }
            sign * best
        })
    }

    #[test]
    fn f32_engine_matches_f64_reference_on_the_computation_grid() {
        // The same 768 points (12 rings x 64 angles) on both sides.
        let points = engine_sources(12, 64);
        let src = as_ref_sources(&points);
        let mut worst = (0.0f64, (0.0, 0.0));
        for (pitch, cd) in POINTS {
            let grid = GridSpec::periodic(pitch, &O).unwrap();
            let (nx, ny) = (grid.nx(), grid.ny());
            let image = engine_image(&grid, &contact(cd), &points);
            let pts: Vec<(f64, f64)> = (0..nx * ny)
                .map(|k| {
                    (
                        centre(k % nx, grid.lx_nm(), nx),
                        centre(k / nx, grid.ly_nm(), ny),
                    )
                })
                .collect();
            let r = rf::aerial_at(
                &contact(cd).reference((pitch, pitch)),
                &rf::Optics::ICCAD13,
                &src,
                &pts,
            );
            let diff = max_abs(image.iter().zip(&r).map(|(&a, v)| (a as f64 - v).abs()));
            println!("contact {pitch}/{cd}: grid f32 - f64 {diff:.3e}");
            if diff > worst.0 {
                worst = (diff, (pitch, cd));
            }
        }
        summary::record(Entry::at_most(
            "contact_hard_points_f32_vs_f64",
            REQ,
            &format!(
                "max |f32 engine - f64 reference| on the computation grid, same 768 source points, contact array at four hard sizes; worst at pitch {} nm, CD {} nm",
                worst.1.0, worst.1.1
            ),
            worst.0,
            tol::F32_VS_F64,
            "f32 FFT, f64 intensity sum; reference shares no code with the engine",
        ));
        assert!(worst.0 <= tol::F32_VS_F64, "{:e} at {:?}", worst.0, worst.1);
    }

    #[test]
    fn reported_extrema_match_the_f64_reference_c13() {
        // `simulate` picks its own points; all four pitches are fine-pitch contacts.
        let points = source_points(&O, SOURCES_CONTACT_FINE);
        let count = points.len();
        let src = as_ref_sources(&points);
        let mut worst = (0.0f64, (0.0, 0.0));
        for (pitch, cd) in POINTS {
            let out = simulate(&Scenario {
                pitch_nm: Some(pitch),
                cd_nm: Some(cd),
                ..Scenario::of(PresetId::ContactArray)
            })
            .expect("a valid contact array");
            assert_eq!(out.meta.source_points, count);
            let [lo, hi] = reference_extrema(pitch, cd, &src);
            let low = f64::from(out.stats.min) - lo;
            let high = f64::from(out.stats.max) - hi;
            println!(
                "contact {pitch}/{cd}: f64 min {lo:.7} max {hi:.7}, stats - f64 min {low:+.3e} max {high:+.3e}"
            );
            let diff = low.abs().max(high.abs());
            if diff > worst.0 {
                worst = (diff, (pitch, cd));
            }
        }
        summary::record(Entry::at_most(
            "contact_hard_points_stats_vs_f64",
            "IMG-03",
            &format!(
                "max |stats.min or stats.max - extremum of the continuous f64 reference|, contact array at four hard sizes; worst at pitch {} nm, CD {} nm",
                worst.1.0, worst.1.1
            ),
            worst.0,
            tol::F32_VS_F64,
            &format!(
                "f64 reference searched directly over one unit cell, same {count} source points (C-13)"
            ),
        ));
        assert!(worst.0 <= tol::F32_VS_F64, "{:e} at {:?}", worst.0, worst.1);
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

mod invariances {
    //! O-4: symmetry, translation and orientation of the image.
    //! see docs/CONVENTIONS.md C-03 (axes), C-04 (sample position).
    use super::*;
    use proptest::prelude::*;
    use proptest::test_runner::{Config, TestRunner};
    use std::sync::{Mutex, OnceLock};

    /// Largest violation of mirror symmetry in x and y (and, if asked, of the transpose).
    fn symmetry_error(image: &[f32], n: usize, transpose: bool) -> f64 {
        let mut worst = 0.0f64;
        for r in 0..n {
            for i in 0..n {
                let v = image[r * n + i];
                worst = worst.max((v - image[r * n + (n - 1 - i)]).abs() as f64);
                worst = worst.max((v - image[(n - 1 - r) * n + i]).abs() as f64);
                if transpose {
                    worst = worst.max((v - image[i * n + r]).abs() as f64);
                }
            }
        }
        worst
    }

    #[test]
    fn centre_symmetric_masks_give_symmetric_images_c04() {
        let grid = GridSpec::isolated(&O).unwrap();
        assert_eq!(grid.nx(), grid.ny());
        let n = grid.nx();
        let cases = [
            ("line", isolated_line(60.0), false),
            (
                "contact",
                Pat {
                    bg: 0.0,
                    rects: vec![(-30.0, -30.0, 30.0, 30.0, 1.0)],
                },
                true,
            ),
        ];
        for (name, pat, transpose) in cases {
            let image = if name == "line" {
                line_image(&grid, &pat)
            } else {
                plane_image(&grid, &pat)
            };
            let worst = symmetry_error(&image, n, transpose);
            summary::record(Entry::at_most(
                &format!("invariances_symmetry_{name}"),
                REQ,
                &format!(
                    "max asymmetry of the {name} image (x flip, y flip{})",
                    if transpose { ", transpose" } else { "" }
                ),
                worst,
                tol::SYMMETRY_ABS,
                "O-4(a): D4-closed source and pixel-centre sampling make the image symmetric",
            ));
            assert!(worst <= tol::SYMMETRY_ABS, "{name}: {worst:e}");
        }
    }

    fn base_rect() -> (f64, f64, f64, f64) {
        (-30.0, -100.0, 30.0, 100.0)
    }

    fn rect_pat(dx: f64, dy: f64) -> Pat {
        let (x0, y0, x1, y1) = base_rect();
        Pat {
            bg: 1.0,
            rects: vec![(x0 + dx, y0 + dy, x1 + dx, y1 + dy, 0.0)],
        }
    }

    fn base_image() -> &'static (GridSpec, Vec<f32>) {
        static BASE: OnceLock<(GridSpec, Vec<f32>)> = OnceLock::new();
        BASE.get_or_init(|| {
            let grid = GridSpec::isolated(&O).unwrap();
            let image = plane_image(&grid, &rect_pat(0.0, 0.0));
            (grid, image)
        })
    }

    fn read(grid: &GridSpec, image: &[f32], x: f64, y: f64) -> f64 {
        sample_bandlimited(
            image,
            grid.nx(),
            grid.ny(),
            grid.lx_nm(),
            grid.ly_nm(),
            x,
            y,
        ) as f64
    }

    #[test]
    fn a_shifted_mask_gives_a_shifted_image_c04() {
        let (grid, base) = base_image();
        let worst = Mutex::new(0.0f64);
        let mut runner = TestRunner::new(Config {
            cases: 32,
            failure_persistence: None,
            ..Config::default()
        });
        let strategy = (
            -20.0f64..20.0,
            -20.0f64..20.0,
            -150.0f64..150.0,
            -250.0f64..250.0,
        );
        runner
            .run(&strategy, |(dx, dy, x, y)| {
                let shifted = plane_image(grid, &rect_pat(dx, dy));
                let a = read(grid, base, x, y);
                let b = read(grid, &shifted, x + dx, y + dy);
                let d = (a - b).abs();
                let mut w = worst.lock().unwrap();
                *w = w.max(d);
                prop_assert!(
                    d <= tol::TRANSLATION_ABS,
                    "shift ({dx}, {dy}) at ({x}, {y}): {d:e}"
                );
                Ok(())
            })
            .unwrap_or_else(|e| {
                let w = *worst.lock().unwrap();
                summary::record(Entry::at_most(
                    "invariances_translation",
                    REQ,
                    "max |I_shifted(x + d) - I_base(x)| over 32 random shifts (failed run)",
                    w,
                    tol::TRANSLATION_ABS,
                    "O-4(b): a spectrum phase moves the image by exactly the shift",
                ));
                panic!("{e}");
            });
        let w = *worst.lock().unwrap();
        summary::record(Entry::at_most(
            "invariances_translation",
            REQ,
            "max |I_shifted(x + d) - I_base(x)| over 32 random shifts, off-grid d in +-20 nm",
            w,
            tol::TRANSLATION_ABS,
            "O-4(b): a spectrum phase moves the image by exactly the shift",
        ));
    }

    #[test]
    fn the_shift_test_can_tell_a_moved_image_from_a_fixed_one_c04() {
        // Negative control: reading the shifted image at the *unshifted* point
        // must differ clearly, otherwise the translation test proves nothing.
        let (grid, base) = base_image();
        let shifted = plane_image(grid, &rect_pat(7.3, 0.0));
        let worst = (0..40)
            .map(|i| {
                let x = -60.0 + 3.0 * i as f64;
                (read(grid, base, x, 0.0) - read(grid, &shifted, x, 0.0)).abs()
            })
            .fold(0.0, f64::max);
        summary::record(Entry::at_least(
            "invariances_translation_control",
            REQ,
            "max |I_shifted(x) - I_base(x)| for a 7.3 nm shift (the image must move)",
            worst,
            1e-2,
            "negative control of O-4(b)",
        ));
        assert!(worst > 1e-2, "{worst}");
    }

    /// Centroid in nm of the weights `w(I)`; `image` is `[iy][ix]` on `grid`.
    fn centroid(grid: &GridSpec, image: &[f32], weight: impl Fn(f64) -> f64) -> (f64, f64) {
        let (nx, ny) = (grid.nx(), grid.ny());
        let (mut sw, mut sx, mut sy) = (0.0f64, 0.0f64, 0.0f64);
        for iy in 0..ny {
            for ix in 0..nx {
                let w = weight(image[iy * nx + ix] as f64);
                sw += w;
                sx += w * centre(ix, grid.lx_nm(), nx);
                sy += w * centre(iy, grid.ly_nm(), ny);
            }
        }
        (sx / sw, sy / sw)
    }

    /// Weight of the dark core only: the centroid must not depend on the faint,
    /// mixed-sign ringing far from the pattern, which the periodic tile cuts
    /// off asymmetrically when the pattern is 300 nm off centre.
    fn dark_core(i: f64) -> f64 {
        (0.8 - i).max(0.0)
    }

    #[test]
    fn an_off_centre_rectangle_images_where_it_is_not_mirrored_c03() {
        // The kernel golden cannot see an x mirror (RESEARCH Pitfall 1); this
        // asymmetric placement is the test that can. x and y differ (300, 150).
        let grid = GridSpec::isolated(&O).unwrap();
        let pat = Pat {
            bg: 1.0,
            rects: vec![(200.0, 100.0, 400.0, 200.0, 0.0)],
        };
        let image = plane_image(&grid, &pat);
        let (cx, cy) = centroid(&grid, &image, dark_core);
        let err = (cx - 300.0).abs().max((cy - 150.0).abs());
        summary::record(Entry::at_most(
            "invariances_direction",
            REQ,
            "max centroid error in nm of a 200 x 100 chrome rectangle centred at (+300, +150), weights max(0, 0.8 - I)",
            err,
            2.0,
            "O-4(c): C-03 row 0 is the smallest y, column 0 the smallest x; an x mirror, y mirror or transpose moves the centroid by hundreds of nm",
        ));
        assert!(err <= 2.0, "centroid ({cx}, {cy}) wanted (300, 150)");

        // The plan's literal (1 - I) weights over the whole tile, reported for
        // transparency: the far ringing and the tile edge bias it by about 12 nm.
        let (fx, fy) = centroid(&grid, &image, |i| 1.0 - i);
        summary::record(Entry::report(
            "invariances_direction_full_tile_weights",
            REQ,
            "max centroid error in nm with weights (1 - I) over the whole 4096 nm tile",
            (fx - 300.0).abs().max((fy - 150.0).abs()),
            "report: tile-edge truncation of far ringing, not an orientation error (see mirror check)",
        ));

        // The image is mirror symmetric about the rectangle's own centre,
        // which is why the centroid above is trustworthy.
        let read = |x: f64, y: f64| {
            sample_bandlimited(
                &image,
                grid.nx(),
                grid.ny(),
                grid.lx_nm(),
                grid.ly_nm(),
                x,
                y,
            ) as f64
        };
        let mut mirror = 0.0f64;
        for u in [0.0, 50.0, 100.0, 200.0, 400.0] {
            for v in [0.0, 30.0, 80.0, 150.0] {
                let a = read(300.0 + u, 150.0 + v);
                mirror = mirror
                    .max((a - read(300.0 - u, 150.0 + v)).abs())
                    .max((a - read(300.0 + u, 150.0 - v)).abs());
            }
        }
        summary::record(Entry::at_most(
            "invariances_direction_mirror_about_centre",
            REQ,
            "max |I(c + u, c + v) - I(c - u, c + v)| and the y analogue, c = (300, 150)",
            mirror,
            tol::TRANSLATION_ABS,
            "O-4(a) about the rectangle's own centre; f32 rounding",
        ));
        assert!(mirror <= tol::TRANSLATION_ABS, "{mirror:e}");

        // Negative controls: the same check must fail for each wrong orientation.
        let (nx, ny) = (grid.nx(), grid.ny());
        let mut x_mirror = image.clone();
        let mut y_mirror = image.clone();
        let mut transposed = image.clone();
        for iy in 0..ny {
            for ix in 0..nx {
                x_mirror[iy * nx + ix] = image[iy * nx + (nx - 1 - ix)];
                y_mirror[iy * nx + ix] = image[(ny - 1 - iy) * nx + ix];
                transposed[iy * nx + ix] = image[ix * nx + iy];
            }
        }
        for (name, wrong) in [
            ("x mirror", x_mirror),
            ("y mirror", y_mirror),
            ("transpose", transposed),
        ] {
            let (wx, wy) = centroid(&grid, &wrong, dark_core);
            let wrong_err = (wx - 300.0).abs().max((wy - 150.0).abs());
            assert!(wrong_err > 100.0, "{name} not detected: ({wx}, {wy})");
        }
    }
}

mod subpixel_cd {
    //! O-5: a 1 nm change of CD changes the image, the line gets darker at its centre.
    //! see docs/CONVENTIONS.md C-04.
    use super::*;

    fn centre_value(cd: f64) -> f64 {
        let grid = GridSpec::isolated(&O).unwrap();
        let image = line_image(&grid, &isolated_line(cd));
        sample_bandlimited(
            &image,
            grid.nx(),
            grid.ny(),
            grid.lx_nm(),
            grid.ly_nm(),
            0.0,
            0.0,
        ) as f64
    }

    #[test]
    fn one_nanometre_of_cd_moves_the_centre_intensity_c04() {
        let (i60, i61) = (centre_value(60.0), centre_value(61.0));
        let delta = i61 - i60;
        summary::record(Entry::at_least(
            "subpixel_cd_sensitivity",
            REQ,
            "|I_center(CD 61) - I_center(CD 60)| of an isolated line",
            delta.abs(),
            tol::CD_SENSITIVITY_MIN,
            "O-5: measured -5.5e-3 in the research prototype; pixel is 34 nm, so the change is sub-pixel",
        ));
        assert!(delta.abs() >= tol::CD_SENSITIVITY_MIN, "{delta:e}");
        assert!(
            delta < 0.0,
            "a wider line must be darker at its centre: {delta:e}"
        );
    }
}

mod quadrature_convergence {
    //! The engine's source quadrature against the f64 reference with S = 34560
    //! (48 rings x 720 angles) on the same masks. The reference has more than twice the
    //! points of the largest engine count. see docs/CONVENTIONS.md C-12.
    //! The wider set of conditions is in `optics.rs`, module `quadrature`.
    use super::*;

    enum Tile {
        Periodic(f64),
        Isolated,
    }

    struct Case {
        name: &'static str,
        tile: Tile,
        pat: Pat,
        select: Select,
        /// Source points the engine asks for this mask (C-08).
        count: usize,
    }

    /// Which pixels to compare at.
    #[derive(Clone, Copy)]
    enum Select {
        /// Up to 64 pixels spread over the middle row of the whole tile.
        RowAcrossTile,
        /// The 64 pixels around the tile centre on the middle row.
        RowAroundCentre,
        /// A 3 x 3 lattice of pixels around the tile centre, `step` pixels apart.
        Lattice(i64),
    }

    impl Select {
        fn pixels(self, nx: usize, ny: usize) -> Vec<(usize, usize)> {
            let (cx, cy) = (nx as i64 / 2, ny as i64 / 2);
            let pairs: Vec<(i64, i64)> = match self {
                Select::RowAcrossTile => pixel_stride(nx, 64)
                    .into_iter()
                    .map(|ix| (ix as i64, cy))
                    .collect(),
                Select::RowAroundCentre => (cx - 32..cx + 32).map(|ix| (ix, cy)).collect(),
                Select::Lattice(step) => {
                    let s = [-step, 0, step];
                    s.iter()
                        .flat_map(|&y| s.iter().map(move |&x| (cx + x, cy + y)))
                        .collect()
                }
            };
            for &(ix, iy) in &pairs {
                assert!(
                    (0..nx as i64).contains(&ix) && (0..ny as i64).contains(&iy),
                    "pixel ({ix}, {iy}) is outside the {nx} x {ny} grid"
                );
            }
            pairs
                .into_iter()
                .map(|(ix, iy)| (ix as usize, iy as usize))
                .collect()
        }
    }

    fn cases() -> Vec<Case> {
        vec![
            Case {
                name: "dense_ls_120_60",
                tile: Tile::Periodic(120.0),
                pat: dense_ls(120.0, 60.0),
                select: Select::RowAcrossTile,
                count: SOURCES_LINE,
            },
            Case {
                name: "isolated_line_60",
                tile: Tile::Isolated,
                pat: isolated_line(60.0),
                select: Select::RowAroundCentre,
                count: SOURCES_LINE,
            },
            Case {
                // Two lines of CD 60 facing each other across a 100 nm tip gap.
                name: "line_end_60_gap_100",
                tile: Tile::Isolated,
                pat: Pat {
                    bg: 1.0,
                    rects: vec![
                        (-30.0, 50.0, 30.0, 1550.0, 0.0),
                        (-30.0, -1550.0, 30.0, -50.0, 0.0),
                    ],
                },
                select: Select::Lattice(3),
                count: SOURCES_2D,
            },
            Case {
                name: "contact_120_60_dark",
                tile: Tile::Periodic(120.0),
                pat: Pat {
                    bg: 0.0,
                    rects: vec![(-30.0, -30.0, 30.0, 30.0, 1.0)],
                },
                select: Select::Lattice(3),
                count: SOURCES_CONTACT_FINE,
            },
            Case {
                // Inner corner at the origin; the arms do not overlap (they share the edge y = 0).
                name: "l_shape",
                tile: Tile::Isolated,
                pat: Pat {
                    bg: 1.0,
                    rects: vec![
                        (-60.0, 0.0, 0.0, 500.0, 0.0),
                        (-60.0, -60.0, 250.0, 0.0, 0.0),
                    ],
                },
                select: Select::Lattice(3),
                count: SOURCES_2D,
            },
        ]
    }

    #[test]
    fn engine_quadrature_agrees_with_s34560_c12() {
        let reference_sources =
            rf::annular_points_f64(O.sigma_in, O.sigma_out, O.pupil_radius(), 48, 720);
        for case in cases() {
            let sources = source_points(&O, case.count);
            let grid = match case.tile {
                Tile::Periodic(p) => GridSpec::periodic(p, &O).unwrap(),
                Tile::Isolated => GridSpec::isolated(&O).unwrap(),
            };
            let image = engine_image(&grid, &case.pat, &sources);
            let (nx, ny) = (grid.nx(), grid.ny());
            let pixels = case.select.pixels(nx, ny);
            let points: Vec<(f64, f64)> = pixels
                .iter()
                .map(|&(ix, iy)| (centre(ix, grid.lx_nm(), nx), centre(iy, grid.ly_nm(), ny)))
                .collect();
            let r = rf::aerial_at(
                &case.pat.reference(cell_of(&grid)),
                &rf::Optics::ICCAD13,
                &reference_sources,
                &points,
            );
            let worst = max_abs(
                pixels
                    .iter()
                    .zip(&r)
                    .map(|(&(ix, iy), v)| (image[iy * nx + ix] as f64 - v).abs()),
            );
            let s = sources.len();
            summary::record(Entry::at_most(
                &format!("quadrature_convergence_{}", case.name),
                REQ,
                &format!(
                    "max |engine (S = {s}) - f64 reference (S = 34560)| at {} points, {}",
                    points.len(),
                    case.name
                ),
                worst,
                tol::QUADRATURE_ABS,
                "C-12: the engine's source count for this mask against a reference with far more points",
            ));
            assert!(worst <= tol::QUADRATURE_ABS, "{}: {worst:e}", case.name);
        }
    }
}

mod units_and_grid {
    //! Unit types and the grid policy. see docs/CONVENTIONS.md C-06, C-10.
    use super::*;

    #[test]
    fn mask_nm_becomes_wafer_nm_only_through_the_reduction_c06() {
        let w = MaskNm::new(240.0).to_wafer(Magnification::new(O.magnification));
        assert_eq!(w, WaferNm::new(60.0));
        assert_eq!(O.magnification, 4.0);

        // No implicit conversion exists between the length types (D-12): the
        // unit module must not offer `From`, `Into` or `Deref` between them.
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/units.rs"))
            .expect("read units.rs");
        for forbidden in ["impl From", "impl Into", "Deref", "impl<T> From"] {
            assert!(!src.contains(forbidden), "units.rs contains `{forbidden}`");
        }
        assert_eq!(src.matches("pub fn to_wafer").count(), 1);
    }

    #[test]
    fn periodic_tiles_hold_whole_cells_and_obey_the_pixel_limit_c10() {
        let max_px = O.max_pixel_nm();
        assert!((max_px - 35.7407).abs() < 1e-3);
        let mut worst_ratio = 0.0f64;
        for pitch in [60.0, 75.3, 100.0, 120.0, 333.3, 500.0, 999.9, 1000.0] {
            let g = GridSpec::periodic(pitch, &O).unwrap();
            let (rx, ry) = g.repeats();
            assert_eq!(g.kind(), TileKind::Periodic);
            assert!(rx >= 2 && rx == ry, "pitch {pitch}: repeats {rx}x{ry}");
            let ratio = g.lx_nm() / pitch;
            assert!(
                (ratio - rx as f64).abs() < 1e-9,
                "pitch {pitch}: tile/pitch = {ratio}"
            );
            assert!((ratio - ratio.round()).abs() < 1e-9);
            let (px, py) = g.pixel_nm();
            worst_ratio = worst_ratio.max(px / max_px).max(py / max_px);
            assert_eq!(
                smooth_ceil(g.nx()),
                g.nx(),
                "N = {} is not 2/3/5/7-smooth",
                g.nx()
            );
        }
        summary::record(Entry::at_most(
            "units_and_grid_pixel_ratio",
            REQ,
            "max pixel / (lambda / (4 NA)) over eight periodic pitches",
            worst_ratio,
            1.0,
            "C-10: the pixel never exceeds lambda/(4 NA) = 35.74 nm",
        ));
        assert!(worst_ratio <= 1.0, "{worst_ratio}");
    }

    #[test]
    fn isolated_tile_and_policy_errors_c10() {
        let g = GridSpec::isolated(&O).unwrap();
        assert_eq!(g.kind(), TileKind::Isolated);
        assert!(g.lx_nm() >= 4000.0 && g.ly_nm() >= 4000.0);
        assert_eq!(smooth_ceil(g.nx()), g.nx());
        assert!(g.pixel_nm().0 <= O.max_pixel_nm());
        assert_eq!(DISPLAY_UPSAMPLE, 4);

        // Too coarse a pixel is refused with the numbers that explain it.
        match GridSpec::new(1920.0, 1920.0, 50, 50, TileKind::Periodic, &O) {
            Err(LithoError::PixelTooCoarse {
                pixel_nm,
                max_pixel_nm,
                ..
            }) => {
                assert!((pixel_nm - 38.4).abs() < 1e-9);
                assert!((max_pixel_nm - O.max_pixel_nm()).abs() < 1e-12);
            }
            other => panic!("expected PixelTooCoarse, got {other:?}"),
        }
        match GridSpec::new(3000.0, 3000.0, 100, 100, TileKind::Isolated, &O) {
            Err(LithoError::IsolatedTileTooSmall {
                tile_nm,
                min_tile_nm,
            }) => {
                assert_eq!((tile_nm, min_tile_nm), (3000.0, 4000.0));
            }
            other => panic!("expected IsolatedTileTooSmall, got {other:?}"),
        }
    }
}

mod fft_conventions {
    //! The public FFT: forward is `e^{-2 pi i f.x} / (Nx Ny)`, inverse is
    //! `e^{+2 pi i f.x}` unscaled, arrays are `[iy][ix]`.
    //! see docs/CONVENTIONS.md C-01, C-02, C-03.
    use super::*;
    use std::f64::consts::TAU;

    const NX: usize = 12;
    const NY: usize = 10;

    fn wave(kx: f64, ky: f64) -> Vec<Complex32> {
        let mut v = Vec::with_capacity(NX * NY);
        for iy in 0..NY {
            for ix in 0..NX {
                let ph = TAU * (kx * ix as f64 / NX as f64 + ky * iy as f64 / NY as f64);
                v.push(Complex32::new(ph.cos() as f32, ph.sin() as f32));
            }
        }
        v
    }

    fn worst_off_peak(spectrum: &[Complex32], peak: (usize, usize), value: f32) -> f64 {
        let mut worst = 0.0f64;
        for iy in 0..NY {
            for ix in 0..NX {
                let want = if (ix, iy) == peak {
                    Complex32::new(value, 0.0)
                } else {
                    Complex32::new(0.0, 0.0)
                };
                worst = worst.max((spectrum[iy * NX + ix] - want).norm() as f64);
            }
        }
        worst
    }

    #[test]
    fn a_positive_frequency_lands_on_its_own_index_c01_c03() {
        // e^{+2 pi i (3 x / Nx + 5 y / Ny)} has its energy at column 3, row 5.
        let mut buf = wave(3.0, 5.0);
        fft2_forward(&mut buf, NX, NY);
        let positive = worst_off_peak(&buf, (3, 5), 1.0);
        // The opposite sign lands on the mirrored index, which proves the sign.
        let mut buf = wave(-3.0, -5.0);
        fft2_forward(&mut buf, NX, NY);
        let negative = worst_off_peak(&buf, (NX - 3, NY - 5), 1.0);
        let worst = positive.max(negative);
        summary::record(Entry::at_most(
            "fft_conventions_peak_index",
            REQ,
            "max deviation of the forward spectrum of a single complex exponential from a unit delta",
            worst,
            tol::F32_VS_F64,
            "C-01 sign and C-03 [iy][ix] order; f32 rounding",
        ));
        assert!(worst <= tol::F32_VS_F64, "{worst:e}");
    }

    #[test]
    fn dc_is_the_mean_and_the_inverse_is_unscaled_c02() {
        let mut image = Vec::with_capacity(NX * NY);
        let mut mean = 0.0f64;
        for i in 0..NX * NY {
            let v = ((i * 37 % 101) as f32) / 101.0;
            mean += v as f64;
            image.push(Complex32::new(v, 0.0));
        }
        mean /= (NX * NY) as f64;
        let original = image.clone();
        fft2_forward(&mut image, NX, NY);
        let dc_err = (image[0] - Complex32::new(mean as f32, 0.0)).norm() as f64;

        // inverse(delta at (kx, ky)) = e^{+2 pi i f.x} with no 1/N factor.
        let mut delta = vec![Complex32::new(0.0, 0.0); NX * NY];
        delta[5 * NX + 3] = Complex32::new(1.0, 0.0);
        fft2_inverse(&mut delta, NX, NY);
        let want = wave(3.0, 5.0);
        let inv_err = delta
            .iter()
            .zip(&want)
            .map(|(a, b)| (a - b).norm() as f64)
            .fold(0.0, f64::max);

        fft2_inverse(&mut image, NX, NY);
        let round_trip = image
            .iter()
            .zip(&original)
            .map(|(a, b)| (a - b).norm() as f64)
            .fold(0.0, f64::max);

        let worst = dc_err.max(inv_err).max(round_trip);
        summary::record(Entry::at_most(
            "fft_conventions_normalization",
            REQ,
            "max of |DC - mean|, |inverse(delta) - exponential|, |inverse(forward(x)) - x|",
            worst,
            tol::F32_VS_F64,
            "C-02: forward 1/(Nx Ny), inverse unscaled; f32 rounding",
        ));
        assert!(
            worst <= tol::F32_VS_F64,
            "dc {dc_err:e} inv {inv_err:e} rt {round_trip:e}"
        );
    }
}

mod source {
    //! The annular source quadrature. see docs/CONVENTIONS.md C-08.
    use super::*;

    const SETS: [(usize, usize); 4] = [(6, 24), (8, 24), (12, 64), (24, 360)];

    #[test]
    fn weights_radii_and_symmetry_c08() {
        let rp = O.pupil_radius();
        let (mut worst_sum, mut worst_r2) = (0.0f64, 0.0f64);
        for (n_r, n_phi) in SETS {
            let pts = engine_sources(n_r, n_phi);
            assert_eq!(pts.len(), n_r * n_phi);

            // Neumaier-compensated weight sum.
            let (mut s, mut c) = (0.0f64, 0.0f64);
            for p in &pts {
                let t = s + p.w;
                c += if s.abs() >= p.w.abs() {
                    (s - t) + p.w
                } else {
                    (p.w - t) + s
                };
                s = t;
            }
            worst_sum = worst_sum.max((s + c - 1.0).abs());

            // sigma range, in units of NA/lambda.
            for p in &pts {
                let sigma = p.fx.hypot(p.fy) / rp;
                assert!(sigma > O.sigma_in && sigma < O.sigma_out, "sigma {sigma}");
            }

            // Equal-area rings: the weighted mean of sigma^2 is (sin^2 + sout^2) / 2 exactly.
            let mean_r2: f64 = pts
                .iter()
                .map(|p| p.w * (p.fx.powi(2) + p.fy.powi(2)) / (rp * rp))
                .sum();
            let want = (O.sigma_in.powi(2) + O.sigma_out.powi(2)) / 2.0;
            worst_r2 = worst_r2.max((mean_r2 - want).abs());

            // Closed under x flip, y flip and transpose (D4).
            let tolerance = 1e-12 * rp;
            let has = |fx: f64, fy: f64| {
                pts.iter()
                    .any(|q| (q.fx - fx).abs() < tolerance && (q.fy - fy).abs() < tolerance)
            };
            for p in &pts {
                assert!(
                    has(-p.fx, p.fy) && has(p.fx, -p.fy) && has(p.fy, p.fx),
                    "{n_r}x{n_phi}"
                );
            }
        }
        summary::record(Entry::at_most(
            "source_weight_sum",
            REQ,
            "max |sum of weights - 1| over four source sets",
            worst_sum,
            tol::CLEAR_FIELD_F64,
            "C-08: the weights of one source sum to 1",
        ));
        summary::record(Entry::at_most(
            "source_second_moment",
            REQ,
            "max |weighted mean of sigma^2 - (sigma_in^2 + sigma_out^2)/2|",
            worst_r2,
            tol::CLEAR_FIELD_F64,
            "C-08: equal-area ring midpoints give the annulus second moment exactly",
        ));
        assert!(worst_sum <= tol::CLEAR_FIELD_F64, "{worst_sum:e}");
        assert!(worst_r2 <= tol::CLEAR_FIELD_F64, "{worst_r2:e}");
    }
}

mod mask_tone {
    //! Bright-field and dark-field masks. see docs/CONVENTIONS.md C-07.
    use super::*;

    #[test]
    fn dc_is_the_transmitted_area_fraction_c07() {
        let grid = GridSpec::periodic(120.0, &O).unwrap();
        let cell = cell_of(&grid);
        let fraction = (40.0 * 70.0) / (120.0 * 120.0);
        let rect = (-20.0, -35.0, 20.0, 35.0);
        let bright = Pat {
            bg: 1.0,
            rects: vec![(rect.0, rect.1, rect.2, rect.3, 0.0)],
        };
        let dark = Pat {
            bg: 0.0,
            rects: vec![(rect.0, rect.1, rect.2, rect.3, 1.0)],
        };
        let sb = mask_spectrum(&bright.engine(cell), &grid, &O);
        let sd = mask_spectrum(&dark.engine(cell), &grid, &O);
        let (b, d) = (sb.at(0, 0), sd.at(0, 0));
        let err = [
            (b.re as f64 - (1.0 - fraction)).abs(),
            (d.re as f64 - fraction).abs(),
            b.im.abs() as f64,
            d.im.abs() as f64,
        ]
        .into_iter()
        .fold(0.0, f64::max);

        // Every other harmonic of the two tones is the negative of each other.
        let mut complement = 0.0f64;
        for (mx, my) in [(16, 0), (0, 16), (16, 16), (-16, 16), (32, 0)] {
            complement = complement.max((sb.at(mx, my) + sd.at(mx, my)).norm() as f64);
        }
        summary::record(Entry::at_most(
            "mask_tone_dc",
            REQ,
            "max |DC - area fraction| of a bright (1 - f) and a dark (f) mask, f = 2800/14400",
            err,
            tol::CLEAR_FIELD_F32,
            "C-07: bright field is background 1 with chrome 0, dark field background 0 with holes 1",
        ));
        summary::record(Entry::at_most(
            "mask_tone_complement",
            REQ,
            "max |a_bright(k) + a_dark(k)| over five non-DC harmonics",
            complement,
            tol::CLEAR_FIELD_F32,
            "C-07: the two tones are complements, so non-DC coefficients differ by sign",
        ));
        assert!(err <= tol::CLEAR_FIELD_F32, "{err:e}");
        assert!(complement <= tol::CLEAR_FIELD_F32, "{complement:e}");
    }
}
