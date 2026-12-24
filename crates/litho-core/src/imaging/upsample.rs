//! Fourier zero-padding up-sampling and band-limited point evaluation.
//! see docs/CONVENTIONS.md C-04, C-10
//!
//! The aerial intensity is band-limited to `2 NA/lambda` and the grid obeys
//! `pixel < lambda/(4 NA)`, so the samples determine the intensity exactly.
//! Padding the spectrum with zeros therefore adds sub-pixel detail without
//! ringing, which interpolation cannot do. The Nyquist index of an even-sized
//! grid is dropped (it carries no band-limited content here).

use super::fft2::Fft2;
use rustfft::num_complex::Complex32;

/// Forward transform of a real image into the coefficient spectrum (C-02).
fn to_spectrum(i: &[f32], nx: usize, ny: usize) -> Vec<Complex32> {
    let mut c: Vec<Complex32> = i.iter().map(|&v| Complex32::new(v, 0.0)).collect();
    Fft2::new(nx, ny).forward(&mut c);
    c
}

/// Up-sample a real `nx` x `ny` image by an integer `factor` along each axis.
///
/// Output pixel `j` is centred at `-L/2 + (j + 1/2) * px / factor` (C-04), so
/// the output grid covers the same tile as the input.
///
/// # Panics
///
/// Panics if `i.len() != nx * ny` or `factor == 0`.
pub fn fourier_upsample(i: &[f32], nx: usize, ny: usize, factor: usize) -> Vec<f32> {
    assert_eq!(i.len(), nx * ny, "image size mismatch");
    assert!(factor > 0, "factor must be positive");
    let c = to_spectrum(i, nx, ny);
    let (mx, my) = (nx * factor, ny * factor);
    let mut d = vec![Complex32::new(0.0, 0.0); mx * my];
    let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
    for ky in -hy..=hy {
        for kx in -hx..=hx {
            let src = c[ky.rem_euclid(ny as i64) as usize * nx + kx.rem_euclid(nx as i64) as usize];
            // Moves the sample origin from the input pixel centres to the output pixel centres.
            let ang = std::f64::consts::PI
                * (kx as f64 * (1.0 / mx as f64 - 1.0 / nx as f64)
                    + ky as f64 * (1.0 / my as f64 - 1.0 / ny as f64));
            let ph = Complex32::new(ang.cos() as f32, ang.sin() as f32);
            d[ky.rem_euclid(my as i64) as usize * mx + kx.rem_euclid(mx as i64) as usize] =
                src * ph;
        }
    }
    Fft2::new(mx, my).inverse(&mut d);
    d.iter().map(|z| z.re).collect()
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
    assert_eq!(i.len(), nx * ny, "image size mismatch");
    let c = to_spectrum(i, nx, ny);
    let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
    let mut sum = 0.0f64;
    for ky in -hy..=hy {
        for kx in -hx..=hx {
            let v = c[ky.rem_euclid(ny as i64) as usize * nx + kx.rem_euclid(nx as i64) as usize];
            // Undo the pixel-centre phase (C-04), then synthesize at (x, y).
            let ang = std::f64::consts::TAU * (kx as f64 * x_nm / lx_nm + ky as f64 * y_nm / ly_nm)
                - std::f64::consts::PI
                    * (kx as f64 * (1.0 / nx as f64 - 1.0) + ky as f64 * (1.0 / ny as f64 - 1.0));
            sum += v.re as f64 * ang.cos() - v.im as f64 * ang.sin();
        }
    }
    sum as f32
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
