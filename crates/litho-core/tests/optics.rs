//! 광학 조건을 바꿨을 때의 검증: 조명 형태의 광원점, clear field, 방향별 해상 한계.
//! 규약 C-05(주파수와 퓨필 조건)와 C-08(광원).
//!
//! 뒤의 plan이 `defocus`, `quadrature`, `orders` 모듈을 더한다. 모든 테스트는 단언하기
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
        for (count, rings, angles) in [(768, 12, 64), (144, 6, 24)] {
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
