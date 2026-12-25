//! Fourier zero-padding up-sampling and band-limited point evaluation.
//! see docs/CONVENTIONS.md C-04, C-10
//!
//! The aerial intensity is band-limited to `2 NA/lambda` and the grid obeys
//! `pixel < lambda/(4 NA)`, so the samples determine the intensity exactly.
//! Padding the spectrum with zeros therefore adds sub-pixel detail without
//! ringing, which interpolation cannot do. The Nyquist index of an even-sized
//! grid is dropped (it carries no band-limited content here).

use super::bandlimited::BandLimited;

/// Up-sample a real `nx` x `ny` image by an integer `factor` along each axis.
///
/// Output pixel `j` is centred at `-L/2 + (j + 1/2) * px / factor` (C-04), so
/// the output grid covers the same tile as the input.
///
/// # Panics
///
/// Panics if `i.len() != nx * ny` or `factor == 0`.
pub fn fourier_upsample(i: &[f32], nx: usize, ny: usize, factor: usize) -> Vec<f32> {
    BandLimited::new(i, nx, ny).upsample(factor)
}

/// Evaluate the band-limited interpolant of `i` at `(x_nm, y_nm)`, measured
/// from the tile centre, on a tile of `lx_nm` x `ly_nm`.
///
/// # Panics
///
/// Panics if `i.len() != nx * ny`.
pub fn sample_bandlimited(
    i: &[f32],
    nx: usize,
    ny: usize,
    lx_nm: f64,
    ly_nm: f64,
    x_nm: f64,
    y_nm: f64,
) -> f32 {
    BandLimited::new(i, nx, ny).sample(lx_nm, ly_nm, x_nm, y_nm)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    const NX: usize = 54;
    const NY: usize = 30;
    const LX: f64 = 1890.0;
    const LY: f64 = 1050.0;

    fn truth(x: f64, y: f64) -> f64 {
        0.5 + 0.3 * (TAU * 3.0 * x / LX).cos() + 0.2 * (TAU * 2.0 * y / LY).cos()
    }

    fn sampled() -> Vec<f32> {
        let mut v = vec![0.0f32; NX * NY];
        for iy in 0..NY {
            for ix in 0..NX {
                let x = -LX / 2.0 + (ix as f64 + 0.5) * LX / NX as f64;
                let y = -LY / 2.0 + (iy as f64 + 0.5) * LY / NY as f64;
                v[iy * NX + ix] = truth(x, y) as f32;
            }
        }
        v
    }

    #[test]
    fn upsample_by_four_matches_analytic_values_at_pixel_centres() {
        let up = fourier_upsample(&sampled(), NX, NY, 4);
        let (mx, my) = (NX * 4, NY * 4);
        assert_eq!(up.len(), mx * my);
        for jy in 0..my {
            for jx in 0..mx {
                let x = -LX / 2.0 + (jx as f64 + 0.5) * LX / mx as f64;
                let y = -LY / 2.0 + (jy as f64 + 0.5) * LY / my as f64;
                let want = truth(x, y);
                assert!(
                    (up[jy * mx + jx] as f64 - want).abs() < 1e-5,
                    "({jx},{jy}): {} vs {want}",
                    up[jy * mx + jx]
                );
            }
        }
    }

    #[test]
    fn symmetric_input_gives_symmetric_output() {
        let up = fourier_upsample(&sampled(), NX, NY, 4);
        let (mx, my) = (NX * 4, NY * 4);
        for jy in 0..my {
            for jx in 0..mx {
                let a = up[jy * mx + jx];
                assert!((a - up[jy * mx + (mx - 1 - jx)]).abs() < 1e-5);
                assert!((a - up[(my - 1 - jy) * mx + jx]).abs() < 1e-5);
            }
        }
    }

    #[test]
    fn factor_one_reproduces_the_input() {
        let s = sampled();
        let up = fourier_upsample(&s, NX, NY, 1);
        for (a, b) in up.iter().zip(&s) {
            assert!((a - b).abs() < 1e-5);
        }
    }

    #[test]
    fn bandlimited_sample_at_arbitrary_points() {
        let s = sampled();
        for (x, y) in [(7.3, 0.0), (7.3, -11.1), (-640.2, 301.7), (0.0, 0.0)] {
            let got = sample_bandlimited(&s, NX, NY, LX, LY, x, y) as f64;
            assert!((got - truth(x, y)).abs() < 1e-5, "({x},{y}): {got}");
        }
    }
}
