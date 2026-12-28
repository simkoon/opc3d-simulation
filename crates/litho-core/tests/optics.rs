//! 광학 조건을 바꿨을 때의 검증: 조명 형태의 광원점, clear field, 방향별 해상 한계, 디포커스,
//! 광원 구적. 규약 C-05(주파수와 퓨필 조건), C-08(광원), C-12(허용오차).
//!
//! `orders` 모듈은 퓨필 뷰의 데이터(C-15)를 본다. 모든 테스트는 단언하기
//! 전에 `support::summary::record`로 잰 값과 통과 기준을 남긴다.

mod support;

use litho_core::{
    Complex64, GridSpec, Mask, OpticalConditions, Rect, SourcePoint, SourceShape, abbe_aerial,
    mask_spectrum, source_points,
};
use support::summary::{self, Entry};
use support::tolerances as tol;

const O: OpticalConditions = OpticalConditions::ICCAD13;
const REQ: &str = "IMG-01";

const SHAPES: [SourceShape; 6] = [
    SourceShape::Conventional,
    SourceShape::Annular,
    SourceShape::DipoleX,
    SourceShape::DipoleY,
    SourceShape::Cquad,
    SourceShape::Quasar,
];

/// ICCAD-13에서 조명만 바꾼 광학.
fn lit(
    shape: SourceShape,
    sigma_in: f64,
    sigma_out: f64,
    pole_angle_deg: f64,
) -> OpticalConditions {
    OpticalConditions {
        shape,
        sigma_in,
        sigma_out,
        pole_angle_deg,
        ..O
    }
}

/// 기본 시그마(0.7/0.9)와 열림각(35도)의 형태.
fn shaped(shape: SourceShape) -> OpticalConditions {
    OpticalConditions { shape, ..O }
}

/// 영상의 `max - min`.
fn contrast(image: &[f32]) -> f64 {
    let (mut lo, mut hi) = (f32::MAX, f32::MIN);
    for &v in image {
        lo = lo.min(v);
        hi = hi.max(v);
    }
    f64::from(hi - lo)
}

/// 주기 마스크 하나를 주어진 광학과 광원점 수로 푼다.
fn image(mask: &Mask, grid: &GridSpec, optics: &OpticalConditions, count: usize) -> Vec<f32> {
    let spectrum = mask_spectrum(mask, grid, optics);
    abbe_aerial(&spectrum, grid, &source_points(optics, count), optics)
}

const CLEAR: Complex64 = Complex64::new(1.0, 0.0);
const CHROME: Complex64 = Complex64::new(0.0, 0.0);

/// 밝은 바탕의 밀집 L/S, CD = P/2. `vertical`이면 세로 라인(x 방향으로 변한다).
fn lines(pitch: f64, vertical: bool) -> Mask {
    let (half, cd) = (pitch / 2.0, pitch / 4.0);
    let line = if vertical {
        Rect::new(-cd, -half, cd, half, CHROME)
    } else {
        Rect::new(-half, -cd, half, cd, CHROME)
    };
    Mask::new(CLEAR, vec![line], (pitch, pitch)).expect("line mask")
}

/// 어두운 바탕의 정사각 접점 배열, CD = 0.55 P.
fn holes(pitch: f64) -> Mask {
    let h = 0.275 * pitch;
    let hole = Rect::new(-h, -h, h, h, CLEAR);
    Mask::new(CHROME, vec![hole], (pitch, pitch)).expect("hole mask")
}

mod source {
    //! 여섯 형태의 광원점. see docs/CONVENTIONS.md C-08.
    use super::*;

    /// 무게 합의 오차. 보정 합(Neumaier)으로 더해 저장된 무게 자체를 본다.
    fn weight_error(points: &[SourcePoint]) -> f64 {
        let (mut s, mut c) = (0.0f64, 0.0f64);
        for q in points {
            let t = s + q.w;
            c += if s.abs() >= q.w.abs() {
                (s - t) + q.w
            } else {
                (q.w - t) + s
            };
            s = t;
        }
        (s + c - 1.0).abs()
    }

    /// 시험하는 (안쪽, 바깥쪽, 열림각). 좁은 극에 넓은 띠, 넓은 극에 좁은 띠를 함께 본다.
    const SETTINGS: [(f64, f64, f64); 5] = [
        (0.7, 0.9, 35.0),
        (0.3, 0.95, 15.0),
        (0.0, 0.30, 90.0),
        (0.89, 0.90, 90.0),
        (0.2, 0.6, 60.0),
    ];

    const COUNTS: [usize; 4] = [144, 768, 1140, 6144];

    #[test]
    fn names_axes_and_inner_sigma_c08() {
        let names = [
            "conventional",
            "annular",
            "dipole_x",
            "dipole_y",
            "cquad",
            "quasar",
        ];
        for (shape, name) in SHAPES.iter().zip(names) {
            assert_eq!(
                serde_json::to_string(shape).unwrap(),
                format!("\"{name}\""),
                "{shape:?}"
            );
            let back: SourceShape = serde_json::from_str(&format!("\"{name}\"")).unwrap();
            assert_eq!(back, *shape);
        }
        assert!(SourceShape::Conventional.pole_axes_deg().is_empty());
        assert!(SourceShape::Annular.pole_axes_deg().is_empty());
        assert_eq!(SourceShape::DipoleX.pole_axes_deg(), [0.0, 180.0]);
        assert_eq!(SourceShape::DipoleY.pole_axes_deg(), [90.0, 270.0]);
        assert_eq!(
            SourceShape::Cquad.pole_axes_deg(),
            [0.0, 90.0, 180.0, 270.0]
        );
        assert_eq!(
            SourceShape::Quasar.pole_axes_deg(),
            [45.0, 135.0, 225.0, 315.0]
        );
        for shape in SHAPES {
            assert_eq!(shape.has_sigma_in(), shape != SourceShape::Conventional);
        }
        assert_eq!(O.shape, SourceShape::Annular);
        assert_eq!(O.pole_angle_deg, 35.0);
    }

    #[test]
    fn weights_radii_and_pole_angles_c08() {
        let mut worst = 0.0f64;
        for shape in SHAPES {
            for (sigma_in, sigma_out, angle) in SETTINGS {
                for count in COUNTS {
                    let o = lit(shape, sigma_in, sigma_out, angle);
                    let points = source_points(&o, count);
                    let tag = format!("{shape:?} {sigma_in}/{sigma_out} {angle} S {count}");
                    worst = worst.max(weight_error(&points));
                    let low = if shape.has_sigma_in() { sigma_in } else { 0.0 };
                    let rp = o.pupil_radius();
                    for q in &points {
                        assert!(q.w > 0.0, "{tag}: weight {}", q.w);
                        let r = q.fx.hypot(q.fy) / rp;
                        assert!(
                            r >= low - 1e-12 && r <= sigma_out + 1e-12,
                            "{tag}: radius {r}"
                        );
                        let axes = shape.pole_axes_deg();
                        if !axes.is_empty() {
                            let phi = q.fy.atan2(q.fx).to_degrees();
                            let off = axes
                                .iter()
                                .map(|a| ((phi - a + 540.0) % 360.0 - 180.0).abs())
                                .fold(f64::MAX, f64::min);
                            assert!(off < angle / 2.0, "{tag}: {off} deg from the pole axis");
                        }
                    }
                    // 요청한 수의 근처다. 링과 각도의 곱이라 딱 맞지는 않는다.
                    let ratio = points.len() as f64 / count as f64;
                    assert!((0.75..=1.25).contains(&ratio), "{tag}: {}", points.len());
                }
            }
        }
        summary::record(Entry::at_most(
            "optics_source_weight_sum",
            REQ,
            "max |sum of weights - 1| (compensated), 6 shapes x 5 settings x 4 source counts",
            worst,
            1e-15,
            "C-08: the weights of one source add up to 1",
        ));
        assert!(worst <= 1e-15, "{worst:e}");
    }

    fn contains(points: &[SourcePoint], fx: f64, fy: f64, w: f64, tol: f64) -> bool {
        points
            .iter()
            .any(|q| (q.fx - fx).abs() < tol && (q.fy - fy).abs() < tol && (q.w - w).abs() < 1e-15)
    }

    #[test]
    fn flips_and_transpose_c08() {
        for shape in SHAPES {
            for (sigma_in, sigma_out, angle) in SETTINGS {
                for count in [144, 768] {
                    let o = lit(shape, sigma_in, sigma_out, angle);
                    let points = source_points(&o, count);
                    let tol = 1e-12 * o.pupil_radius();
                    let transposed = match shape {
                        SourceShape::DipoleX => Some(SourceShape::DipoleY),
                        SourceShape::DipoleY => Some(SourceShape::DipoleX),
                        _ => None,
                    };
                    let other = match transposed {
                        Some(s) => source_points(&lit(s, sigma_in, sigma_out, angle), count),
                        None => points.clone(),
                    };
                    assert_eq!(other.len(), points.len());
                    let tag = format!("{shape:?} {sigma_in}/{sigma_out} {angle} S {count}");
                    for q in &points {
                        assert!(contains(&points, -q.fx, q.fy, q.w, tol), "{tag}: x flip");
                        assert!(contains(&points, q.fx, -q.fy, q.w, tol), "{tag}: y flip");
                        assert!(contains(&other, q.fy, q.fx, q.w, tol), "{tag}: transpose");
                    }
                }
            }
        }
    }

    /// 링마다 무게가 같고, 링 수가 극의 가로세로 비를 따른다.
    #[test]
    fn pole_rings_follow_the_aspect_ratio_c08() {
        // (안쪽, 바깥쪽, 열림각, 요청 S, 기대 링 수, 링당 점 수 n)
        let cases = [
            (0.7, 0.9, 35.0, 768, 16, 24),
            (0.3, 0.95, 15.0, 6144, 144, 21),
            // 식이 1을 주는 얇은 띠는 아래쪽 묶음 2링이 된다.
            (0.899, 0.90, 90.0, 768, 2, 192),
        ];
        for (sigma_in, sigma_out, angle, count, rings, n) in cases {
            let o = lit(SourceShape::DipoleX, sigma_in, sigma_out, angle);
            let points = source_points(&o, count);
            // 한 극(오른쪽)의 점을 반지름으로 묶는다.
            let mut by_radius: Vec<(f64, usize, f64)> = Vec::new();
            for q in points.iter().filter(|q| q.fx > 0.0) {
                let r = q.fx.hypot(q.fy);
                match by_radius.iter_mut().find(|g| (g.0 - r).abs() < 1e-12) {
                    Some(g) => {
                        g.1 += 1;
                        g.2 += q.w;
                    }
                    None => by_radius.push((r, 1, q.w)),
                }
            }
            by_radius.sort_by(|a, b| a.0.total_cmp(&b.0));
            assert_eq!(by_radius.len(), rings, "{sigma_in}/{sigma_out} {angle}");
            for (j, &(_, size, weight)) in by_radius.iter().enumerate() {
                assert_eq!(size, n + j % 2, "ring {j}");
                assert!((weight - 0.5 / rings as f64).abs() < 1e-15, "ring {j}");
            }
        }
    }

    #[test]
    fn conventional_is_the_annulus_from_zero_c08() {
        for count in COUNTS {
            // 원형은 안쪽 시그마를 읽지 않는다.
            let conventional =
                source_points(&lit(SourceShape::Conventional, 0.7, 0.9, 35.0), count);
            let annulus = source_points(&lit(SourceShape::Annular, 0.0, 0.9, 35.0), count);
            assert_eq!(conventional, annulus, "S {count}");
        }
    }

    /// 기본 환형의 점은 Phase 1과 같은 12 x 64와 6 x 24다.
    #[test]
    fn the_default_annulus_keeps_its_points_c08() {
        let rp = O.pupil_radius();
        // 768은 Phase 1의 점, 144는 같은 식이 주는 점, 나머지는 엔진이 쓰는 수다.
        for (count, rings, angles) in [
            (768, 12, 64),
            (144, 5, 28),
            (1152, 15, 76),
            (6144, 34, 180),
            (12_288, 48, 256),
        ] {
            assert_eq!(
                source_points(&O, count),
                litho_core::annular_points(0.7, 0.9, rings, angles, rp),
                "S {count}"
            );
        }
    }

    /// `a`와 `b` 두 광원의 영상 차의 최댓값. 세로 라인과 접점 배열에서 잰다.
    fn image_distance(a: &OpticalConditions, b: &OpticalConditions) -> f64 {
        let mut worst = 0.0f64;
        for (pitch, mask) in [
            (120.0, lines(120.0, true)),
            (200.0, lines(200.0, true)),
            (120.0, holes(120.0)),
            (300.0, holes(300.0)),
        ] {
            let grid = GridSpec::periodic(pitch, a).expect("grid");
            let ia = image(&mask, &grid, a, 6144);
            let ib = image(&mask, &grid, b, 6144);
            for (x, y) in ia.iter().zip(&ib) {
                worst = worst.max(f64::from((x - y).abs()));
            }
        }
        worst
    }

    /// 극이 환형 전체를 덮으면 영상이 환형과 같다. 다른 것은 구적뿐이다.
    #[test]
    fn poles_that_close_the_ring_image_like_the_annulus_c08() {
        let annular = shaped(SourceShape::Annular);
        let cases = [
            (SourceShape::Cquad, 90.0, "optics_source_cquad90_vs_annular"),
            (
                SourceShape::Quasar,
                90.0,
                "optics_source_quasar90_vs_annular",
            ),
            (
                SourceShape::DipoleX,
                180.0,
                "optics_source_dipole_x180_vs_annular",
            ),
            (
                SourceShape::DipoleY,
                180.0,
                "optics_source_dipole_y180_vs_annular",
            ),
        ];
        for (shape, angle, id) in cases {
            let d = image_distance(&lit(shape, 0.7, 0.9, angle), &annular);
            summary::record(Entry::at_most(
                id,
                REQ,
                &format!("max |I - annular I|, {shape:?} at {angle} deg, S 6144, L/S and holes"),
                d,
                tol::QUADRATURE_ABS,
                "C-08: poles that cover the whole ring are the annulus",
            ));
            println!("{id}: {d:e}");
            assert!(d <= tol::QUADRATURE_ABS, "{id}: {d:e}");
        }
    }
}

mod clear_field {
    //! 어느 조명과 NA에서도 빈 마스크의 영상은 1이다. see docs/CONVENTIONS.md C-08.
    use super::*;

    #[test]
    fn clear_field_is_one_for_every_shape_and_na_c08() {
        let mut worst = 0.0f64;
        for shape in SHAPES {
            for na in [0.60, 1.00, 1.35] {
                let o = OpticalConditions {
                    na,
                    ..shaped(shape)
                };
                let grids = [
                    GridSpec::periodic(120.0, &O).unwrap(),
                    GridSpec::periodic(1000.0, &O).unwrap(),
                    GridSpec::isolated(&O).unwrap(),
                ];
                for grid in grids {
                    let (rx, ry) = grid.repeats();
                    let cell = (grid.lx_nm() / rx as f64, grid.ly_nm() / ry as f64);
                    let mask = Mask::new(CLEAR, vec![], cell).unwrap();
                    for count in [144, 768] {
                        for v in image(&mask, &grid, &o, count) {
                            worst = worst.max((f64::from(v) - 1.0).abs());
                        }
                    }
                }
            }
        }
        summary::record(Entry::at_most(
            "optics_clear_field_f32",
            REQ,
            "max |I - 1|, 6 shapes x NA 0.60/1.00/1.35 x 3 tiles x S 144/768",
            worst,
            tol::CLEAR_FIELD_F32,
            "C-02, C-08: the image is divided by the weight that passes the pupil",
        ));
        assert!(worst <= tol::CLEAR_FIELD_F32, "{worst:e}");
    }

    /// 빈 마스크는 0차만 있고, 그 위상의 크기는 1이다.
    #[test]
    fn clear_field_is_one_at_the_defocus_ends_c05() {
        let mut worst = 0.0f64;
        for shape in SHAPES {
            for defocus_nm in [-200.0, 200.0] {
                let o = OpticalConditions {
                    defocus_nm,
                    ..shaped(shape)
                };
                let grids = [
                    GridSpec::periodic(120.0, &O).unwrap(),
                    GridSpec::periodic(1000.0, &O).unwrap(),
                    GridSpec::isolated(&O).unwrap(),
                ];
                for grid in grids {
                    let (rx, ry) = grid.repeats();
                    let cell = (grid.lx_nm() / rx as f64, grid.ly_nm() / ry as f64);
                    let mask = Mask::new(CLEAR, vec![], cell).unwrap();
                    for count in [144, 768] {
                        for v in image(&mask, &grid, &o, count) {
                            worst = worst.max((f64::from(v) - 1.0).abs());
                        }
                    }
                }
            }
        }
        summary::record(Entry::at_most(
            "optics.defocus_clear_field_f32",
            "IMG-02",
            "max |I - 1| at z = -200 and 200 nm, 6 shapes x 3 tiles x S 144/768",
            worst,
            tol::CLEAR_FIELD_F32,
            "C-05: the defocus factor of the zero order has unit modulus",
        ));
        assert!(worst <= tol::CLEAR_FIELD_F32, "{worst:e}");
    }
}

mod cutoff {
    //! 방향별 해상 한계 피치. see docs/CONVENTIONS.md C-05, C-08.
    use super::*;

    #[test]
    fn an_annulus_has_the_closed_form_limit_c05() {
        let mut worst = 0.0f64;
        for shape in [
            SourceShape::Conventional,
            SourceShape::Annular,
            SourceShape::Cquad,
        ] {
            for (na, sigma_out) in [(1.35, 0.9), (0.6, 0.3), (1.0, 0.95)] {
                let o = OpticalConditions {
                    na,
                    ..lit(shape, 0.2, sigma_out, 35.0)
                };
                let want = 193.0 / (na * (1.0 + sigma_out));
                for got in o.cutoff_pitches_nm() {
                    worst = worst.max((got - want).abs());
                }
            }
        }
        summary::record(Entry::at_most(
            "optics_cutoff_closed_form",
            REQ,
            "max |limit - lambda/(NA(1+sigma_out))| in nm, conventional, annular, C-quad",
            worst,
            1e-12,
            "C-05: a source that reaches the axis at sigma_out",
        ));
        assert!(worst <= 1e-12, "{worst:e}");
    }

    #[test]
    fn pole_sources_have_a_limit_per_direction_c05() {
        let cases = [
            (SourceShape::DipoleX, [75.24, 149.70]),
            (SourceShape::DipoleY, [149.70, 75.24]),
            (SourceShape::Quasar, [83.71, 83.71]),
        ];
        let mut worst = 0.0f64;
        for (shape, want) in cases {
            let got = shaped(shape).cutoff_pitches_nm();
            println!("{shape:?}: x {:.4} nm, y {:.4} nm", got[0], got[1]);
            for (g, w) in got.iter().zip(want) {
                worst = worst.max((g - w).abs());
            }
        }
        summary::record(Entry::at_most(
            "optics_cutoff_pole_values",
            REQ,
            "max |limit - expected| in nm, dipole X/Y and Quasar at 0.7/0.9, 35 deg, NA 1.35",
            worst,
            0.01,
            "C-08: the limit comes from the point of the source that reaches furthest",
        ));
        assert!(worst <= 0.01, "{worst}");
    }

    /// 한계보다 0.5% 작은 피치는 균일하고 3% 큰 피치는 대비가 있다.
    #[test]
    fn the_image_follows_the_limit_c05() {
        // (형태, 세로 라인인가, id 조각)
        let cases = [
            (SourceShape::Annular, true, "annular_x"),
            (SourceShape::DipoleY, true, "dipole_y_x"),
            (SourceShape::DipoleX, false, "dipole_x_y"),
            (SourceShape::Quasar, true, "quasar_x"),
        ];
        for (shape, vertical, name) in cases {
            let o = shaped(shape);
            let [px, py] = o.cutoff_pitches_nm();
            let limit = if vertical { px } else { py };
            let solve = |pitch: f64| {
                let grid = GridSpec::periodic(pitch, &o).expect("grid");
                contrast(&image(&lines(pitch, vertical), &grid, &o, 768))
            };
            let (below, above) = (solve(0.995 * limit), solve(1.03 * limit));
            println!("{name}: limit {limit:.4} nm, below {below:e}, above {above:e}");
            summary::record(Entry::at_most(
                &format!("optics_cutoff_{name}_blocked"),
                REQ,
                &format!("max - min, L/S pitch 0.5% under the {shape:?} limit"),
                below,
                tol::CUTOFF_CONTRAST,
                "C-05: no first order reaches the pupil",
            ));
            summary::record(Entry::at_least(
                &format!("optics_cutoff_{name}_open"),
                REQ,
                &format!("max - min, L/S pitch 3% over the {shape:?} limit"),
                above,
                1e-3,
                "C-05: the outermost source points pass a first order",
            ));
            assert!(below <= tol::CUTOFF_CONTRAST, "{name}: {below:e}");
            assert!(above > 1e-3, "{name}: {above:e}");
        }
    }
}

mod defocus {
    //! 디포커스 위상의 닫힌 식과 음성 대조. see docs/CONVENTIONS.md C-05.
    //!
    //! 닫힌 식의 위상은 이 모듈이 직접 쓴다. 엔진의 `defocus_phase`와 표를 부르지 않는다.
    use super::*;
    use litho_core::{PresetId, Scenario, mask_of};
    use std::f64::consts::{PI, TAU};
    use support::reference_f64 as rf;

    const REQ: &str = "IMG-02";
    const LAMBDA: f64 = 193.0;
    const N_WATER: f64 = 1.44;
    const NA: f64 = 1.35;
    /// 음성 대조가 엔진과 벌어져야 하는 최소 차.
    const REJECTED: f64 = 0.01;
    /// 밝은 바탕, CD = P/2인 L/S의 0차와 1차 계수.
    const A0: f64 = 0.5;
    const A1: f64 = -1.0 / PI;

    fn at(defocus_nm: f64) -> OpticalConditions {
        OpticalConditions { defocus_nm, ..O }
    }

    /// 액침 굴절률을 넣은 정확식, `f`는 cycles/nm.
    fn exact_phase(f: f64, z: f64) -> f64 {
        TAU / LAMBDA * z * ((N_WATER * N_WATER - (LAMBDA * f).powi(2)).sqrt() - N_WATER)
    }

    /// 근축 근사. 음성 대조에만 쓴다.
    fn paraxial_phase(f: f64, z: f64) -> f64 {
        -PI * LAMBDA * z * f * f / N_WATER
    }

    fn point(fx: f64, w: f64) -> SourcePoint {
        SourcePoint { fx, fy: 0.0, w }
    }

    /// 세로 L/S(CD = P/2)의 영상과 그 격자.
    fn line_image(pitch: f64, sources: &[SourcePoint], z: f64) -> (GridSpec, Vec<f32>) {
        let o = at(z);
        let grid = GridSpec::periodic(pitch, &o).expect("grid");
        let spectrum = mask_spectrum(&lines(pitch, true), &grid, &o);
        let image = abbe_aerial(&spectrum, &grid, sources, &o);
        (grid, image)
    }

    fn max_diff(a: &[f32], b: &[f32]) -> f64 {
        assert_eq!(a.len(), b.len());
        a.iter()
            .zip(b)
            .map(|(x, y)| f64::from((x - y).abs()))
            .fold(0.0, f64::max)
    }

    /// 모든 픽셀에서 영상과 `predict(x)`의 최대 차.
    fn against(grid: &GridSpec, image: &[f32], predict: impl Fn(f64) -> f64) -> f64 {
        let (nx, l) = (grid.nx(), grid.lx_nm());
        image
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                let x = -l / 2.0 + ((i % nx) as f64 + 0.5) * l / nx as f64;
                (f64::from(v) - predict(x)).abs()
            })
            .fold(0.0, f64::max)
    }

    const THREE_BEAM_PITCH: f64 = 160.0;

    /// 축상 광원점 하나와 차수 0, +1, -1. `delta = φ(1/P) - φ(0)`.
    fn three_beam(x: f64, delta: f64) -> f64 {
        let c = (TAU * x / THREE_BEAM_PITCH).cos();
        A0 * A0 + 4.0 * A0 * A1 * c * delta.cos() + 4.0 * A1 * A1 * c * c
    }

    /// 엔진의 축상 3광속 영상과, 주어진 위상 식이 예측한 영상의 최대 차.
    fn three_beam_error(z: f64, phase: fn(f64, f64) -> f64) -> f64 {
        let (grid, image) = line_image(THREE_BEAM_PITCH, &[point(0.0, 1.0)], z);
        let delta = phase(1.0 / THREE_BEAM_PITCH, z) - phase(0.0, z);
        against(&grid, &image, |x| three_beam(x, delta))
    }

    #[test]
    fn an_on_axis_three_beam_image_follows_the_exact_phase_c05() {
        for z in [50.0, 100.0, 200.0] {
            let d = three_beam_error(z, exact_phase);
            println!("three beam, z {z}: {d:e}");
            summary::record(Entry::at_most(
                &format!("optics.defocus_three_beam_z{z:.0}"),
                REQ,
                &format!("max |engine - closed form|, on-axis point, L/S 160 nm, z = {z} nm"),
                d,
                tol::F32_VS_F64,
                "C-05: exact immersion phase between the orders 0 and +-1",
            ));
            assert!(d <= tol::F32_VS_F64, "z {z}: {d:e}");
        }
    }

    #[test]
    fn the_paraxial_phase_fails_the_three_beam_check_c05() {
        for z in [50.0, 200.0] {
            println!(
                "paraxial three beam, z {z}: {:e}",
                three_beam_error(z, paraxial_phase)
            );
        }
        let d = three_beam_error(100.0, paraxial_phase);
        println!("paraxial three beam, z 100: {d:e}");
        summary::record(Entry::at_least(
            "optics.defocus_three_beam_paraxial_z100",
            REQ,
            "negative control: max |engine - paraxial closed form|, L/S 160 nm, z = 100 nm",
            d,
            REJECTED,
            "C-05: the paraxial phase must not pass the check",
        ));
        assert!(d > REJECTED, "the paraxial phase passes: {d:e}");
    }

    const OBLIQUE_PITCH: f64 = 100.0;
    const OBLIQUE_Z: f64 = 100.0;

    /// 광원점 σ = +0.8(x축)의 주파수.
    fn oblique_source() -> f64 {
        0.8 * NA / LAMBDA
    }

    /// 엔진의 비스듬한 2광속 영상과 닫힌 식의 최대 차. `sign`이 -1이면 부호를 뒤집은 식이다.
    fn two_beam_error(sign: f64) -> f64 {
        let s = oblique_source();
        let (grid, image) = line_image(OBLIQUE_PITCH, &[point(s, 1.0)], OBLIQUE_Z);
        let delta =
            sign * (exact_phase(s, OBLIQUE_Z) - exact_phase(s - 1.0 / OBLIQUE_PITCH, OBLIQUE_Z));
        against(&grid, &image, |x| {
            A0 * A0 + A1 * A1 + 2.0 * A0 * A1 * (TAU * x / OBLIQUE_PITCH + delta).cos()
        })
    }

    /// 1차 조화의 위상에서 읽은 영상의 x 위치(nm).
    fn line_shift(z: f64) -> f64 {
        let (grid, image) = line_image(OBLIQUE_PITCH, &[point(oblique_source(), 1.0)], z);
        let (nx, l) = (grid.nx(), grid.lx_nm());
        let (mut re, mut im) = (0.0f64, 0.0f64);
        for (i, &v) in image[..nx].iter().enumerate() {
            let x = -l / 2.0 + (i as f64 + 0.5) * l / nx as f64;
            let (sin, cos) = (TAU * x / OBLIQUE_PITCH).sin_cos();
            re += f64::from(v) * cos;
            im -= f64::from(v) * sin;
        }
        -im.atan2(re) / TAU * OBLIQUE_PITCH
    }

    #[test]
    fn an_oblique_two_beam_image_fixes_the_sign_c01_c05() {
        let d = two_beam_error(1.0);
        println!("oblique two beam: {d:e}");
        summary::record(Entry::at_most(
            "optics.defocus_two_beam_oblique",
            REQ,
            "max |engine - closed form|, source sigma +0.8, L/S 100 nm, z = 100 nm",
            d,
            tol::F32_VS_F64,
            "C-01, C-05: the sign of the phase moves the image",
        ));
        assert!(d <= tol::F32_VS_F64, "{d:e}");

        // +z에서 영상은 광원점의 주파수와 같은 방향(+x)으로 옮겨 간다. 위상에서 읽은
        // 위치는 주기마다 되풀이되므로 차를 반 주기 안으로 접는다.
        let half = OBLIQUE_PITCH / 2.0;
        let moved = line_shift(OBLIQUE_Z) - line_shift(0.0);
        let shift = (moved + half).rem_euclid(OBLIQUE_PITCH) - half;
        println!("oblique two beam shift: {shift} nm");
        summary::record(Entry::report(
            "optics.defocus_two_beam_shift_nm",
            REQ,
            "x shift of the image from z = 0 to 100 nm, source sigma +0.8, L/S 100 nm",
            shift,
            "C-05: +z moves the image toward the frequency of the source point",
        ));
        assert!(shift > 0.0, "{shift}");
    }

    #[test]
    fn a_flipped_sign_fails_the_two_beam_check_c01_c05() {
        let d = two_beam_error(-1.0);
        println!("flipped sign two beam: {d:e}");
        summary::record(Entry::at_least(
            "optics.defocus_two_beam_flipped_sign",
            REQ,
            "negative control: max |engine - closed form of the flipped sign|, z = 100 nm",
            d,
            REJECTED,
            "C-05: the opposite sign must not pass the check",
        ));
        assert!(d > REJECTED, "the flipped sign passes: {d:e}");
    }

    /// `φ(1/P) - φ(0) = -2π`가 되는 거리에서 축상 3광속 영상이 처음으로 돌아온다.
    #[test]
    fn the_image_repeats_at_the_talbot_distance_c05() {
        let p = THREE_BEAM_PITCH;
        let z_t = LAMBDA / (N_WATER - (N_WATER * N_WATER - (LAMBDA / p).powi(2)).sqrt());
        let source = [point(0.0, 1.0)];
        let (_, focus) = line_image(p, &source, 0.0);
        let (_, repeated) = line_image(p, &source, z_t);
        let (_, half) = line_image(p, &source, z_t / 2.0);
        let (again, halfway) = (max_diff(&focus, &repeated), max_diff(&focus, &half));
        println!("Talbot {z_t} nm: {again:e}, half of it: {halfway:e}");
        summary::record(Entry::at_most(
            "optics.defocus_talbot",
            REQ,
            "max |I(z_T) - I(0)|, on-axis point, L/S 160 nm, z_T about 295 nm",
            again,
            tol::F32_VS_F64,
            "C-05: the orders gain a whole turn at z_T = lambda / (n - sqrt(n^2 - (lambda/P)^2))",
        ));
        summary::record(Entry::at_least(
            "optics.defocus_talbot_half",
            REQ,
            "max |I(z_T / 2) - I(0)|",
            halfway,
            REJECTED,
            "C-05: half way the image is not the focused one",
        ));
        assert!(again <= tol::F32_VS_F64, "{again:e}");
        assert!(halfway > REJECTED, "{halfway:e}");
    }

    /// 광원점 ±1/(2P)이면 지나는 두 차수의 |f|가 같아 위상 차가 없다.
    #[test]
    fn a_matched_dipole_does_not_see_defocus_c05() {
        let p = OBLIQUE_PITCH;
        let sources = [point(0.5 / p, 0.5), point(-0.5 / p, 0.5)];
        let (_, focus) = line_image(p, &sources, 0.0);
        assert!(contrast(&focus) > 0.1, "a flat image would prove nothing");
        let mut worst = 0.0f64;
        for z in [-200.0, 100.0, 200.0] {
            let (_, image) = line_image(p, &sources, z);
            worst = worst.max(max_diff(&focus, &image));
        }
        println!("matched dipole: {worst:e}");
        summary::record(Entry::at_most(
            "optics.defocus_matched_dipole",
            REQ,
            "max |I(z) - I(0)|, source +-1/(2P), L/S 100 nm, z = -200, 100, 200 nm",
            worst,
            tol::SYMMETRY_ABS,
            "C-05: both orders that pass have the same |f|",
        ));
        assert!(worst <= tol::SYMMETRY_ABS, "{worst:e}");
    }

    fn mask_at(preset: PresetId, pitch: Option<f64>) -> Mask {
        mask_of(&Scenario {
            pitch_nm: pitch,
            ..Scenario::of(preset)
        })
        .expect("a preset mask")
    }

    /// 실수 마스크와 점대칭 광원에서는 `I(z) = I(-z)`다. L 형상은 마스크에 대칭이 없다.
    #[test]
    fn opposite_defocus_gives_the_same_image_c05() {
        let mask = mask_at(PresetId::LShape, None);
        let grid = GridSpec::isolated(&O).expect("grid");
        let (mut worst, mut least) = (0.0f64, f64::MAX);
        for shape in SHAPES {
            let solve = |z: f64| {
                let o = OpticalConditions {
                    defocus_nm: z,
                    ..shaped(shape)
                };
                image(&mask, &grid, &o, 144)
            };
            let (plus, minus) = (solve(150.0), solve(-150.0));
            worst = worst.max(max_diff(&plus, &minus));
            least = least.min(max_diff(&plus, &solve(0.0)));
        }
        println!("z symmetry: {worst:e}, smallest change from focus: {least:e}");
        summary::record(Entry::at_most(
            "optics.defocus_z_symmetry",
            REQ,
            "max |I(+150 nm) - I(-150 nm)|, L shape, 6 shapes, S 144",
            worst,
            tol::SYMMETRY_ABS,
            "C-05: real mask and point-symmetric source",
        ));
        assert!(worst <= tol::SYMMETRY_ABS, "{worst:e}");
        assert!(least > REJECTED, "defocus changed nothing: {least:e}");
    }

    /// 가운데 부근 64점에서 `|엔진 - f64 직접 합|`의 최댓값. 광원점은 둘이 같다.
    fn f64_sum_error(mask: &Mask, grid: &GridSpec, o: &OpticalConditions, count: usize) -> f64 {
        const OFFSETS: [isize; 8] = [-7, -4, -2, -1, 0, 1, 3, 6];
        let reference = rf::RefMask {
            background: mask.background().re,
            rects: mask
                .rects()
                .iter()
                .map(|r| rf::RefRect {
                    x0: r.x0,
                    y0: r.y0,
                    x1: r.x1,
                    y1: r.y1,
                    value: r.value.re,
                })
                .collect(),
            cell: mask.cell_nm(),
        };
        let (nx, ny) = (grid.nx(), grid.ny());
        let pixels: Vec<(usize, usize)> = OFFSETS
            .iter()
            .flat_map(|&dy| {
                OFFSETS.iter().map(move |&dx| {
                    (
                        (nx / 2).wrapping_add_signed(dx),
                        (ny / 2).wrapping_add_signed(dy),
                    )
                })
            })
            .collect();
        let centre = |i: usize, l: f64, n: usize| -l / 2.0 + (i as f64 + 0.5) * l / n as f64;
        let points: Vec<(f64, f64)> = pixels
            .iter()
            .map(|&(ix, iy)| (centre(ix, grid.lx_nm(), nx), centre(iy, grid.ly_nm(), ny)))
            .collect();
        let sources = source_points(o, count);
        let engine = abbe_aerial(&mask_spectrum(mask, grid, o), grid, &sources, o);
        let src: Vec<rf::Src> = sources
            .iter()
            .map(|s| rf::Src {
                fx: s.fx,
                fy: s.fy,
                w: s.w,
            })
            .collect();
        let optics = rf::Optics {
            na: o.na,
            sigma_in: o.sigma_in,
            sigma_out: o.sigma_out,
            defocus_nm: o.defocus_nm,
            ..rf::Optics::ICCAD13
        };
        rf::aerial_at(&reference, &optics, &src, &points)
            .iter()
            .zip(&pixels)
            .map(|(v, &(ix, iy))| (f64::from(engine[iy * nx + ix]) - v).abs())
            .fold(0.0, f64::max)
    }

    /// FFT 없이 직접 합한 f64 기준과 같은 광원점에서 비교한다.
    #[test]
    fn the_engine_matches_the_f64_direct_sum_c05() {
        // (이름, 프리셋, 피치, 광원점 수)
        let cases = [
            ("dense", PresetId::DenseLs, Some(120.0), 768),
            ("contact", PresetId::ContactArray, Some(120.0), 768),
            ("line_end", PresetId::LineEnd, None, 144),
        ];
        let mut failures = Vec::new();
        for (name, preset, pitch, count) in cases {
            let mask = mask_at(preset, pitch);
            let grid = match pitch {
                Some(p) => GridSpec::periodic(p, &O).expect("grid"),
                None => GridSpec::isolated(&O).expect("grid"),
            };
            let mut worst = 0.0f64;
            for shape in [SourceShape::DipoleX, SourceShape::Conventional] {
                for z in [-200.0, 120.0] {
                    let o = OpticalConditions {
                        defocus_nm: z,
                        ..shaped(shape)
                    };
                    worst = worst.max(f64_sum_error(&mask, &grid, &o, count));
                }
            }
            println!("f64 direct sum, {name}: {worst:e}");
            summary::record(Entry::at_most(
                &format!("optics.defocus_f64_{name}"),
                REQ,
                &format!(
                    "max |f32 engine - f64 direct sum|, {name}, S {count}, dipole X and \
                     conventional, z = -200 and 120 nm"
                ),
                worst,
                tol::F32_VS_F64,
                "C-05: the whole path with its own phase formula and no FFT",
            ));
            if worst > tol::F32_VS_F64 {
                failures.push(format!("{name}: {worst:e}"));
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }

    /// 같은 비교를 NA 1.35 밖에서 한다. 격자는 앱처럼 NA의 상한(1.35)으로 정한다.
    #[test]
    fn the_engine_matches_the_f64_direct_sum_at_other_na_c05() {
        // (이름, 프리셋, (피치, CD), 형태, 안쪽과 바깥쪽 시그마, 열림각, NA, 디포커스, 광원점 수)
        let cases = [
            (
                "dense_na_085",
                PresetId::DenseLs,
                (Some(300.0), 150.0),
                SourceShape::Annular,
                (0.5, 0.8),
                35.0,
                0.85,
                150.0,
                768,
            ),
            (
                "contact_na_060",
                PresetId::ContactArray,
                (Some(500.0), 250.0),
                SourceShape::Quasar,
                (0.3, 0.95),
                50.0,
                0.60,
                -200.0,
                768,
            ),
            (
                "l_shape_na_110",
                PresetId::LShape,
                (None, 200.0),
                SourceShape::DipoleY,
                (0.6, 0.9),
                60.0,
                1.10,
                -90.0,
                144,
            ),
        ];
        let mut failures = Vec::new();
        for (name, preset, (pitch, cd), shape, (s_in, s_out), angle, na, z, count) in cases {
            let mask = mask_of(&Scenario {
                pitch_nm: pitch,
                cd_nm: Some(cd),
                ..Scenario::of(preset)
            })
            .expect("a preset mask");
            let grid = match pitch {
                Some(p) => GridSpec::periodic(p, &O).expect("grid"),
                None => GridSpec::isolated(&O).expect("grid"),
            };
            let o = OpticalConditions {
                na,
                defocus_nm: z,
                ..lit(shape, s_in, s_out, angle)
            };
            // 이 NA의 영상이어야 비교에 뜻이 있다.
            let at_reference_na = OpticalConditions { na: O.na, ..o };
            let moved = max_diff(
                &image(&mask, &grid, &o, count),
                &image(&mask, &grid, &at_reference_na, count),
            );
            assert!(moved > REJECTED, "{name}: the NA changed only {moved:e}");
            let worst = f64_sum_error(&mask, &grid, &o, count);
            println!("f64 direct sum, {name}: {worst:e}, change from NA 1.35 {moved:e}");
            summary::record(Entry::at_most(
                &format!("optics.f64_{name}"),
                REQ,
                &format!(
                    "max |f32 engine - f64 direct sum|, {name}, {shape:?} {s_in}/{s_out}, \
                     NA {na:.2}, z = {z} nm, S {count}"
                ),
                worst,
                tol::F32_VS_F64,
                "C-05: the whole path away from NA 1.35, with no FFT",
            ));
            if worst > tol::F32_VS_F64 {
                failures.push(format!("{name}: {worst:e}"));
            }
        }
        assert!(failures.is_empty(), "{failures:?}");
    }
}

mod quadrature {
    //! 광원을 점으로 나눈 데서 오는 오차. see docs/CONVENTIONS.md C-12.
    //!
    //! 엔진(`simulate`)의 표시 영상을 같은 엔진의 조밀한 풀이와 견준다. 점 수는 엔진이 고른
    //! 것이라 여기에 다시 적지 않는다. 엔진과 f64 기준의 일치는 다른 테스트가 보므로 여기서는
    //! 점 수의 효과만 본다.
    //!
    //! 시험점은 `table` 하나다. 그 사이의 조건은 재지 않는다. 넘는 시험점이 생기면 시험점을
    //! 빼거나 바꾸지 않고 `optics/source.rs`의 점 수를 올린다.
    use super::*;
    use litho_core::{
        BandLimited, DISPLAY_UPSAMPLE, OpticsInput, PresetId, Scenario, abbe_isolated,
        abbe_unit_cell, mask_of, simulate, solve_of,
    };

    /// 밀집 L/S, 고립 라인, 콘택의 기준 점 수.
    const LINE_AND_CELL_REFERENCE: usize = 49_152;
    /// 라인 엔드와 L의 기준 점 수.
    const PLANE_REFERENCE: usize = 12_288;
    /// 고립 패턴에서 견주는 영역의 반폭(nm). 조사와 같다.
    const HALF_WINDOW_NM: f64 = 600.0;

    #[derive(Clone, Copy)]
    struct Target {
        name: &'static str,
        preset: PresetId,
        pitch: Option<f64>,
        cd: f64,
        gap: Option<f64>,
    }

    const fn periodic(name: &'static str, preset: PresetId, pitch: f64, cd: f64) -> Target {
        Target {
            name,
            preset,
            pitch: Some(pitch),
            cd,
            gap: None,
        }
    }

    const fn isolated(name: &'static str, preset: PresetId, cd: f64, gap: Option<f64>) -> Target {
        Target {
            name,
            preset,
            pitch: None,
            cd,
            gap,
        }
    }

    const DENSE_393: Target = periodic("dense 393", PresetId::DenseLs, 393.0, 196.5);
    const DENSE_152: Target = periodic("dense 152", PresetId::DenseLs, 152.0, 76.0);
    const DENSE_188: Target = periodic("dense 188", PresetId::DenseLs, 188.0, 94.0);
    const DENSE_884: Target = periodic("dense 884", PresetId::DenseLs, 884.0, 442.0);
    const CONTACT_172: Target = periodic("contact 172/95", PresetId::ContactArray, 172.0, 95.0);
    const CONTACT_264: Target = periodic("contact 264/198", PresetId::ContactArray, 264.0, 198.0);
    const CONTACT_594: Target = periodic("contact 594/446", PresetId::ContactArray, 594.0, 446.0);
    const LINE_60: Target = isolated("iso line 60", PresetId::IsoLine, 60.0, None);
    const L_90: Target = isolated("L 90", PresetId::LShape, 90.0, None);
    const LINE_END: Target = isolated("line end 60/100", PresetId::LineEnd, 60.0, Some(100.0));
    /// 형태, 열림각, 작은 시그마를 보는 대표 세 마스크.
    const REPRESENTATIVE: [Target; 3] = [DENSE_393, CONTACT_264, LINE_END];

    #[derive(Clone, Copy)]
    struct Light {
        name: &'static str,
        shape: SourceShape,
        sigma_in: f64,
        sigma_out: f64,
        angle: f64,
    }

    const fn light(
        name: &'static str,
        shape: SourceShape,
        sigma_in: f64,
        sigma_out: f64,
        angle: f64,
    ) -> Light {
        Light {
            name,
            shape,
            sigma_in,
            sigma_out,
            angle,
        }
    }

    const ANNULAR: Light = light("annular 0.70/0.90", SourceShape::Annular, 0.7, 0.9, 35.0);
    const DISC_95: Light = light(
        "conventional 0.95",
        SourceShape::Conventional,
        0.0,
        0.95,
        35.0,
    );
    const DISC_30: Light = light(
        "conventional 0.30",
        SourceShape::Conventional,
        0.0,
        0.30,
        35.0,
    );
    const RING_30: Light = light("annular 0.10/0.30", SourceShape::Annular, 0.1, 0.3, 35.0);
    const DIPOLE_X: Light = light("dipole x", SourceShape::DipoleX, 0.7, 0.9, 35.0);
    const DIPOLE_Y: Light = light("dipole y", SourceShape::DipoleY, 0.7, 0.9, 35.0);
    const CQUAD: Light = light("cquad", SourceShape::Cquad, 0.7, 0.9, 35.0);
    const QUASAR: Light = light("quasar", SourceShape::Quasar, 0.7, 0.9, 35.0);
    const DIPOLE_X_15: Light = light("dipole x 15 deg", SourceShape::DipoleX, 0.7, 0.9, 15.0);
    const DIPOLE_X_90: Light = light("dipole x 90 deg", SourceShape::DipoleX, 0.7, 0.9, 90.0);
    const DIPOLE_X_WIDE: Light = light(
        "dipole x 0.30/0.95 15 deg",
        SourceShape::DipoleX,
        0.3,
        0.95,
        15.0,
    );
    const QUASAR_FULL_15: Light = light(
        "quasar 0.00/0.95 15 deg",
        SourceShape::Quasar,
        0.0,
        0.95,
        15.0,
    );
    const QUASAR_FULL_90: Light = light(
        "quasar 0.00/0.95 90 deg",
        SourceShape::Quasar,
        0.0,
        0.95,
        90.0,
    );

    #[derive(Clone, Copy)]
    struct Point {
        group: &'static str,
        mask: Target,
        light: Light,
        na: f64,
        z: f64,
    }

    impl Point {
        fn label(&self) -> String {
            format!(
                "{}, {}, NA {:.2}, z {} nm",
                self.mask.name, self.light.name, self.na, self.z
            )
        }

        fn optics(&self) -> OpticalConditions {
            OpticalConditions {
                na: self.na,
                defocus_nm: self.z,
                ..lit(
                    self.light.shape,
                    self.light.sigma_in,
                    self.light.sigma_out,
                    self.light.angle,
                )
            }
        }

        fn scenario(&self) -> Scenario {
            let shape = self.light.shape;
            Scenario {
                pitch_nm: self.mask.pitch,
                cd_nm: Some(self.mask.cd),
                gap_nm: self.mask.gap,
                optics: OpticsInput {
                    shape: Some(shape),
                    sigma_out: Some(self.light.sigma_out),
                    sigma_in: shape.has_sigma_in().then_some(self.light.sigma_in),
                    pole_angle: (!shape.pole_axes_deg().is_empty()).then_some(self.light.angle),
                    na: Some(self.na),
                    defocus: Some(self.z),
                    dose: None,
                },
                ..Scenario::of(self.mask.preset)
            }
        }
    }

    /// 다섯 묶음의 시험점 전부.
    fn table() -> Vec<Point> {
        let mut out = Vec::new();
        let mut add = |group, mask, light, na, z| {
            out.push(Point {
                group,
                mask,
                light,
                na,
                z,
            })
        };
        // 치수: 조사에서 가장 나빴던 치수.
        for mask in [
            DENSE_393,
            DENSE_152,
            DENSE_188,
            CONTACT_172,
            CONTACT_264,
            LINE_60,
            L_90,
            LINE_END,
        ] {
            for light in [ANNULAR, DISC_95, DIPOLE_X] {
                for z in [0.0, 200.0] {
                    add("sizes", mask, light, 1.35, z);
                }
            }
        }
        for mask in REPRESENTATIVE {
            for light in [CQUAD, QUASAR, DIPOLE_Y] {
                add("shapes", mask, light, 1.35, 0.0);
            }
            for light in [
                DIPOLE_X_15,
                DIPOLE_X_90,
                DIPOLE_X_WIDE,
                QUASAR_FULL_15,
                QUASAR_FULL_90,
            ] {
                add("pole_angles", mask, light, 1.35, 0.0);
            }
            for light in [DISC_30, RING_30] {
                add("small_sigma", mask, light, 1.35, 0.0);
            }
        }
        // 낮은 NA. 884와 594/446은 NA 0.60에서, 393과 264/198이 NA 1.35에서 갖는 것과 같은
        // 상대 피치다.
        for na in [0.60, 1.00] {
            for light in [ANNULAR, DISC_95, DIPOLE_X_WIDE] {
                for mask in [DENSE_393, DENSE_884, CONTACT_264, CONTACT_594] {
                    for z in [0.0, 200.0] {
                        add("low_na", mask, light, na, z);
                    }
                }
                add("low_na", LINE_END, light, na, 0.0);
            }
        }
        out
    }

    /// 광원점 `count`개로 푼 같은 조건의 표시 영상.
    fn solved(p: &Point, count: usize) -> Vec<f32> {
        let optics = p.optics();
        let mask = mask_of(&p.scenario()).unwrap_or_else(|v| panic!("{}: {v:?}", p.label()));
        let sources = source_points(&optics, count);
        let grid = match p.mask.pitch {
            Some(pitch) => GridSpec::periodic(pitch, &O),
            None => GridSpec::isolated(&O),
        }
        .expect("grid");
        let (nx, ny) = (grid.nx(), grid.ny());
        let band = if p.mask.preset == PresetId::ContactArray {
            let cell = abbe_unit_cell(&mask, &sources, &optics, O.na).expect("cell");
            BandLimited::from_unit_cell(&cell.intensity, cell.samples, grid.repeats(), nx, ny)
        } else if let Some(solve) = solve_of(p.mask.preset) {
            // 엔진과 같은 타일에서 풀어야 점 수의 효과만 남는다. 타일의 효과는
            // `tests/isolation.rs`가 본다.
            let image = abbe_isolated(&mask, &grid, solve, &sources, &optics).expect("solve");
            BandLimited::new(&image, nx, ny)
        } else {
            let spectrum = mask_spectrum(&mask, &grid, &optics);
            BandLimited::new(&abbe_aerial(&spectrum, &grid, &sources, &optics), nx, ny)
        };
        band.upsample(DISPLAY_UPSAMPLE)
    }

    fn reference_count(p: &Point) -> usize {
        match p.mask.preset {
            PresetId::LineEnd | PresetId::LShape => PLANE_REFERENCE,
            _ => LINE_AND_CELL_REFERENCE,
        }
    }

    /// 견주는 영역의 최대 절대 차. 주기 마스크는 타일 전체(한 주기의 반복), 고립 패턴은 타일
    /// 가운데 ±600 nm다.
    fn region_error(p: &Point, a: &[f32], b: &[f32]) -> f64 {
        assert_eq!(a.len(), b.len(), "{}: image sizes", p.label());
        let n = (a.len() as f64).sqrt().round() as usize;
        assert_eq!(n * n, a.len(), "{}: square display", p.label());
        let inside = |i: usize| {
            p.mask.pitch.is_some() || {
                let tile = litho_core::ISOLATED_TILE_NM;
                let at = -tile / 2.0 + (i as f64 + 0.5) * tile / n as f64;
                at.abs() <= HALF_WINDOW_NM
            }
        };
        let mut worst = 0.0f64;
        for iy in (0..n).filter(|&i| inside(i)) {
            for ix in (0..n).filter(|&i| inside(i)) {
                let k = iy * n + ix;
                worst = worst.max(f64::from((a[k] - b[k]).abs()));
            }
        }
        worst
    }

    /// 엔진의 영상과 조밀한 풀이의 차, 그리고 엔진의 점 수.
    fn engine_error(p: &Point) -> (f64, usize) {
        let out = simulate(&p.scenario()).unwrap_or_else(|v| panic!("{}: {v:?}", p.label()));
        let reference = solved(p, reference_count(p));
        (
            region_error(p, &out.aerial, &reference),
            out.meta.source_points,
        )
    }

    /// 한 묶음을 재고, 가장 큰 오차와 그 조건을 남긴 뒤 단언한다.
    fn check(group: &str) {
        let points: Vec<Point> = table().into_iter().filter(|p| p.group == group).collect();
        assert!(!points.is_empty(), "{group}");
        let mut worst = (0.0f64, String::new());
        let mut over = Vec::new();
        for p in &points {
            let (error, count) = engine_error(p);
            println!("{group} | {} | S {count} | {error:.3e}", p.label());
            if error > tol::QUADRATURE_ABS {
                over.push(format!("{} (S {count}): {error:.3e}", p.label()));
            }
            if error > worst.0 {
                worst = (error, format!("{} (S {count})", p.label()));
            }
        }
        summary::record(Entry::at_most(
            &format!("quadrature_{group}"),
            REQ,
            &format!(
                "max |engine - dense| over {} conditions of the {group} group; worst at {}",
                points.len(),
                worst.1
            ),
            worst.0,
            tol::QUADRATURE_ABS,
            "C-12: display image against the same engine with 49152 (line end, L: 12288) source points",
        ));
        assert!(
            over.is_empty(),
            "{} over the limit:\n{}",
            over.len(),
            over.join("\n")
        );
    }

    #[test]
    fn sizes_c12() {
        check("sizes");
    }

    #[test]
    fn shapes_c12() {
        check("shapes");
    }

    #[test]
    fn pole_angles_c12() {
        check("pole_angles");
    }

    #[test]
    fn small_sigma_c12() {
        check("small_sigma");
    }

    #[test]
    fn low_na_c12() {
        check("low_na");
    }

    #[test]
    fn the_table_holds_the_five_groups_c12() {
        let t = table();
        let of = |g: &str| t.iter().filter(|p| p.group == g).count();
        assert_eq!(
            ["sizes", "shapes", "pole_angles", "small_sigma", "low_na"].map(of),
            [48, 9, 15, 6, 54]
        );
        assert_eq!(t.len(), 132);
        let plane = t
            .iter()
            .filter(|p| matches!(p.mask.preset, PresetId::LineEnd | PresetId::LShape))
            .count();
        assert_eq!(plane, 28);
    }

    /// 옛 점 수(768)는 같은 시험에서 구적 상한 5e-3을 넘는다. 이 시험이 문제를 잡는다는 증거다.
    #[test]
    fn the_old_count_fails_the_same_test_c12() {
        let p = Point {
            group: "control",
            mask: DENSE_393,
            light: ANNULAR,
            na: 1.35,
            z: 0.0,
        };
        let error = region_error(&p, &solved(&p, 768), &solved(&p, reference_count(&p)));
        summary::record(Entry::at_least(
            "quadrature_old_count_768",
            REQ,
            &format!("|S 768 - dense| at {}", p.label()),
            error,
            5e-3,
            "negative control: the Phase 1 count exceeds the quadrature cap at this pitch",
        ));
        assert!(error > 5e-3, "{error:e}");
    }

    /// 기준이 충분한지: 기준 점 수를 두 배로 늘려 본다. 판정하지 않고 값만 남긴다.
    #[test]
    fn doubling_the_reference_c12() {
        for (id, p) in [
            (
                "quadrature_reference_doubled_contact",
                Point {
                    group: "reference",
                    mask: CONTACT_594,
                    light: DISC_95,
                    na: 0.60,
                    z: 0.0,
                },
            ),
            (
                "quadrature_reference_doubled_l_shape",
                Point {
                    group: "reference",
                    mask: L_90,
                    light: DISC_95,
                    na: 1.35,
                    z: 200.0,
                },
            ),
        ] {
            let base = reference_count(&p);
            let diff = region_error(&p, &solved(&p, base), &solved(&p, 2 * base));
            println!(
                "reference {base} vs {}: {} | {diff:.3e}",
                2 * base,
                p.label()
            );
            summary::record(Entry::report(
                id,
                REQ,
                &format!("|reference S {base} - S {}| at {}", 2 * base, p.label()),
                diff,
                "report: how far the dense reference itself still moves",
            ));
        }
    }
}

/// 미리보기 영상이 최종 영상과 얼마나 다른가(P-02, APP-02). 한도는 색 다섯 칸이다(C-12).
/// 점 수는 C-08이다.
mod preview {
    use super::*;
    use litho_core::{OpticsInput, PresetId, Quality, Scenario, simulate, simulate_with_sampler};

    /// (이름, 프리셋, 피치, CD)
    type Case = (&'static str, PresetId, Option<f64>, f64);

    const CONTACTS: [Case; 5] = [
        ("contact 172/95", PresetId::ContactArray, Some(172.0), 95.0),
        (
            "contact 955/525",
            PresetId::ContactArray,
            Some(955.0),
            525.0,
        ),
        (
            "contact 955/480",
            PresetId::ContactArray,
            Some(955.0),
            480.0,
        ),
        ("contact 120/60", PresetId::ContactArray, Some(120.0), 60.0),
        // 넓게 훑었을 때 미리보기 오차가 가장 컸던 콘택.
        (
            "contact 414/311",
            PresetId::ContactArray,
            Some(414.0),
            311.0,
        ),
    ];
    const PLANES: [Case; 5] = [
        ("L 90", PresetId::LShape, None, 90.0),
        ("L 60", PresetId::LShape, None, 60.0),
        ("line end 60/100", PresetId::LineEnd, None, 60.0),
        ("line end 90/100", PresetId::LineEnd, None, 90.0),
        // 넓게 훑었을 때 미리보기 오차가 가장 컸던 라인 엔드.
        ("line end 400/100", PresetId::LineEnd, None, 400.0),
    ];
    /// (이름, 형태, 안쪽 시그마, 바깥쪽 시그마)
    const LIGHTS: [(&str, SourceShape, f64, f64); 7] = [
        ("annular 0.70/0.90", SourceShape::Annular, 0.7, 0.9),
        ("annular 0.00/0.95", SourceShape::Annular, 0.0, 0.95),
        ("disc 0.95", SourceShape::Conventional, 0.0, 0.95),
        ("disc 0.30", SourceShape::Conventional, 0.0, 0.30),
        ("dipole X", SourceShape::DipoleX, 0.7, 0.9),
        ("C-quad", SourceShape::Cquad, 0.7, 0.9),
        ("Quasar", SourceShape::Quasar, 0.7, 0.9),
    ];

    fn max_diff(a: &[f32], b: &[f32]) -> f64 {
        assert_eq!(a.len(), b.len());
        a.iter()
            .zip(b)
            .map(|(x, y)| f64::from((x - y).abs()))
            .fold(0.0, f64::max)
    }

    /// 모든 조건의 최악 표시 영상 차를 남기고 단언한다. 화면에 보일 수 있는 것은 타일
    /// 전체이므로 타일 전체를 견준다.
    fn check(id: &str, cases: &[Case]) {
        let mut worst = (0.0f64, String::new());
        let mut over = Vec::new();
        let mut conditions = 0;
        for &(name, preset, pitch, cd) in cases {
            for (light, shape, sigma_in, sigma_out) in LIGHTS {
                for (na, z) in [(1.35, 0.0), (1.35, 200.0), (0.60, 0.0)] {
                    let s = Scenario {
                        pitch_nm: pitch,
                        cd_nm: Some(cd),
                        optics: OpticsInput {
                            shape: Some(shape),
                            sigma_out: Some(sigma_out),
                            sigma_in: shape.has_sigma_in().then_some(sigma_in),
                            na: Some(na),
                            defocus: Some(z),
                            ..OpticsInput::default()
                        },
                        ..Scenario::of(preset)
                    };
                    let low = simulate_with_sampler(&s, Quality::Preview)
                        .unwrap_or_else(|v| panic!("{name} {light}: {v:?}"))
                        .0;
                    let full = simulate(&s).expect("final");
                    assert_eq!(low.meta.quality, Quality::Preview, "{name} {light}");
                    let error = max_diff(&low.aerial, &full.aerial);
                    let label = format!("{name}, {light}, NA {na}, z {z}");
                    println!(
                        "{id} | {label} | S {} | {error:.3e}",
                        low.meta.source_points
                    );
                    conditions += 1;
                    if error > tol::PREVIEW_ABS {
                        over.push(format!("{label}: {error:.3e}"));
                    }
                    if error > worst.0 {
                        worst = (error, format!("{label} (S {})", low.meta.source_points));
                    }
                }
            }
        }
        println!("{id}: worst {:.3e} at {}", worst.0, worst.1);
        summary::record(Entry::at_most(
            id,
            "APP-02",
            &format!(
                "max |preview - final| over {conditions} conditions; worst at {}",
                worst.1
            ),
            worst.0,
            tol::PREVIEW_ABS,
            "C-12: five colour steps of the 0 to 1.2 scale, whole display image",
        ));
        assert!(over.is_empty(), "{}: {over:#?}", over.len());
    }

    #[test]
    fn contact_previews_stay_within_five_colour_steps_c08_c12() {
        check("preview_vs_final_contact", &CONTACTS);
    }

    #[test]
    fn line_end_and_l_previews_stay_within_five_colour_steps_c08_c12() {
        check("preview_vs_final_2d", &PLANES);
    }
}

mod orders {
    //! 퓨필 뷰의 데이터: 광원 윤곽, 회절 차수와 통과 비율, 이어진 스펙트럼.
    //! see docs/CONVENTIONS.md C-15.
    use super::support::reference_f64::lens;
    use super::*;
    use litho_core::optics::SOURCES_CONTACT_PREVIEW;
    use litho_core::{
        OpticsInput, Order, PresetId, PupilContent, PupilData, Quality, SPECTRUM_STEP, Scenario,
        SourceArc, mask_of, mask_transform, pupil_contains, pupil_data, simulate,
        simulate_with_sampler,
    };
    use std::f64::consts::PI;

    const REQ: &str = "IMG-05";
    const LAMBDA: f64 = 193.0;

    fn scenario(preset: PresetId, pitch: Option<f64>, cd: f64) -> Scenario {
        Scenario {
            pitch_nm: pitch,
            cd_nm: Some(cd),
            ..Scenario::of(preset)
        }
    }

    fn with_optics(mut s: Scenario, shape: SourceShape, na: f64) -> Scenario {
        s.optics = OpticsInput {
            shape: Some(shape),
            na: Some(na),
            ..OpticsInput::default()
        };
        s
    }

    fn pupil_of(s: &Scenario) -> PupilData {
        simulate(s).expect("valid scenario").pupil
    }

    fn orders_of(p: &PupilData) -> (f64, &[Order]) {
        match &p.content {
            PupilContent::Orders { spacing, orders } => (*spacing, orders),
            other => panic!("expected orders, got {other:?}"),
        }
    }

    fn find(p: &PupilData, m: i32, n: i32) -> Option<Order> {
        orders_of(p)
            .1
            .iter()
            .find(|o| (o.m, o.n) == (m, n))
            .copied()
    }

    fn get(p: &PupilData, m: i32, n: i32) -> Order {
        find(p, m, n).unwrap_or_else(|| panic!("no order ({m}, {n})"))
    }

    /// 환형 광원 가운데 `k`차를 렌즈에 넣는 부분의 넓이 비. 원 두 개의 겹침이라 광원점을 쓰지 않는다.
    fn overlap(pitch: f64, k: i32, na: f64) -> f64 {
        let (si, so) = (O.sigma_in, O.sigma_out);
        let d = f64::from(k.abs()) * LAMBDA / (pitch * na);
        (lens(so, 1.0, d) - lens(si, 1.0, d)) / (PI * (so * so - si * si))
    }

    /// (이름, 피치, CD, NA, 차수, 닫힌 식의 값(%))
    const CASES: [(&str, f64, f64, f64, i32, f64); 5] = [
        ("p120_first", 120.0, 60.0, 1.35, 1, 31.18),
        ("p80_first", 80.0, 40.0, 1.35, 1, 4.86),
        ("p200_first", 200.0, 60.0, 1.35, 1, 45.68),
        ("p200_second", 200.0, 60.0, 1.35, 2, 23.59),
        ("p120_na080_first", 120.0, 60.0, 0.80, 1, 0.0),
    ];

    #[test]
    fn pass_fractions_follow_the_overlap_of_two_discs_c15() {
        for (name, pitch, cd, na, k, percent) in CASES {
            let s = with_optics(
                scenario(PresetId::DenseLs, Some(pitch), cd),
                SourceShape::Annular,
                na,
            );
            let p = pupil_of(&s);
            let want = overlap(pitch, k, na);
            assert!((100.0 * want - percent).abs() < 0.005, "{name}: {want}");
            let mut worst = 0.0f64;
            for m in [k, -k] {
                let got = get(&p, m, 0).pass;
                println!("{name} order {m}: pass {got:.6}, closed form {want:.6}");
                worst = worst.max((got - want).abs());
            }
            summary::record(Entry::at_most(
                &format!("optics_orders_pass_{name}"),
                REQ,
                &format!(
                    "|pass fraction of the order +-{k} - disc overlap {percent}%|, L/S {pitch} nm, NA {na}"
                ),
                worst,
                tol::QUADRATURE_ABS,
                "C-15: weight of the solved source points whose shifted frequency is in the pupil",
            ));
            assert!(worst <= tol::QUADRATURE_ABS, "{name}: {worst:e}");
            if percent == 0.0 {
                assert_eq!(get(&p, k, 0).pass, 0.0);
            }
        }
    }

    /// 음성 대조: 차수의 중심이 NA 원 안이면 1, 밖이면 0으로 보는 규칙은 같은 검사에서 실패한다.
    #[test]
    fn a_rule_on_the_order_centre_fails_the_same_check_c15() {
        let p = pupil_of(&scenario(PresetId::DenseLs, Some(120.0), 60.0));
        let first = get(&p, 1, 0);
        assert!(
            first.x > O.na,
            "the centre is outside the NA circle: {first:?}"
        );
        assert!(first.pass > 0.0);
        let centre = if pupil_contains(1.0 / 120.0, 0.0, O.pupil_radius()) {
            1.0
        } else {
            0.0
        };
        let error = (centre - overlap(120.0, 1, O.na)).abs();
        summary::record(Entry::at_least(
            "optics_orders_centre_rule",
            REQ,
            "negative control: |rule on the order centre - disc overlap|, L/S 120 nm",
            error,
            tol::QUADRATURE_ABS,
            "C-15: an order passes in part; its centre does not decide it",
        ));
        assert!(error > tol::QUADRATURE_ABS, "{error:e}");
    }

    #[test]
    fn orders_without_light_are_left_out_c15() {
        // 선폭이 피치의 절반이면 짝수 차수의 계수는 0이다. 반올림 찌꺼기도 목록에 없어야 한다.
        for (pitch, cd) in [
            (120.0, 60.0),
            (120.7, 60.35),
            (393.0, 196.5),
            (1000.0, 500.0),
        ] {
            let p = pupil_of(&scenario(PresetId::DenseLs, Some(pitch), cd));
            let (spacing, list) = orders_of(&p);
            assert!((spacing - LAMBDA / pitch).abs() < 1e-12);
            assert!(list.iter().any(|o| o.m == 1), "{pitch}");
            for o in list {
                assert_eq!(o.n, 0, "{pitch}: dense lines have no y orders: {o:?}");
                assert!(o.m == 0 || o.m % 2 != 0, "{pitch}: {o:?}");
                assert!(o.amplitude > 0.0);
                assert!((o.x - f64::from(o.m) * spacing).abs() < 1e-12 && o.y == 0.0);
                assert!(o.x.abs() <= 3.3);
            }
        }
        let p = pupil_of(&scenario(PresetId::DenseLs, Some(120.0), 50.0));
        assert!(find(&p, 2, 0).is_some() && find(&p, -2, 0).is_some());
        assert!((get(&p, 0, 0).amplitude - 70.0 / 120.0).abs() < 1e-12);
        // 가장 작은 피치의 1차도 창 안에 있다.
        let p = pupil_of(&scenario(PresetId::DenseLs, Some(60.0), 30.0));
        assert!(find(&p, 1, 0).is_some());
    }

    #[test]
    fn the_zero_order_passes_whole_and_dark_orders_get_zero_c15() {
        let reach = O.na * (1.0 + O.sigma_out);
        for shape in SHAPES {
            for s in [
                scenario(PresetId::DenseLs, Some(70.0), 35.0),
                scenario(PresetId::DenseLs, Some(500.0), 60.0),
                scenario(PresetId::ContactArray, Some(200.0), 100.0),
            ] {
                let p = pupil_of(&with_optics(s, shape, O.na));
                assert_eq!(get(&p, 0, 0).pass, 1.0, "{shape:?}");
                for o in orders_of(&p).1 {
                    assert!((0.0..=1.0).contains(&o.pass), "{shape:?} {o:?}");
                    if o.x.hypot(o.y) > reach {
                        assert_eq!(o.pass, 0.0, "{shape:?} {o:?}");
                    }
                }
            }
        }
        // 피치 70에서는 0차 말고 아무 차수도 들어오지 못한다.
        let p = pupil_of(&scenario(PresetId::DenseLs, Some(70.0), 35.0));
        assert!(orders_of(&p).1.len() > 1);
        assert!(
            orders_of(&p)
                .1
                .iter()
                .all(|o| (o.m == 0) == (o.pass == 1.0) && (o.m != 0) == (o.pass == 0.0))
        );
    }

    #[test]
    fn contact_dipoles_swap_the_two_axes_c15() {
        let at = |shape: SourceShape| {
            let p = pupil_of(&with_optics(
                scenario(PresetId::ContactArray, Some(120.0), 60.0),
                shape,
                O.na,
            ));
            (get(&p, 1, 0).pass, get(&p, 0, 1).pass)
        };
        let (x10, x01) = at(SourceShape::DipoleX);
        let (y10, y01) = at(SourceShape::DipoleY);
        assert!((x10 - x01).abs() > 0.1, "{x10} {x01}");
        assert!((x10 - y01).abs() < 1e-12 && (x01 - y10).abs() < 1e-12);
        let (a10, a01) = at(SourceShape::Annular);
        assert!((a10 - a01).abs() < 1e-12, "{a10} {a01}");
    }

    #[test]
    fn the_source_outline_is_the_continuous_region_c15() {
        let arcs = |shape: SourceShape, na: f64| {
            pupil_of(&with_optics(Scenario::of(PresetId::DenseLs), shape, na)).source
        };
        let ring = |r_in: f64, r_out: f64, start_deg: f64, span_deg: f64| SourceArc {
            r_in,
            r_out,
            start_deg,
            span_deg,
        };
        for na in [1.35, 0.6] {
            let (i, o) = (0.7 * na, 0.9 * na);
            assert_eq!(
                arcs(SourceShape::Conventional, na),
                [ring(0.0, o, 0.0, 360.0)]
            );
            assert_eq!(arcs(SourceShape::Annular, na), [ring(i, o, 0.0, 360.0)]);
            assert_eq!(
                arcs(SourceShape::DipoleX, na),
                [ring(i, o, -17.5, 35.0), ring(i, o, 162.5, 35.0)]
            );
            assert_eq!(
                arcs(SourceShape::DipoleY, na),
                [ring(i, o, 72.5, 35.0), ring(i, o, 252.5, 35.0)]
            );
            assert_eq!(arcs(SourceShape::Cquad, na).len(), 4);
            assert_eq!(arcs(SourceShape::Quasar, na)[0], ring(i, o, 27.5, 35.0));
            assert_eq!(arcs(SourceShape::Quasar, na).len(), 4);
            assert_eq!(
                pupil_of(&with_optics(
                    Scenario::of(PresetId::DenseLs),
                    SourceShape::Annular,
                    na
                ))
                .na,
                na
            );
        }
    }

    const APERIODIC: [PresetId; 3] = [PresetId::IsoLine, PresetId::LineEnd, PresetId::LShape];

    struct Sampled {
        nx: usize,
        ny: usize,
        step: f64,
        background: bool,
        magnitude: Vec<f32>,
    }

    fn sampled(s: &Scenario) -> Sampled {
        match pupil_of(s).content {
            PupilContent::Continuous {
                nx,
                ny,
                step,
                background,
                magnitude,
            } => Sampled {
                nx,
                ny,
                step,
                background,
                magnitude,
            },
            other => panic!("a pattern that does not repeat has no orders: {other:?}"),
        }
    }

    #[test]
    fn patterns_that_do_not_repeat_give_a_spectrum_c15() {
        for preset in APERIODIC {
            let s = sampled(&Scenario::of(preset));
            let line = preset == PresetId::IsoLine;
            assert_eq!(s.nx, 317, "{preset:?}");
            assert_eq!(s.ny, if line { 1 } else { 197 }, "{preset:?}");
            assert_eq!(s.step, SPECTRUM_STEP);
            assert_eq!(s.step, 1.0 / 48.0);
            assert!(s.background, "bright field");
            assert_eq!(s.magnitude.len(), s.nx * s.ny);
            assert!(s.magnitude.iter().all(|v| (0.0..=1.0).contains(v)));
            assert_eq!(s.magnitude.iter().copied().fold(0.0, f32::max), 1.0);
        }
    }

    /// 계산 타일의 격자 주파수에서는 타일 스펙트럼 계수에 타일 넓이(고립 라인은 타일 폭)를 곱한
    /// 값과 같아야 한다. 화면의 배열은 같은 함수를 방향 사인의 격자에서 읽은 것이다.
    #[test]
    fn the_spectrum_matches_the_mask_coefficients_c15() {
        let grid = GridSpec::isolated(&O).expect("isolated grid");
        let (lx, ly) = (grid.lx_nm(), grid.ly_nm());
        // mask_spectrum이 채우는 띠 안의 지수만 견준다.
        let band: Vec<i64> = (-54..=54).collect();
        let freq = |k: &i64, l: f64| *k as f64 / l;
        let mut worst = 0.0f64;
        for preset in APERIODIC {
            let s = Scenario::of(preset);
            let mask = mask_of(&s).expect("mask");
            let spectrum = mask_spectrum(&mask, &grid, &O);
            let line = preset == PresetId::IsoLine;
            let fx: Vec<f64> = band.iter().map(|k| freq(k, lx)).collect();
            let fy: Vec<f64> = band.iter().map(|k| freq(k, ly)).collect();
            let got = mask_transform(&mask, &fx, (!line).then_some(&fy[..]));
            let rows: &[i64] = if line { &[0] } else { &band };
            let area = if line { lx } else { lx * ly };
            let (mut diff, mut peak) = (0.0f64, 0.0f64);
            for (j, &ky) in rows.iter().enumerate() {
                for (i, &kx) in band.iter().enumerate() {
                    if (kx, ky) == (0, 0) {
                        continue;
                    }
                    let c = spectrum.at(kx, ky);
                    let want = Complex64::new(f64::from(c.re), f64::from(c.im)) * area;
                    diff = diff.max((got[j * band.len() + i] - want).norm());
                    peak = peak.max(want.norm());
                }
            }
            println!("{preset:?}: {:e} of the peak", diff / peak);
            worst = worst.max(diff / peak);

            // 화면의 배열: 가운데 표본이 원점이고 행 0이 -y다. 자기 최댓값으로 나눈 크기다.
            let shown = sampled(&s);
            let axis = |i: usize, n: usize| (i as f64 - (n / 2) as f64) * shown.step / LAMBDA;
            let ux: Vec<f64> = (0..shown.nx).map(|i| axis(i, shown.nx)).collect();
            let uy: Vec<f64> = (0..shown.ny).map(|j| axis(j, shown.ny)).collect();
            let raw = mask_transform(&mask, &ux, (!line).then_some(&uy[..]));
            let max = raw.iter().map(|c| c.norm()).fold(0.0, f64::max);
            for (v, c) in shown.magnitude.iter().zip(&raw) {
                assert!((f64::from(*v) - c.norm() / max).abs() < 1e-6);
            }
        }
        summary::record(Entry::at_most(
            "optics_orders_continuous_vs_tile_spectrum",
            REQ,
            "max |continuous transform - tile coefficient x tile area| / peak, origin excluded, 3 patterns",
            worst,
            1e-6,
            "C-15: the background delta is left out; the rectangles have the same transform",
        ));
        assert!(worst <= 1e-6, "{worst:e}");
    }

    /// 무게의 비를 여기서 다시 센다. 엔진의 차수 모듈과 코드를 나누지 않는다.
    fn counted(o: &Order, pitch: f64, optics: &OpticalConditions, count: usize) -> f64 {
        let (mut through, mut total) = (0.0f64, 0.0f64);
        for q in source_points(optics, count) {
            total += q.w;
            let (x, y) = (f64::from(o.m) / pitch + q.fx, f64::from(o.n) / pitch + q.fy);
            if pupil_contains(x, y, optics.pupil_radius()) {
                through += q.w;
            }
        }
        through / total
    }

    #[test]
    fn a_preview_counts_the_points_it_solved_c15() {
        let s = scenario(PresetId::ContactArray, Some(1000.0), 600.0);
        let low = simulate_with_sampler(&s, Quality::Preview)
            .expect("preview")
            .0;
        let full = simulate(&s).expect("final");
        assert_eq!(low.meta.quality, Quality::Preview);
        for out in [&low, &full] {
            let (spacing, list) = orders_of(&out.pupil);
            assert!((spacing - 0.193).abs() < 1e-12);
            assert!(list.len() > 500 && list.len() <= 35 * 35, "{}", list.len());
        }
        let mut differ = 0;
        for o in orders_of(&low.pupil).1.iter().step_by(17) {
            let want = counted(o, 1000.0, &O, SOURCES_CONTACT_PREVIEW);
            assert!((o.pass - want).abs() < 1e-12, "{o:?} {want}");
            differ += usize::from(o.pass != get(&full.pupil, o.m, o.n).pass);
        }
        assert!(
            differ > 0,
            "the preview and the final image use different points"
        );
    }

    /// 퓨필 데이터를 만드는 데 걸린 시간. 통과 기준이 아니고 SUMMARY에 적을 값이다
    /// (`cargo test --release ... -- --nocapture`).
    #[test]
    fn time_to_make_the_pupil_data_c15() {
        let mut cases: Vec<(String, Scenario)> = [
            PresetId::DenseLs,
            PresetId::IsoLine,
            PresetId::LineEnd,
            PresetId::ContactArray,
            PresetId::LShape,
        ]
        .map(|p| (format!("{p:?} default"), Scenario::of(p)))
        .to_vec();
        cases.push((
            "ContactArray pitch 1000".into(),
            scenario(PresetId::ContactArray, Some(1000.0), 600.0),
        ));
        for (name, s) in cases {
            let out = simulate(&s).expect("valid");
            let mask = mask_of(&s).expect("mask");
            let sources = source_points(&O, out.meta.source_points);
            let periodic = out.meta.cutoff_pitch_nm.is_some();
            let mut times: Vec<f64> = (0..5)
                .map(|_| {
                    let start = std::time::Instant::now();
                    std::hint::black_box(pupil_data(&mask, &sources, &O, periodic));
                    start.elapsed().as_secs_f64() * 1e3
                })
                .collect();
            times.sort_by(f64::total_cmp);
            println!("pupil data, {name}: median {:.3} ms", times[2]);
        }
    }
}
