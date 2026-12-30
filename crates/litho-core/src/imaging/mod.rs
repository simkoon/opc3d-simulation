//! Imaging: Abbe aerial image, FFT entry point, Fourier up-sampling.
//!
//! see docs/CONVENTIONS.md C-01 .. C-05 for sign, normalization, axis order,
//! sample position and frequency conventions, and C-09 for the SOCS kernel path.

pub mod abbe;
pub mod bandlimited;
pub mod fft2;
pub mod kernel_bank;
pub mod socs;
pub mod upsample;

pub use abbe::{CellImage, abbe_aerial, abbe_isolated, abbe_unit_cell};
pub use bandlimited::{BandLimited, Extrema, Folded};
pub use fft2::{Fft2, fft2_forward, fft2_inverse};
pub use kernel_bank::{KernelBank, SocsError};
pub use socs::{MAX_SOCS_PAD_N, socs_aerial};
pub use upsample::{fourier_upsample, sample_bandlimited};

use rustfft::num_complex::Complex32;

/// Phase that moves a coefficient at signed index `(mx, my)` from the tile
/// origin convention to pixel-centre sampling (C-04).
///
/// Pixel `i` has its centre at `-L/2 + (i + 1/2) * L/N` relative to the tile
/// centre, so synthesizing `sum a_m e^{2 pi i m x / L}` there equals an
/// unnormalized inverse FFT over `a_m * exp(i pi m (1/N - 1))`. The indices
/// are the signed frequency indices, not the wrapped FFT-order ones.
pub fn sample_phase(mx: i64, my: i64, nx: usize, ny: usize) -> Complex32 {
    let ang = std::f64::consts::PI
        * (mx as f64 * (1.0 / nx as f64 - 1.0) + my as f64 * (1.0 / ny as f64 - 1.0));
    Complex32::new(ang.cos() as f32, ang.sin() as f32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dc_has_no_phase() {
        let p = sample_phase(0, 0, 54, 54);
        assert!((p.re - 1.0).abs() < 1e-7 && p.im.abs() < 1e-7);
    }

    #[test]
    fn matches_the_c04_formula() {
        let (mx, my, nx, ny) = (3i64, -5i64, 54usize, 30usize);
        let ang = std::f64::consts::PI
            * (mx as f64 * (1.0 / nx as f64 - 1.0) + my as f64 * (1.0 / ny as f64 - 1.0));
        let p = sample_phase(mx, my, nx, ny);
        assert!((p.re as f64 - ang.cos()).abs() < 1e-6);
        assert!((p.im as f64 - ang.sin()).abs() < 1e-6);
    }

    #[test]
    fn is_unit_modulus() {
        for m in -26..=26 {
            assert!((sample_phase(m, 7, 54, 54).norm() - 1.0).abs() < 1e-6);
        }
    }
}
