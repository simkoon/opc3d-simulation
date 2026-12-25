//! Abbe imaging, pupil-shift form. see docs/CONVENTIONS.md C-01, C-02, C-04, C-05, C-08
//!
//! For every source point `s` (a real frequency, not snapped to the tile's FFT
//! grid) the field spectrum is `a[m] * P(f_m + s)`, the field is its unnormalized
//! inverse FFT, and the intensity accumulates `w_s |E_s|^2`. The phase
//! `e^{2 pi i s.x}` has unit modulus and drops out of `|E|^2`, so the mask is
//! never shifted and the pupil test uses the real frequency `f_m + s`.
//!
//! Precision: fields and the FFT are f32; the intensity sum over the source points
//! is f64 and is cast to f32 once at the end. An f32 sum over 768 points drifted
//! by more than 1e-5 at some contact-array sizes, where equal unit cells then held
//! different values.
//!
//! Normalization: the result is divided by `sum_s w_s P(s)`, accumulated in f64 in
//! the same order as the image, so a clear field is exactly 1.0 even if some
//! source points fall outside the pupil.

use super::fft2::Fft2;
use super::sample_phase;
use crate::grid::GridSpec;
use crate::mask::Spectrum;
use crate::optics::{OpticalConditions, SourcePoint, pupil_contains};
use rustfft::num_complex::Complex32;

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
    let rp = optics.pupil_radius();
    let (lx, ly) = (grid.lx_nm(), grid.ly_nm());

    // Non-zero coefficients with the pixel-centre phase (C-04) folded in. They do not
    // depend on the source point, so only the pupil test runs inside the source loop.
    let mut entries: Vec<(usize, f64, f64, Complex32)> = Vec::new();
    let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
    for my in -hy..=hy {
        for mx in -hx..=hx {
            let a = spectrum.at(mx, my);
            if a.re == 0.0 && a.im == 0.0 {
                continue;
            }
            let idx = my.rem_euclid(ny as i64) as usize * nx + mx.rem_euclid(nx as i64) as usize;
            entries.push((
                idx,
                mx as f64 / lx,
                my as f64 / ly,
                a * sample_phase(mx, my, nx, ny),
            ));
        }
    }

    let mut fft = Fft2::new(nx, ny);
    let mut buf = vec![Complex32::new(0.0, 0.0); nx * ny];
    let mut acc = vec![0.0f64; nx * ny];
    let mut clear = 0.0f64;
    for s in sources {
        if pupil_contains(s.fx, s.fy, rp) {
            clear += s.w;
        }
        buf.fill(Complex32::new(0.0, 0.0));
        let mut any = false;
        for &(idx, fx, fy, a) in &entries {
            if pupil_contains(fx + s.fx, fy + s.fy, rp) {
                buf[idx] = a;
                any = true;
            }
        }
        if !any {
            continue;
        }
        fft.inverse(&mut buf);
        for (o, e) in acc.iter_mut().zip(&buf) {
            *o += s.w * f64::from(e.norm_sqr());
        }
    }
    let norm = if clear > 0.0 { clear } else { 1.0 };
    acc.iter().map(|&v| (v / norm) as f32).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mask::{Mask, Rect, mask_spectrum};
    use crate::optics::{
        SOURCE_ANGLES_ISOLATED, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_ISOLATED,
        SOURCE_RINGS_PERIODIC, annular_points,
    };
    use rustfft::num_complex::Complex64;

    const O: OpticalConditions = OpticalConditions::ICCAD13;

    fn periodic_sources() -> Vec<SourcePoint> {
        annular_points(
            O.sigma_in,
            O.sigma_out,
            SOURCE_RINGS_PERIODIC,
            SOURCE_ANGLES_PERIODIC,
            O.pupil_radius(),
        )
    }

    fn isolated_sources() -> Vec<SourcePoint> {
        annular_points(
            O.sigma_in,
            O.sigma_out,
            SOURCE_RINGS_ISOLATED,
            SOURCE_ANGLES_ISOLATED,
            O.pupil_radius(),
        )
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
