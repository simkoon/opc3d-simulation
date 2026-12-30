//! Resist validation. see docs/CONVENTIONS.md C-14 (dose and threshold), C-16 (resist
//! model: diffusion and threshold), C-17 (printed contour)
//!
//! * `anchor_*`: where the threshold value comes from.
//! * `diffusion_*`: the Gaussian diffusion and the two fast readings of the image, on
//!   images made from formulas (no mask, no imaging).
//! * `contour_*`: the contour against closed forms (two-beam, three-beam, a
//!   two-dimensional lattice), against an f64 Fourier sum written here, and the
//!   orientation and inside rules.
//! * `property_*`: translation, symmetry, thin lines, the three states, the window
//!   edges, random two-beam images and refused requests.
//! * `read_*`: the contour read from the image that a `Simulator` holds.
//! * `cut_*`: the resist on a cut line and the diffused intensity along it and at a point.
//! * `limit_*`: the doses at which a window with no printed shape starts to have one.
//! * `target_*`: the outline of the drawn layout.
//! * `preset_*`: every preset from mask to contour, the orientation of the L shape, two
//!   beams through the whole chain and the validated window of the isolated patterns.
//!
//! The default dense L/S 120/60 image is two-beam, `I = a + b·cos(2πx/120)`: only
//! the 0th and the ±1st orders reach it. A cut at the mean `a` leaves a line of half
//! the period, 60 nm. So the threshold has to be that mean (D-34). The diffusion keeps
//! the mean, so the width holds for every diffusion length.
//!
//! Every test records its measured value and tolerance through
//! `support::summary::record` before asserting.

mod support;

use litho_core::presets::RESIST_THRESHOLD;
use litho_core::resist::contour::{extract, intervals};
use litho_core::resist::target::target_outlines;
use litho_core::resist::{
    CONTOUR_MAX_NODES_PER_AXIS, CONTOUR_STEP_NM, Contours, Polygon, ResistLine, ResistRead,
    ResistState, Window,
};
use litho_core::{
    Axis, BandLimited, CUT_POINTS, Complex64, CutOrientation, LithoError, OpticsInput, ParamField,
    PresetId, Quality, Scenario, SimOutput, Simulator, mask_of, optics_catalog, preset_catalog,
    simulate,
};
use proptest::prelude::*;
use std::f64::consts::{PI, TAU};
use std::time::Instant;
use support::reference_f64 as rf;
use support::summary::{self, Entry};
use support::tolerances::{
    ANCHOR_WIDTH_NM, CONTOUR_ANALYTIC_NM, CONTOUR_END_TO_END_NM, CONTOUR_RESIDUAL_ABS,
    DIFFUSION_ATTENUATION_REL, TARGET_VS_RASTER_REL, THRESHOLD_ANCHOR_ABS,
};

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

/// Side of the square tile of the contour images: 16 periods of 120 nm.
const TILE: f64 = 1920.0;

/// An image made from a formula on a `nx` x `ny` grid of the square tile.
struct Synthetic {
    samples: Vec<f32>,
    nx: usize,
    ny: usize,
}

impl Synthetic {
    fn new(nx: usize, ny: usize, f: impl Fn(f64, f64) -> f64) -> Self {
        Self {
            samples: sampled(nx, ny, TILE, TILE, f),
            nx,
            ny,
        }
    }

    /// The band-limited image diffused by `sigma`.
    fn band(&self, sigma: f64) -> BandLimited {
        BandLimited::new(&self.samples, self.nx, self.ny)
            .gaussian_blurred(TILE, TILE, sigma)
            .expect("a valid length")
    }

    fn contours(&self, sigma: f64, window: Window, level: f64) -> Contours {
        extract(
            &self.band(sigma),
            TILE,
            TILE,
            window,
            level,
            CONTOUR_STEP_NM,
        )
        .expect("a valid request")
    }
}

/// The diffused band-limited image of a [`Synthetic`] as an f64 Fourier sum of its own: the
/// samples are transformed at the positions they were taken (C-04), the Nyquist index of an
/// even side is left out (C-10) and every term is diffused (C-16). Nothing of the engine is
/// used.
struct Oracle {
    /// `(wx, wy, coefficient)` with the angular frequencies in rad/nm.
    terms: Vec<(f64, f64, Complex64)>,
}

impl Oracle {
    fn new(image: &Synthetic, sigma: f64) -> Self {
        let (nx, ny) = (image.nx, image.ny);
        let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
        let position = |i: usize, n: usize| -TILE / 2.0 + (i as f64 + 0.5) * TILE / n as f64;
        let mut terms = Vec::new();
        for kx in -hx..=hx {
            let wx = TAU * kx as f64 / TILE;
            let columns: Vec<Complex64> = image
                .samples
                .chunks_exact(nx)
                .map(|row| {
                    row.iter()
                        .enumerate()
                        .map(|(ix, &v)| Complex64::from_polar(f64::from(v), -wx * position(ix, nx)))
                        .sum()
                })
                .collect();
            for ky in -hy..=hy {
                let wy = TAU * ky as f64 / TILE;
                let sum: Complex64 = columns
                    .iter()
                    .enumerate()
                    .map(|(iy, c)| c * Complex64::from_polar(1.0, -wy * position(iy, ny)))
                    .sum();
                let factor = (-0.5 * sigma * sigma * (wx * wx + wy * wy)).exp();
                let a = sum * (factor / (nx * ny) as f64);
                // 4096 terms of at most 1e-11 change nothing at 1e-5.
                if a.norm() > 1e-11 {
                    terms.push((wx, wy, a));
                }
            }
        }
        Self { terms }
    }

    fn at(&self, [x, y]: [f64; 2]) -> f64 {
        self.terms
            .iter()
            .map(|&(wx, wy, a)| (a * Complex64::from_polar(1.0, wx * x + wy * y)).re)
            .sum()
    }

    /// Largest `|I - level|` over every point of every line.
    fn residual(&self, contours: &Contours, level: f64) -> f64 {
        contours
            .lines
            .iter()
            .flatten()
            .map(|&p| (self.at(p) - level).abs())
            .fold(0.0, f64::max)
    }
}

fn square_window(half: f64) -> Window {
    Window::new(-half, half, -half, half).expect("a valid window")
}

/// Signed area, positive for a counter-clockwise ring with y up.
fn area(ring: &[[f64; 2]]) -> f64 {
    let mut sum = 0.0;
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        sum += a[0] * b[1] - b[0] * a[1];
    }
    sum / 2.0
}

/// Even-odd rule.
fn contains(ring: &[[f64; 2]], p: [f64; 2]) -> bool {
    let mut inside = false;
    for (i, a) in ring.iter().enumerate() {
        let b = ring[(i + 1) % ring.len()];
        if (a[1] > p[1]) != (b[1] > p[1])
            && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0])
        {
            inside = !inside;
        }
    }
    inside
}

/// Outer rings are counter-clockwise, holes clockwise and inside their outer ring.
fn assert_orientation(polygons: &[Polygon]) {
    for polygon in polygons {
        assert!(area(&polygon.outer) > 0.0, "an outer ring runs clockwise");
        for hole in &polygon.holes {
            assert!(area(hole) < 0.0, "a hole runs counter-clockwise");
            assert!(
                contains(&polygon.outer, hole[0]),
                "a hole is outside its ring"
            );
        }
    }
}

/// Every x in the window at which `cos(2 pi x / period) = c`, for each `c` in `[-1, 1]`.
fn crossings(cosines: &[f64], period: f64, window: Window) -> Vec<f64> {
    let mut xs: Vec<f64> = Vec::new();
    for &c in cosines {
        let base = period / TAU * c.acos();
        for n in -40..=40 {
            for x in [base, -base] {
                let x = x + f64::from(n) * period;
                if x > window.x0 && x < window.x1 {
                    xs.push(x);
                }
            }
        }
    }
    xs.sort_by(f64::total_cmp);
    xs.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
    xs
}

/// The contour of an image that depends on x only: one straight line per expected x, from
/// one window edge to the other, with the resist on its left. Returns the largest distance.
fn straight_edge_error(c: &Contours, expected: &[f64], is_resist: impl Fn(f64) -> bool) -> f64 {
    assert!(!expected.is_empty(), "the case has no edge");
    assert_eq!(c.state, ResistState::Patterned);
    assert_eq!(c.lines.len(), expected.len(), "number of edges");
    let mut used = vec![false; expected.len()];
    let mut worst = 0.0f64;
    for line in &c.lines {
        let (first, last) = (line[0], line[line.len() - 1]);
        let distance = |i: usize| (first[0] - expected[i]).abs();
        let at = (0..expected.len())
            .min_by(|&i, &j| distance(i).total_cmp(&distance(j)))
            .expect("an expected edge");
        assert!(!used[at], "two lines at x = {}", expected[at]);
        used[at] = true;
        for p in line {
            worst = worst.max((p[0] - expected[at]).abs());
        }
        let up = last[1] > first[1];
        let ends = if up {
            (c.window.y0, c.window.y1)
        } else {
            (c.window.y1, c.window.y0)
        };
        assert_eq!((first[1], last[1]), ends, "a line stops inside the window");
        // Walking up, left is towards smaller x.
        let left = if up { -0.5 } else { 0.5 };
        assert!(is_resist(expected[at] + left), "resist on the wrong side");
        assert!(!is_resist(expected[at] - left), "resist on both sides");
    }
    worst
}

/// Two-beam cases `(a, b, period, sigma, dose)`.
const TWO_BEAM: [(f64, f64, f64, f64, f64); 7] = [
    (0.3131, 0.25, 120.0, 0.0, 1.0),
    (0.35, 0.25, 120.0, 0.0, 0.8),
    (0.35, 0.25, 120.0, 5.0, 1.0),
    (0.35, 0.25, 120.0, 10.0, 1.25),
    (0.35, 0.25, 120.0, 20.0, 1.25),
    (0.30, 0.2, 240.0, 30.0, 1.0),
    (0.45, 0.3, 160.0, 7.5, 0.75),
];

/// Three-beam cases `(a0, a1, period, sigma, level)` of `I = |a0 + 2 a1 cos u|^2`. The third
/// has four edges per period, two slivers of 8.8 nm resist around the dark fringe.
const THREE_BEAM: [(f64, f64, f64, f64, f64); 5] = [
    (0.5, 0.3, 120.0, 0.0, RESIST_THRESHOLD),
    (0.5, 0.3, 120.0, 10.0, RESIST_THRESHOLD),
    (0.5, 0.3, 120.0, 0.0, 0.005),
    (0.5, 0.3, 240.0, 15.0, 0.25),
    (0.4, 0.25, 160.0, 5.0, 0.45),
];

/// Lattice cases `(sigma, level, polygons, holes)` of `I = 0.35 + 0.15 (cos ux + cos uy)`,
/// period 120 nm, in the +-600 nm window. Below 0.35 the resist is one island per dark spot,
/// above it is one piece with a hole per bright spot.
const LATTICE: [(f64, f64, usize, usize); 5] = [
    (0.0, 0.25, 100, 0),
    (8.0, RESIST_THRESHOLD, 100, 0),
    (0.0, 0.348, 100, 0),
    (0.0, 0.4, 1, 81),
    (8.0, 0.352, 1, 81),
];
const LATTICE_A: f64 = 0.35;
const LATTICE_B: f64 = 0.15;

fn two_beam(a: f64, b: f64, period: f64) -> Synthetic {
    Synthetic::new(64, 4, |x, _| a + b * (TAU * x / period).cos())
}

/// The second harmonic of a 120 nm period is index 32 of the tile, the Nyquist index of 64
/// samples (C-10), so this one takes 128.
fn three_beam(a0: f64, a1: f64, period: f64) -> Synthetic {
    Synthetic::new(128, 4, |x, _| {
        (a0 + 2.0 * a1 * (TAU * x / period).cos()).powi(2)
    })
}

fn lattice() -> Synthetic {
    Synthetic::new(64, 64, |x, y| {
        LATTICE_A + LATTICE_B * ((TAU * x / 120.0).cos() + (TAU * y / 120.0).cos())
    })
}

/// `exp(-2 pi^2 sigma^2 k^2 / period^2)`.
fn gain(sigma: f64, period: f64, k: f64) -> f64 {
    (-2.0 * (PI * sigma * k / period).powi(2)).exp()
}

/// Largest error of the two-beam edges against `x = +-(period / 2 pi) acos((t - a) / (b g1))`.
fn two_beam_error((a, b, period, sigma, dose): (f64, f64, f64, f64, f64)) -> f64 {
    let level = RESIST_THRESHOLD / dose;
    let amplitude = b * gain(sigma, period, 1.0);
    let window = square_window(600.0);
    let got = two_beam(a, b, period).contours(sigma, window, level);
    let expected = crossings(&[(level - a) / amplitude], period, window);
    straight_edge_error(&got, &expected, |x| {
        a + amplitude * (TAU * x / period).cos() <= level
    })
}

#[test]
fn contour_two_beam_matches_the_closed_form_c17() {
    let worst = TWO_BEAM.map(two_beam_error).into_iter().fold(0.0, f64::max);
    summary::record(Entry::at_most(
        "resist_contour_two_beam_nm",
        REQ,
        "max |contour x - closed form| over two-beam images with diffusion and dose, nm",
        worst,
        CONTOUR_ANALYTIC_NM,
        "C-17: I = a + b cos 의 인쇄 에지는 acos((t - a) / (b g1))의 자리다. t = 임계값 / 도즈, g1은 확산의 감쇠",
    ));
    assert!(worst <= CONTOUR_ANALYTIC_NM, "{worst:.2e} nm");
}

/// Largest error of the three-beam edges against the roots of the quadratic in `cos u`.
fn three_beam_error((a0, a1, period, sigma, level): (f64, f64, f64, f64, f64)) -> f64 {
    let mean = a0 * a0 + 2.0 * a1 * a1;
    let first = 4.0 * a0 * a1 * gain(sigma, period, 1.0);
    let second = 2.0 * a1 * a1 * gain(sigma, period, 2.0);
    // 2 A2 c^2 + A1 c + (A0 - A2 - t) = 0 with c = cos u.
    let (p, q, r) = (2.0 * second, first, mean - second - level);
    let root = (q * q - 4.0 * p * r).sqrt();
    let cosines: Vec<f64> = [(-q + root) / (2.0 * p), (-q - root) / (2.0 * p)]
        .into_iter()
        .filter(|c| c.abs() <= 1.0)
        .collect();
    let window = square_window(600.0);
    let got = three_beam(a0, a1, period).contours(sigma, window, level);
    let expected = crossings(&cosines, period, window);
    straight_edge_error(&got, &expected, |x| {
        let c = (TAU * x / period).cos();
        mean + first * c + second * (2.0 * c * c - 1.0) <= level
    })
}

#[test]
fn contour_three_beam_matches_the_closed_form_c17() {
    let worst = THREE_BEAM
        .map(three_beam_error)
        .into_iter()
        .fold(0.0, f64::max);
    summary::record(Entry::at_most(
        "resist_contour_three_beam_nm",
        REQ,
        "max |contour x - closed form| over three-beam images with diffusion, nm",
        worst,
        CONTOUR_ANALYTIC_NM,
        "C-17: I = |a0 + 2 a1 cos u|^2 의 인쇄 에지는 cos u의 2차 방정식의 근이다. 확산은 1차와 2차 고조파를 따로 줄인다",
    ));
    assert!(worst <= CONTOUR_ANALYTIC_NM, "{worst:.2e} nm");
}

/// Largest `|I - level| / |grad I|` over the lattice contour, in nm.
fn lattice_error((sigma, level, polygons, holes): (f64, f64, usize, usize)) -> f64 {
    let got = lattice().contours(sigma, square_window(600.0), level);
    assert_eq!(got.state, ResistState::Patterned);
    assert_eq!(got.polygons.len(), polygons, "polygons at {sigma} {level}");
    let found: usize = got.polygons.iter().map(|p| p.holes.len()).sum();
    assert_eq!(found, holes, "holes at {sigma} {level}");
    assert_orientation(&got.polygons);
    let u = TAU / 120.0;
    let amplitude = LATTICE_B * gain(sigma, 120.0, 1.0);
    got.lines
        .iter()
        .flatten()
        .map(|&[x, y]| {
            let value = LATTICE_A + amplitude * ((u * x).cos() + (u * y).cos());
            let slope = amplitude * u * (u * x).sin().hypot((u * y).sin());
            (value - level).abs() / slope
        })
        .fold(0.0, f64::max)
}

#[test]
fn contour_lattice_points_are_on_the_closed_form_c17() {
    let worst = LATTICE.map(lattice_error).into_iter().fold(0.0, f64::max);
    summary::record(Entry::at_most(
        "resist_contour_2d_nm",
        REQ,
        "max |I - level| / |grad I| over two-dimensional lattice contours, nm",
        worst,
        CONTOUR_ANALYTIC_NM,
        "C-17: I = a + b (cos ux + cos uy) 의 컨투어 점에서 닫힌 식의 세기 차를 기울기로 나눈 거리",
    ));
    assert!(worst <= CONTOUR_ANALYTIC_NM, "{worst:.2e} nm");
}

/// `I = 0.35 + 0.15 cos ux cos uy` has its saddle points in the middle of grid cells. Just
/// above 0.35 the dark squares are joined through the saddles, just below they are apart.
#[test]
fn contour_saddle_cells_follow_the_value_at_their_centre() {
    let image = Synthetic::new(64, 64, |x, y| {
        0.35 + 0.15 * (TAU * x / 120.0).cos() * (TAU * y / 120.0).cos()
    });
    for (level, polygons, holes) in [(0.3505, 1, 181), (0.3495, 220, 0)] {
        let got = image.contours(0.0, square_window(600.0), level);
        assert_eq!(got.polygons.len(), polygons, "polygons at {level}");
        let found: usize = got.polygons.iter().map(|p| p.holes.len()).sum();
        assert_eq!(found, holes, "holes at {level}");
        assert_orientation(&got.polygons);
        let worst = Oracle::new(&image, 0.0).residual(&got, level);
        assert!(worst <= CONTOUR_RESIDUAL_ABS, "{worst:.2e}");
    }
}

/// Largest `|I - level|` of the contour points of every case above, by the f64 sum.
fn worst_residual() -> f64 {
    let window = square_window(600.0);
    let check = |image: Synthetic, sigma: f64, level: f64| {
        let got = image.contours(sigma, window, level);
        assert!(!got.lines.is_empty());
        Oracle::new(&image, sigma).residual(&got, level)
    };
    let two = TWO_BEAM.map(|(a, b, period, sigma, dose)| {
        check(two_beam(a, b, period), sigma, RESIST_THRESHOLD / dose)
    });
    let three = THREE_BEAM
        .map(|(a0, a1, period, sigma, level)| check(three_beam(a0, a1, period), sigma, level));
    let plane = LATTICE.map(|(sigma, level, ..)| check(lattice(), sigma, level));
    two.into_iter()
        .chain(three)
        .chain(plane)
        .fold(0.0, f64::max)
}

#[test]
fn contour_points_are_at_the_level_by_an_independent_sum_c17() {
    let worst = worst_residual();
    summary::record(Entry::at_most(
        "resist_contour_residual",
        REQ,
        "max |I - level| over contour points by an independent f64 sum, clear field = 1",
        worst,
        CONTOUR_RESIDUAL_ABS,
        "C-17: 컨투어의 모든 점은 확산한 대역 제한 영상에서 임계선 위에 있다. 시험 파일의 f64 푸리에 합으로 다시 읽는다",
    ));
    assert!(worst <= CONTOUR_RESIDUAL_ABS, "{worst:.2e}");
}

#[test]
fn contour_value_equal_to_the_level_is_resist_c16() {
    // A constant image on a power-of-two grid is exact in every step.
    let flat = Synthetic::new(8, 8, |_, _| 0.5);
    let window = square_window(100.0);
    let at = flat.contours(0.0, window, 0.5);
    assert_eq!(at.state, ResistState::AllResist);
    assert_eq!(at.value_range, (0.5, 0.5));
    let below = flat.contours(0.0, window, 0.5 - 1e-9);
    assert_eq!(below.state, ResistState::AllRemoved);
}

#[test]
fn contour_grid_is_at_most_the_step_and_the_display_pixel_c17() {
    let image = two_beam(0.35, 0.25, 120.0).band(0.0);
    let window = Window::new(-100.0, 103.0, -50.0, 50.0).expect("a valid window");
    assert_eq!(CONTOUR_STEP_NM, 4.0);
    for (max_step, want) in [(100.0, 4.0), (4.0, 4.0), (1.0, 1.0)] {
        let got = extract(&image, TILE, TILE, window, 0.3131, max_step).expect("valid");
        assert!(
            got.step_nm <= want + 1e-12 && got.step_nm > 0.9 * want,
            "step {} for {max_step}",
            got.step_nm
        );
        assert_eq!(got.window, window);
    }
}

/// An image with a period of 120 nm in each axis and nothing symmetric about it.
fn crooked(x: f64, y: f64) -> f64 {
    let u = TAU / 120.0;
    0.4 + 0.12 * (u * x).cos() + 0.08 * (u * y + 0.7).cos() + 0.05 * (u * (x + y) - 1.1).cos()
}

/// `|I - level| / |grad I|` of [`crooked`] shifted by `shift`.
fn distance_to_crooked([x, y]: [f64; 2], shift: [f64; 2], level: f64) -> f64 {
    let (x, y) = (x - shift[0], y - shift[1]);
    let u = TAU / 120.0;
    let gx = -u * (0.12 * (u * x).sin() + 0.05 * (u * (x + y) - 1.1).sin());
    let gy = -u * (0.08 * (u * y + 0.7).sin() + 0.05 * (u * (x + y) - 1.1).sin());
    (crooked(x, y) - level).abs() / gx.hypot(gy)
}

#[test]
fn property_translation_moves_the_contour_with_the_image() {
    let level = RESIST_THRESHOLD;
    // Not a multiple of the grid step, of the sample pitch or of the period.
    let shift = [13.7, -8.3];
    let still = Synthetic::new(64, 64, crooked);
    let moved = Synthetic::new(64, 64, |x, y| crooked(x - shift[0], y - shift[1]));
    let window = square_window(300.0);
    let along = Window::new(
        window.x0 + shift[0],
        window.x1 + shift[0],
        window.y0 + shift[1],
        window.y1 + shift[1],
    )
    .expect("a valid window");

    // The window moves with the image: the same contour, point for point.
    let a = still.contours(0.0, window, level);
    let b = moved.contours(0.0, along, level);
    assert!(!a.lines.is_empty());
    assert_eq!(a.lines.len(), b.lines.len());
    for (p, q) in a.lines.iter().zip(&b.lines) {
        assert_eq!(p.len(), q.len());
        for (p, q) in p.iter().zip(q) {
            let off = (q[0] - p[0] - shift[0]).hypot(q[1] - p[1] - shift[1]);
            assert!(off <= CONTOUR_ANALYTIC_NM, "{p:?} -> {q:?}");
        }
    }

    // The window stays: the grid falls elsewhere on the shape, the contour does not.
    for point in moved.contours(0.0, window, level).lines.iter().flatten() {
        let off = distance_to_crooked(*point, shift, level);
        assert!(off <= CONTOUR_ANALYTIC_NM, "{point:?}: {off}");
    }
}

#[test]
fn property_symmetric_image_gives_a_symmetric_contour() {
    let u = TAU / 120.0;
    let image = Synthetic::new(64, 64, |x, y| {
        0.4 + 0.12 * (u * x).cos()
            + 0.08 * (2.0 * u * y).cos()
            + 0.05 * (u * x).cos() * (u * y).cos()
    });
    let got = image.contours(0.0, square_window(300.0), RESIST_THRESHOLD);
    let points: Vec<[f64; 2]> = got.lines.iter().flatten().copied().collect();
    assert!(!points.is_empty());
    for &[x, y] in &points {
        for mirror in [[-x, y], [x, -y]] {
            let nearest = points
                .iter()
                .map(|q| (q[0] - mirror[0]).hypot(q[1] - mirror[1]))
                .fold(f64::INFINITY, f64::min);
            assert!(
                nearest <= CONTOUR_ANALYTIC_NM,
                "({x}, {y}) has no mirror at {mirror:?}: {nearest}"
            );
        }
    }
}

/// One dark line, `1 - cos^400`, of the width of two grid steps at the level that cuts it
/// there. It must be found wherever it falls between the grid nodes.
#[test]
fn property_thin_line_of_two_grid_steps_is_kept_c17() {
    // Literal, not the constant: a coarser grid has to fail here.
    let half = 4.0;
    let dip = |d: f64| (PI * d / TILE).cos().powi(400);
    let level = 1.0 - dip(half);
    for centre in [0.0, 0.7, 1.3, 2.0, 3.99] {
        let image = Synthetic::new(512, 4, |x, _| 1.0 - dip(x - centre));
        let window = square_window(600.0);
        let got = image.contours(0.0, window, level);
        assert_eq!(got.state, ResistState::Patterned, "at {centre}");
        assert_eq!(got.polygons.len(), 1, "at {centre}");
        let edges = [centre - half, centre + half];
        let worst = straight_edge_error(&got, &edges, |x| 1.0 - dip(x - centre) <= level);
        assert!(worst <= CONTOUR_ANALYTIC_NM, "at {centre}: {worst}");
    }
}

#[test]
fn property_states_of_a_uniform_window_c17() {
    let window = Window::new(-550.0, 610.0, -100.0, 90.0).expect("a valid window");
    let size = (window.x1 - window.x0) * (window.y1 - window.y0);
    for image in [two_beam(0.35, 0.25, 120.0), lattice()] {
        let all = image.contours(0.0, window, 0.7);
        assert_eq!(all.state, ResistState::AllResist);
        assert!(all.lines.is_empty());
        assert_eq!(all.polygons.len(), 1);
        assert!(all.polygons[0].holes.is_empty());
        assert!((area(&all.polygons[0].outer) - size).abs() < 1e-6 * size);
        assert!(all.value_range.1 <= 0.7);

        let none = image.contours(0.0, window, 0.01);
        assert_eq!(none.state, ResistState::AllRemoved);
        assert!(none.lines.is_empty() && none.polygons.is_empty());
        assert!(none.value_range.0 > 0.01);
    }
}

#[test]
fn property_lines_never_run_along_the_window_edge_c17() {
    let checkerboard = Synthetic::new(64, 64, |x, y| {
        0.35 + 0.15 * (TAU * x / 120.0).cos() * (TAU * y / 120.0).cos()
    });
    let crooked = Synthetic::new(64, 64, crooked);
    // Sides that cut through resist, one of them through a row of saddles.
    let window = Window::new(-550.0, 610.0, -90.0, 90.0).expect("a valid window");
    let sides = [
        (0, window.x0),
        (0, window.x1),
        (1, window.y0),
        (1, window.y1),
    ];
    let along = |a: [f64; 2], b: [f64; 2]| {
        sides
            .iter()
            .any(|&(axis, side)| a[axis] == side && b[axis] == side)
    };
    for (image, level) in [
        (two_beam(0.35, 0.25, 120.0), 0.3131),
        (three_beam(0.5, 0.3, 120.0), 0.3131),
        (lattice(), 0.4),
        (checkerboard, 0.3505),
        (crooked, 0.45),
    ] {
        let got = image.contours(0.0, window, level);
        assert!(!got.lines.is_empty());
        for line in &got.lines {
            for pair in line.windows(2) {
                assert!(!along(pair[0], pair[1]), "{pair:?} runs along the edge");
            }
        }
        // The check is about something: the closed polygons do use the window edge.
        assert!(got.polygons.iter().any(|p| {
            (0..p.outer.len()).any(|i| along(p.outer[i], p.outer[(i + 1) % p.outer.len()]))
        }));
    }
}

#[test]
fn property_rings_repeat_no_point_and_keep_the_area_c17() {
    let window = Window::new(-550.0, 610.0, -100.0, 90.0).expect("a valid window");
    let distinct = |contours: &Contours| {
        for polygon in &contours.polygons {
            for ring in std::iter::once(&polygon.outer).chain(&polygon.holes) {
                for (i, a) in ring.iter().enumerate() {
                    let b = ring[(i + 1) % ring.len()];
                    assert!(
                        (a[0] - b[0]).hypot(a[1] - b[1]) > 1e-9,
                        "{a:?} is there twice"
                    );
                }
            }
        }
    };
    // All nodes exactly at the level: the zero-width cells meet the corners twice.
    let flat = Synthetic::new(8, 8, |_, _| 0.5).contours(0.0, window, 0.5);
    distinct(&flat);

    for (a, b, level) in [(0.35, 0.25, 0.3131), (0.35, 0.25, 0.45), (0.3, 0.2, 0.3131)] {
        let period = 120.0;
        let got = two_beam(a, b, period).contours(0.0, window, level);
        distinct(&got);
        // Resist is where cos ux <= c, that is [x*, period - x*] in every period.
        let start = period / TAU * ((level - a) / b).acos();
        let width: f64 = (-10..=10)
            .map(|n| {
                let from = f64::from(n) * period + start;
                let to = f64::from(n + 1) * period - start;
                (to.min(window.x1) - from.max(window.x0)).max(0.0)
            })
            .sum();
        let expected = width * (window.y1 - window.y0);
        let measured: f64 = got.polygons.iter().map(|p| area(&p.outer)).sum();
        let length: f64 = got
            .lines
            .iter()
            .flat_map(|line| line.windows(2))
            .map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]))
            .sum();
        assert!(
            (measured - expected).abs() <= CONTOUR_ANALYTIC_NM * length,
            "area {measured} against {expected}"
        );
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    /// Any two-beam image against the closed form. `b` is at least 0.1, so that the slope at
    /// the narrowest feature of one grid step is above 1.6e-4 per nm and the 1e-7 rounding
    /// of f32 samples stays below the position tolerance.
    #[test]
    fn property_any_two_beam_matches_the_closed_form(
        a in 0.25f64..0.5,
        b in 0.1f64..0.25,
        sigma in 0.0f64..30.0,
        dose in 0.5f64..1.5,
    ) {
        let period = 120.0;
        let level = RESIST_THRESHOLD / dose;
        let amplitude = b * gain(sigma, period, 1.0);
        let window = Window::new(-180.0, 180.0, -20.0, 20.0).expect("a valid window");
        let got = two_beam(a, b, period).contours(sigma, window, level);
        let value = |x: f64| a + amplitude * (TAU * x / period).cos();
        let c = (level - a) / amplitude;
        // Widths of the resist and of the opening in one period.
        let opening = period * c.clamp(-1.0, 1.0).acos() / PI;
        if (level - a).abs() >= amplitude + CONTOUR_RESIDUAL_ABS {
            let state = if c > 0.0 {
                ResistState::AllResist
            } else {
                ResistState::AllRemoved
            };
            prop_assert_eq!(got.state, state);
        } else if opening >= CONTOUR_STEP_NM && period - opening >= CONTOUR_STEP_NM {
            let expected = crossings(&[c], period, window);
            let worst = straight_edge_error(&got, &expected, |x| value(x) <= level);
            prop_assert!(worst <= CONTOUR_ANALYTIC_NM, "{worst:.2e} nm");
        } else {
            // Thinner than a grid step: it may be missed, but no point is off the level.
            for point in got.lines.iter().flatten() {
                prop_assert!((value(point[0]) - level).abs() <= CONTOUR_RESIDUAL_ABS);
            }
        }
    }
}

#[test]
fn property_invalid_requests_are_errors_and_do_not_panic() {
    let image = two_beam(0.35, 0.25, 120.0).band(0.0);
    let (nan, inf) = (f64::NAN, f64::INFINITY);
    for [x0, x1, y0, y1] in [
        [1.0, -1.0, 0.0, 1.0],
        [0.0, 1.0, 1.0, -1.0],
        [0.0, 0.0, 0.0, 1.0],
        [0.0, 1.0, 2.0, 2.0],
        [nan, 1.0, 0.0, 1.0],
        [0.0, inf, 0.0, 1.0],
        [0.0, 1.0, -inf, 1.0],
        [-f64::MAX, f64::MAX, 0.0, 1.0],
    ] {
        assert!(matches!(
            Window::new(x0, x1, y0, y1),
            Err(LithoError::InvalidWindow { .. })
        ));
        // The fields are public: a window that skipped the constructor is refused too.
        assert!(matches!(
            extract(&image, TILE, TILE, Window { x0, x1, y0, y1 }, 0.3, 4.0),
            Err(LithoError::InvalidWindow { .. })
        ));
    }
    let window = square_window(10.0);
    let run = |level, step| extract(&image, TILE, TILE, window, level, step);
    for step in [0.0, -1.0, nan, inf, -inf] {
        assert!(matches!(
            run(0.3, step),
            Err(LithoError::InvalidContourStep { .. })
        ));
    }
    for level in [nan, inf, -inf] {
        assert!(matches!(
            run(level, 4.0),
            Err(LithoError::NotFinite {
                field: ParamField::Dose
            })
        ));
    }
    for tile in [0.0, -1.0, nan, inf] {
        assert!(extract(&image, tile, TILE, window, 0.3, 4.0).is_err());
        assert!(extract(&image, TILE, tile, window, 0.3, 4.0).is_err());
    }

    // 4096 cells of 4 nm are the last window that fits, on either axis.
    let limit = CONTOUR_MAX_NODES_PER_AXIS;
    let longest = 4.0 * (limit - 1) as f64;
    for (width, height) in [(longest, 8.0), (8.0, longest)] {
        let fits = Window::new(0.0, width, 0.0, height).expect("a valid window");
        assert!(extract(&image, TILE, TILE, fits, 0.3, 4.0).is_ok());
    }
    for (width, height) in [(longest + 4.0, 8.0), (8.0, longest + 4.0)] {
        let over = Window::new(0.0, width, 0.0, height).expect("a valid window");
        assert_eq!(
            extract(&image, TILE, TILE, over, 0.3, 4.0).err(),
            Some(LithoError::GridTooLarge {
                n: limit + 1,
                max_n: limit
            })
        );
    }
    // A count that fits in no integer.
    assert!(matches!(
        run(0.3, 1e-300),
        Err(LithoError::GridTooLarge { .. })
    ));
}

/// The stretches of the line `y` that resist covers, by the even-odd rule over every ring.
fn resist_intervals(polygons: &[Polygon], y: f64) -> Vec<[f64; 2]> {
    let mut xs = Vec::new();
    for ring in polygons
        .iter()
        .flat_map(|p| std::iter::once(&p.outer).chain(&p.holes))
    {
        for (i, a) in ring.iter().enumerate() {
            let b = ring[(i + 1) % ring.len()];
            if (a[1] > y) != (b[1] > y) {
                xs.push(a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
            }
        }
    }
    xs.sort_by(f64::total_cmp);
    assert!(xs.len() % 2 == 0, "an open ring: {xs:?}");
    xs.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
}

fn diffused(preset: PresetId, diffusion_nm: f64) -> Scenario {
    Scenario {
        diffusion_nm: Some(diffusion_nm),
        ..Scenario::of(preset)
    }
}

#[test]
fn anchor_default_dense_ls_prints_60nm_for_every_diffusion() {
    let window = square_window(600.0);
    let mut simulator = Simulator::new();
    let mut worst = 0.0f64;
    let mut measured = Vec::new();
    for sigma in [0.0, 5.0, 10.0, 20.0] {
        let out = simulator
            .compute(&diffused(PresetId::DenseLs, sigma), Quality::Final)
            .expect("valid");
        assert_eq!(out.meta.optics.dose, 1.0);
        let read = simulator
            .resist(window, CONTOUR_STEP_NM)
            .expect("a valid request")
            .expect("an image is held");
        assert_eq!(read.level, RESIST_THRESHOLD);
        assert_eq!(read.diffusion_nm, sigma);

        // Lines sit on the multiples of the pitch. The two at +-600 are cut by the window.
        let lines = resist_intervals(&read.contours.polygons, 0.0);
        assert_eq!(lines.len(), 11, "{sigma}: {lines:?}");
        let whole: Vec<[f64; 2]> = lines
            .into_iter()
            .filter(|&[from, to]| from > window.x0 && to < window.x1)
            .collect();
        assert_eq!(whole.len(), 9, "{sigma}: {whole:?}");
        let (mut narrow, mut wide) = (f64::INFINITY, f64::NEG_INFINITY);
        for (k, [from, to]) in (-4i32..=4).zip(whole) {
            let middle = (from + to) / 2.0;
            assert!(
                (middle - 120.0 * f64::from(k)).abs() <= ANCHOR_WIDTH_NM,
                "{sigma}: line {k} is centred at {middle}"
            );
            let width = to - from;
            (narrow, wide) = (narrow.min(width), wide.max(width));
            worst = worst.max((width - 60.0).abs());
        }
        println!("diffusion {sigma} nm: printed widths {narrow:.6} to {wide:.6} nm");
        measured.push((sigma, narrow, wide));
    }
    summary::record(Entry::at_most(
        "resist_anchor_dense_ls_width_nm",
        REQ,
        "max |printed width - 60 nm| of dense L/S 120/60 over diffusion 0, 5, 10, 20 nm, nm",
        worst,
        ANCHOR_WIDTH_NM,
        "D-34: 기본 광학, 도즈 1.0에서 결상부터 컨투어까지 거친 선폭. 임계값이 영상의 평균이라 선폭은 주기의 절반이고 확산은 평균을 바꾸지 않는다",
    ));
    assert!(worst <= ANCHOR_WIDTH_NM, "{measured:?}");
}

#[test]
fn read_gives_nothing_without_an_accepted_image() {
    let window = square_window(240.0);
    let mut simulator = Simulator::new();
    assert_eq!(simulator.resist(window, CONTOUR_STEP_NM), Ok(None));
    simulator
        .compute(&Scenario::of(PresetId::DenseLs), Quality::Final)
        .expect("valid");
    assert!(matches!(
        simulator.resist(window, CONTOUR_STEP_NM),
        Ok(Some(_))
    ));
    assert!(
        simulator
            .compute(&diffused(PresetId::DenseLs, -1.0), Quality::Final)
            .is_err()
    );
    assert_eq!(simulator.resist(window, CONTOUR_STEP_NM), Ok(None));
}

#[test]
fn read_refuses_a_bad_window_and_a_bad_step() {
    let (nan, inf) = (f64::NAN, f64::INFINITY);
    for preset in [PresetId::DenseLs, PresetId::IsoLine] {
        let mut simulator = Simulator::new();
        simulator
            .compute(&Scenario::of(preset), Quality::Final)
            .expect("valid");
        for [x0, x1, y0, y1] in [
            [1.0, -1.0, 0.0, 1.0],
            [0.0, 1.0, 1.0, -1.0],
            [0.0, 0.0, 0.0, 1.0],
            [nan, 1.0, 0.0, 1.0],
            [0.0, 1.0, nan, 1.0],
            [-inf, inf, 0.0, 1.0],
        ] {
            let got = simulator.resist(Window { x0, x1, y0, y1 }, CONTOUR_STEP_NM);
            assert!(
                matches!(got, Err(LithoError::InvalidWindow { .. })),
                "{preset:?} {x0} {x1} {y0} {y1}: {got:?}"
            );
        }
        for step in [0.0, -1.0, nan, inf] {
            assert!(matches!(
                simulator.resist(square_window(100.0), step),
                Err(LithoError::InvalidContourStep { .. })
            ));
        }
        assert!(matches!(
            simulator.resist(square_window(100.0), CONTOUR_STEP_NM),
            Ok(Some(_))
        ));
    }
}

#[test]
fn read_clips_an_isolated_window_to_the_tile_c17() {
    let window = |x0, x1, y0, y1| Window::new(x0, x1, y0, y1).expect("a valid window");
    let read = |simulator: &mut Simulator, w: Window| {
        simulator
            .resist(w, CONTOUR_STEP_NM)
            .expect("a valid request")
            .expect("an image is held")
    };
    for preset in [PresetId::IsoLine, PresetId::LineEnd, PresetId::LShape] {
        let mut simulator = Simulator::new();
        let out = simulator
            .compute(&Scenario::of(preset), Quality::Final)
            .expect("valid");
        let [hx, hy] = out.meta.tile_nm.map(|side| side / 2.0);
        // Over an edge: cut back to the tile on that side only.
        let got = read(
            &mut simulator,
            window(hx - 200.0, hx + 900.0, -hy - 50.0, 80.0),
        );
        assert_eq!(
            got.contours.window,
            window(hx - 200.0, hx, -hy, 80.0),
            "{preset:?}"
        );
        assert_eq!(got, read(&mut simulator, window(hx - 200.0, hx, -hy, 80.0)));
        let inside = window(-120.0, 90.0, -60.0, 200.0);
        assert_eq!(read(&mut simulator, inside).contours.window, inside);
        // Nothing of the window is on the tile.
        let outside = window(hx + 100.0, hx + 200.0, 0.0, 100.0);
        assert_eq!(
            simulator.resist(outside, CONTOUR_STEP_NM),
            Err(LithoError::InvalidWindow {
                x0: outside.x0,
                x1: outside.x1,
                y0: outside.y0,
                y1: outside.y1,
            })
        );
    }
    for preset in [PresetId::DenseLs, PresetId::ContactArray] {
        let mut simulator = Simulator::new();
        let out = simulator
            .compute(&Scenario::of(preset), Quality::Final)
            .expect("valid");
        // Beyond the tile: a periodic image repeats there.
        let far = window(
            out.meta.tile_nm[0],
            out.meta.tile_nm[0] + 240.0,
            -3000.0,
            -2760.0,
        );
        assert_eq!(read(&mut simulator, far).contours.window, far);
    }
}

#[test]
fn read_level_is_the_threshold_over_the_dose_c14() {
    let mut simulator = Simulator::new();
    let s = Scenario {
        optics: OpticsInput {
            dose: Some(0.8),
            ..OpticsInput::default()
        },
        ..Scenario::of(PresetId::DenseLs)
    };
    let out = simulator.compute(&s, Quality::Final).expect("valid");
    let read = simulator
        .resist(square_window(240.0), CONTOUR_STEP_NM)
        .expect("a valid request")
        .expect("an image is held");
    assert_eq!(read.level, RESIST_THRESHOLD / 0.8);
    assert_eq!(read.level, out.meta.threshold_over_dose);
    // A lower dose clears less: the line at the origin prints wider than drawn.
    let [from, to] = resist_intervals(&read.contours.polygons, 0.0)
        .into_iter()
        .find(|&[from, to]| from < 0.0 && to > 0.0)
        .expect("a line at the origin");
    assert!(to - from > 65.0, "{from} {to}");
}

const PRESETS: [PresetId; 5] = [
    PresetId::DenseLs,
    PresetId::ContactArray,
    PresetId::IsoLine,
    PresetId::LineEnd,
    PresetId::LShape,
];

/// A simulator that holds the final image of `s`.
fn computed(s: &Scenario) -> Simulator {
    let mut simulator = Simulator::new();
    simulator.compute(s, Quality::Final).expect("valid");
    simulator
}

fn dosed(preset: PresetId, dose: f64) -> Scenario {
    Scenario {
        optics: OpticsInput {
            dose: Some(dose),
            ..OpticsInput::default()
        },
        ..Scenario::of(preset)
    }
}

/// The cut line a preset starts with: the axis it runs along, the direction of the same
/// line for the image reading and its other coordinate.
fn cut_of(preset: PresetId) -> (Axis, CutOrientation, f64) {
    let cut = preset_catalog()
        .into_iter()
        .find(|p| p.id == preset)
        .expect("a catalogued preset")
        .cut;
    let along = match cut.orientation {
        CutOrientation::Horizontal => Axis::X,
        CutOrientation::Vertical => Axis::Y,
    };
    (along, cut.orientation, cut.position_nm)
}

/// The point at `t` of the line along `along` whose other coordinate is `position`.
fn on_line(along: Axis, position: f64, t: f64) -> [f64; 2] {
    match along {
        Axis::Y => [position, t],
        _ => [t, position],
    }
}

fn line_of(simulator: &mut Simulator, along: Axis, position: f64, range: [f64; 2]) -> ResistLine {
    simulator
        .resist_line(along, position, range[0], range[1])
        .expect("a valid request")
        .expect("an image is held")
}

/// Whether resist covers `p`: inside an outer ring and in none of its holes.
fn covered(polygons: &[Polygon], p: [f64; 2]) -> bool {
    polygons
        .iter()
        .any(|g| contains(&g.outer, p) && !g.holes.iter().any(|h| contains(h, p)))
}

#[test]
fn cut_blurred_samples_are_the_line_at_zero_diffusion_c16() {
    for preset in PRESETS {
        let (along, orientation, position) = cut_of(preset);
        let mut simulator = computed(&diffused(preset, 0.0));
        let got = line_of(&mut simulator, along, position, [-600.0, 600.0]);
        assert_eq!(got.range_nm, [-600.0, 600.0]);
        assert_eq!(got.blurred.len(), CUT_POINTS);
        let line = simulator
            .line(orientation, position, -600.0, 600.0)
            .expect("an image is held");
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&got.blurred), bits(&line), "{preset:?}");
        // The comparison can fail: a diffused image reads differently.
        let mut soft = computed(&diffused(preset, 10.0));
        let soft = line_of(&mut soft, along, position, [-600.0, 600.0]);
        assert_ne!(bits(&soft.blurred), bits(&line), "{preset:?}");
    }
}

#[test]
fn cut_interval_ends_are_at_the_level_c17() {
    let (from, to) = (-600.0, 600.0);
    let mut worst = 0.0f64;
    let mut checked = 0;
    // The contact array is all resist at dose 1.0, so a dose that opens it is used too.
    let cases = PRESETS
        .iter()
        .flat_map(|&p| [diffused(p, 0.0), diffused(p, 5.0)])
        .chain([dosed(PresetId::ContactArray, 1.4)]);
    for s in cases {
        let (along, _, position) = cut_of(s.preset);
        let mut simulator = computed(&s);
        let level = RESIST_THRESHOLD / s.optics.dose.unwrap_or(1.0);
        let got = line_of(&mut simulator, along, position, [from, to]);
        for pair in got.intervals.windows(2) {
            assert!(pair[0][1] < pair[1][0], "{:?}", got.intervals);
        }
        for &[a, b] in &got.intervals {
            assert!(from <= a && a < b && b <= to, "{:?}", got.intervals);
            for end in [a, b] {
                if end == from || end == to {
                    continue;
                }
                let [x, y] = on_line(along, position, end);
                let value = simulator.sample_blurred(x, y).expect("on the tile");
                worst = worst.max((f64::from(value) - level).abs());
                checked += 1;
            }
        }
    }
    assert!(checked > 40, "only {checked} ends");
    assert!(worst <= CONTOUR_RESIDUAL_ABS, "{worst:.2e}");
}

#[test]
fn cut_intervals_of_two_beam_match_the_closed_form_c17() {
    let (from, to) = (-600.0, 600.0);
    let window = square_window(600.0);
    let mut worst = 0.0f64;
    for (a, b, period, sigma, dose) in TWO_BEAM {
        let level = RESIST_THRESHOLD / dose;
        let amplitude = b * gain(sigma, period, 1.0);
        let line = two_beam(a, b, period)
            .band(sigma)
            .folded(TILE, TILE, Axis::X, 0.0);
        let got = intervals(&line, from, to, level).expect("a valid range");
        let mut ends = crossings(&[(level - a) / amplitude], period, window);
        let resist = |x: f64| a + amplitude * (TAU * x / period).cos() <= level;
        if resist(from) {
            ends.insert(0, from);
        }
        if resist(to) {
            ends.push(to);
        }
        let got: Vec<f64> = got.into_iter().flatten().collect();
        assert_eq!(got.len(), ends.len(), "{got:?} against {ends:?}");
        for (g, e) in got.iter().zip(&ends) {
            worst = worst.max((g - e).abs());
        }
        for pair in got.chunks_exact(2) {
            assert!(resist((pair[0] + pair[1]) / 2.0), "{pair:?} is not resist");
        }
    }
    assert!(worst <= CONTOUR_ANALYTIC_NM, "{worst:.2e} nm");
}

#[test]
fn cut_intervals_agree_with_the_polygons_c17() {
    let range = [-600.0, 600.0];
    let cases = PRESETS
        .iter()
        .map(|&p| Scenario::of(p))
        .chain([dosed(PresetId::ContactArray, 1.4)]);
    for s in cases {
        let (along, _, at) = cut_of(s.preset);
        let mut simulator = computed(&s);
        let read = simulator
            .resist(square_window(600.0), CONTOUR_STEP_NM)
            .expect("a valid request")
            .expect("an image is held");
        let clear = read.contours.step_nm;
        // The line of the preset and one that falls between the grid rows.
        for position in [at, at + 1.7] {
            let got = line_of(&mut simulator, along, position, range);
            let ends: Vec<f64> = got.intervals.iter().flatten().copied().collect();
            let (mut compared, mut resist) = (0, 0);
            for i in 0..2400 {
                let t = -599.75 + 0.5 * f64::from(i);
                let edge = ends
                    .iter()
                    .chain(&range)
                    .any(|&end| (t - end).abs() <= clear);
                if edge {
                    continue;
                }
                let inside = got.intervals.iter().any(|&[a, b]| a <= t && t <= b);
                let p = on_line(along, position, t);
                assert_eq!(
                    covered(&read.contours.polygons, p),
                    inside,
                    "{:?} {p:?}",
                    s.preset
                );
                compared += 1;
                resist += usize::from(inside);
            }
            assert!(compared > 1200 && resist > 0, "{compared} {resist}");
        }
    }
}

#[test]
fn cut_sample_blurred_is_the_sample_at_zero_diffusion() {
    let points = [
        [0.0, 0.0],
        [13.7, -250.3],
        [-599.0, 480.0],
        [0.0, 2000.0],
        [0.0, 1.0e6],
        [f64::NAN, 0.0],
        [0.0, f64::INFINITY],
    ];
    for preset in PRESETS {
        assert_eq!(Simulator::new().sample_blurred(0.0, 0.0), None);
        let mut plain = computed(&diffused(preset, 0.0));
        let mut soft = computed(&diffused(preset, 10.0));
        for [x, y] in points {
            let sample = plain.sample(x, y);
            assert_eq!(
                plain.sample_blurred(x, y).map(f32::to_bits),
                sample.map(f32::to_bits),
                "{preset:?} ({x}, {y})"
            );
            // The same conditions give nothing.
            assert_eq!(soft.sample_blurred(x, y).is_some(), sample.is_some());
        }
        assert_ne!(soft.sample_blurred(31.0, 17.0), soft.sample(31.0, 17.0));
        assert!(
            soft.compute(&diffused(preset, -1.0), Quality::Final)
                .is_err()
        );
        assert_eq!(soft.sample_blurred(0.0, 0.0), None);
    }
}

#[test]
fn cut_gives_nothing_without_an_accepted_image() {
    let mut simulator = Simulator::new();
    let ask = |s: &mut Simulator| s.resist_line(Axis::X, 0.0, -600.0, 600.0);
    assert_eq!(ask(&mut simulator), Ok(None));
    simulator
        .compute(&Scenario::of(PresetId::DenseLs), Quality::Final)
        .expect("valid");
    assert!(matches!(ask(&mut simulator), Ok(Some(_))));
    assert!(
        simulator
            .compute(&diffused(PresetId::DenseLs, -1.0), Quality::Final)
            .is_err()
    );
    assert_eq!(ask(&mut simulator), Ok(None));
}

#[test]
fn cut_refuses_a_bad_line_and_stays_on_an_isolated_tile() {
    let (nan, inf) = (f64::NAN, f64::INFINITY);
    for preset in [PresetId::DenseLs, PresetId::IsoLine] {
        let mut simulator = computed(&Scenario::of(preset));
        for along in [Axis::X, Axis::Y] {
            for [position, from, to] in [
                [nan, -1.0, 1.0],
                [inf, -1.0, 1.0],
                [0.0, nan, 1.0],
                [0.0, -1.0, nan],
                [0.0, -inf, inf],
                [0.0, 1.0, -1.0],
                [0.0, 5.0, 5.0],
            ] {
                let got = simulator.resist_line(along, position, from, to);
                assert!(
                    matches!(got, Err(LithoError::InvalidWindow { .. })),
                    "{preset:?} {along:?} {position} {from} {to}: {got:?}"
                );
            }
        }
    }

    // A periodic image repeats, so any range is read, up to the longest contour grid.
    let mut dense = computed(&Scenario::of(PresetId::DenseLs));
    let far = line_of(&mut dense, Axis::X, 9000.0, [9000.0, 9240.0]);
    assert_eq!(far.range_nm, [9000.0, 9240.0]);
    // Lines at 9000 (half of it in the range), 9120 and 9240 (half again).
    assert_eq!(far.intervals.len(), 3, "{:?}", far.intervals);
    let [a, b] = far.intervals[1];
    assert!(
        ((a + b) / 2.0 - 9120.0).abs() <= ANCHOR_WIDTH_NM
            && (b - a - 60.0).abs() <= ANCHOR_WIDTH_NM,
        "{a} {b}"
    );
    let longest = CONTOUR_STEP_NM * CONTOUR_MAX_NODES_PER_AXIS as f64;
    assert!(matches!(
        dense.resist_line(Axis::X, 0.0, 0.0, longest),
        Err(LithoError::GridTooLarge { .. })
    ));

    // An isolated image means nothing outside its tile: the range is cut back to it, and
    // a line that misses it is refused.
    let mut isolated = Simulator::new();
    let out = isolated
        .compute(&Scenario::of(PresetId::IsoLine), Quality::Final)
        .expect("valid");
    let half = out.meta.tile_nm[0] / 2.0;
    let got = line_of(&mut isolated, Axis::X, 0.0, [-1.0e9, half - 100.0]);
    assert_eq!(got.range_nm, [-half, half - 100.0]);
    assert_eq!(
        got,
        line_of(&mut isolated, Axis::X, 0.0, [-half, half - 100.0])
    );
    for [position, from, to] in [
        [half + 1.0, -100.0, 100.0],
        [0.0, half + 100.0, half + 200.0],
    ] {
        assert!(matches!(
            isolated.resist_line(Axis::X, position, from, to),
            Err(LithoError::InvalidWindow { .. })
        ));
    }
}

fn read_of(simulator: &mut Simulator) -> ResistRead {
    simulator
        .resist(square_window(600.0), CONTOUR_STEP_NM)
        .expect("a valid request")
        .expect("an image is held")
}

#[test]
fn limit_is_the_threshold_over_the_extremes_of_the_window_c14() {
    for preset in PRESETS {
        let mut simulator = computed(&Scenario::of(preset));
        let base = read_of(&mut simulator);
        let (min, max) = base.contours.value_range;
        assert!(min > 0.0 && max > min, "{preset:?} {min} {max}");
        assert_eq!(base.limit.opens_at, RESIST_THRESHOLD / max);
        assert_eq!(base.limit.remains_at, RESIST_THRESHOLD / min);
        // The limit is a property of the image and the window, not of the dose.
        simulator
            .compute(&dosed(preset, 0.8), Quality::Final)
            .expect("valid");
        assert_eq!(read_of(&mut simulator).limit, base.limit, "{preset:?}");
    }
}

#[test]
fn limit_default_contact_array_opens_one_dose_step_above_c14() {
    let catalog = optics_catalog();
    let dose = *catalog
        .shapes
        .iter()
        .find(|s| s.id == catalog.default_shape)
        .and_then(|s| s.controls.iter().find(|c| c.field == ParamField::Dose))
        .expect("a dose control");
    let mut simulator = computed(&Scenario::of(PresetId::ContactArray));
    let closed = read_of(&mut simulator);
    assert_eq!(closed.diffusion_nm, 5.0);
    assert_eq!(closed.level, RESIST_THRESHOLD);
    assert_eq!(closed.contours.state, ResistState::AllResist);
    let opens = closed.limit.opens_at;
    println!("contact array 120/60 opens at dose {opens:.6}");
    summary::record(Entry::report(
        "resist_contact_opens_at_dose",
        REQ,
        "dose above which the default contact array 120/60 starts to open, diffusion 5 nm",
        opens,
        "D-34: 임계값 / 확산 뒤 세기의 창 안 최댓값. 도즈 1.0에서는 전면에 레지스트가 남는다",
    ));
    assert!(opens > 1.0, "it opens at dose {opens}");
    assert!(
        opens + dose.step <= dose.max && opens - dose.step >= dose.min,
        "the limit {opens} is outside the dose range"
    );
    for (value, state) in [
        (opens + dose.step, ResistState::Patterned),
        (opens - dose.step, ResistState::AllResist),
    ] {
        simulator
            .compute(&dosed(PresetId::ContactArray, value), Quality::Final)
            .expect("valid");
        assert_eq!(
            read_of(&mut simulator).contours.state,
            state,
            "dose {value}"
        );
    }
}

/// Outlines with their points rounded to 1e-6 nm, so that sums like `30 - 600` compare.
fn rounded(lines: &[Vec<[f64; 2]>]) -> Vec<Vec<[f64; 2]>> {
    let round = |v: f64| (v * 1e6).round() / 1e6;
    lines
        .iter()
        .map(|line| line.iter().map(|&[x, y]| [round(x), round(y)]).collect())
        .collect()
}

fn closed(line: &[[f64; 2]]) -> bool {
    line.first() == line.last()
}

/// The x of every outline that is one vertical segment over the whole height of `window`.
fn upright_edges(lines: &[Vec<[f64; 2]>], window: Window) -> Vec<f64> {
    let mut xs: Vec<f64> = lines
        .iter()
        .map(|line| {
            assert_eq!(line.len(), 2, "{line:?}");
            assert_eq!(line[0][0], line[1][0], "not vertical: {line:?}");
            let (low, high) = (line[0][1].min(line[1][1]), line[0][1].max(line[1][1]));
            assert_eq!((low, high), (window.y0, window.y1), "{line:?}");
            line[0][0]
        })
        .collect();
    xs.sort_by(f64::total_cmp);
    xs
}

#[test]
fn target_of_dense_ls_is_the_upright_edges_of_every_line() {
    let window = square_window(600.0);
    let got = rounded(&target_outlines(&Scenario::of(PresetId::DenseLs), window));
    // x = +-30 + 120 k inside the window: -570, -510, .. 570.
    let expected: Vec<f64> = (0..20).map(|i| -570.0 + 60.0 * f64::from(i)).collect();
    assert_eq!(upright_edges(&got, window), expected);
}

#[test]
fn target_of_the_contact_array_is_squares_cut_by_the_window_c17() {
    let got = rounded(&target_outlines(
        &Scenario::of(PresetId::ContactArray),
        square_window(600.0),
    ));
    let (whole, cut): (Vec<_>, Vec<_>) = got.iter().partition(|line| closed(line));
    // Holes at 120 k: nine per axis are whole, the ones at +-600 are halves or a quarter.
    assert_eq!((whole.len(), cut.len()), (81, 40));
    for line in whole {
        assert_eq!(line.len(), 5, "{line:?}");
        for axis in [0, 1] {
            let values: Vec<f64> = line.iter().map(|p| p[axis]).collect();
            let low = values.iter().copied().fold(f64::INFINITY, f64::min);
            let high = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            assert_eq!(high - low, 60.0, "{line:?}");
            assert_eq!((low + 30.0).rem_euclid(120.0), 0.0, "{line:?}");
        }
        // Counter-clockwise, like an outer ring of a contour.
        assert_eq!(area(&line[..4]), 3600.0, "{line:?}");
    }
    for line in cut {
        assert!(line.len() == 4 || line.len() == 3, "{line:?}");
        for &[x, y] in [line[0], line[line.len() - 1]].iter() {
            assert!(x.abs() == 600.0 || y.abs() == 600.0, "{line:?}");
        }
    }
}

#[test]
fn target_of_an_isolated_pattern_is_cut_by_the_window_c17() {
    let window = square_window(600.0);
    let line = rounded(&target_outlines(&Scenario::of(PresetId::IsoLine), window));
    assert_eq!(upright_edges(&line, window), [-30.0, 30.0]);
    // The line runs through the tile: a window of the whole tile has no end of it either.
    let tile = square_window(2048.0);
    let whole = rounded(&target_outlines(&Scenario::of(PresetId::IsoLine), tile));
    assert_eq!(upright_edges(&whole, tile), [-30.0, 30.0]);

    // Line end: the two lines with their tips closed, open towards the window edge.
    let got = rounded(&target_outlines(&Scenario::of(PresetId::LineEnd), window));
    assert_eq!(got.len(), 2, "{got:?}");
    let mut tips = Vec::new();
    for line in &got {
        assert_eq!(line.len(), 4, "{line:?}");
        assert!(!closed(line));
        let tip = line[1][1];
        assert_eq!(line[2][1], tip, "{line:?}");
        assert_eq!((line[1][0] - line[2][0]).abs(), 60.0);
        for end in [line[0], line[3]] {
            assert_eq!(end[1], 600.0 * tip.signum(), "{line:?}");
        }
        tips.push(tip);
    }
    tips.sort_by(f64::total_cmp);
    assert_eq!(tips, [-50.0, 50.0]);
}

/// Area of a closed outline, which repeats its first point at the end.
fn outline_area(line: &[[f64; 2]]) -> f64 {
    assert!(closed(line), "{line:?}");
    area(&line[..line.len() - 1])
}

fn l_shape(cd: f64) -> Scenario {
    Scenario {
        cd_nm: Some(cd),
        ..Scenario::of(PresetId::LShape)
    }
}

#[test]
fn target_of_the_l_shape_is_one_hexagon() {
    for cd in [10.0, 60.0, 61.0, 200.0] {
        let got = target_outlines(&l_shape(cd), square_window(600.0));
        assert_eq!(got.len(), 1, "{got:?}");
        let line = &got[0];
        assert_eq!(line.len(), 7, "{line:?}");
        // The corners of the union: no vertex pair along the edge the two arms share.
        let mut corners: Vec<[f64; 2]> = line[..6].to_vec();
        corners.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
        assert_eq!(
            corners,
            [
                [-cd, -cd],
                [-cd, 500.0],
                [0.0, 0.0],
                [0.0, 500.0],
                [250.0, -cd],
                [250.0, 0.0],
            ]
        );
        let rects: f64 = mask_of(&l_shape(cd))
            .expect("valid")
            .rects()
            .iter()
            .map(|r| r.width() * r.height())
            .sum();
        assert!(
            (outline_area(line) - rects).abs() <= 1e-9,
            "{} against {rects}",
            outline_area(line)
        );
    }
}

#[test]
fn target_area_of_the_l_shape_is_the_chrome_of_the_raster_c11() {
    let mut worst = 0.0f64;
    // The display pixel is 128/15 nm, so whole and tenth nanometres give coverages that f32
    // holds exactly. The hundredths do not, which is the general case.
    for cd in [10.0, 33.71, 60.0, 61.0, 61.37, 133.0, 200.0] {
        let s = l_shape(cd);
        let out = simulate(&s).expect("valid");
        let [lx, ly] = out.meta.tile_nm;
        let pixel = lx * ly / out.mask.len() as f64;
        let chrome: f64 = out.mask.iter().map(|&v| 1.0 - f64::from(v)).sum::<f64>() * pixel;
        let got = target_outlines(&s, square_window(600.0));
        let error = (outline_area(&got[0]) / chrome - 1.0).abs();
        println!("L CD {cd}: outline against raster {error:.3e}");
        worst = worst.max(error);
    }
    summary::record(Entry::at_most(
        "resist_target_vs_raster_rel",
        REQ,
        "max relative difference of the L target outline area and the chrome of the mask raster",
        worst,
        TARGET_VS_RASTER_REL,
        "C-11: 면적 커버리지 래스터의 크롬 넓이는 도형의 넓이다. 타깃 윤곽이 그려진 도형과 같은지 본다",
    ));
    assert!(worst <= TARGET_VS_RASTER_REL, "{worst:.2e}");
}

#[test]
fn target_never_runs_along_the_window_edge_c17() {
    let window = |x0, x1, y0, y1| Window::new(x0, x1, y0, y1).expect("a valid window");
    // Sides that fall on edges of the drawn shapes, inside and beyond the tile.
    let windows = [
        square_window(600.0),
        square_window(30.0),
        square_window(2048.0),
        square_window(3000.0),
        window(-30.0, 90.0, -50.0, 50.0),
        window(-60.0, 0.0, 0.0, 500.0),
        window(-90.0, 250.0, -60.0, 1550.0),
    ];
    for preset in PRESETS {
        let mut drawn = 0;
        for w in windows {
            for line in target_outlines(&Scenario::of(preset), w) {
                assert!(line.len() >= 2, "{line:?}");
                for pair in line.windows(2) {
                    let [a, b] = [pair[0], pair[1]];
                    assert!(a != b, "{preset:?} {w:?}: {a:?} twice");
                    for (axis, side) in [(0, w.x0), (0, w.x1), (1, w.y0), (1, w.y1)] {
                        assert!(
                            !(a[axis] == side && b[axis] == side),
                            "{preset:?} {w:?}: {pair:?}"
                        );
                    }
                }
                for [x, y] in line {
                    assert!(w.x0 <= x && x <= w.x1 && w.y0 <= y && y <= w.y1);
                    drawn += 1;
                }
            }
        }
        assert!(drawn > 0, "{preset:?}");
    }
}

#[test]
fn target_of_a_window_that_has_no_contour_is_empty() {
    let s = Scenario::of(PresetId::ContactArray);
    for w in [
        Window {
            x0: f64::NAN,
            x1: 1.0,
            y0: 0.0,
            y1: 1.0,
        },
        square_window(1.0e12),
    ] {
        assert_eq!(target_outlines(&s, w), Vec::<Vec<[f64; 2]>>::new());
    }
    let invalid = Scenario {
        cd_nm: Some(-1.0),
        ..s
    };
    assert!(target_outlines(&invalid, square_window(600.0)).is_empty());
}

#[test]
fn target_comes_with_the_resist_read() {
    for preset in PRESETS {
        let s = Scenario {
            cd_nm: Some(50.0),
            ..Scenario::of(preset)
        };
        let mut simulator = computed(&s);
        let read = read_of(&mut simulator);
        assert!(!read.target.is_empty(), "{preset:?}");
        assert_eq!(read.target, target_outlines(&s, read.contours.window));
        // The dose does not move the drawn shape.
        let low = Scenario {
            optics: OpticsInput {
                dose: Some(0.8),
                ..OpticsInput::default()
            },
            ..s
        };
        simulator.compute(&low, Quality::Final).expect("valid");
        assert_eq!(read_of(&mut simulator).target, read.target);
    }
}

/// The region of interest the screen shows: +-600 nm for every preset at its default size.
const ROI_HALF_NM: f64 = 600.0;

/// The id of a preset in summary entries.
fn name_of(preset: PresetId) -> &'static str {
    match preset {
        PresetId::DenseLs => "dense_ls",
        PresetId::ContactArray => "contact_array",
        PresetId::IsoLine => "iso_line",
        PresetId::LineEnd => "line_end",
        PresetId::LShape => "l_shape",
        _ => panic!("{preset:?} has no name here"),
    }
}

#[test]
fn preset_defaults_print_except_the_contact_array_c16() {
    for preset in PRESETS {
        let mut simulator = computed(&Scenario::of(preset));
        let read = read_of(&mut simulator);
        assert_eq!((read.diffusion_nm, read.level), (5.0, RESIST_THRESHOLD));
        let expected = if preset == PresetId::ContactArray {
            ResistState::AllResist
        } else {
            ResistState::Patterned
        };
        println!("{preset:?}: {:?}", read.contours.state);
        assert_eq!(read.contours.state, expected, "{preset:?}");
        assert_orientation(&read.contours.polygons);

        // The time of one read with the blurred coefficients already made.
        let mut times: Vec<f64> = (0..5)
            .map(|_| {
                let start = Instant::now();
                std::hint::black_box(read_of(&mut simulator));
                start.elapsed().as_secs_f64() * 1e3
            })
            .collect();
        times.sort_by(f64::total_cmp);
        summary::record(Entry::report(
            &format!("resist_contour_ms_{}", name_of(preset)),
            REQ,
            &format!(
                "native time of one +-600 nm contour and target read, {}, median of 5, ms",
                name_of(preset)
            ),
            times[2],
            "확산 계수를 만든 뒤의 읽기. 잰 기계의 값이고 통과 기준이 아니다",
        ));
    }
}

/// Printed widths at the default settings, reported and not asserted: there is no data to
/// calibrate them against.
#[test]
fn preset_printed_widths_are_reported() {
    // The row the width is read on and an x inside the line that is measured.
    for (preset, y, x) in [
        (PresetId::DenseLs, 0.0, 0.0),
        (PresetId::IsoLine, 0.0, 0.0),
        (PresetId::LineEnd, 400.0, 0.0),
        (PresetId::LShape, 250.0, -30.0),
    ] {
        let mut simulator = computed(&Scenario::of(preset));
        let line = line_of(&mut simulator, Axis::X, y, [-ROI_HALF_NM, ROI_HALF_NM]);
        let [from, to] = line
            .intervals
            .into_iter()
            .find(|&[from, to]| from < x && to > x)
            .unwrap_or_else(|| panic!("{preset:?}: no resist at x = {x}"));
        println!("{preset:?} at y = {y}: printed width {:.3} nm", to - from);
        summary::record(Entry::report(
            &format!("resist_printed_width_{}_nm", name_of(preset)),
            REQ,
            &format!(
                "printed width of the drawn 60 nm line of {} at y = {y} nm, default settings, nm",
                name_of(preset)
            ),
            to - from,
            "D-34: 임계값은 밀집 L/S 120/60에 맞춘 것이고 다른 패턴의 폭은 보정한 값이 아니다. 기록만 한다",
        ));
    }
}

/// The five points that tell the L shape from its mirror images. The table of RESEARCH A5
/// was measured at the old threshold 0.225; the intensities are measured again here.
#[test]
fn preset_l_shape_orientation_is_locked_at_five_points() {
    let mut simulator = computed(&diffused(PresetId::LShape, 0.0));
    let read = read_of(&mut simulator);
    assert_eq!(read.level, RESIST_THRESHOLD);
    for (point, resist) in [
        // The vertical arm and the horizontal arm.
        ([-30.0, 250.0], true),
        ([150.0, -30.0], true),
        // Their mirror images in x, in y and through the origin.
        ([30.0, 250.0], false),
        ([-30.0, -250.0], false),
        ([-200.0, -100.0], false),
    ] {
        let [x, y] = point;
        let value = simulator.sample(x, y).expect("on the tile");
        println!("L shape ({x}, {y}): intensity {value:.4}");
        assert_eq!(covered(&read.contours.polygons, point), resist, "{point:?}");
        assert_eq!(f64::from(value) <= read.level, resist, "{point:?}: {value}");
    }
}

#[test]
fn preset_iso_line_is_still_there_at_a_diffusion_of_10nm() {
    let mut simulator = computed(&diffused(PresetId::IsoLine, 10.0));
    let read = read_of(&mut simulator);
    assert_eq!(read.contours.state, ResistState::Patterned);
    assert!(covered(&read.contours.polygons, [0.0, 0.0]));
}

/// Two-beam pairs `(pitch, cd)` of `tests/analytic.rs`.
const CHAIN_CASES: [(f64, f64); 5] = [
    (90.0, 45.0),
    (100.0, 50.0),
    (120.0, 60.0),
    (130.0, 40.0),
    (140.0, 70.0),
];

#[test]
fn preset_two_beam_edges_match_the_closed_form_through_the_chain_c17() {
    let window = square_window(300.0);
    let mut worst = 0.0f64;
    for (pitch, cd) in CHAIN_CASES {
        // I = a + b cos(2 pi x / pitch), from the closed form at its crest and its trough.
        let at = |x: f64| rf::two_beam_closed_form(pitch, cd, x, &rf::Optics::ICCAD13);
        let (a, b) = (
            (at(0.0) + at(pitch / 2.0)) / 2.0,
            (at(0.0) - at(pitch / 2.0)) / 2.0,
        );
        for sigma in [0.0, 5.0, 10.0] {
            let s = Scenario {
                pitch_nm: Some(pitch),
                cd_nm: Some(cd),
                ..diffused(PresetId::DenseLs, sigma)
            };
            let mut simulator = computed(&s);
            let read = simulator
                .resist(window, CONTOUR_STEP_NM)
                .expect("a valid request")
                .expect("an image is held");
            let amplitude = b * gain(sigma, pitch, 1.0);
            let expected = crossings(&[(RESIST_THRESHOLD - a) / amplitude], pitch, window);
            let error = straight_edge_error(&read.contours, &expected, |x| {
                a + amplitude * (TAU * x / pitch).cos() <= RESIST_THRESHOLD
            });
            println!("P {pitch} CD {cd} sigma {sigma}: {error:.3e} nm");
            worst = worst.max(error);
        }
    }
    summary::record(Entry::at_most(
        "resist_contour_end_to_end_nm",
        REQ,
        "max |contour x - two-beam closed form| from mask through imaging, P 90 to 140 nm, nm",
        worst,
        CONTOUR_END_TO_END_NM,
        "마스크 → Abbe → 확산 → 컨투어. 차이는 광원 구적 오차 ÷ 에지의 기울기다",
    ));
    assert!(worst <= CONTOUR_END_TO_END_NM, "{worst:.2e} nm");
}

#[test]
fn preset_isolated_contours_are_read_in_the_validated_window_c17() {
    // The validated range of an isolated image is +-600 nm (C-10, D-40).
    for preset in [PresetId::IsoLine, PresetId::LineEnd, PresetId::LShape] {
        let mut simulator = computed(&Scenario::of(preset));
        let roi = square_window(ROI_HALF_NM);
        assert_eq!(read_of(&mut simulator).contours.window, roi, "{preset:?}");
        // The whole tile can be read too.
        let tile = square_window(2048.0);
        let whole = simulator
            .resist(tile, CONTOUR_STEP_NM)
            .expect("a valid request")
            .expect("an image is held");
        assert_eq!(whole.contours.window, tile);
        assert_eq!(whole.contours.state, ResistState::Patterned, "{preset:?}");
    }
}

#[test]
fn preset_preview_and_final_share_the_contour_grid_c17() {
    for preset in PRESETS {
        let step = |quality| {
            let mut simulator = Simulator::new();
            simulator
                .compute(&Scenario::of(preset), quality)
                .expect("valid");
            read_of(&mut simulator).contours.step_nm
        };
        let (preview, last) = (step(Quality::Preview), step(Quality::Final));
        assert_eq!(preview.to_bits(), last.to_bits(), "{preset:?}");
        assert!(last <= CONTOUR_STEP_NM, "{preset:?} {last}");
    }
}
