//! Circular pupil: the aperture and the defocus phase. see docs/CONVENTIONS.md C-05, C-08
//!
//! The pupil is 1 inside `|f| <= NA/lambda` and 0 outside. Out of focus it is
//! `exp(i phi)` inside, with the exact immersion phase of [`defocus_phase`].
//!
//! [`LimitedPupil`] is the same pupil with a kernel that stops at a given distance. It
//! images an isolated pattern on a tile without the copies the tile adds (C-10).

use super::OpticalConditions;
use rustfft::num_complex::{Complex32, Complex64};
use std::f64::consts::{PI, TAU};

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

/// How far the kernel of a [`LimitedPupil`] reaches, in nm.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Reach {
    /// The kernel is unchanged up to here: the farthest chrome an image point must see.
    pub full_nm: f64,
    /// The kernel is gone from here on: the nearest chrome of a copy.
    pub none_nm: f64,
}

impl Reach {
    /// What is left of the kernel at the distance `r`: a smooth step from 1 to 0.
    fn window(&self, r: f64) -> f64 {
        let t = 2.0 * (r - self.full_nm) / (self.none_nm - self.full_nm) - 1.0;
        0.5 * erfc(WINDOW_STEEPNESS * t)
    }
}

/// Steepness of [`Reach::window`]: 1.2e-4 is missing at `full_nm` and left at `none_nm`.
const WINDOW_STEEPNESS: f64 = 2.6;
/// The kernel is integrated a little past `none_nm`, where next to nothing is left of it.
const KERNEL_END: f64 = 1.02;
/// A kernel that stops has a pupil without a sharp edge. The table ends this many pupil
/// radii beyond the edge.
///
/// The largest error at the six conditions of `tests/isolation.rs` (`isolation.plane`) is
/// 1.1e-3 with 0.1, 4.4e-4 with 0.2, 2.3e-4 with 0.3 and 6.8e-5 with 0.6, which makes the
/// line end 13% slower.
const EDGE_MARGIN: f64 = 0.3;
/// Cells of the table of a [`LimitedPupil`] between `|f|^2 = 0` and `rp^2`.
const LIMITED_CELLS: usize = 4096;
/// Frequencies per `1 / reach` at which the transform is evaluated before it is
/// interpolated onto the table.
const TRANSFORM_OVERSAMPLING: f64 = 32.0;

/// The pupil whose kernel is multiplied by [`Reach::window`]: `P_r(f)`, a function of `|f|`
/// alone, tabulated over `|f|^2` and read by linear interpolation. Defocus is part of it.
///
/// With `K(r) = 2 pi int_0^rp P(q) J0(2 pi q r) q dq`, the kernel of the pupil,
/// `P_r(f) = 2 pi int K(r) window(r) J0(2 pi f r) r dr`. Both integrals are
/// Gauss-Legendre sums, which converge past every digit used here once there are enough
/// nodes for the oscillation of the integrand. They have no end correction at `r = 0`,
/// which equally spaced midpoints would need.
pub(crate) struct LimitedPupil {
    /// The table covers `|f| < radius`; beyond it the pupil is 0.
    radius: f64,
    /// Cells per unit of `|f|^2`.
    scale: f64,
    values: Vec<Complex32>,
}

impl LimitedPupil {
    pub(crate) fn new(optics: &OpticalConditions, reach: Reach) -> Self {
        let rp = optics.pupil_radius();
        let radius = rp * (1.0 + EDGE_MARGIN);
        let end = reach.none_nm * KERNEL_END;
        // Nodes for an integrand that turns by `turns` over the interval, defocus included.
        let nodes = |turns: f64| gauss_legendre((PI * turns) as usize + 32);
        let pupil: Vec<(f64, Complex64)> = nodes(rp * end)
            .into_iter()
            .map(|(x, w)| {
                let q = rp * (x + 1.0) / 2.0;
                let phase = defocus_phase(
                    q * q,
                    optics.defocus_nm,
                    optics.lambda_nm,
                    optics.immersion_n,
                );
                (q, Complex64::from_polar(TAU * q * w * rp / 2.0, phase))
            })
            .collect();
        let kernel: Vec<(f64, Complex64)> = nodes((rp + radius) * end)
            .into_iter()
            .map(|(x, w)| {
                let r = end * (x + 1.0) / 2.0;
                let k: Complex64 = pupil.iter().map(|&(q, a)| a * bessel_j0(TAU * q * r)).sum();
                (r, k * reach.window(r) * (TAU * r * w * end / 2.0))
            })
            .collect();
        // The transform on equal steps of |f|, with one step before the origin and two past
        // the end for the cubic interpolation. It is even in f.
        let steps = (radius * end * TRANSFORM_OVERSAMPLING).ceil();
        let step = radius / steps;
        let transform: Vec<Complex64> = (0..steps as usize + 4)
            .map(|i| {
                let f = (i as f64 - 1.0) * step;
                kernel
                    .iter()
                    .map(|&(r, a)| a * bessel_j0(TAU * f * r))
                    .sum()
            })
            .collect();
        let scale = LIMITED_CELLS as f64 / (rp * rp);
        let cells = (radius * radius * scale).floor() as usize;
        let values = (0..=cells)
            .map(|i| {
                let t = (i as f64 / scale).sqrt() / step;
                let v = cubic(&transform[t as usize..][..4], t.fract());
                Complex32::new(v.re as f32, v.im as f32)
            })
            .collect();
        Self {
            radius,
            scale,
            values,
        }
    }

    /// Frequencies up to this one pass, in cycles/nm.
    pub(crate) fn radius(&self) -> f64 {
        self.radius
    }

    /// The factor at `f2 = |f|^2`; `None` beyond the table.
    #[inline]
    pub(crate) fn at(&self, f2: f64) -> Option<Complex32> {
        let t = f2 * self.scale;
        let i = t as usize;
        let hi = *self.values.get(i + 1)?;
        let lo = self.values[i];
        Some(lo + (hi - lo) * (t - i as f64) as f32)
    }
}

/// Lagrange interpolation at `t` in `[0, 1)` through values at -1, 0, 1 and 2.
fn cubic(v: &[Complex64], t: f64) -> Complex64 {
    v[0] * (-t * (t - 1.0) * (t - 2.0) / 6.0)
        + v[1] * ((t + 1.0) * (t - 1.0) * (t - 2.0) / 2.0)
        + v[2] * (-(t + 1.0) * t * (t - 2.0) / 2.0)
        + v[3] * ((t + 1.0) * t * (t - 1.0) / 6.0)
}

/// Nodes and weights of the `n`-point Gauss-Legendre rule on `[-1, 1]`, by Newton steps on
/// the Legendre polynomial.
fn gauss_legendre(n: usize) -> Vec<(f64, f64)> {
    let mut rule = vec![(0.0, 0.0); n];
    for i in 0..n.div_ceil(2) {
        let mut x = (PI * (i as f64 + 0.75) / (n as f64 + 0.5)).cos();
        let mut slope = 1.0;
        for _ in 0..8 {
            let (mut before, mut p) = (1.0, x);
            for k in 2..=n {
                let k = k as f64;
                (before, p) = (p, ((2.0 * k - 1.0) * x * p - (k - 1.0) * before) / k);
            }
            slope = n as f64 * (x * p - before) / (x * x - 1.0);
            let step = p / slope;
            x -= step;
            if step.abs() < 1e-14 {
                break;
            }
        }
        let w = 2.0 / ((1.0 - x * x) * slope * slope);
        rule[i] = (-x, w);
        rule[n - 1 - i] = (x, w);
    }
    rule
}

/// Bessel function `J0`, to about 5e-8. Up to 3 it is the polynomial of Abramowitz and
/// Stegun 9.4.1; beyond, `x^(-1/2) f(3/x) cos(x + g(3/x))` with `f` and `g` fitted to
/// polynomials of the same degree as their 9.4.3.
fn bessel_j0(x: f64) -> f64 {
    let x = x.abs();
    if x <= 3.0 {
        let c = [
            1.0,
            -2.249_999_7,
            1.265_620_8,
            -0.316_386_6,
            0.044_447_9,
            -0.003_944_4,
            0.000_210_0,
        ];
        return polynomial((x / 3.0).powi(2), &c);
    }
    let modulus = [
        0.797_884_57,
        -0.000_000_65,
        -0.005_529_40,
        -0.000_086_14,
        0.001_354_95,
        -0.000_712_60,
        0.000_139_63,
    ];
    let phase = [
        -0.785_398_21,
        -0.041_663_94,
        -0.000_036_84,
        0.002_613_50,
        -0.000_520_15,
        -0.000_309_56,
        0.000_140_29,
    ];
    let t = 3.0 / x;
    polynomial(t, &modulus) * (x + polynomial(t, &phase)).cos() / x.sqrt()
}

/// Complementary error function, to 1.5e-7 (Abramowitz and Stegun 7.1.26).
fn erfc(x: f64) -> f64 {
    let c = [
        0.254_829_592,
        -0.284_496_736,
        1.421_413_741,
        -1.453_152_027,
        1.061_405_429,
    ];
    let t = 1.0 / (1.0 + 0.327_591_1 * x.abs());
    let tail = t * polynomial(t, &c) * (-x * x).exp();
    if x >= 0.0 { tail } else { 2.0 - tail }
}

/// `sum_k c[k] t^k`.
fn polynomial(t: f64, c: &[f64]) -> f64 {
    c.iter().rev().fold(0.0, |sum, c| sum * t + c)
}

/// Whether the frequency `(fx, fy)` (cycles/nm) lies inside the pupil of radius `rp`.
pub fn pupil_contains(fx: f64, fy: f64, rp: f64) -> bool {
    fx * fx + fy * fy <= rp * rp
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `J0(x) = (1/pi) int_0^pi cos(x sin t) dt`; equal steps converge exponentially.
    fn j0_integral(x: f64) -> f64 {
        let n = 2 * (x as usize) + 64;
        let cos = |k: usize| (x * (PI * (k as f64 + 0.5) / n as f64).sin()).cos();
        (0..n).map(cos).sum::<f64>() / n as f64
    }

    #[test]
    fn the_bessel_and_error_functions_match_their_definitions() {
        for i in 0..4000 {
            let x = i as f64 * 0.0725;
            let (got, want) = (bessel_j0(x), j0_integral(x));
            assert!((got - want).abs() < 1e-7, "J0({x}): {got} vs {want}");
        }
        // erfc(x) = 1 - (2/sqrt(pi)) int_0^x exp(-t^2) dt
        let rule = gauss_legendre(40);
        for i in -30..=30 {
            let x = f64::from(i) / 10.0;
            let term = |&(u, w): &(f64, f64)| w * (-(x * (u + 1.0) / 2.0).powi(2)).exp();
            let want = 1.0 - x / PI.sqrt() * rule.iter().map(term).sum::<f64>();
            assert!((erfc(x) - want).abs() < 3e-7, "erfc({x})");
        }
    }

    /// The reach of the line end and of the L shape at the default dimensions.
    const REACHES: [Reach; 2] = [
        Reach {
            full_nm: 2994.0,
            none_nm: 3854.0,
        },
        Reach {
            full_nm: 1390.0,
            none_nm: 2996.0,
        },
    ];

    /// The same two integrals with three times the nodes and nothing tabulated. What is left
    /// is the interpolation of the table, linear in `|f|^2`: 2.9e-5 where the edge is
    /// steepest. The image error it causes is far below `ISOLATION_ABS` (4e-3).
    #[test]
    fn the_limited_pupil_matches_its_integrals_c05() {
        let over_radius = gauss_legendre(330);
        let over_reach = gauss_legendre(900);
        let mut worst = 0.0f64;
        for (na, defocus_nm) in [(1.35, 0.0), (1.35, 200.0), (0.60, -200.0)] {
            let o = OpticalConditions {
                na,
                defocus_nm,
                ..OpticalConditions::ICCAD13
            };
            let rp = o.pupil_radius();
            let pupil_at = |q: f64| {
                let phase = defocus_phase(q * q, defocus_nm, o.lambda_nm, o.immersion_n);
                Complex64::from_polar(1.0, phase)
            };
            for reach in REACHES {
                let table = LimitedPupil::new(&o, reach);
                let end = reach.none_nm * KERNEL_END;
                let kernel: Vec<(f64, Complex64)> = over_reach
                    .iter()
                    .map(|&(x, w)| {
                        let r = end * (x + 1.0) / 2.0;
                        let k: Complex64 = over_radius
                            .iter()
                            .map(|&(u, v)| {
                                let q = rp * (u + 1.0) / 2.0;
                                pupil_at(q) * (TAU * q * v * rp / 2.0 * bessel_j0(TAU * q * r))
                            })
                            .sum();
                        (r, k * reach.window(r) * (TAU * r * w * end / 2.0))
                    })
                    .collect();
                for i in 0..150 {
                    let f = table.radius() * (f64::from(i) + 0.31) / 150.0;
                    let want: Complex64 = kernel
                        .iter()
                        .map(|&(r, a)| a * bessel_j0(TAU * f * r))
                        .sum();
                    let got = table.at(f * f).expect("inside the table");
                    let got = Complex64::new(f64::from(got.re), f64::from(got.im));
                    worst = worst.max((got - want).norm());
                }
            }
        }
        println!("limited pupil, table against integral: {worst:e}");
        assert!(worst < 5e-5, "{worst:e}");
    }

    /// Deep inside the edge a kernel that stops changes nothing, and at the edge the pupil
    /// is half open, as the step it is a smoothed copy of.
    #[test]
    fn the_limited_pupil_is_the_pupil_away_from_its_edge_c05() {
        let o = OpticalConditions::ICCAD13;
        let rp2 = o.pupil_radius().powi(2);
        for reach in REACHES {
            let table = LimitedPupil::new(&o, reach);
            let at = |share: f64| table.at(rp2 * share * share).expect("inside the table");
            for i in 0..40 {
                assert!((at(f64::from(i) / 100.0) - 1.0).norm() < 1e-3);
            }
            assert!((at(1.0).re - 0.5).abs() < 0.02, "{}", at(1.0));
            assert!(at(1.25).norm() < 0.01, "{}", at(1.25));
            assert!(table.at(table.radius().powi(2) * 1.0001).is_none());
        }
    }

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
