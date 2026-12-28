//! Analytic Fourier coefficients of a rectangle mask. see docs/CONVENTIONS.md C-01, C-02, C-05
//!
//! Coefficients are exact for any real-valued edge position, so a 1 nm change
//! of CD changes the result regardless of the pixel size. No raster and no FFT
//! is involved (assumption A8).
//!
//! Assumption A7: the setup arithmetic (sinc factors and phases) runs in f64
//! and is cast to f32 at the end, to avoid f32 cancellation in the phase
//! `k * c / C` and in `sin(pi z)/(pi z)` near z = 0.

use super::Mask;
use crate::grid::GridSpec;
use crate::optics::OpticalConditions;
use rustfft::num_complex::{Complex32, Complex64};

/// Mask coefficients on the tile's frequency grid, in FFT order, `[iy][ix]` (C-03, C-05).
///
/// `a[0][0]` is the mean transmission. Only frequencies up to
/// `NA/lambda * (1 + sigma_out)` (plus one index of margin) are filled; the
/// rest are zero because they can never pass the pupil.
#[derive(Clone, Debug, PartialEq)]
#[non_exhaustive]
pub struct Spectrum {
    nx: usize,
    ny: usize,
    coeffs: Vec<Complex32>,
}

impl Spectrum {
    /// Wrap coefficients that are already in FFT order.
    ///
    /// # Panics
    ///
    /// Panics if `coeffs.len() != nx * ny`.
    pub fn from_coeffs(nx: usize, ny: usize, coeffs: Vec<Complex32>) -> Self {
        assert_eq!(coeffs.len(), nx * ny, "spectrum size mismatch");
        Self { nx, ny, coeffs }
    }

    /// Samples along x.
    pub fn nx(&self) -> usize {
        self.nx
    }

    /// Samples along y.
    pub fn ny(&self) -> usize {
        self.ny
    }

    /// Coefficients in FFT order, row-major `[iy][ix]`.
    pub fn coeffs(&self) -> &[Complex32] {
        &self.coeffs
    }

    /// Coefficient at signed frequency indices `(mx, my)`.
    pub fn at(&self, mx: i64, my: i64) -> Complex32 {
        let ix = mx.rem_euclid(self.nx as i64) as usize;
        let iy = my.rem_euclid(self.ny as i64) as usize;
        self.coeffs[iy * self.nx + ix]
    }
}

/// How far `k w / C` may be from a whole number and still count as one. Rounding moves it by
/// about 1e-13 at most; the value dropped is at most this times `w / C`.
const WHOLE_TOL: f64 = 1e-9;

/// One-dimensional rectangle factor `(w/C) sinc(k w/C) exp(-2 pi i k c/C)`, in f64.
///
/// The phase turn count `k c / C` is reduced to `[0, 1)` before use (A7).
fn rect_factor(k: i64, centre: f64, width: f64, cell: f64) -> Complex64 {
    let z = k as f64 * width / cell;
    let sinc = if z == 0.0 {
        1.0
    } else if z.abs() > 0.5 && (z - z.round()).abs() <= WHOLE_TOL {
        // sin(pi n) is exactly zero for integer n. Without this a 1e-16 residue stays, also
        // where `k w / C` itself is rounded, and a full-height line gets light off ky = 0.
        0.0
    } else {
        (std::f64::consts::PI * z).sin() / (std::f64::consts::PI * z)
    };
    let t = k as f64 * centre / cell;
    let turns = t - t.floor();
    Complex64::from_polar(width / cell * sinc, -std::f64::consts::TAU * turns)
}

/// Fourier coefficient of the cell harmonic `(kx, ky)` of the periodic extension of `mask`.
/// The pupil view reads it too: it shows orders that the pupil blocks, which a
/// [`Spectrum`] does not hold.
pub(crate) fn cell_coefficient(mask: &Mask, kx: i64, ky: i64) -> Complex64 {
    let (cx, cy) = mask.cell_nm();
    let bg = mask.background();
    let mut a = Complex64::new(0.0, 0.0);
    if kx == 0 && ky == 0 {
        a += bg;
    }
    for r in mask.rects() {
        let x = rect_factor(kx, (r.x0 + r.x1) / 2.0, r.x1 - r.x0, cx);
        let y = rect_factor(ky, (r.y0 + r.y1) / 2.0, r.y1 - r.y0, cy);
        a += (r.value - bg) * x * y;
    }
    a
}

/// Fourier transform of an interval of width `width` at `centre`, at the real
/// frequency `f` in cycles/nm: `w sinc(f w) exp(-2 pi i f c)`, in nm. Unlike
/// [`rect_factor`] there is no period to divide by.
fn rect_transform(f: f64, centre: f64, width: f64) -> Complex64 {
    let z = f * width;
    let sinc = if z == 0.0 {
        1.0
    } else {
        (std::f64::consts::PI * z).sin() / (std::f64::consts::PI * z)
    };
    let t = f * centre;
    let turns = t - t.floor();
    Complex64::from_polar(width * sinc, -std::f64::consts::TAU * turns)
}

/// Whether every rectangle runs from the bottom edge of the cell to the top one. The
/// periodic extension of such a mask does not vary along y.
pub(crate) fn spans_cell_height(mask: &Mask) -> bool {
    let half = mask.cell_nm().1 / 2.0 * (1.0 - 1e-9);
    mask.rects().iter().all(|r| r.y0 <= -half && r.y1 >= half)
}

/// Fourier transform of the rectangles of one `mask` cell, each with its transmission
/// minus the background, at real frequencies in cycles/nm: the continuous spectrum of a
/// pattern that stands alone. The background itself is a delta function at the origin
/// and is left out.
///
/// With `fy` the result is row-major `[iy][ix]` in nm^2. Without it the mask must be
/// made of lines that span the cell height, whose light stays on the x axis, and the
/// result is the transform along x alone, in nm.
///
/// # Panics
///
/// Panics if `fy` is `None` and a rectangle does not span the cell height.
pub fn mask_transform(mask: &Mask, fx: &[f64], fy: Option<&[f64]>) -> Vec<Complex64> {
    assert!(
        fy.is_some() || spans_cell_height(mask),
        "a transform along x alone needs lines that span the cell"
    );
    let bg = mask.background();
    let mut out = vec![Complex64::new(0.0, 0.0); fx.len() * fy.map_or(1, <[f64]>::len)];
    for r in mask.rects() {
        let xs: Vec<Complex64> = fx
            .iter()
            .map(|&f| (r.value - bg) * rect_transform(f, (r.x0 + r.x1) / 2.0, r.x1 - r.x0))
            .collect();
        let ys: Vec<Complex64> = match fy {
            Some(fy) => fy
                .iter()
                .map(|&f| rect_transform(f, (r.y0 + r.y1) / 2.0, r.y1 - r.y0))
                .collect(),
            None => vec![Complex64::new(1.0, 0.0)],
        };
        for (row, &y) in out.chunks_exact_mut(fx.len()).zip(&ys) {
            for (v, &x) in row.iter_mut().zip(&xs) {
                *v += x * y;
            }
        }
    }
    out
}

/// Largest signed frequency index `(x, y)` the pupil can ever see, plus one index of
/// margin, but never the Nyquist index (the largest signed index is `(N - 1) / 2`).
pub(super) fn band_limit(grid: &GridSpec, optics: &OpticalConditions) -> (i64, i64) {
    band_up_to(grid, optics.pupil_radius() * (1.0 + optics.sigma_out))
}

/// The signed frequency index `(x, y)` that covers `fmax`, with the margin and the bound of
/// [`band_limit`].
fn band_up_to(grid: &GridSpec, fmax: f64) -> (i64, i64) {
    let band =
        |l: f64, n: usize| -> i64 { ((fmax * l).ceil() as i64 + 1).min(((n - 1) / 2) as i64) };
    (band(grid.lx_nm(), grid.nx()), band(grid.ly_nm(), grid.ny()))
}

/// Fourier coefficients of the periodic extension of `mask` on `grid`'s tile.
///
/// The tile is `grid.repeats()` copies of the mask cell, so cell harmonic `k`
/// lands on tile index `k * repeats` and every other index is zero.
///
/// # Panics
///
/// Panics if the mask cell does not match the tile divided by the repeats.
pub fn mask_spectrum(mask: &Mask, grid: &GridSpec, optics: &OpticalConditions) -> Spectrum {
    spectrum_in_band(
        mask,
        grid,
        band_limit(grid, optics),
        Complex64::new(0.0, 0.0),
    )
}

/// The coefficients of the rectangles alone, without the background, up to the frequency
/// `fmax` in cycles/nm. A pupil that is not cut at `NA/lambda` sees more than
/// [`mask_spectrum`] fills, and must not touch the background (C-05).
pub(crate) fn feature_spectrum(mask: &Mask, grid: &GridSpec, fmax: f64) -> Spectrum {
    spectrum_in_band(mask, grid, band_up_to(grid, fmax), mask.background())
}

/// The coefficients with signed indices up to `(bx, by)`, less `background` at the origin.
fn spectrum_in_band(
    mask: &Mask,
    grid: &GridSpec,
    (bx, by): (i64, i64),
    background: Complex64,
) -> Spectrum {
    let (nx, ny) = (grid.nx(), grid.ny());
    let (rx, ry) = grid.repeats();
    let (cx, cy) = mask.cell_nm();
    assert!(
        (cx * rx as f64 - grid.lx_nm()).abs() <= 1e-6 * grid.lx_nm()
            && (cy * ry as f64 - grid.ly_nm()).abs() <= 1e-6 * grid.ly_nm(),
        "mask cell does not match the grid tile"
    );
    let mut coeffs = vec![Complex32::new(0.0, 0.0); nx * ny];

    for my in -by..=by {
        if my % ry as i64 != 0 {
            continue;
        }
        let ky = my / ry as i64;
        for mx in -bx..=bx {
            if mx % rx as i64 != 0 {
                continue;
            }
            let kx = mx / rx as i64;
            let mut a = cell_coefficient(mask, kx, ky);
            if (kx, ky) == (0, 0) {
                a -= background;
            }
            let ix = mx.rem_euclid(nx as i64) as usize;
            let iy = my.rem_euclid(ny as i64) as usize;
            coeffs[iy * nx + ix] = Complex32::new(a.re as f32, a.im as f32);
        }
    }
    Spectrum { nx, ny, coeffs }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mask::Rect;

    fn dense(pitch: f64, cd: f64) -> (Mask, GridSpec) {
        let o = OpticalConditions::ICCAD13;
        let grid = GridSpec::periodic(pitch, &o).unwrap();
        let rect = Rect::new(
            -cd / 2.0,
            -pitch / 2.0,
            cd / 2.0,
            pitch / 2.0,
            Complex64::new(0.0, 0.0),
        );
        let mask = Mask::new(Complex64::new(1.0, 0.0), vec![rect], (pitch, pitch)).unwrap();
        (mask, grid)
    }

    #[test]
    fn empty_bright_mask_has_only_dc() {
        let o = OpticalConditions::ICCAD13;
        let grid = GridSpec::periodic(120.0, &o).unwrap();
        let mask = Mask::new(Complex64::new(1.0, 0.0), vec![], (120.0, 120.0)).unwrap();
        let s = mask_spectrum(&mask, &grid, &o);
        assert_eq!(s.at(0, 0), Complex32::new(1.0, 0.0));
        for (i, c) in s.coeffs().iter().enumerate() {
            if i != 0 {
                assert_eq!(*c, Complex32::new(0.0, 0.0), "index {i}");
            }
        }
    }

    #[test]
    fn dense_ls_dc_is_half_and_first_order_is_one_over_pi() {
        let o = OpticalConditions::ICCAD13;
        let (mask, grid) = dense(120.0, 60.0);
        let s = mask_spectrum(&mask, &grid, &o);
        assert!((s.at(0, 0).re - 0.5).abs() < 1e-6);
        assert!(s.at(0, 0).im.abs() < 1e-6);
        let first = std::f32::consts::FRAC_1_PI;
        // Cell harmonic +-1 sits at tile index +-16 (16 repeats).
        assert!(
            (s.at(16, 0).norm() - first).abs() < 1e-6,
            "{:?}",
            s.at(16, 0)
        );
        assert!((s.at(-16, 0).norm() - first).abs() < 1e-6);
        // Between harmonics the tile spectrum is zero.
        assert_eq!(s.at(1, 0), Complex32::new(0.0, 0.0));
        assert_eq!(s.at(15, 0), Complex32::new(0.0, 0.0));
        // The line runs the full cell height, so no y harmonics.
        assert_eq!(s.at(0, 16), Complex32::new(0.0, 0.0));
        assert_eq!(s.at(16, 16), Complex32::new(0.0, 0.0));
    }

    /// `k * pitch / pitch` is not always `k` in f64. A leftover coefficient outside the
    /// `ky = 0` row sends the solver through the full two-dimensional path.
    #[test]
    fn a_full_height_line_has_only_the_ky_0_row_at_every_pitch() {
        let check = |pitch: f64| {
            let (mask, grid) = dense(pitch, pitch / 2.0);
            let s = mask_spectrum(&mask, &grid, &OpticalConditions::ICCAD13);
            s.coeffs()[s.nx()..]
                .iter()
                .all(|c| *c == Complex32::new(0.0, 0.0))
        };
        for pitch in [214.7, 999.8] {
            assert!(check(pitch), "pitch {pitch}");
        }
        // Every pitch the 0.1 nm steps of the field reach.
        let bad: Vec<f64> = (600..=10_000)
            .map(|i| f64::from(i) / 10.0)
            .filter(|&p| !check(p))
            .collect();
        assert!(
            bad.is_empty(),
            "{} pitches, first {:?}",
            bad.len(),
            bad.first()
        );
    }

    #[test]
    fn a_width_next_to_a_whole_harmonic_keeps_its_coefficient() {
        // sin(pi z) / (pi z) one part in 1e6 away from z = 3 is about -1e-6, not zero.
        let a = rect_factor(3, 0.0, 100.0 * (1.0 + 1e-6 / 3.0), 100.0);
        assert!((a.re + 1e-6 / 3.0).abs() < 1e-11, "{a}");
        assert_eq!(rect_factor(3, 0.0, 100.0, 100.0).re, 0.0);
    }

    #[test]
    fn centred_symmetric_mask_has_real_coefficients() {
        let o = OpticalConditions::ICCAD13;
        let (mask, grid) = dense(120.0, 60.0);
        let s = mask_spectrum(&mask, &grid, &o);
        assert!(s.at(16, 0).im.abs() < 1e-7);
        // Odd harmonics of a 50% duty chrome line are negative (bright background).
        assert!(s.at(16, 0).re < 0.0);
    }

    #[test]
    fn shifted_rect_gets_the_translation_phase() {
        // A line centred at x = 15 nm: coefficient k gets exp(-2 pi i k * 15 / 120).
        let o = OpticalConditions::ICCAD13;
        let grid = GridSpec::periodic(120.0, &o).unwrap();
        let rect = Rect::new(-15.0, -60.0, 45.0, 60.0, Complex64::new(0.0, 0.0));
        let mask = Mask::new(Complex64::new(1.0, 0.0), vec![rect], (120.0, 120.0)).unwrap();
        let s = mask_spectrum(&mask, &grid, &o);
        let c = s.at(16, 0);
        let expected = Complex64::from_polar(
            -std::f64::consts::FRAC_1_PI,
            -std::f64::consts::TAU * 15.0 / 120.0,
        );
        assert!((c.re as f64 - expected.re).abs() < 1e-6);
        assert!((c.im as f64 - expected.im).abs() < 1e-6);
    }
}
