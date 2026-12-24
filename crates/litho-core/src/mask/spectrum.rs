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
use rustfft::num_complex::Complex32;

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

/// Fourier coefficients of the periodic extension of `mask` on `grid`'s tile.
///
/// The tile is `grid.repeats()` copies of the mask cell, so cell harmonic `k`
/// lands on tile index `k * repeats` and every other index is zero.
///
/// # Panics
///
/// Panics if the mask cell does not match the tile divided by the repeats.
pub fn mask_spectrum(mask: &Mask, grid: &GridSpec, optics: &OpticalConditions) -> Spectrum {
    todo!("{mask:?} {grid:?} {optics:?}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mask::Rect;
    use rustfft::num_complex::Complex64;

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
