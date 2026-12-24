//! The single 2D FFT entry point. see docs/CONVENTIONS.md C-01, C-02, C-03
//!
//! Abbe imaging, Fourier up-sampling and (later) the SOCS path all go through
//! this file, so there is exactly one answer to "what does fft2 mean" in the
//! tree. Arrays are row-major `[iy][ix]` with `nx` entries per row.
//!
//! Sign: analysis (forward) is `e^{-2 pi i f.x}`, synthesis (inverse) is
//! `e^{+2 pi i f.x}`. Normalization: forward multiplies by `1/(nx*ny)` so that
//! the DC term is the mean; inverse applies no scale.

use rustfft::num_complex::Complex32;
use rustfft::{Fft, FftPlanner};
use std::sync::Arc;

/// A reusable 2D FFT plan for one grid size.
pub struct Fft2 {
    nx: usize,
    ny: usize,
    row: Arc<dyn Fft<f32>>,
    col: Arc<dyn Fft<f32>>,
    inverse_row: Arc<dyn Fft<f32>>,
    inverse_col: Arc<dyn Fft<f32>>,
    scratch: Vec<Complex32>,
    transposed: Vec<Complex32>,
}

impl Fft2 {
    /// Plan transforms for an `nx` x `ny` grid.
    pub fn new(nx: usize, ny: usize) -> Self {
        todo!("{nx} {ny}")
    }

    /// In-place forward transform with `1/(nx*ny)` scaling (DC = mean).
    pub fn forward(&mut self, buf: &mut [Complex32]) {
        todo!("{}", buf.len())
    }

    /// In-place inverse transform, unscaled.
    pub fn inverse(&mut self, buf: &mut [Complex32]) {
        todo!("{}", buf.len())
    }
}

/// One-shot forward transform; see [`Fft2::forward`].
pub fn fft2_forward(buf: &mut [Complex32], nx: usize, ny: usize) {
    Fft2::new(nx, ny).forward(buf);
}

/// One-shot inverse transform; see [`Fft2::inverse`].
pub fn fft2_inverse(buf: &mut [Complex32], nx: usize, ny: usize) {
    Fft2::new(nx, ny).inverse(buf);
}

#[allow(dead_code)]
fn _plan_marker() -> FftPlanner<f32> {
    FftPlanner::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Deterministic pseudo-random complex values in [-1, 1).
    fn data(n: usize, seed: u64) -> Vec<Complex32> {
        let mut s = seed;
        let mut next = || {
            s = s
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((s >> 33) as f32 / (1u64 << 31) as f32) * 2.0 - 1.0
        };
        (0..n).map(|_| Complex32::new(next(), next())).collect()
    }

    fn naive_forward(x: &[Complex32], nx: usize, ny: usize) -> Vec<Complex32> {
        let mut out = vec![Complex32::new(0.0, 0.0); nx * ny];
        for ky in 0..ny {
            for kx in 0..nx {
                let (mut re, mut im) = (0.0f64, 0.0f64);
                for y in 0..ny {
                    for xx in 0..nx {
                        let ang = -std::f64::consts::TAU
                            * ((kx * xx) as f64 / nx as f64 + (ky * y) as f64 / ny as f64);
                        let v = x[y * nx + xx];
                        re += v.re as f64 * ang.cos() - v.im as f64 * ang.sin();
                        im += v.re as f64 * ang.sin() + v.im as f64 * ang.cos();
                    }
                }
                let s = 1.0 / (nx * ny) as f64;
                out[ky * nx + kx] = Complex32::new((re * s) as f32, (im * s) as f32);
            }
        }
        out
    }

    #[test]
    fn forward_matches_naive_dft_c01_c02() {
        let (nx, ny) = (6, 10);
        let x = data(nx * ny, 1);
        let mut y = x.clone();
        fft2_forward(&mut y, nx, ny);
        let r = naive_forward(&x, nx, ny);
        for (a, b) in y.iter().zip(&r) {
            assert!((a - b).norm() < 1e-5, "{a} vs {b}");
        }
    }

    #[test]
    fn inverse_undoes_forward() {
        let (nx, ny) = (54, 54);
        let x = data(nx * ny, 2);
        let mut y = x.clone();
        fft2_forward(&mut y, nx, ny);
        fft2_inverse(&mut y, nx, ny);
        for (a, b) in y.iter().zip(&x) {
            assert!((a - b).norm() < 1e-5);
        }
    }

    #[test]
    fn forward_dc_is_the_mean() {
        let (nx, ny) = (6, 10);
        let x = data(nx * ny, 3);
        let mean = x.iter().sum::<Complex32>() / (nx * ny) as f32;
        let mut y = x;
        fft2_forward(&mut y, nx, ny);
        assert!((y[0] - mean).norm() < 1e-6);
    }

    #[test]
    fn parseval_holds() {
        let (nx, ny) = (12, 9);
        let x = data(nx * ny, 4);
        let e_x: f64 = x.iter().map(|v| v.norm_sqr() as f64).sum();
        let mut y = x;
        fft2_forward(&mut y, nx, ny);
        let e_y: f64 = y.iter().map(|v| v.norm_sqr() as f64).sum();
        // Forward is scaled by 1/N, so sum|x|^2 = N * sum|X|^2.
        assert!((e_x - (nx * ny) as f64 * e_y).abs() < 1e-3 * e_x);
    }

    #[test]
    fn plan_is_reusable_and_rows_are_x() {
        // C-03: index = iy * nx + ix. A pure x cosine lands on ky = 0 only.
        let (nx, ny) = (8, 6);
        let mut f = Fft2::new(nx, ny);
        let mut x = vec![Complex32::new(0.0, 0.0); nx * ny];
        for iy in 0..ny {
            for ix in 0..nx {
                x[iy * nx + ix] = Complex32::new(
                    (std::f32::consts::TAU * 2.0 * ix as f32 / nx as f32).cos(),
                    0.0,
                );
            }
        }
        f.forward(&mut x);
        assert!((x[2].re - 0.5).abs() < 1e-6);
        assert!((x[nx - 2].re - 0.5).abs() < 1e-6);
        assert!(x[nx].norm() < 1e-6);
    }
}
