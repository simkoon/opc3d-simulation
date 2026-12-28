//! Circular pupil: the aperture and the defocus phase. see docs/CONVENTIONS.md C-05, C-08
//!
//! The pupil is 1 inside `|f| <= NA/lambda` and 0 outside. Out of focus it is
//! `exp(i phi)` inside, with the exact immersion phase of [`defocus_phase`].

use rustfft::num_complex::Complex32;
use std::f64::consts::TAU;

/// Cells of a [`PhaseTable`] between `|f|^2 = 0` and `rp^2`.
const PHASE_CELLS: usize = 8192;

/// Defocus phase in radians of the frequency with `|f|^2 = f2` (cycles^2/nm^2):
///
/// `phi = (2 pi / lambda) z (sqrt(n^2 - lambda^2 f2) - n)`
///
/// This is the exact phase in a liquid of index `n`, not the paraxial
/// `-pi lambda z f2 / n`. `+z` puts the wafer plane further along the light than
/// the focus. The constant `-n` leaves the zero order at phase 0 and does not
/// change an intensity. Inside the pupil `lambda^2 f2 <= NA^2 < n^2`; beyond
/// that the root is taken as 0, so the result is never NaN.
pub fn defocus_phase(f2: f64, z_nm: f64, lambda_nm: f64, n: f64) -> f64 {
    let radicand = (n * n - lambda_nm * lambda_nm * f2).max(0.0);
    TAU / lambda_nm * z_nm * (radicand.sqrt() - n)
}

/// `exp(i phi(f2))` for `f2` in `[0, rp^2]`: computed in f64, stored as f32 and
/// read by linear interpolation. One square root and one sine and cosine per
/// order and source point cost far more than a lookup.
pub(crate) struct PhaseTable {
    /// Cells per unit of `f2`.
    scale: f64,
    /// The cell boundaries `0..=PHASE_CELLS` and one more, so that `f2 = rp^2`
    /// has a right-hand neighbour.
    values: Vec<Complex32>,
}

impl PhaseTable {
    pub(crate) fn new(rp: f64, z_nm: f64, lambda_nm: f64, n: f64) -> Self {
        let rp2 = rp * rp;
        let values = (0..PHASE_CELLS + 2)
            .map(|i| {
                let f2 = rp2 * i as f64 / PHASE_CELLS as f64;
                let (sin, cos) = defocus_phase(f2, z_nm, lambda_nm, n).sin_cos();
                Complex32::new(cos as f32, sin as f32)
            })
            .collect();
        Self {
            scale: PHASE_CELLS as f64 / rp2,
            values,
        }
    }

    /// The factor at `f2`, which lies in the pupil.
    pub(crate) fn at(&self, f2: f64) -> Complex32 {
        let t = f2 * self.scale;
        let i = (t as usize).min(PHASE_CELLS);
        let (lo, hi) = (self.values[i], self.values[i + 1]);
        lo + (hi - lo) * (t - i as f64) as f32
    }
}

/// Whether the frequency `(fx, fy)` (cycles/nm) lies inside the pupil of radius `rp`.
pub fn pupil_contains(fx: f64, fy: f64, rp: f64) -> bool {
    fx * fx + fy * fy <= rp * rp
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inside_edge_and_outside() {
        assert!(pupil_contains(0.0, 0.0, 1.0));
        assert!(pupil_contains(0.6, 0.8, 1.0));
        assert!(!pupil_contains(0.7, 0.8, 1.0));
        assert!(pupil_contains(-0.5, 0.5, 1.0));
    }

    const LAMBDA: f64 = 193.0;
    const N: f64 = 1.44;
    const NA_MAX: f64 = 1.35;

    #[test]
    fn the_phase_is_zero_on_axis_and_negative_off_axis_beyond_focus_c05() {
        let rp2 = (NA_MAX / LAMBDA).powi(2);
        assert_eq!(defocus_phase(0.0, 200.0, LAMBDA, N), 0.0);
        assert_eq!(defocus_phase(rp2, 0.0, LAMBDA, N), 0.0);
        let beyond = defocus_phase(rp2, 100.0, LAMBDA, N);
        assert!(beyond < 0.0, "{beyond}");
        assert_eq!(defocus_phase(rp2, -100.0, LAMBDA, N), -beyond);
        // 작은 |f|에서는 근축식과 같아진다.
        let small = rp2 * 1e-6;
        let paraxial = -std::f64::consts::PI * LAMBDA * 100.0 * small / N;
        let exact = defocus_phase(small, 100.0, LAMBDA, N);
        assert!((exact / paraxial - 1.0).abs() < 1e-5, "{exact} {paraxial}");
    }

    #[test]
    fn the_table_matches_the_direct_phase_c05() {
        let rp = NA_MAX / LAMBDA;
        for z in [-295.3, -200.0, 1.0, 200.0, 295.3] {
            let table = PhaseTable::new(rp, z, LAMBDA, N);
            let mut worst = 0.0f64;
            for i in 0..=100_003 {
                let f2 = rp * rp * i as f64 / 100_003.0;
                let (sin, cos) = defocus_phase(f2, z, LAMBDA, N).sin_cos();
                let got = table.at(f2);
                worst = worst
                    .max((f64::from(got.re) - cos).abs())
                    .max((f64::from(got.im) - sin).abs());
            }
            println!("table error, z {z}: {worst:e}");
            // 선형 보간의 현 오차 (h |dphi/df2|)^2 / 8에 f32 저장의 반올림을 더한 값이다.
            // 기울기는 rp에서 가장 크다. z의 제곱으로 자라 ±200 nm에서 3.8e-7이다.
            let h = rp * rp / PHASE_CELLS as f64;
            let slope = std::f64::consts::PI * z.abs() * LAMBDA / (N * N - NA_MAX * NA_MAX).sqrt();
            let bound = (h * slope).powi(2) / 8.0 + f64::from(f32::EPSILON);
            assert!(worst <= bound, "z {z}: {worst:e} over {bound:e}");
        }
    }

    /// `|f|^2 = rp^2`는 마지막 칸의 시작이라 그 뒤 칸 하나를 더 읽는다.
    #[test]
    fn the_guard_cell_keeps_the_end_inside_and_the_root_real() {
        let rp = NA_MAX / LAMBDA;
        let table = PhaseTable::new(rp, 200.0, LAMBDA, N);
        assert_eq!(table.values.len(), PHASE_CELLS + 2);
        for f2 in [0.0, rp * rp, rp * rp * (1.0 + 1e-15)] {
            let v = table.at(f2);
            assert!(v.re.is_finite() && v.im.is_finite(), "{f2}: {v}");
        }
        let guard = rp * rp * (PHASE_CELLS + 1) as f64 / PHASE_CELLS as f64;
        assert!(N * N - LAMBDA * LAMBDA * guard > 0.0);
        // 근호 안이 음수가 되는 주파수에서도 NaN이 나오지 않는다.
        assert!(defocus_phase(4.0 * rp * rp, 200.0, LAMBDA, N).is_finite());
    }
}
