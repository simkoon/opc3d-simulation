//! 고립 패턴의 결과가 고립된 패턴의 것인지 본다(CORE-CR-01).
//! 규약 C-05(퓨필), C-08(광원), C-10(푸는 타일과 알리는 타일), C-12(허용오차), C-13(통계).
//!
//! 고립 패턴을 주기 타일로 풀면 옆 타일의 크롬이 간섭한다. 광원이 좁을수록 멀리서도
//! 간섭한다. 같은 크기의 타일끼리 견주는 테스트는 이것을 볼 수 없다. 기준은 둘이다.
//!
//! 1. `support/standalone_f64.rs`: 타일도 FFT도 없는 연속 주파수 적분. 엔진의 코드를 쓰지
//!    않는다. 크롬의 자리만 엔진의 `mask_of`에서 읽는다(자리는 `tests/presets.rs`가 지킨다).
//! 2. 한 변 16384 nm의 큰 타일. 원래 퓨필(`|f| <= NA/lambda`에서 잘리는 것)을 쓴다. 엔진의
//!    `mask_spectrum`, `abbe_aerial`, `source_points`, `BandLimited`를 쓰므로 독립된 기준이
//!    아니다. 이 부품들은 `tests/analytic.rs`와 `tests/optics.rs`가 따로 확인한다.

mod support;

use litho_core::{
    BandLimited, Complex64, GridSpec, IsolatedSolve, Mask, OpticalConditions, OpticsInput,
    PresetId, Quality, Rect, Scenario, SimOutput, SourceShape, TileKind, abbe_aerial,
    abbe_isolated, mask_of, mask_spectrum, simulate, simulate_with_sampler, solve_of,
    source_points,
};
use support::standalone_f64::{Light, line_image, plane_image};
use support::summary::{Entry, record};
use support::tolerances::{CLEAR_FIELD_F32, ISOLATION_ABS, PREVIEW_ABS};

const O: OpticalConditions = OpticalConditions::ICCAD13;
/// 결과를 보장하는 영역의 반폭. 그 밖은 견주지 않는다.
const HALF_WINDOW_NM: f64 = 600.0;
/// 앱이 받는 타일과 표시 격자.
const TILE_NM: f64 = 4096.0;
const DISPLAY_N: usize = 480;

/// 패턴 하나와 광학 조건 하나.
#[derive(Clone, Copy)]
struct Case {
    name: &'static str,
    preset: PresetId,
    cd: f64,
    gap: Option<f64>,
    shape: SourceShape,
    /// `(안쪽, 바깥쪽)`
    sigma: (f64, f64),
    angle: f64,
    na: f64,
    defocus: f64,
}

impl Case {
    const fn at_default_optics(
        name: &'static str,
        preset: PresetId,
        cd: f64,
        gap: Option<f64>,
    ) -> Case {
        Case {
            name,
            preset,
            cd,
            gap,
            shape: SourceShape::Annular,
            sigma: (0.7, 0.9),
            angle: 35.0,
            na: 1.35,
            defocus: 0.0,
        }
    }

    fn scenario(&self) -> Scenario {
        Scenario {
            cd_nm: Some(self.cd),
            gap_nm: self.gap,
            optics: OpticsInput {
                shape: Some(self.shape),
                sigma_out: Some(self.sigma.1),
                sigma_in: Some(self.sigma.0),
                pole_angle: Some(self.angle),
                na: Some(self.na),
                defocus: Some(self.defocus),
                dose: None,
            },
            ..Scenario::of(self.preset)
        }
    }

    fn optics(&self) -> OpticalConditions {
        OpticalConditions {
            na: self.na,
            shape: self.shape,
            sigma_in: self.sigma.0,
            sigma_out: self.sigma.1,
            pole_angle_deg: self.angle,
            defocus_nm: self.defocus,
            ..O
        }
    }

    /// 기준이 읽는 광학 조건. 극의 축은 여기서 따로 적는다.
    fn light(&self) -> Light {
        Light {
            axes_deg: match self.shape {
                SourceShape::DipoleX => &[0.0, 180.0],
                SourceShape::DipoleY => &[90.0, 270.0],
                _ => &[],
            },
            angle_deg: self.angle,
            sigma_in: self.sigma.0,
            sigma_out: self.sigma.1,
            na: self.na,
            defocus_nm: self.defocus,
        }
    }

    fn chrome(&self) -> Vec<[f64; 4]> {
        let mask = mask_of(&self.scenario()).expect("a valid scenario");
        mask.rects()
            .iter()
            .map(|r| [r.x0, r.y0, r.x1, r.y1])
            .collect()
    }

    fn simulate(&self) -> SimOutput {
        let out = simulate(&self.scenario()).unwrap_or_else(|v| panic!("{}: {v:?}", self.name));
        assert_eq!(out.meta.tile_nm, [TILE_NM; 2], "{}", self.name);
        assert_eq!(out.meta.display_grid, [DISPLAY_N; 2], "{}", self.name);
        out
    }
}

const LINES: [Case; 4] = [
    Case::at_default_optics("iso 60, default", PresetId::IsoLine, 60.0, None),
    Case {
        shape: SourceShape::DipoleX,
        sigma: (0.88, 0.89),
        angle: 15.0,
        na: 0.87,
        defocus: -67.0,
        ..Case::at_default_optics(
            "iso 270, dipole x 0.88/0.89",
            PresetId::IsoLine,
            270.0,
            None,
        )
    },
    Case {
        shape: SourceShape::DipoleX,
        sigma: (0.90, 0.92),
        angle: 90.0,
        na: 0.60,
        ..Case::at_default_optics(
            "iso 673, dipole x 0.90/0.92",
            PresetId::IsoLine,
            673.0,
            None,
        )
    },
    Case {
        shape: SourceShape::DipoleX,
        sigma: (0.90, 0.91),
        angle: 21.0,
        na: 0.88,
        ..Case::at_default_optics(
            "iso 471, dipole x 0.90/0.91",
            PresetId::IsoLine,
            471.0,
            None,
        )
    },
];

/// 옆 타일의 크롬이 가장 가까운 조건. 타일 전체의 최소와 최대도 이 조건에서 본다.
const WIDE_LINE_END: Case = Case {
    shape: SourceShape::DipoleY,
    sigma: (0.90, 0.95),
    angle: 15.0,
    defocus: 200.0,
    ..Case::at_default_optics(
        "line end 400/400, dipole y 0.90/0.95",
        PresetId::LineEnd,
        400.0,
        Some(400.0),
    )
};

const PLANES: [Case; 6] = [
    Case::at_default_optics(
        "line end 60/100, default",
        PresetId::LineEnd,
        60.0,
        Some(100.0),
    ),
    Case::at_default_optics("L 60, default", PresetId::LShape, 60.0, None),
    Case {
        shape: SourceShape::DipoleX,
        sigma: (0.88, 0.89),
        angle: 15.0,
        na: 0.87,
        ..Case::at_default_optics(
            "line end 270/100, dipole x 0.88/0.89",
            PresetId::LineEnd,
            270.0,
            Some(100.0),
        )
    },
    Case {
        shape: SourceShape::DipoleX,
        sigma: (0.83, 0.84),
        angle: 15.0,
        na: 0.88,
        ..Case::at_default_optics(
            "line end 396/257, dipole x 0.83/0.84",
            PresetId::LineEnd,
            396.0,
            Some(257.0),
        )
    },
    WIDE_LINE_END,
    Case {
        shape: SourceShape::DipoleY,
        sigma: (0.90, 0.92),
        angle: 15.0,
        na: 0.89,
        defocus: 200.0,
        ..Case::at_default_optics("L 165, dipole y 0.90/0.92", PresetId::LShape, 165.0, None)
    },
];

/// 표시 표본 `i`의 자리(C-04).
fn display_nm(i: usize) -> f64 {
    -TILE_NM / 2.0 + (i as f64 + 0.5) * TILE_NM / DISPLAY_N as f64
}

/// 가운데 ±600 nm 안의 표시 표본 번호, `step`개마다 하나.
fn window(step: usize) -> Vec<usize> {
    (0..DISPLAY_N)
        .filter(|&i| display_nm(i).abs() <= HALF_WINDOW_NM)
        .step_by(step)
        .collect()
}

/// 모든 조건의 차를 재고 가장 큰 것을 남긴 뒤 단언한다.
fn judge(id: &str, metric: &str, basis: &str, limit: f64, errors: &[(&str, f64)]) {
    let mut worst = ("", 0.0);
    for &(name, error) in errors {
        println!("{id}: {name}: {error:.3e}");
        if error > worst.1 {
            worst = (name, error);
        }
    }
    record(Entry::at_most(
        id,
        "IMG-01",
        &format!("{metric}. largest at {}", worst.0),
        worst.1,
        limit,
        basis,
    ));
    let over: Vec<_> = errors.iter().filter(|e| e.1 > limit).collect();
    assert!(over.is_empty(), "{id}: over {limit:e}: {over:#?}");
}

const TILE_FREE: &str = "integral over continuous frequency, no tile, no FFT, no engine code \
                         (support/standalone_f64.rs)";

#[test]
fn an_isolated_line_images_like_a_line_that_stands_alone_c10() {
    let at = window(1);
    let xs: Vec<f64> = at.iter().map(|&i| display_nm(i)).collect();
    let errors = LINES.map(|case| {
        let out = case.simulate();
        let want = line_image(case.cd, &case.light(), 24_576, &xs);
        let row = &out.aerial[DISPLAY_N / 2 * DISPLAY_N..];
        let error = at
            .iter()
            .zip(&want)
            .map(|(&i, w)| (f64::from(row[i]) - w).abs())
            .fold(0.0, f64::max);
        (case.name, error)
    });
    judge(
        "isolation.line",
        "isolated line, display image within +-600 nm against the tile-free image",
        TILE_FREE,
        ISOLATION_ABS,
        &errors,
    );
}

/// 표시 영상과 기준의 가장 큰 차. `at`은 두 축에서 견준 표시 표본이다.
fn plane_error(aerial: &[f32], want: &[f64], at: &[usize]) -> f64 {
    let mut worst = 0.0f64;
    for (line, &iy) in want.chunks_exact(at.len()).zip(at) {
        for (w, &ix) in line.iter().zip(at) {
            worst = worst.max((f64::from(aerial[iy * DISPLAY_N + ix]) - w).abs());
        }
    }
    worst
}

const NODES: (usize, usize) = (56, 128);

#[test]
fn line_ends_and_ls_image_like_patterns_that_stand_alone_c10() {
    let at = window(5);
    let nm: Vec<f64> = at.iter().map(|&i| display_nm(i)).collect();
    let errors = PLANES.map(|case| {
        let out = case.simulate();
        let want = plane_image(&case.chrome(), &case.light(), 4608, &nm, &nm, NODES);
        (case.name, plane_error(&out.aerial, &want, &at))
    });
    judge(
        "isolation.plane",
        "line end and L shape, display image within +-600 nm (every fifth sample) against the \
         tile-free image",
        TILE_FREE,
        ISOLATION_ABS,
        &errors,
    );
}

/// 큰 타일에 원래 퓨필로 푼 영상의 가운데 4096 nm. 표시 격자를 `finer`배 조밀하게 뜬다.
/// 한 변의 표본은 `120 * tiles`개라서 표시 표본의 자리가 앱의 것과 같다.
fn on_a_large_tile(case: &Case, tiles: usize, count: usize, finer: usize) -> Vec<f32> {
    let optics = case.optics();
    let side = TILE_NM * tiles as f64;
    let n = 120 * tiles;
    let grid = GridSpec::new(side, side, n, n, TileKind::Isolated, &O).expect("a large tile");
    let chrome = case
        .chrome()
        .into_iter()
        .map(|[x0, y0, x1, y1]| Rect::new(x0, y0, x1, y1, Complex64::new(0.0, 0.0)))
        .collect();
    let mask = Mask::new(Complex64::new(1.0, 0.0), chrome, (side, side)).expect("the same mask");
    let spectrum = mask_spectrum(&mask, &grid, &optics);
    let image = abbe_aerial(&spectrum, &grid, &source_points(&optics, count), &optics);
    let wide = BandLimited::new(&image, n, n).upsample(4 * finer);
    let (all, kept) = (n * 4 * finer, DISPLAY_N * finer);
    let skip = (all - kept) / 2;
    (skip..skip + kept)
        .flat_map(|iy| &wide[iy * all + skip..iy * all + skip + kept])
        .copied()
        .collect()
}

const LARGE_TILE: &str = "the same patterns on a 16384 nm tile with the unmodified pupil and the \
                          same number of source points";

#[test]
fn line_ends_and_ls_match_a_large_tile_c10() {
    let at = window(1);
    let errors = std::thread::scope(|scope| {
        let runs = PLANES.map(|case| {
            let at = &at;
            scope.spawn(move || {
                let want: Vec<f64> = {
                    let large = on_a_large_tile(&case, 4, 1152, 1);
                    at.iter()
                        .flat_map(|iy| at.iter().map(move |ix| iy * DISPLAY_N + ix))
                        .map(|k| f64::from(large[k]))
                        .collect()
                };
                (case.name, plane_error(&case.simulate().aerial, &want, at))
            })
        });
        runs.map(|run| run.join().expect("large tile"))
    });
    judge(
        "isolation.large_tile",
        "line end and L shape, display image within +-600 nm against a 16384 nm tile",
        LARGE_TILE,
        ISOLATION_ABS,
        &errors,
    );
}

/// 화면의 최솟값과 최댓값은 타일 전체의 것이다(C-13). 라인 엔드의 크롬은 타일 끝 350 nm
/// 앞까지 가므로 ±600 nm만 맞아서는 모자라다.
#[test]
fn the_extremes_of_the_whole_tile_match_a_large_tile_c10_c13() {
    let stats = WIDE_LINE_END.simulate().stats;
    let large = on_a_large_tile(&WIDE_LINE_END, 4, 1152, 2);
    let low = large.iter().copied().fold(f32::MAX, f32::min);
    let high = large.iter().copied().fold(f32::MIN, f32::max);
    println!("min {} vs {low}, max {} vs {high}", stats.min, stats.max);
    judge(
        "isolation.whole_tile_extremes",
        "line end 400/400, stats.min and stats.max against the same region of a 16384 nm tile",
        LARGE_TILE,
        ISOLATION_ABS,
        &[
            ("min", f64::from((stats.min - low).abs())),
            ("max", f64::from((stats.max - high).abs())),
        ],
    );
}

/// 미리보기도 같은 방식으로 푼다. 한도는 색 다섯 칸이다(C-12).
#[test]
fn previews_of_isolated_patterns_stay_near_the_final_image_c12() {
    let errors: Vec<(&str, f64)> = LINES
        .iter()
        .chain(&PLANES)
        .map(|case| {
            let (preview, _) = simulate_with_sampler(&case.scenario(), Quality::Preview).unwrap();
            let error = preview
                .aerial
                .iter()
                .zip(&case.simulate().aerial)
                .map(|(a, b)| f64::from((a - b).abs()))
                .fold(0.0, f64::max);
            (case.name, error)
        })
        .collect();
    judge(
        "isolation.preview",
        "preview against final, whole display image, isolated patterns with narrow sources",
        "five steps of the colour scale (C-12)",
        PREVIEW_ABS,
        &errors,
    );
}

/// 두 푸는 타일의 차의 상한. 타일이 결과에 남아 있으면 크기를 바꿀 때 영상이 달라진다.
const TWO_TILES_ABS: f64 = 1e-3;

/// 프리셋의 타일보다 큰 타일. 픽셀은 같다.
fn larger(solve: IsolatedSolve) -> IsolatedSolve {
    let more = |nm: f64| nm + 2048.0;
    match solve {
        IsolatedSolve::Row { lx_nm } => IsolatedSolve::Row { lx_nm: more(lx_nm) },
        IsolatedSolve::Plane {
            lx_nm,
            ly_nm,
            max_ramp_nm,
        } => IsolatedSolve::Plane {
            lx_nm: more(lx_nm),
            ly_nm: more(ly_nm),
            max_ramp_nm,
        },
    }
}

/// 같은 패턴을 다른 크기의 타일에서 풀어도 같다. 기준 없이 타일의 흔적만 본다.
///
/// 고립 라인 CD 471은 이 한도를 지키지 못한다. 한 줄 타일은 원래 퓨필을 쓰므로 옆 타일의
/// 간섭이 타일 길이에 반비례해 줄 뿐이고, 이 조건에서는 32768 nm에서도 1.7e-3이 남는다
/// (`isolation.line`). 두 타일의 차도 그 크기다(1.6e-3). 한도를 올리거나 조건을 빼지 않고,
/// 이 조건만 결과의 허용오차 `ISOLATION_ABS`로 따로 판정한다.
#[test]
fn the_size_of_the_solve_tile_does_not_show_c10() {
    let window = GridSpec::isolated(&O).unwrap();
    let n = window.nx();
    let kept: Vec<usize> = (0..n)
        .filter(|&i| {
            (-TILE_NM / 2.0 + (i as f64 + 0.5) * TILE_NM / n as f64).abs() <= HALF_WINDOW_NM
        })
        .collect();
    let (slow, errors): (Vec<_>, Vec<_>) = LINES
        .iter()
        .chain(&PLANES)
        .map(|case| {
            let mask = mask_of(&case.scenario()).unwrap();
            let optics = case.optics();
            let sources = source_points(&optics, 768);
            let solve = solve_of(case.preset).expect("an isolated preset");
            let [a, b] = [solve, larger(solve)]
                .map(|solve| abbe_isolated(&mask, &window, solve, &sources, &optics).unwrap());
            let mut worst = 0.0f64;
            for iy in &kept {
                for ix in &kept {
                    let k = iy * n + ix;
                    worst = worst.max(f64::from((a[k] - b[k]).abs()));
                }
            }
            (case.name, worst)
        })
        .partition(|&(name, _)| name == LINES[3].name);
    let metric = "isolated patterns within +-600 nm, on the solve tile and on one 2048 nm larger";
    judge(
        "isolation.two_tiles",
        metric,
        "the image of an isolated pattern has no tile in it",
        TWO_TILES_ABS,
        &errors,
    );
    judge(
        "isolation.two_tiles_slowest",
        metric,
        "the one condition where the row tile leaves more than 1e-3 (C-10)",
        ISOLATION_ABS,
        &slow,
    );
}

/// 크롬이 없으면 도달을 제한한 퓨필로 풀어도 clear field는 1이다. 바탕이 원래 퓨필을 지나기
/// 때문이다. sigma 0.95의 빛은 부드러운 가장자리에 걸치므로, 바탕도 같은 퓨필로 풀면 여기서
/// 1보다 작아진다.
#[test]
fn the_clear_field_is_one_with_the_limited_pupil_c05() {
    let window = GridSpec::isolated(&O).unwrap();
    let clear = Mask::new(Complex64::new(1.0, 0.0), vec![], (TILE_NM, TILE_NM)).unwrap();
    let shapes = [
        SourceShape::Conventional,
        SourceShape::Annular,
        SourceShape::DipoleX,
        SourceShape::DipoleY,
        SourceShape::Cquad,
        SourceShape::Quasar,
    ];
    let mut errors = Vec::new();
    for (name, defocus_nm) in [("z 0", 0.0), ("z -200", -200.0), ("z 200", 200.0)] {
        let mut worst = 0.0f64;
        for shape in shapes {
            for preset in [PresetId::LineEnd, PresetId::LShape] {
                let optics = OpticalConditions {
                    shape,
                    sigma_out: 0.95,
                    defocus_nm,
                    ..O
                };
                let sources = source_points(&optics, 192);
                let solve = solve_of(preset).unwrap();
                let image = abbe_isolated(&clear, &window, solve, &sources, &optics).unwrap();
                for v in image {
                    if defocus_nm == 0.0 {
                        assert_eq!(v, 1.0, "{shape:?}, {preset:?}");
                    }
                    worst = worst.max((f64::from(v) - 1.0).abs());
                }
            }
        }
        errors.push((name, worst));
    }
    judge(
        "isolation.clear_field",
        "max |I - 1| without chrome, sigma 0.95, 6 shapes, the solves of the line end and the L",
        "C-05: the background goes through the unmodified pupil",
        CLEAR_FIELD_F32,
        &errors,
    );
}

/// 기준이 스스로 수렴했는지 본다. 조건은 라인 엔드의 가장 좁은 광원이다.
#[test]
fn the_tile_free_reference_has_converged() {
    let case = PLANES[2];
    let nm = [-554.7, -200.0, 0.0, 85.0, 300.0, 600.0];
    let solve = |count, nodes| plane_image(&case.chrome(), &case.light(), count, &nm, &nm, nodes);
    let gap = |a: &[f64], b: &[f64]| {
        let pairs = a.iter().zip(b);
        pairs.map(|(a, b)| (a - b).abs()).fold(0.0, f64::max)
    };
    let nodes = gap(&solve(512, NODES), &solve(512, (112, 256)));
    let points = gap(&solve(4608, NODES), &solve(18_432, NODES));
    println!("twice the nodes {nodes:.2e}, four times the source points {points:.2e}");
    assert!(nodes < 1e-9, "{nodes:e}");
    assert!(points < 4e-4, "{points:e}");
}
