//! Resist validation. see docs/CONVENTIONS.md C-14 (dose and threshold), C-16 (resist
//! model: diffusion and threshold)
//!
//! * `anchor_*`: where the threshold value comes from.
//! * `diffusion_*`: the Gaussian diffusion and the two fast readings of the image, on
//!   images made from formulas (no mask, no imaging).
//!
//! The default dense L/S 120/60 image is two-beam, `I = a + b·cos(2πx/120)`: only
//! the 0th and the ±1st orders reach it. A cut at the mean `a` leaves a line of half
//! the period, 60 nm. So the threshold has to be that mean (D-34).
//!
//! Every test records its measured value and tolerance through
//! `support::summary::record` before asserting.

mod support;

use litho_core::presets::RESIST_THRESHOLD;
use litho_core::{
    Axis, BandLimited, LithoError, ParamField, PresetId, Scenario, SimOutput, simulate,
};
use std::f64::consts::{PI, TAU};
use support::summary::{self, Entry};
use support::tolerances::{CONTOUR_RESIDUAL_ABS, DIFFUSION_ATTENUATION_REL, THRESHOLD_ANCHOR_ABS};

const REQ: &str = "RES-01";

/// The final-quality image of the anchor pattern at the default optics.
fn anchor_image() -> SimOutput {
    simulate(&Scenario::of(PresetId::DenseLs)).expect("the default dense L/S is valid")
}

/// Arithmetic mean of the display grid. The grid covers the periodic tile evenly, so
/// this is the 0th-order coefficient of the image.
fn mean_of(out: &SimOutput) -> f64 {
    out.aerial.iter().map(|&v| f64::from(v)).sum::<f64>() / out.aerial.len() as f64
}

#[test]
fn anchor_default_dense_ls_image_mean_equals_the_threshold() {
    let mean = mean_of(&anchor_image());
    let diff = (mean - RESIST_THRESHOLD).abs();
    summary::record(Entry::at_most(
        "resist_threshold_anchor_mean",
        REQ,
        "|image mean - RESIST_THRESHOLD|, clear field = 1",
        diff,
        THRESHOLD_ANCHOR_ABS,
        "D-34: 기본 광학의 밀집 L/S 120/60 영상 평균이 임계값이다. 도즈 1.0에서 이 패턴이 설계 치수로 찍히는 근거",
    ));
    assert!(
        diff <= THRESHOLD_ANCHOR_ABS,
        "image mean {mean:.6} against threshold {RESIST_THRESHOLD}: {diff:.2e}"
    );
}

#[test]
fn anchor_default_dense_ls_image_is_two_beam() {
    let out = anchor_image();
    let mean = mean_of(&out);
    let middle = (f64::from(out.stats.max) + f64::from(out.stats.min)) / 2.0;
    let diff = (middle - mean).abs();
    summary::record(Entry::at_most(
        "resist_threshold_anchor_two_beam",
        REQ,
        "|(max + min)/2 - image mean|, clear field = 1",
        diff,
        THRESHOLD_ANCHOR_ABS,
        "D-34: a + b·cos 꼴이면 최댓값과 최솟값의 가운데가 평균이고, 평균에서 자른 선은 주기의 절반이다",
    ));
    assert!(
        diff <= THRESHOLD_ANCHOR_ABS,
        "middle {middle:.6} against mean {mean:.6}: {diff:.2e}"
    );
}

/// `f(x, y)` at the pixel centres (C-04) of an `nx` x `ny` grid on an `lx` x `ly` tile.
fn sampled(nx: usize, ny: usize, lx: f64, ly: f64, f: impl Fn(f64, f64) -> f64) -> Vec<f32> {
    let mut v = Vec::with_capacity(nx * ny);
    for iy in 0..ny {
        let y = -ly / 2.0 + (iy as f64 + 0.5) * ly / ny as f64;
        for ix in 0..nx {
            let x = -lx / 2.0 + (ix as f64 + 0.5) * lx / nx as f64;
            v.push(f(x, y) as f32);
        }
    }
    v
}

/// An image with something in every coefficient, on a grid with even sides (so it has
/// Nyquist coefficients, which every reading has to drop) and a tile that is not square.
fn rough_image() -> (BandLimited, f64, f64) {
    let (nx, ny, lx, ly) = (54, 30, 1890.0, 1050.0);
    let mut state = 7u64;
    let image: Vec<f32> = (0..nx * ny)
        .map(|_| {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            (state >> 33) as f32 / (1u64 << 31) as f32
        })
        .collect();
    (BandLimited::new(&image, nx, ny), lx, ly)
}

#[test]
fn diffusion_of_zero_length_leaves_every_bit() {
    let (image, lx, ly) = rough_image();
    let same = image.gaussian_blurred(lx, ly, 0.0).expect("zero is valid");
    assert!(same == image, "the coefficients changed");
    for (a, b) in same.upsample(4).iter().zip(image.upsample(4)) {
        assert_eq!(a.to_bits(), b.to_bits());
    }
    // The comparison can fail: a non-zero length changes the object.
    assert!(image.gaussian_blurred(lx, ly, 1.0).expect("valid") != image);
}

#[test]
fn diffusion_attenuates_a_cosine_by_the_gaussian_factor_c16() {
    // A period along x, one along y and one oblique, on a tile that is not square, so a
    // factor that mixes the two lengths up is seen.
    let (nx, ny, lx, ly) = (64, 48, 1920.0, 1440.0);
    let (a, b) = (0.35, 0.2);
    let mut worst = 0.0f64;
    for (kx, ky) in [(16.0, 0.0), (0.0, 12.0), (8.0, 9.0), (-5.0, 7.0)] {
        let image = sampled(nx, ny, lx, ly, |x, y| {
            a + b * (TAU * (kx * x / lx + ky * y / ly)).cos()
        });
        let image = BandLimited::new(&image, nx, ny);
        let frequency2 = (kx / lx).powi(2) + (ky / ly).powi(2);
        // The crest at the origin and the trough half a period along the wave vector.
        let trough = 0.5 / frequency2;
        let (tx, ty) = (trough * kx / lx, trough * ky / ly);
        let read = |band: &BandLimited| {
            let crest = band.folded(lx, ly, Axis::X, 0.0).value(0.0);
            let low = band.folded(lx, ly, Axis::X, ty).value(tx);
            ((crest + low) / 2.0, (crest - low) / 2.0)
        };
        let (mean, amplitude) = read(&image);
        for sigma in [1.0, 5.0, 10.0, 20.0, 30.0] {
            let blurred = image.gaussian_blurred(lx, ly, sigma).expect("valid");
            let (mean_after, amplitude_after) = read(&blurred);
            let factor = (-2.0 * PI * PI * sigma * sigma * frequency2).exp();
            let error = (amplitude_after / amplitude / factor - 1.0).abs();
            let drift = (mean_after / mean - 1.0).abs();
            worst = worst.max(error).max(drift);
        }
    }
    summary::record(Entry::at_most(
        "resist_diffusion_attenuation_rel",
        REQ,
        "max relative error of the diffused amplitude and mean",
        worst,
        DIFFUSION_ATTENUATION_REL,
        "C-16: 확산은 대역 제한 영상에 가우시안을 합성곱한 것이라 주파수 f의 코사인은 exp(-2 pi^2 sigma^2 f^2)배가 되고 평균은 그대로다",
    ));
    assert!(worst <= DIFFUSION_ATTENUATION_REL, "{worst:.2e}");
}

#[test]
fn diffusion_folded_line_reads_what_a_point_reads_c13() {
    let (image, lx, ly) = rough_image();
    let at = [0.0, 7.3, -311.9, 402.25];
    for (along, position) in [Axis::X, Axis::Y]
        .into_iter()
        .flat_map(|axis| at.map(|position| (axis, position)))
    {
        let line = image.folded(lx, ly, along, position);
        for t in [0.0, -11.1, 250.5, -500.0, 517.75] {
            let (x, y) = match along {
                Axis::Y => (position, t),
                _ => (t, position),
            };
            let point = f64::from(image.sample(lx, ly, x, y));
            let value = line.value(t);
            assert!(
                (value - point).abs() <= CONTOUR_RESIDUAL_ABS,
                "{along:?} {position} {t}: {value} vs {point}"
            );
            let (same, slope) = line.value_and_slope(t);
            assert_eq!(same.to_bits(), value.to_bits());
            let h = 1e-3;
            let difference = (line.value(t + h) - line.value(t - h)) / (2.0 * h);
            assert!(
                (slope - difference).abs() <= CONTOUR_RESIDUAL_ABS * 1e-2,
                "{along:?} {position} {t}: slope {slope} vs {difference}"
            );
        }
    }
}

#[test]
fn diffusion_grid_values_read_what_points_read() {
    let (image, lx, ly) = rough_image();
    // Neither evenly spaced nor symmetric, and more columns than rows.
    let xs = [-600.0, -599.0, -3.5, 0.0, 11.25, 250.0, 600.0];
    let ys = [-512.5, -7.0, 0.0, 333.0];
    let values = image.grid_values(lx, ly, &xs, &ys);
    assert_eq!(values.len(), xs.len() * ys.len());
    for (j, &y) in ys.iter().enumerate() {
        for (i, &x) in xs.iter().enumerate() {
            let got = values[j * xs.len() + i];
            let point = f64::from(image.sample(lx, ly, x, y));
            assert!(
                (got - point).abs() <= CONTOUR_RESIDUAL_ABS,
                "({x}, {y}): {got} vs {point}"
            );
        }
    }
}

#[test]
fn diffusion_rejects_a_length_that_is_negative_or_not_finite() {
    let (image, lx, ly) = rough_image();
    for sigma in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert_eq!(
            image.gaussian_blurred(lx, ly, sigma).err(),
            Some(LithoError::NotFinite {
                field: ParamField::Diffusion
            }),
            "{sigma}"
        );
    }
    assert!(matches!(
        image.gaussian_blurred(lx, ly, -1.0),
        Err(LithoError::OutOfRange {
            field: ParamField::Diffusion,
            value,
            ..
        }) if value == -1.0
    ));
}
