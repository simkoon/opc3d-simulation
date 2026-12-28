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
        assert!(nx > 0 && ny > 0, "fft grid must be non-empty");
        let mut planner = FftPlanner::<f32>::new();
        let row = planner.plan_fft_forward(nx);
        let col = planner.plan_fft_forward(ny);
        let inverse_row = planner.plan_fft_inverse(nx);
        let inverse_col = planner.plan_fft_inverse(ny);
        let scratch_len = [&row, &col, &inverse_row, &inverse_col]
            .iter()
            .map(|f| f.get_inplace_scratch_len())
            .max()
            .unwrap_or(0);
        Self {
            nx,
            ny,
            row,
            col,
            inverse_row,
            inverse_col,
            scratch: vec![Complex32::new(0.0, 0.0); scratch_len],
            transposed: vec![Complex32::new(0.0, 0.0); nx * ny],
        }
    }

    fn transform(&mut self, buf: &mut [Complex32], inverse: bool) {
        let (nx, ny) = (self.nx, self.ny);
        assert_eq!(buf.len(), nx * ny, "fft buffer size mismatch");
        let (row, col) = if inverse {
            (&self.inverse_row, &self.inverse_col)
        } else {
            (&self.row, &self.col)
        };
        // Rows (along x): contiguous chunks of length nx.
        row.process_with_scratch(buf, &mut self.scratch);
        // Columns (along y): transpose, transform rows of length ny, transpose back.
        for iy in 0..ny {
            for ix in 0..nx {
                self.transposed[ix * ny + iy] = buf[iy * nx + ix];
            }
        }
        col.process_with_scratch(&mut self.transposed, &mut self.scratch);
        for iy in 0..ny {
            for ix in 0..nx {
                buf[iy * nx + ix] = self.transposed[ix * ny + iy];
            }
        }
    }

    /// In-place forward transform with `1/(nx*ny)` scaling (DC = mean).
    pub fn forward(&mut self, buf: &mut [Complex32]) {
        self.transform(buf, false);
        let s = 1.0 / (self.nx * self.ny) as f32;
        for v in buf.iter_mut() {
            *v *= s;
        }
    }

    /// In-place inverse transform, unscaled.
    pub fn inverse(&mut self, buf: &mut [Complex32]) {
        self.transform(buf, true);
    }

    /// The row pass of [`Fft2::inverse`] for a single row of `nx` entries, unscaled.
    ///
    /// # Panics
    ///
    /// Panics if `line` does not hold `nx` entries.
    pub fn inverse_one_row(&mut self, line: &mut [Complex32]) {
        assert_eq!(line.len(), self.nx, "fft row size mismatch");
        self.inverse_row
            .process_with_scratch(line, &mut self.scratch);
    }

    /// The column pass of [`Fft2::inverse`] on a transposed buffer `[ix][iy]`, unscaled:
    /// consecutive runs of `ny` entries, each transformed along y. The buffer holds all
    /// `nx` columns or only those that are wanted.
    ///
    /// # Panics
    ///
    /// Panics if `buf` does not hold whole columns, or more than `nx` of them.
    pub fn inverse_transposed_columns(&mut self, buf: &mut [Complex32]) {
        assert!(
            buf.len() % self.ny == 0 && buf.len() <= self.nx * self.ny,
            "fft buffer size mismatch"
        );
        self.inverse_col
            .process_with_scratch(buf, &mut self.scratch);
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
    fn row_pass_and_transposed_column_pass_give_the_bits_of_inverse() {
        let (nx, ny) = (54, 35);
        let mut full = data(nx * ny, 5);
        // Rows 1, 2, ... stay empty, as in a mask spectrum seen through the pupil.
        for (iy, row) in full.chunks_mut(nx).enumerate() {
            if iy % 7 != 0 {
                row.fill(Complex32::new(0.0, 0.0));
            }
        }
        let mut plan = Fft2::new(nx, ny);
        let mut transposed = vec![Complex32::new(0.0, 0.0); nx * ny];
        for iy in (0..ny).step_by(7) {
            let mut line = full[iy * nx..(iy + 1) * nx].to_vec();
            plan.inverse_one_row(&mut line);
            for (ix, &v) in line.iter().enumerate() {
                transposed[ix * ny + iy] = v;
            }
        }
        plan.inverse_transposed_columns(&mut transposed);
        plan.inverse(&mut full);
        for iy in 0..ny {
            for ix in 0..nx {
                let (a, b) = (transposed[ix * ny + iy], full[iy * nx + ix]);
                assert_eq!(a.norm_sqr().to_bits(), b.norm_sqr().to_bits(), "{a} {b}");
            }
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
