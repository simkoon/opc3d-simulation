//! Abbe imaging, pupil-shift form. see docs/CONVENTIONS.md C-01, C-02, C-04, C-05, C-08
//!
//! For every source point `s` (a real frequency, not snapped to the tile's FFT
//! grid) the field spectrum is `a[m] * P(f_m + s)`, the field is its unnormalized
//! inverse FFT, and the intensity accumulates `w_s |E_s|^2`. The phase
//! `e^{2 pi i s.x}` has unit modulus and drops out of `|E|^2`, so the mask is
//! never shifted and the pupil test uses the real frequency `f_m + s`.
//!
//! Defocus: out of focus, a coefficient that passes the pupil is multiplied by
//! `exp(i phi(|f_m + s|^2))` from a table made once per image (C-05). At
//! `defocus_nm == 0` no table is made and nothing is multiplied, so an image in
//! focus has the bits it had before defocus existed.
//!
//! Precision: fields and the FFT are f32; the intensity sum over the source points
//! is f64 and is cast to f32 once at the end. An f32 sum over 768 points drifted
//! by more than 1e-5 at some contact-array sizes, where equal unit cells then held
//! different values.
//!
//! Normalization: the result is divided by `sum_s w_s P(s)`, accumulated in f64 in
//! the same order as the image, so a clear field is exactly 1.0 even if some
//! source points fall outside the pupil.
//!
//! Three shortcuts skip work that cannot change the result. They leave the order of the
//! source points, the `clear` sum, the normalization and the final f32 cast alone.
//!
//! 1. Only rows that have a coefficient inside the shifted pupil get a row transform; the
//!    other rows stay zero. The row transform writes straight into a transposed buffer.
//! 2. The intensity is accumulated in that transposed layout and turned back once, after
//!    the last source point.
//! 3. A mask with coefficients on the `ky = 0` row only does not vary along y: one row is
//!    solved and copied to all the others.
//!
//! The image equals the one of the Phase 1 solver bit for bit at the default optics:
//! `tests/optics_identity.rs` runs both on the same machine
//! (`solver_matches_the_legacy_bits`, `simulate_matches_the_legacy_path`).
//!
//! A pattern that repeats along both axes can be solved on one unit cell instead of the
//! whole tile ([`abbe_unit_cell`]); `BandLimited::from_unit_cell` carries the result to
//! the tile (C-10).
//!
//! A pattern that stands alone is solved on a larger tile, and only the central samples are
//! kept ([`abbe_isolated`]). In a plane the pupil is a [`LimitedPupil`], whose kernel does
//! not reach the copies of the pattern that the tile adds (C-05, C-10).

use super::fft2::Fft2;
use super::sample_phase;
use crate::error::LithoError;
use crate::grid::{GridSpec, ISOLATED_HALF_WINDOW_NM, IsolatedSolve, TileKind, smooth_ceil};
use crate::mask::{Mask, Spectrum, feature_spectrum, mask_spectrum};
use crate::optics::{
    LimitedPupil, OpticalConditions, PhaseTable, Reach, SourcePoint, pupil_contains,
};
use rustfft::num_complex::Complex32;
use std::ops::Range;

/// What a frequency goes through: the aperture of radius `rp` and, out of focus,
/// the defocus phase.
struct Pupil {
    rp: f64,
    phase: Option<PhaseTable>,
}

impl Pupil {
    fn new(optics: &OpticalConditions) -> Self {
        let rp = optics.pupil_radius();
        let phase = (optics.defocus_nm != 0.0)
            .then(|| PhaseTable::new(rp, optics.defocus_nm, optics.lambda_nm, optics.immersion_n));
        Self { rp, phase }
    }
}

/// The light of one source point on its way to the wafer.
trait Optics {
    /// Fill `line` with the entries of `row` that pass for the source point `s`; `false` if
    /// none does.
    fn pass(&self, row: &Row, s: &SourcePoint, line: &mut [Complex32]) -> bool;
    /// Field of the part of the mask that is not in the spectrum: a constant over the image.
    fn background(&self, s: &SourcePoint) -> Complex32;
}

impl Optics for Pupil {
    fn pass(&self, row: &Row, s: &SourcePoint, line: &mut [Complex32]) -> bool {
        row.through_pupil(s, self, line)
    }

    fn background(&self, _: &SourcePoint) -> Complex32 {
        ZERO
    }
}

/// Chrome through a pupil of limited reach, on a background that goes through the pupil
/// itself. The background fills the plane, so a kernel that stops would dim it.
struct Isolated {
    features: LimitedPupil,
    background: Complex32,
    pupil: Pupil,
}

impl Optics for Isolated {
    fn pass(&self, row: &Row, s: &SourcePoint, line: &mut [Complex32]) -> bool {
        line.fill(ZERO);
        let fy2 = (row.fy + s.fy).powi(2);
        if fy2 >= self.features.radius().powi(2) {
            return false;
        }
        let mut any = false;
        for &(ix, fx, a) in &row.entries {
            if let Some(p) = self.features.at((fx + s.fx).powi(2) + fy2) {
                line[ix] = a * p;
                any = true;
            }
        }
        any
    }

    fn background(&self, s: &SourcePoint) -> Complex32 {
        if !pupil_contains(s.fx, s.fy, self.pupil.rp) {
            return ZERO;
        }
        match &self.pupil.phase {
            Some(table) => self.background * table.at(s.fx * s.fx + s.fy * s.fy),
            None => self.background,
        }
    }
}

/// The non-zero coefficients of one row of the spectrum.
struct Row {
    /// Row index in the FFT layout.
    iy: usize,
    /// Frequency of the row in cycles per nm.
    fy: f64,
    /// Column index, x frequency and coefficient of each non-zero entry.
    entries: Vec<(usize, f64, Complex32)>,
}

impl Row {
    /// Fill `line` with the entries that pass the pupil shifted by `s`; `false` if none does.
    fn through_pupil(&self, s: &SourcePoint, pupil: &Pupil, line: &mut [Complex32]) -> bool {
        line.fill(ZERO);
        let mut any = false;
        for &(ix, fx, a) in &self.entries {
            let (x, y) = (fx + s.fx, self.fy + s.fy);
            if pupil_contains(x, y, pupil.rp) {
                line[ix] = match &pupil.phase {
                    Some(table) => a * table.at(x * x + y * y),
                    None => a,
                };
                any = true;
            }
        }
        any
    }
}

const ZERO: Complex32 = Complex32::new(0.0, 0.0);

/// The non-zero coefficients by row, with the pixel-centre phase (C-04) folded in. They do
/// not depend on the source point, so only the pupil test runs inside the source loop.
fn occupied_rows(spectrum: &Spectrum, grid: &GridSpec) -> Vec<Row> {
    let (nx, ny) = (grid.nx(), grid.ny());
    let (lx, ly) = (grid.lx_nm(), grid.ly_nm());
    let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
    let mut rows = Vec::new();
    for my in -hy..=hy {
        let entries: Vec<_> = (-hx..=hx)
            .filter_map(|mx| {
                let a = spectrum.at(mx, my);
                (a.re != 0.0 || a.im != 0.0).then(|| {
                    (
                        mx.rem_euclid(nx as i64) as usize,
                        mx as f64 / lx,
                        a * sample_phase(mx, my, nx, ny),
                    )
                })
            })
            .collect();
        if !entries.is_empty() {
            rows.push(Row {
                iy: my.rem_euclid(ny as i64) as usize,
                fy: my as f64 / ly,
                entries,
            });
        }
    }
    rows
}

/// `sum_s w_s P(s)` in the order of the source points; 1 if no point is inside the pupil.
fn clear_field(sources: &[SourcePoint], rp: f64) -> f64 {
    let mut clear = 0.0f64;
    for s in sources {
        if pupil_contains(s.fx, s.fy, rp) {
            clear += s.w;
        }
    }
    if clear > 0.0 { clear } else { 1.0 }
}

/// Weighted intensity of one row, for a spectrum that has only the `ky = 0` row.
fn accumulate_one_row(
    row: &Row,
    fft: &mut Fft2,
    nx: usize,
    sources: &[SourcePoint],
    pupil: &Pupil,
) -> Vec<f64> {
    let mut line = vec![ZERO; nx];
    let mut acc = vec![0.0f64; nx];
    for s in sources {
        if !row.through_pupil(s, pupil, &mut line) {
            continue;
        }
        fft.inverse_one_row(&mut line);
        for (o, e) in acc.iter_mut().zip(&line) {
            *o += s.w * f64::from(e.norm_sqr());
        }
    }
    acc
}

/// Weighted intensity of the samples `kept` = `(columns, rows)` of the grid, in the
/// transposed layout `[ix][iy]`.
fn accumulate_transposed(
    rows: &[Row],
    fft: &mut Fft2,
    (nx, ny): (usize, usize),
    kept: (Range<usize>, Range<usize>),
    sources: &[SourcePoint],
    optics: &impl Optics,
) -> Vec<f64> {
    let (columns, lines) = kept;
    let mut line = vec![ZERO; nx];
    let mut field = vec![ZERO; columns.len() * ny];
    let mut acc = vec![0.0f64; columns.len() * lines.len()];
    for s in sources {
        field.fill(ZERO);
        let mut any = false;
        for row in rows {
            if !optics.pass(row, s, &mut line) {
                continue;
            }
            any = true;
            fft.inverse_one_row(&mut line);
            for (column, &v) in field.chunks_exact_mut(ny).zip(&line[columns.clone()]) {
                column[row.iy] = v;
            }
        }
        let background = optics.background(s);
        if !any && background == ZERO {
            continue;
        }
        fft.inverse_transposed_columns(&mut field);
        for (sums, column) in acc
            .chunks_exact_mut(lines.len())
            .zip(field.chunks_exact(ny))
        {
            for (o, e) in sums.iter_mut().zip(&column[lines.clone()]) {
                *o += s.w * f64::from((e + background).norm_sqr());
            }
        }
    }
    acc
}

/// The intensities of [`accumulate_transposed`] over `norm`, `[iy][ix]` with `ny` rows.
fn upright(acc: &[f64], ny: usize, norm: f64) -> Vec<f32> {
    let nx = acc.len() / ny;
    let mut image = vec![0.0f32; acc.len()];
    for (ix, column) in acc.chunks_exact(ny).enumerate() {
        for (iy, &v) in column.iter().enumerate() {
            image[iy * nx + ix] = (v / norm) as f32;
        }
    }
    image
}

/// Aerial intensity on the grid, `[iy][ix]` row-major, clear field = 1.0.
///
/// Takes a validated [`GridSpec`], so an unchecked grid cannot reach the solver.
///
/// # Panics
///
/// Panics if the spectrum size differs from the grid size.
pub fn abbe_aerial(
    spectrum: &Spectrum,
    grid: &GridSpec,
    sources: &[SourcePoint],
    optics: &OpticalConditions,
) -> Vec<f32> {
    let (nx, ny) = (grid.nx(), grid.ny());
    assert!(
        spectrum.nx() == nx && spectrum.ny() == ny,
        "spectrum size does not match the grid"
    );
    let pupil = Pupil::new(optics);
    let rows = occupied_rows(spectrum, grid);
    let norm = clear_field(sources, pupil.rp);
    let mut fft = Fft2::new(nx, ny);
    let value = |v: f64| (v / norm) as f32;
    match rows.as_slice() {
        [row] if row.iy == 0 => {
            let acc = accumulate_one_row(row, &mut fft, nx, sources, &pupil);
            let line: Vec<f32> = acc.into_iter().map(value).collect();
            line.repeat(ny)
        }
        _ => {
            let all = (0..nx, 0..ny);
            let acc = accumulate_transposed(&rows, &mut fft, (nx, ny), all, sources, &pupil);
            upright(&acc, ny, norm)
        }
    }
}

/// Aerial intensity of a pattern that stands alone, at the samples of `window` (C-10).
///
/// `window` is the grid that is reported. The pattern is solved on the larger tile of
/// `solve`, whose central samples are those of `window`. The cell of `mask` is not read:
/// the pattern is put on the solve tile here, so the two cannot disagree. Within
/// [`ISOLATED_HALF_WINDOW_NM`] of the centre the image is the one of the pattern alone.
///
/// # Errors
///
/// The error of the solve grid if it is too large or too coarse.
///
/// # Panics
///
/// Panics if the solve tile does not extend `window` by whole pixels on both sides, or
/// leaves no room between the pattern and its next copy. The tiles are constants of the
/// presets, not user input.
pub fn abbe_isolated(
    mask: &Mask,
    window: &GridSpec,
    solve: IsolatedSolve,
    sources: &[SourcePoint],
    optics: &OpticalConditions,
) -> Result<Vec<f32>, LithoError> {
    let grid = window.widened(solve)?;
    let mask = mask.in_cell((grid.lx_nm(), grid.ly_nm()));
    let centre = |n: usize, kept: usize| (n - kept) / 2..(n + kept) / 2;
    let columns = centre(grid.nx(), window.nx());
    let IsolatedSolve::Plane { max_ramp_nm, .. } = solve else {
        let row = abbe_aerial(&mask_spectrum(&mask, &grid, optics), &grid, sources, optics);
        return Ok(row[columns].repeat(window.ny()));
    };
    let features = LimitedPupil::new(optics, reach(&mask, max_ramp_nm));
    let fmax = optics.pupil_radius() * optics.sigma_out + features.radius();
    let rows = occupied_rows(&feature_spectrum(&mask, &grid, fmax), &grid);
    let background = mask.background();
    let through = Isolated {
        features,
        background: Complex32::new(background.re as f32, background.im as f32),
        pupil: Pupil::new(optics),
    };
    let (nx, ny) = (grid.nx(), grid.ny());
    let acc = accumulate_transposed(
        &rows,
        &mut Fft2::new(nx, ny),
        (nx, ny),
        (columns, centre(ny, window.ny())),
        sources,
        &through,
    );
    let norm = clear_field(sources, through.pupil.rp);
    Ok(upright(&acc, window.ny(), norm))
}

/// How far the kernel may reach on the cell of `mask`, so that a point of the guaranteed
/// window sees all of the pattern and nothing of its copies.
fn reach(mask: &Mask, max_ramp_nm: f64) -> Reach {
    let farthest = |edges: fn(&crate::mask::Rect) -> [f64; 2]| {
        let edges = mask.rects().iter().flat_map(edges);
        ISOLATED_HALF_WINDOW_NM + edges.fold(0.0, |far, e| f64::max(far, e.abs()))
    };
    let (dx, dy) = (farthest(|r| [r.x0, r.x1]), farthest(|r| [r.y0, r.y1]));
    let (cx, cy) = mask.cell_nm();
    let none_nm = (cx - dx).min(cy - dy);
    let full_nm = dx.hypot(dy).max(none_nm - max_ramp_nm);
    assert!(full_nm < none_nm, "the tile is too small for the pattern");
    Reach { full_nm, none_nm }
}

/// The aerial image of one unit cell, `samples` x `samples`, `[iy][ix]` row-major with
/// pixel-centre samples relative to the cell centre (C-04).
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub struct CellImage {
    /// Samples along each side.
    pub samples: usize,
    /// Intensity, clear field = 1.0.
    pub intensity: Vec<f32>,
}

/// Samples along a cell side of length `pitch_nm`: `floor(4 NA P / lambda) + 1`, at least
/// 4, rounded up to a length the FFT handles well.
///
/// The field is band-limited to `NA/lambda`, so the intensity has no frequency above
/// `2 NA/lambda` and `floor(2 NA P / lambda)` harmonics on each side hold all of it.
fn cell_samples(pitch_nm: f64, na: f64, lambda_nm: f64) -> usize {
    let n = (4.0 * na * pitch_nm / lambda_nm).floor() as usize + 1;
    smooth_ceil(n.max(4))
}

/// Aerial image of one unit cell of the pattern that repeats `mask`'s cell (C-10).
///
/// `grid_na` sets the number of samples and is the upper NA bound, as for the tile grid,
/// so the cell does not change with the NA; the spectrum and the solver use `optics`.
/// The result is not bit for bit the tile solution: the transforms are shorter.
///
/// # Errors
///
/// The error of [`GridSpec::new`] if the cell needs more samples than a grid may have.
pub fn abbe_unit_cell(
    mask: &Mask,
    sources: &[SourcePoint],
    optics: &OpticalConditions,
    grid_na: f64,
) -> Result<CellImage, LithoError> {
    let (cx, cy) = mask.cell_nm();
    let samples = cell_samples(cx.max(cy), grid_na, optics.lambda_nm);
    let grid = GridSpec::new(cx, cy, samples, samples, TileKind::Periodic, optics)?;
    let spectrum = mask_spectrum(mask, &grid, optics);
    Ok(CellImage {
        samples,
        intensity: abbe_aerial(&spectrum, &grid, sources, optics),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mask::{Mask, Rect, mask_spectrum};
    use crate::optics::annular_points;
    use rustfft::num_complex::Complex64;

    const O: OpticalConditions = OpticalConditions::ICCAD13;

    // The properties tested here hold for any number of points, so the modest counts of
    // Phase 1 stay.

    /// 12 rings x 64 angles = 768 points.
    fn periodic_sources() -> Vec<SourcePoint> {
        annular_points(O.sigma_in, O.sigma_out, 12, 64, O.pupil_radius())
    }

    /// 6 rings x 24 angles = 144 points.
    fn isolated_sources() -> Vec<SourcePoint> {
        annular_points(O.sigma_in, O.sigma_out, 6, 24, O.pupil_radius())
    }

    fn dense(pitch: f64, cd: f64) -> (GridSpec, Spectrum) {
        let grid = GridSpec::periodic(pitch, &O).unwrap();
        let rect = Rect::new(
            -cd / 2.0,
            -pitch / 2.0,
            cd / 2.0,
            pitch / 2.0,
            Complex64::new(0.0, 0.0),
        );
        let mask = Mask::new(Complex64::new(1.0, 0.0), vec![rect], (pitch, pitch)).unwrap();
        let s = mask_spectrum(&mask, &grid, &O);
        (grid, s)
    }

    fn uniform(grid: &GridSpec, bg: f64, sources: &[SourcePoint]) -> Vec<f32> {
        let cell = (
            grid.lx_nm() / grid.repeats().0 as f64,
            grid.ly_nm() / grid.repeats().1 as f64,
        );
        let mask = Mask::new(Complex64::new(bg, 0.0), vec![], cell).unwrap();
        let s = mask_spectrum(&mask, grid, &O);
        abbe_aerial(&s, grid, sources, &O)
    }

    #[test]
    fn clear_field_is_one_on_all_three_grids() {
        for grid in [
            GridSpec::periodic(120.0, &O).unwrap(),
            GridSpec::periodic(1000.0, &O).unwrap(),
        ] {
            let i = uniform(&grid, 1.0, &periodic_sources());
            assert_eq!(i.len(), grid.nx() * grid.ny());
            for v in &i {
                assert!((v - 1.0).abs() < 1e-6, "{v}");
            }
        }
        let iso = GridSpec::isolated(&O).unwrap();
        let i = uniform(&iso, 1.0, &isolated_sources());
        for v in &i {
            assert!((v - 1.0).abs() < 1e-6, "{v}");
        }
    }

    #[test]
    fn dark_field_with_nothing_is_zero() {
        let grid = GridSpec::periodic(120.0, &O).unwrap();
        for v in uniform(&grid, 0.0, &periodic_sources()) {
            assert_eq!(v, 0.0);
        }
    }

    #[test]
    fn dense_ls_image_is_mirror_symmetric_c04() {
        let (grid, s) = dense(120.0, 60.0);
        let i = abbe_aerial(&s, &grid, &periodic_sources(), &O);
        let (nx, ny) = (grid.nx(), grid.ny());
        for r in 0..ny {
            for c in 0..nx {
                let d = (i[r * nx + c] - i[r * nx + (nx - 1 - c)]).abs();
                assert!(d <= 1e-5, "row {r} col {c}: {d}");
            }
        }
    }

    #[test]
    fn the_one_row_path_gives_the_image_of_the_full_solve() {
        for pitch in [214.7, 999.8] {
            let (grid, s) = dense(pitch, pitch / 2.0);
            let (nx, ny) = (grid.nx(), grid.ny());
            let fast = abbe_aerial(&s, &grid, &periodic_sources(), &O);
            // A coefficient of the size of a rounding residue takes the full path.
            let ry = grid.repeats().1;
            let mut coeffs = s.coeffs().to_vec();
            coeffs[ry * nx] = Complex32::new(1e-17, 0.0);
            let s = Spectrum::from_coeffs(nx, ny, coeffs);
            assert!(occupied_rows(&s, &grid).len() > 1);
            let full = abbe_aerial(&s, &grid, &periodic_sources(), &O);
            for (i, (a, b)) in fast.iter().zip(&full).enumerate() {
                assert!(
                    (a - b).abs() <= 1e-6,
                    "pitch {pitch}, sample {i}: {a} vs {b}"
                );
            }
        }
    }

    #[test]
    fn dense_ls_has_contrast_and_varies_only_along_x() {
        let (grid, s) = dense(120.0, 60.0);
        let i = abbe_aerial(&s, &grid, &periodic_sources(), &O);
        let (nx, ny) = (grid.nx(), grid.ny());
        let (mut lo, mut hi) = (f32::MAX, f32::MIN);
        for v in &i {
            lo = lo.min(*v);
            hi = hi.max(*v);
        }
        assert!(hi - lo > 0.2, "contrast {lo}..{hi}");
        for r in 1..ny {
            for c in 0..nx {
                assert!((i[r * nx + c] - i[c]).abs() < 1e-5);
            }
        }
    }

    #[test]
    fn below_cutoff_pitch_is_blocked_to_dc_only() {
        let (grid, s) = dense(70.0, 35.0);
        let i = abbe_aerial(&s, &grid, &periodic_sources(), &O);
        for v in &i {
            assert!((v - 0.25).abs() < 1e-5, "{v}");
        }
    }

    #[test]
    fn dose_like_scaling_of_the_mask_is_quadratic() {
        // |t a|^2: amplitude 0.5 gives 0.25 of the clear field.
        let grid = GridSpec::periodic(120.0, &O).unwrap();
        for v in uniform(&grid, 0.5, &periodic_sources()) {
            assert!((v - 0.25).abs() < 1e-6);
        }
    }
}
