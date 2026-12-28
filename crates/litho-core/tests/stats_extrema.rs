//! 요약 통계(최소, 최대, 중심 강도)를 독립 오라클과 비교한다.
//! see docs/CONVENTIONS.md C-13 (표본 위치 C-04, 허용오차 C-12)
//!
//! 비교에 쓰는 엔진의 출력은 `simulate`의 결과뿐이다. 다듬기의 진단을 보는 테스트
//! 하나만 `simulate_with_extrema`를 부른다. 오라클은 엔진이 낸 표시 격자에서
//! f64 직접 DFT로 계수를 다시 얻어 삼각합을 조밀하게 재표본한다. 엔진의 보간 코드,
//! FFT 라이브러리, 도함수를 쓰지 않는다. 엔진이 쓰는 주기 축소도 가정하지 않는다.

mod support;

use litho_core::{
    OpticsInput, PresetId, Scenario, SimOutput, SourceShape, simulate, simulate_with_extrema,
};
use std::f64::consts::TAU;
use std::sync::OnceLock;
use support::summary::{self, Entry};
use support::tolerances::{CUTOFF_CONTRAST, STATS_EXTREMA_ABS};

/// 0단계 극값에서 이 안에 있는 국소 극값을 모두 확대해 본다. 증명된 한계가 아니라
/// 측정으로 고른 값이고, 확대의 이득이 창의 절반 이하인지를 시나리오마다 확인한다.
const WINDOW: f64 = 2e-3;
/// 0단계 격자 간격: 표시 픽셀의 1/4(2차원), 1/16(1차원 절단).
const FINE_2D: usize = 4;
const FINE_1D: usize = 16;
/// 확대 한 번의 한 변의 점 수와 확대 횟수. 최종 간격은 0단계 간격의 1/512다.
const ZOOM_POINTS: usize = 17;
const ZOOMS: usize = 3;
/// 모든 행이 이 안에서 같으면 영상은 y에 무관하다.
const Y_INVARIANT: f32 = 1e-6;
/// 오라클 계수의 삼각합이 표시 표본을 재현해야 하는 한계.
const REPRODUCTION_ABS: f64 = 1e-5;
/// 검증자 시나리오의 참 극값과의 한계.
const VERIFIER_ABS: f64 = 5e-5;
/// 기준점이 극값인 시나리오에서 극값과 중심의 차의 한계. 화면 넷째 자리 단위의
/// 10분의 1이다. 오라클 오차가 아니라 서로 다른 두 계산의 차이라서
/// `STATS_EXTREMA_ABS`에 묶지 않는다.
const ANCHOR_IS_EXTREMUM_ABS: f64 = 1e-5;
/// 음성 대조: 끼워 넣기만 하는 구현의 오차 하한(허용오차의 10배).
const CLAMP_ONLY_FLOOR: f64 = 1e-4;

// 시나리오 이름. 아래 `scenarios`와 테스트들이 같은 이름을 쓴다.
const ISO_DEFAULT: &str = "고립 라인 기본";
const ISO_40: &str = "고립 라인 CD 40";
const DENSE_80: &str = "밀집 L/S 피치 80, CD 40";
const CONTACT_160: &str = "접점 배열 피치 160, CD 90";
const DENSE_DEFAULT: &str = "밀집 L/S 기본";
const CONTACT_DEFAULT: &str = "접점 배열 기본";
const LINE_END_DEFAULT: &str = "라인 엔드 기본";
const L_DEFAULT: &str = "L 형상 기본";
const CONTACT_622: &str = "접점 배열 피치 622, CD 522";
const ISO_422: &str = "고립 라인 CD 422";
const DENSE_UNIFORM: &str = "밀집 L/S 피치 70, CD 35";
// 한 축으로만 변하는 영상에서 2차 맞춤이 이득을 낮게 잡아, 추정으로 후보를 건너뛰면
// 1e-5 넘게 틀리는 네 점.
const DENSE_625: &str = "밀집 L/S 피치 625, CD 335, 쿼사 0/0.30 75도";
const ISO_343: &str = "고립 라인 CD 343, 쿼사 0/0.30 58도, NA 1.30";
const ISO_454: &str = "고립 라인 CD 454, 원형 0.78";
const ISO_221: &str = "고립 라인 CD 221";

fn scenarios() -> [(&'static str, Scenario); 15] {
    use PresetId::{ContactArray, DenseLs, IsoLine, LShape, LineEnd};
    let quasar = |pole_angle, na| OpticsInput {
        shape: Some(SourceShape::Quasar),
        sigma_in: Some(0.0),
        sigma_out: Some(0.30),
        pole_angle: Some(pole_angle),
        na: Some(na),
        ..OpticsInput::default()
    };
    let disc = OpticsInput {
        shape: Some(SourceShape::Conventional),
        sigma_out: Some(0.78),
        ..OpticsInput::default()
    };
    let s = |preset, pitch_nm, cd_nm| Scenario {
        pitch_nm,
        cd_nm,
        ..Scenario::of(preset)
    };
    [
        (ISO_DEFAULT, s(IsoLine, None, None)),
        (ISO_40, s(IsoLine, None, Some(40.0))),
        (DENSE_80, s(DenseLs, Some(80.0), Some(40.0))),
        (CONTACT_160, s(ContactArray, Some(160.0), Some(90.0))),
        (DENSE_DEFAULT, s(DenseLs, None, None)),
        (CONTACT_DEFAULT, s(ContactArray, None, None)),
        (LINE_END_DEFAULT, s(LineEnd, None, None)),
        (L_DEFAULT, s(LShape, None, None)),
        (CONTACT_622, s(ContactArray, Some(622.0), Some(522.0))),
        (ISO_422, s(IsoLine, None, Some(422.0))),
        (DENSE_UNIFORM, s(DenseLs, Some(70.0), Some(35.0))),
        (
            DENSE_625,
            Scenario {
                optics: quasar(75.0, 1.35),
                ..s(DenseLs, Some(625.0), Some(335.0))
            },
        ),
        (
            ISO_343,
            Scenario {
                optics: quasar(58.0, 1.30),
                ..s(IsoLine, None, Some(343.0))
            },
        ),
        (
            ISO_454,
            Scenario {
                optics: disc,
                ..s(IsoLine, None, Some(454.0))
            },
        ),
        (ISO_221, s(IsoLine, None, Some(221.0))),
    ]
}

#[derive(Clone, Copy)]
struct C64 {
    re: f64,
    im: f64,
}

impl C64 {
    const ZERO: C64 = C64 { re: 0.0, im: 0.0 };

    /// `e^{i·angle}`.
    fn turn(angle: f64) -> C64 {
        let (im, re) = angle.sin_cos();
        C64 { re, im }
    }

    fn add_product(&mut self, a: C64, b: C64) {
        self.re += a.re * b.re - a.im * b.im;
        self.im += a.re * b.im + a.im * b.re;
    }
}

/// 대역 안의 계수. 위치는 타일 분율(타일 중심이 0, 한 변이 1)이다.
struct Coefficients {
    hx: i64,
    hy: i64,
    /// row-major `[ky + hy][kx + hx]`.
    c: Vec<C64>,
}

impl Coefficients {
    /// 표시 격자의 표본(픽셀 중심, C-04)을 직접 DFT로 변환한다.
    fn of(out: &SimOutput) -> Coefficients {
        let [nx, ny] = out.meta.grid;
        let [dnx, dny] = out.meta.display_grid;
        let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
        let wx = (2 * hx + 1) as usize;
        let kernel = |n: usize, h: i64| -> Vec<C64> {
            (-h..=h)
                .flat_map(|k| {
                    (0..n).map(move |j| {
                        let u = (j as f64 + 0.5) / n as f64 - 0.5;
                        C64::turn(-TAU * k as f64 * u)
                    })
                })
                .collect()
        };
        let (ex, ey) = (kernel(dnx, hx), kernel(dny, hy));
        // 행마다 x 방향을 먼저 접고, 그 다음 y 방향을 접는다.
        let mut rows = vec![C64::ZERO; wx * dny];
        for (row, folded) in out.aerial.chunks_exact(dnx).zip(rows.chunks_exact_mut(wx)) {
            for (f, e) in folded.iter_mut().zip(ex.chunks_exact(dnx)) {
                for (&v, e) in row.iter().zip(e) {
                    f.re += f64::from(v) * e.re;
                    f.im += f64::from(v) * e.im;
                }
            }
        }
        let scale = 1.0 / (dnx * dny) as f64;
        let mut c = Vec::with_capacity(wx * (2 * hy + 1) as usize);
        for e in ey.chunks_exact(dny) {
            for kx in 0..wx {
                let mut sum = C64::ZERO;
                for (folded, &e) in rows.chunks_exact(wx).zip(e) {
                    sum.add_product(folded[kx], e);
                }
                c.push(C64 {
                    re: sum.re * scale,
                    im: sum.im * scale,
                });
            }
        }
        Coefficients { hx, hy, c }
    }

    /// 텐서 격자 `us` x `vs`의 값, row-major `[v][u]`. 행마다 y 방향 계수를 먼저
    /// 접는다. 실수 영상이라 `kx < 0`은 `kx > 0`의 켤레라서 절반만 더한다.
    fn grid(&self, us: &[f64], vs: &[f64]) -> Vec<f64> {
        let wx = (2 * self.hx + 1) as usize;
        let half = self.hx as usize;
        let turns: Vec<C64> = us
            .iter()
            .flat_map(|&u| (1..=self.hx).map(move |k| C64::turn(TAU * k as f64 * u)))
            .collect();
        let mut out = Vec::with_capacity(us.len() * vs.len());
        let mut fold = vec![C64::ZERO; half + 1];
        for &v in vs {
            fold.fill(C64::ZERO);
            for (row, ky) in self.c.chunks_exact(wx).zip(-self.hy..=self.hy) {
                let t = C64::turn(TAU * ky as f64 * v);
                for (f, &c) in fold.iter_mut().zip(&row[half..]) {
                    f.add_product(c, t);
                }
            }
            for turn in turns.chunks_exact(half) {
                let mut sum = 0.0;
                for (f, t) in fold[1..].iter().zip(turn) {
                    sum += f.re * t.re - f.im * t.im;
                }
                out.push(fold[0].re + 2.0 * sum);
            }
        }
        out
    }
}

/// 한쪽 극값(`sign` = 1이면 최솟값, -1이면 최댓값)의 오라클 값과, 확대가 0단계
/// 표본에서 얻은 가장 큰 이득.
fn dense_extremum(
    coefficients: &Coefficients,
    level0: &[f64],
    us: &[f64],
    vs: &[f64],
    sign: f64,
) -> (f64, f64) {
    let (mu, mv) = (us.len(), vs.len());
    let at = |i: usize, j: usize| sign * level0[i * mu + j];
    let lowest = level0
        .iter()
        .map(|&v| sign * v)
        .fold(f64::INFINITY, f64::min);
    let mut best = lowest;
    let mut largest_gain = 0.0f64;
    // 1차원 절단은 v 방향 이웃도 확대도 없다.
    let v_reach: &[usize] = if mv == 1 { &[0] } else { &[mv - 1, 0, 1] };
    for (i, &v0) in vs.iter().enumerate() {
        for (j, &u0) in us.iter().enumerate() {
            let value = at(i, j);
            if value > lowest + WINDOW {
                continue;
            }
            let local = v_reach.iter().all(|&di| {
                [mu - 1, 0, 1]
                    .iter()
                    .all(|&dj| value <= at((i + di) % mv, (j + dj) % mu))
            });
            if !local {
                continue;
            }
            let (mut u, mut v, mut found) = (u0, v0, value);
            let mut step_u = 1.0 / mu as f64;
            let mut step_v = if mv == 1 { 0.0 } else { 1.0 / mv as f64 };
            for _ in 0..ZOOMS {
                let half = (ZOOM_POINTS / 2) as f64;
                let around = |centre: f64, step: f64| -> Vec<f64> {
                    (0..ZOOM_POINTS)
                        .map(|k| centre + (k as f64 - half) / half * step)
                        .collect()
                };
                let zu = around(u, step_u);
                let zv = if mv == 1 { vec![v] } else { around(v, step_v) };
                for (k, z) in coefficients.grid(&zu, &zv).into_iter().enumerate() {
                    if sign * z < found {
                        found = sign * z;
                        u = zu[k % ZOOM_POINTS];
                        v = zv[k / ZOOM_POINTS];
                    }
                }
                step_u /= half;
                step_v /= half;
            }
            largest_gain = largest_gain.max(value - found);
            best = best.min(found);
        }
    }
    (sign * best, largest_gain)
}

struct Case {
    name: &'static str,
    out: SimOutput,
    coefficients: Coefficients,
    oracle_min: f64,
    oracle_max: f64,
}

impl Case {
    fn sample_range(&self) -> (f64, f64) {
        self.out
            .aerial
            .iter()
            .map(|&v| f64::from(v))
            .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
                (lo.min(v), hi.max(v))
            })
    }
}

fn build(name: &'static str, scenario: &Scenario) -> Case {
    let out = simulate(scenario).unwrap_or_else(|v| panic!("{name}: rejected {v:?}"));
    let coefficients = Coefficients::of(&out);
    let [dnx, dny] = out.meta.display_grid;
    let first = &out.aerial[..dnx];
    let y_invariant = out.aerial.chunks_exact(dnx).all(|row| {
        row.iter()
            .zip(first)
            .all(|(a, b)| (a - b).abs() <= Y_INVARIANT)
    });
    let fractions = |m: usize| -> Vec<f64> { (0..m).map(|k| k as f64 / m as f64 - 0.5).collect() };
    let (us, vs) = if y_invariant {
        (fractions(FINE_1D * dnx), vec![0.0])
    } else {
        (fractions(FINE_2D * dnx), fractions(FINE_2D * dny))
    };
    let level0 = coefficients.grid(&us, &vs);
    let (oracle_min, gain_min) = dense_extremum(&coefficients, &level0, &us, &vs, 1.0);
    let (oracle_max, gain_max) = dense_extremum(&coefficients, &level0, &us, &vs, -1.0);
    let gain = gain_min.max(gain_max);
    println!("oracle {name}: min {oracle_min:.9}, max {oracle_max:.9}, zoom gain {gain:.3e}");
    assert!(
        gain <= WINDOW / 2.0,
        "{name}: the zoom gained {gain:.3e}, more than half the window {WINDOW:e}; widen WINDOW"
    );
    Case {
        name,
        out,
        coefficients,
        oracle_min,
        oracle_max,
    }
}

/// 15개 시나리오와 그 오라클. 한 프로세스에서 한 번만 계산한다.
fn cases() -> &'static [Case] {
    static CASES: OnceLock<Vec<Case>> = OnceLock::new();
    CASES.get_or_init(|| scenarios().iter().map(|(n, s)| build(n, s)).collect())
}

fn case(name: &str) -> &'static Case {
    cases()
        .iter()
        .find(|c| c.name == name)
        .expect("a named scenario")
}

#[test]
fn the_reference_interpolant_reproduces_the_display_grid_and_the_anchor() {
    for c in cases() {
        let [dnx, dny] = c.out.meta.display_grid;
        let centres =
            |n: usize| -> Vec<f64> { (0..n).map(|k| (k as f64 + 0.5) / n as f64 - 0.5).collect() };
        let again = c.coefficients.grid(&centres(dnx), &centres(dny));
        let worst = again
            .iter()
            .zip(&c.out.aerial)
            .map(|(a, &b)| (a - f64::from(b)).abs())
            .fold(0.0, f64::max);
        assert!(
            worst <= REPRODUCTION_ABS,
            "{}: the display grid is off the reference interpolant by {worst:e}",
            c.name
        );
        let anchor = c.coefficients.grid(&[0.0], &[0.0])[0];
        let center = f64::from(c.out.stats.center);
        assert!(
            (anchor - center).abs() <= STATS_EXTREMA_ABS,
            "{}: anchor {anchor} vs stats.center {center}",
            c.name
        );
    }
    // 해상 한계 아래의 피치는 거부가 아니라 균일한 영상이다.
    let (lo, hi) = case(DENSE_UNIFORM).sample_range();
    assert!(hi - lo <= CUTOFF_CONTRAST, "contrast {:e}", hi - lo);
}

#[test]
fn clamp_only_statistics_miss_the_true_extrema() {
    let mut smallest = (f64::INFINITY, "");
    for name in [
        DENSE_DEFAULT,
        CONTACT_DEFAULT,
        CONTACT_160,
        LINE_END_DEFAULT,
        L_DEFAULT,
    ] {
        let c = case(name);
        let (lo, hi) = c.sample_range();
        let center = f64::from(c.out.stats.center);
        let error = (lo.min(center) - c.oracle_min)
            .abs()
            .max((hi.max(center) - c.oracle_max).abs());
        println!("clamp only {name}: {error:.3e}");
        if error < smallest.0 {
            smallest = (error, name);
        }
    }
    let mut gap = (f64::NEG_INFINITY, "");
    for c in cases() {
        let (lo, hi) = c.sample_range();
        let g = (lo - c.oracle_min).max(c.oracle_max - hi);
        if g > gap.0 {
            gap = (g, c.name);
        }
    }
    println!("display sample gap: {:.3e} at {}", gap.0, gap.1);
    summary::record(Entry::report(
        "stats_extrema.display_sample_gap_max",
        "IMG-03",
        &format!(
            "largest distance between the display-grid sample extrema and the dense oracle (clear field = 1); at {}",
            gap.1
        ),
        gap.0,
        "오라클 시나리오 15개에서 잰 값 (C-13)",
    ));
    summary::record(Entry::at_least(
        "stats_extrema.clamp_only_error_min",
        "IMG-03",
        &format!(
            "negative control: smallest error of sample extrema clamped to the anchor against the dense oracle; at {}",
            smallest.1
        ),
        smallest.0,
        CLAMP_ONLY_FLOOR,
        "오라클 시나리오 가운데 다섯에서 끼워 넣기만 하는 구현의 오차 (C-13)",
    ));
    assert!(
        smallest.0 >= CLAMP_ONLY_FLOOR,
        "{}: clamping alone is within {:e} of the oracle",
        smallest.1,
        smallest.0
    );
}

#[test]
fn summary_statistics_are_ordered_and_bound_the_display_grid() {
    let mut failures = Vec::new();
    for c in cases() {
        let s = c.out.stats;
        let (min, max, center) = (f64::from(s.min), f64::from(s.max), f64::from(s.center));
        let (lo, hi) = c.sample_range();
        if !(min <= center + 1e-6 && center <= max + 1e-6 && min <= lo && max >= hi) {
            failures.push(format!(
                "{}: min {min:.8}, center {center:.8}, max {max:.8}, samples {lo:.8}..{hi:.8}",
                c.name
            ));
        }
    }
    assert!(failures.is_empty(), "stats out of order: {failures:#?}");
}

#[test]
fn summary_statistics_match_the_dense_oracle() {
    let mut worst = (f64::NEG_INFINITY, "");
    let mut failures = Vec::new();
    for c in cases() {
        let low = f64::from(c.out.stats.min) - c.oracle_min;
        let high = f64::from(c.out.stats.max) - c.oracle_max;
        println!("against oracle {}: min {low:+.3e}, max {high:+.3e}", c.name);
        let error = low.abs().max(high.abs());
        if error > worst.0 {
            worst = (error, c.name);
        }
        if error > STATS_EXTREMA_ABS {
            failures.push(format!("{}: min {low:+.3e}, max {high:+.3e}", c.name));
        }
    }
    summary::record(Entry::at_most(
        "stats_extrema.oracle_error_max",
        "IMG-03",
        &format!(
            "largest |stats.min or stats.max - dense oracle| over 15 scenarios (clear field = 1); at {}",
            worst.1
        ),
        worst.0,
        STATS_EXTREMA_ABS,
        "엔진 코드, FFT, 도함수를 쓰지 않는 조밀 재표본 오라클, 오라클 시나리오 15개 (C-13)",
    ));
    assert!(
        failures.is_empty(),
        "stats differ from the dense oracle: {failures:#?}"
    );
}

#[test]
fn verifier_scenarios_show_the_expected_numbers() {
    // (시나리오, 참 최솟값, 참 최댓값, 기준점이 최솟값인가)
    // "참"은 엔진의 광원점에서의 값이라 광원점 수가 바뀌면(P-03) 달라진다. 지금 값은 엔진과
    // 코드를 나누지 않는 f64 기준 구현을 엔진의 광원점(고립 라인과 밀집 L/S는
    // `SOURCES_LINE`, 접점 배열은 `SOURCES_CONTACT_FINE`)에서 연속 위치로 직접 탐색해
    // 구했다. 주기 마스크의 기준은 `support/reference_f64.rs`, 고립 라인의 기준은 타일이 없는
    // `support/standalone_f64.rs`다. 엔진의 출력을 옮겨 적지 않는다.
    let table = [
        (ISO_DEFAULT, 0.186358, 1.010434, true),
        (ISO_40, 0.342110, 1.007934, true),
        (DENSE_80, 0.229152, 0.290317, true),
        (CONTACT_160, 0.030548, 0.501947, false),
    ];
    let mut failures = Vec::new();
    for (name, want_min, want_max, anchor_is_min) in table {
        let c = case(name);
        assert!(
            (c.oracle_min - want_min).abs() <= VERIFIER_ABS
                && (c.oracle_max - want_max).abs() <= VERIFIER_ABS,
            "{name}: the oracle ({:.8}, {:.8}) disagrees with the table ({want_min}, {want_max})",
            c.oracle_min,
            c.oracle_max
        );
        let s = c.out.stats;
        let (min, max, center) = (f64::from(s.min), f64::from(s.max), f64::from(s.center));
        let at_anchor = if anchor_is_min { min } else { max };
        if (min - want_min).abs() > VERIFIER_ABS
            || (max - want_max).abs() > VERIFIER_ABS
            || (at_anchor - center).abs() > ANCHOR_IS_EXTREMUM_ABS
        {
            failures.push(format!(
                "{name}: min {min:.8} (want {want_min}), max {max:.8} (want {want_max}), center {center:.8}"
            ));
        }
    }
    assert!(failures.is_empty(), "wrong numbers: {failures:#?}");
}

#[test]
fn the_refinement_never_hits_its_polish_cap() {
    // 극값 하나에 다듬은 후보 수의 최댓값과 그 시나리오.
    let mut most = (0usize, "");
    for (name, scenario) in scenarios() {
        let (out, extrema) =
            simulate_with_extrema(&scenario).unwrap_or_else(|v| panic!("{name}: rejected {v:?}"));
        assert!(
            !extrema.truncated,
            "{name}: the polish cap was hit, polished {:?} of candidates {:?}",
            extrema.polished, extrema.candidates
        );
        let polished = extrema.polished[0].max(extrema.polished[1]);
        println!(
            "polish {name}: polished {:?}, candidates {:?}, domain {:?}",
            extrema.polished, extrema.candidates, extrema.domain
        );
        if polished > most.0 {
            most = (polished, name);
        }

        // 영역 축소가 실제로 적용되는가. 2차원 주기 프리셋은 주기 축소, 라인 프리셋은
        // 축 불변 축소다. 1차원 탐색에는 주기 축소를 쓰지 않는다.
        let [dnx, dny] = out.meta.display_grid;
        let [x, y] = extrema.domain;
        match name {
            CONTACT_DEFAULT => assert!(
                x < dnx && y < dny,
                "{name}: no periodic reduction, domain {:?} on the display grid {dnx}x{dny}",
                extrema.domain
            ),
            DENSE_DEFAULT | ISO_DEFAULT => assert!(
                y == 1 && x == dnx,
                "{name}: unexpected domain {:?} on the display grid {dnx}x{dny}",
                extrema.domain
            ),
            _ => {}
        }
    }
    summary::record(Entry::report(
        "stats_extrema.polished_max",
        "IMG-03",
        &format!(
            "largest number of candidates polished for one extremum (min or max); at {}",
            most.1
        ),
        most.0 as f64,
        "오라클 시나리오 15개 (C-13)",
    ));
}
