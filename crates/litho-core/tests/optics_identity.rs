//! 기본 광학의 영상이 Phase 1의 풀이와 같은지 본다(D-15). 풀이 함수와 주기 패턴은 비트까지
//! 같아야 한다. 고립 패턴은 이제 더 큰 타일에서 풀므로(C-10) 차가 `ISOLATED_ABS` 안인지 본다.
//! 규약 C-02(FFT 정규화), C-08(퓨필과 광원), C-10(콘택의 한 주기 풀이).
//!
//! 커밋한 해시와 비교하지 않는다. rustfft는 CPU마다 다른 SIMD 경로를 고르므로 한 기계의
//! 해시가 다른 기계에서 다를 수 있다. 옛 풀이(`support/legacy_abbe.rs`)를 같은 기계에서
//! 함께 돌려 비교한다. 풀이 함수의 비교에는 허용오차가 없다. 모든 값을 `f32::to_bits`로
//! 비교한다. `simulate`의 비교에는 예외가 둘 있다.
//!
//! * 콘택 두 시나리오는 `CELL_ABS` 안이면 통과한다. `simulate`가 콘택을 한 주기만 풀어 FFT
//!   길이가 타일 풀이와 다르기 때문이다(조사에서 1.7e-7 이하로 쟀다. 여기의 더 큰
//!   치수에서는 4.2e-7까지 나온다).
//! * 고립 패턴 세 시나리오는 가운데 ±600 nm에서 `ISOLATED_ABS` 안이면 통과한다. 옛 풀이는
//!   옆 타일의 크롬이 간섭한 영상이라 같으면 안 된다. 어느 쪽이 맞는지는
//!   `tests/isolation.rs`가 타일 없는 기준으로 본다.

mod support;

use litho_core::optics::{
    CONTACT_FINE_PITCH_MAX_NM, SOURCES_2D, SOURCES_CONTACT_COARSE, SOURCES_CONTACT_FINE,
    SOURCES_LINE,
};
use litho_core::presets::PITCH_DEFAULT_NM;
use litho_core::{
    BandLimited, DISPLAY_UPSAMPLE, GridSpec, ISOLATED_HALF_WINDOW_NM, ISOLATED_TILE_NM, Mask,
    OpticalConditions, OpticsInput, PresetId, Scenario, SourcePoint, Spectrum, abbe_aerial,
    annular_points, mask_of, mask_spectrum, simulate, solve_of, source_points,
};
use support::legacy_abbe::legacy_abbe_aerial;

const O: OpticalConditions = OpticalConditions::ICCAD13;
/// 셀 풀이와 타일 풀이의 절대 차 상한(clear field = 1). 두 풀이는 FFT 길이가 달라
/// 비트까지 같지 않다. 조사에서 1.7e-7 이하로 쟀고, `unit_cell`의 네 치수에서는 4.2e-7까지
/// 나왔다.
const CELL_ABS: f64 = 1e-6;
/// 기본 광학에서 고립 패턴의 옛 풀이(4096 nm 주기 타일)와 지금 풀이의 절대 차 상한. 옛 풀이의
/// 타일 오차가 이 크기다. 가운데 ±600 nm에서 라인 엔드 1.37e-3, L 5.7e-4, 고립 라인
/// 2.5e-4로 쟀다.
const ISOLATED_ABS: f64 = 1.5e-3;

/// 비교하는 시나리오: 이름, 프리셋, 피치, CD, 간격.
type Case = (
    &'static str,
    PresetId,
    Option<f64>,
    Option<f64>,
    Option<f64>,
);

const CASES: [Case; 7] = [
    (
        "dense_ls 120/60",
        PresetId::DenseLs,
        Some(120.0),
        Some(60.0),
        None,
    ),
    (
        "dense_ls 80/40",
        PresetId::DenseLs,
        Some(80.0),
        Some(40.0),
        None,
    ),
    ("iso_line 60", PresetId::IsoLine, None, Some(60.0), None),
    (
        "line_end 60/100",
        PresetId::LineEnd,
        None,
        Some(60.0),
        Some(100.0),
    ),
    (
        "contact_array 120/60",
        PresetId::ContactArray,
        Some(120.0),
        Some(60.0),
        None,
    ),
    (
        "contact_array 935/590",
        PresetId::ContactArray,
        Some(935.0),
        Some(590.0),
        None,
    ),
    ("l_shape 60", PresetId::LShape, None, Some(60.0), None),
];

fn scenario_of(&(_, preset, pitch_nm, cd_nm, gap_nm): &Case) -> Scenario {
    Scenario {
        pitch_nm,
        cd_nm,
        gap_nm,
        ..Scenario::of(preset)
    }
}

/// 접점 배열에서 엔진이 `source_points`에 요청하는 점 수(C-08).
fn contact_count(pitch_nm: f64) -> usize {
    if pitch_nm <= CONTACT_FINE_PITCH_MAX_NM {
        SOURCES_CONTACT_FINE
    } else {
        SOURCES_CONTACT_COARSE
    }
}

/// 지금 엔진이 `simulate`에서 만드는 것과 같은 광원점.
fn engine_points(case: &Case) -> Vec<SourcePoint> {
    let count = match case.1 {
        PresetId::DenseLs | PresetId::IsoLine => SOURCES_LINE,
        PresetId::ContactArray => contact_count(case.2.unwrap_or(PITCH_DEFAULT_NM)),
        _ => SOURCES_2D,
    };
    source_points(&O, count)
}

/// 풀이 함수끼리 견주는 광원점. 점 수와 무관한 비교라 768점(주기)과 144점(고립)을 둔다.
fn solver_points(case: &Case) -> Vec<SourcePoint> {
    let (rings, angles) = match case.1 {
        PresetId::DenseLs | PresetId::ContactArray => (12, 64),
        _ => (6, 24),
    };
    annular_points(O.sigma_in, O.sigma_out, rings, angles, O.pupil_radius())
}

/// 지금 엔진이 `simulate`에서 만드는 것과 같은 격자와 스펙트럼.
fn inputs(case: &Case) -> (GridSpec, Spectrum) {
    let s = scenario_of(case);
    let periodic = matches!(s.preset, PresetId::DenseLs | PresetId::ContactArray);
    let grid = if periodic {
        GridSpec::periodic(s.pitch_nm.unwrap_or(PITCH_DEFAULT_NM), &O)
    } else {
        GridSpec::isolated(&O)
    }
    .expect("the grid of a valid scenario");
    let mask = mask_of(&s).expect("a valid scenario");
    let spectrum = mask_spectrum(&mask, &grid, &O);
    (grid, spectrum)
}

/// 비트가 다른 첫 픽셀의 번호와 두 값. 모두 같으면 `None`이다.
fn first_bit_difference(a: &[f32], b: &[f32]) -> Option<(usize, f32, f32)> {
    assert_eq!(a.len(), b.len(), "the images have different sizes");
    a.iter()
        .zip(b)
        .enumerate()
        .find(|(_, (x, y))| x.to_bits() != y.to_bits())
        .map(|(i, (&x, &y))| (i, x, y))
}

fn assert_same_bits(name: &str, got: &[f32], legacy: &[f32]) {
    if let Some((i, g, l)) = first_bit_difference(got, legacy) {
        panic!(
            "{name}: pixel {i} differs: {g:e} (0x{:08x}) vs legacy {l:e} (0x{:08x})",
            g.to_bits(),
            l.to_bits()
        );
    }
}

/// 고립 패턴의 결과를 보장하는 가운데 ±600 nm에서 두 표시 영상의 가장 큰 차.
fn window_difference(a: &[f32], b: &[f32]) -> f64 {
    assert_eq!(a.len(), b.len(), "the images have different sizes");
    let n = a.len().isqrt();
    let inside = |i: usize| {
        let at = ((i as f64 + 0.5) / n as f64 - 0.5) * ISOLATED_TILE_NM;
        at.abs() <= ISOLATED_HALF_WINDOW_NM
    };
    (0..n * n)
        .filter(|k| inside(k % n) && inside(k / n))
        .map(|k| f64::from((a[k] - b[k]).abs()))
        .fold(0.0, f64::max)
}

#[test]
fn solver_matches_the_legacy_bits() {
    for case in &CASES {
        let (grid, spectrum) = inputs(case);
        let sources = solver_points(case);
        let got = abbe_aerial(&spectrum, &grid, &sources, &O);
        let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
        assert_same_bits(case.0, &got, &legacy);
    }
}

#[test]
fn simulate_matches_the_legacy_path() {
    for case in &CASES {
        let (grid, spectrum) = inputs(case);
        let sources = engine_points(case);
        let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
        let band = BandLimited::new(&legacy, grid.nx(), grid.ny());
        let display = band.upsample(DISPLAY_UPSAMPLE);
        let center = band.sample(grid.lx_nm(), grid.ly_nm(), 0.0, 0.0);

        let out = simulate(&scenario_of(case)).expect("a valid scenario");
        assert_eq!(out.meta.source_points, sources.len(), "{}", case.0);
        if case.1 == PresetId::ContactArray {
            assert_eq!(out.aerial.len(), display.len(), "{}", case.0);
            let worst = out
                .aerial
                .iter()
                .zip(&display)
                .map(|(&a, &b)| f64::from((a - b).abs()))
                .fold(f64::from((out.stats.center - center).abs()), f64::max);
            assert!(worst <= CELL_ABS, "{}: {worst:e}", case.0);
        } else if solve_of(case.1).is_some() {
            let worst = window_difference(&out.aerial, &display)
                .max(f64::from((out.stats.center - center).abs()));
            println!("{}: against the old periodic tile {worst:.3e}", case.0);
            assert!(worst <= ISOLATED_ABS, "{}: {worst:e}", case.0);
        } else {
            assert_same_bits(case.0, &out.aerial, &display);
            assert_eq!(
                out.stats.center.to_bits(),
                center.to_bits(),
                "{}: center {:e} vs legacy {center:e}",
                case.0,
                out.stats.center
            );
        }
    }
}

#[test]
fn the_comparison_sees_one_ulp() {
    let (grid, spectrum) = inputs(&CASES[0]);
    let sources = solver_points(&CASES[0]);
    let legacy = legacy_abbe_aerial(&spectrum, &grid, &sources, &O);
    assert_eq!(first_bit_difference(&legacy, &legacy), None);

    let at = legacy.len() / 2 + 3;
    let mut off = legacy.clone();
    off[at] = f32::from_bits(off[at].to_bits() ^ 1);
    assert_eq!(
        first_bit_difference(&off, &legacy),
        Some((at, off[at], legacy[at]))
    );
}

/// 콘택은 한 주기만 풀고 계수를 타일로 옮긴다(C-10). 타일 전체를 푼 결과와 견준다.
mod unit_cell {
    use super::*;
    use litho_core::{SourceShape, abbe_unit_cell};

    /// 점 수와 무관한 검사에 쓰는 점 수.
    const FEW_POINTS: usize = 768;
    /// `(피치, CD)` nm. 셀 표본 수는 4, 5, 14, 27이다.
    const CONTACTS: [(f64, f64); 4] = [
        (120.0, 60.0),
        (156.0, 137.0),
        (480.0, 240.0),
        (955.0, 480.0),
    ];

    fn optics_cases() -> [(&'static str, OpticalConditions); 4] {
        let dipole = OpticalConditions {
            shape: SourceShape::DipoleX,
            ..O
        };
        let defocused = |o: OpticalConditions| OpticalConditions {
            defocus_nm: 200.0,
            ..o
        };
        [
            ("annular z0", O),
            ("dipole_x z0", dipole),
            ("annular z200", defocused(O)),
            ("dipole_x z200", defocused(dipole)),
        ]
    }

    fn contact(pitch: f64, cd: f64, optics: &OpticalConditions) -> Scenario {
        Scenario {
            pitch_nm: Some(pitch),
            cd_nm: Some(cd),
            optics: OpticsInput {
                shape: Some(optics.shape),
                defocus: Some(optics.defocus_nm),
                ..OpticsInput::default()
            },
            ..Scenario::of(PresetId::ContactArray)
        }
    }

    /// 타일 전체를 푼 결과: 표시 배열과 통계 `[최소, 최대, 중심]`.
    fn tile_solution(
        grid: &GridSpec,
        mask: &Mask,
        optics: &OpticalConditions,
        sources: &[SourcePoint],
    ) -> (Vec<f32>, [f32; 3]) {
        let spectrum = mask_spectrum(mask, grid, optics);
        let aerial = abbe_aerial(&spectrum, grid, sources, optics);
        let band = BandLimited::new(&aerial, grid.nx(), grid.ny());
        let display = band.upsample(DISPLAY_UPSAMPLE);
        let center = band.sample(grid.lx_nm(), grid.ly_nm(), 0.0, 0.0);
        let e = band.extrema(&display, DISPLAY_UPSAMPLE, grid.repeats());
        (display, [e.min.min(center), e.max.max(center), center])
    }

    fn max_diff(a: &[f32], b: &[f32]) -> f64 {
        assert_eq!(a.len(), b.len(), "the images have different sizes");
        a.iter()
            .zip(b)
            .map(|(&x, &y)| f64::from((x - y).abs()))
            .fold(0.0, f64::max)
    }

    #[test]
    fn the_unit_cell_solution_matches_the_tile_solution() {
        let mut worst = 0.0f64;
        for (pitch, cd) in CONTACTS {
            for (name, optics) in optics_cases() {
                let s = contact(pitch, cd, &optics);
                let out = simulate(&s).expect("a valid contact array");
                let grid = GridSpec::periodic(pitch, &O).unwrap();
                // `source_points`는 요청한 수의 근처를 준다. 엔진이 요청한 수를 그대로 준다.
                let sources = source_points(&optics, contact_count(pitch));
                assert_eq!(sources.len(), out.meta.source_points, "{pitch}/{cd} {name}");
                let mask = mask_of(&s).unwrap();
                let (display, stats) = tile_solution(&grid, &mask, &optics, &sources);
                let got = [out.stats.min, out.stats.max, out.stats.center];
                let diff = max_diff(&out.aerial, &display).max(max_diff(&got, &stats));
                println!("contact {pitch}/{cd} {name}: cell - tile {diff:.3e}");
                worst = worst.max(diff);
                assert!(diff <= CELL_ABS, "contact {pitch}/{cd} {name}: {diff:e}");

                // 격자와 표시 격자는 타일의 것 그대로다.
                let (nx, ny) = (grid.nx(), grid.ny());
                assert_eq!(out.meta.grid, [nx, ny]);
                assert_eq!(
                    out.meta.display_grid,
                    [nx * DISPLAY_UPSAMPLE, ny * DISPLAY_UPSAMPLE]
                );
                assert_eq!(out.meta.pixel_nm, grid.pixel_nm().0);
            }
        }
        println!("contact cell - tile, worst {worst:.3e}");
    }

    /// 음성 대조. 셀의 표본 위치가 x로 반 픽셀 어긋나면 같은 비교에서 실패한다.
    #[test]
    fn a_half_pixel_shift_of_the_cell_samples_fails_the_same_comparison() {
        for (pitch, cd) in CONTACTS {
            let grid = GridSpec::periodic(pitch, &O).unwrap();
            let mask = mask_of(&contact(pitch, cd, &O)).unwrap();
            let sources = source_points(&O, FEW_POINTS);
            let (display, _) = tile_solution(&grid, &mask, &O, &sources);
            let cell = abbe_unit_cell(&mask, &sources, &O, O.na).unwrap();
            let m = cell.samples;
            let compare = |image: &[f32]| {
                let band =
                    BandLimited::from_unit_cell(image, m, grid.repeats(), grid.nx(), grid.ny());
                max_diff(&band.upsample(DISPLAY_UPSAMPLE), &display)
            };
            let right = compare(&cell.intensity);
            assert!(right <= CELL_ABS, "{pitch}/{cd}: {right:e}");

            let band = BandLimited::new(&cell.intensity, m, m);
            let px = pitch / m as f64;
            let centre = |i: usize| -pitch / 2.0 + (i as f64 + 0.5) * px;
            let shifted: Vec<f32> = (0..m * m)
                .map(|k| band.sample(pitch, pitch, centre(k % m) + px / 2.0, centre(k / m)))
                .collect();
            let wrong = compare(&shifted);
            println!("contact {pitch}/{cd}: half-pixel shift {wrong:.3e}");
            assert!(wrong > 100.0 * CELL_ABS, "{pitch}/{cd}: {wrong:e}");
        }
    }

    #[test]
    fn the_cell_samples_cover_the_intensity_band() {
        let sources = source_points(&O, FEW_POINTS);
        for (pitch, samples) in [(60.0, 4), (120.0, 4), (156.0, 5), (480.0, 14), (955.0, 27)] {
            let mask = mask_of(&contact(pitch, pitch / 2.0, &O)).unwrap();
            let cell = abbe_unit_cell(&mask, &sources, &O, O.na).unwrap();
            assert_eq!(cell.samples, samples, "pitch {pitch}");
            assert_eq!(cell.intensity.len(), samples * samples, "pitch {pitch}");
        }
    }
}
