//! The five presets: geometry, ranges, catalog and defaults (PHYS-02, PHYS-04).
//!
//! The control lists follow decision D-20: only the periodic presets (dense L/S and
//! the contact array) have a pitch; the isolated line and the L shape have only a
//! CD; the line end has a CD and a tip gap. Tone is fixed per preset (D-08), so the
//! scenario carries no tone field. see docs/CONVENTIONS.md C-07, C-10

mod support;

use litho_core::{
    Boundary, ControlSpec, CutOrientation, CutoffPitch, GridSpec, LithoError, OpticalConditions,
    OpticsInput, ParamField, PresetId, PresetInfo, Quality, Scenario, ShapeGroup, Simulator,
    SourceShape, TileKind, Tone, Unit, mask_of, optics_catalog, preset_catalog, simulate,
    simulate_with_sampler, validate,
};
use proptest::prelude::*;
use support::tolerances::{CUTOFF_CONTRAST, SYMMETRY_ABS};

fn scenario(preset: PresetId, pitch: Option<f64>, cd: Option<f64>, gap: Option<f64>) -> Scenario {
    Scenario {
        pitch_nm: pitch,
        cd_nm: cd,
        gap_nm: gap,
        ..Scenario::of(preset)
    }
}

fn default_of(preset: PresetId) -> Scenario {
    scenario(preset, None, None, None)
}

fn info(preset: PresetId) -> PresetInfo {
    preset_catalog()
        .into_iter()
        .find(|p| p.id == preset)
        .expect("preset is in the catalog")
}

fn fields(preset: PresetId) -> Vec<ParamField> {
    info(preset).controls.iter().map(|c| c.field).collect()
}

fn control(preset: PresetId, field: ParamField) -> ControlSpec {
    *info(preset)
        .controls
        .iter()
        .find(|c| c.field == field)
        .expect("control exists")
}

const ALL: [PresetId; 5] = [
    PresetId::DenseLs,
    PresetId::IsoLine,
    PresetId::LineEnd,
    PresetId::ContactArray,
    PresetId::LShape,
];

mod catalog {
    use super::*;

    #[test]
    fn the_catalog_lists_five_presets_in_display_order() {
        let ids: Vec<_> = preset_catalog().iter().map(|p| p.id).collect();
        assert_eq!(ids, ALL);
    }

    #[test]
    fn the_control_lists_follow_decision_d20() {
        use ParamField::{Cd, Gap, Pitch};
        assert_eq!(fields(PresetId::DenseLs), [Pitch, Cd]);
        assert_eq!(fields(PresetId::ContactArray), [Pitch, Cd]);
        assert_eq!(fields(PresetId::IsoLine), [Cd]);
        assert_eq!(fields(PresetId::LineEnd), [Cd, Gap]);
        assert_eq!(fields(PresetId::LShape), [Cd]);
        // Non-periodic presets never offer a pitch.
        for p in [PresetId::IsoLine, PresetId::LineEnd, PresetId::LShape] {
            assert!(!fields(p).contains(&Pitch), "{p:?} must not have a pitch");
        }
    }

    #[test]
    fn tone_and_boundary_are_fixed_per_preset() {
        for p in ALL {
            let i = info(p);
            let (tone, boundary) = match p {
                PresetId::ContactArray => (Tone::DarkField, Boundary::Periodic),
                PresetId::DenseLs => (Tone::BrightField, Boundary::Periodic),
                _ => (Tone::BrightField, Boundary::Window),
            };
            assert_eq!(i.tone, tone, "{p:?}");
            assert_eq!(i.boundary, boundary, "{p:?}");
            assert_eq!(i.anchor_nm, [0.0, 0.0], "{p:?}");
        }
    }

    #[test]
    fn fixed_dimensions_come_from_the_catalog() {
        assert!(info(PresetId::DenseLs).fixed.is_empty());
        assert!(info(PresetId::IsoLine).fixed.is_empty());
        assert!(info(PresetId::ContactArray).fixed.is_empty());
        let le = info(PresetId::LineEnd).fixed;
        assert_eq!(le.len(), 1);
        assert_eq!(le["line_length_nm"], 1500.0);
        let l = info(PresetId::LShape).fixed;
        assert_eq!(l.len(), 2);
        assert_eq!(l["arm_vertical_nm"], 500.0);
        assert_eq!(l["arm_horizontal_nm"], 250.0);
    }

    #[test]
    fn catalog_ranges_are_the_validated_ranges() {
        // Every default is valid, the bounds are valid, and one step outside is rejected
        // with the very numbers the catalog states.
        for p in ALL {
            assert!(validate(&default_of(p)).is_empty(), "{p:?} default");
            let periodic = fields(p).contains(&ParamField::Pitch);
            for c in info(p).controls {
                // CD < pitch couples the two controls of a periodic preset: test the CD
                // at the largest pitch and the pitch at the smallest CD.
                let at = |v: f64| -> Scenario {
                    let mut s = default_of(p);
                    match c.field {
                        ParamField::Pitch => {
                            s.pitch_nm = Some(v);
                            s.cd_nm = Some(control(p, ParamField::Cd).min);
                        }
                        ParamField::Cd => {
                            s.cd_nm = Some(v);
                            if periodic {
                                s.pitch_nm = Some(control(p, ParamField::Pitch).max);
                            }
                        }
                        ParamField::Gap => s.gap_nm = Some(v),
                        _ => unreachable!("unknown control"),
                    }
                    s
                };
                assert!(validate(&at(c.min)).is_empty(), "{p:?} {:?} min", c.field);
                assert!(validate(&at(c.max)).is_empty(), "{p:?} {:?} max", c.field);
                for (name, v) in [("below", c.min - 1.0), ("above", c.max + 1.0)] {
                    let found = validate(&at(v)).iter().any(|x| {
                        matches!(
                            x.error,
                            LithoError::OutOfRange { field, min, max, .. }
                                if field == c.field && min == c.min && max == c.max
                        )
                    });
                    assert!(found, "{p:?} {:?} {name}", c.field);
                }
            }
        }
    }

    #[test]
    fn each_preset_has_a_first_cut_line() {
        use CutOrientation::{Horizontal, Vertical};
        for p in ALL {
            let want = match p {
                PresetId::LineEnd => (Vertical, 0.0),
                PresetId::LShape => (Horizontal, 250.0),
                _ => (Horizontal, 0.0),
            };
            let cut = info(p).cut;
            assert_eq!((cut.orientation, cut.position_nm), want, "{p:?}");
        }
        let json = serde_json::to_value(info(PresetId::LineEnd)).unwrap();
        assert_eq!(json["cut"]["orientation"], "vertical");
        assert_eq!(json["cut"]["position_nm"], 0.0);
    }

    #[test]
    fn the_stated_ranges_and_defaults() {
        use ParamField::{Cd, Gap, Pitch};
        let spec = |p, f| {
            let c = control(p, f);
            (c.default, c.min, c.max)
        };
        assert_eq!(spec(PresetId::DenseLs, Pitch), (120.0, 60.0, 1000.0));
        assert_eq!(spec(PresetId::DenseLs, Cd), (60.0, 10.0, 800.0));
        assert_eq!(spec(PresetId::IsoLine, Cd), (60.0, 10.0, 800.0));
        assert_eq!(spec(PresetId::LineEnd, Cd), (60.0, 10.0, 400.0));
        assert_eq!(spec(PresetId::LineEnd, Gap), (100.0, 40.0, 400.0));
        assert_eq!(spec(PresetId::ContactArray, Pitch), (120.0, 60.0, 1000.0));
        assert_eq!(spec(PresetId::ContactArray, Cd), (60.0, 10.0, 800.0));
        assert_eq!(spec(PresetId::LShape, Cd), (60.0, 10.0, 200.0));
    }
}

mod defaults {
    use super::*;

    #[test]
    fn iso_line_default() {
        let out = simulate(&default_of(PresetId::IsoLine)).unwrap();
        let m = &out.meta;
        assert_eq!(m.tile_nm, [4096.0, 4096.0]);
        assert_eq!(m.grid, [120, 120]);
        assert_eq!(m.display_grid, [480, 480]);
        assert_eq!(m.source_points, 6120);
        assert_eq!(m.boundary, Boundary::Window);
        assert_eq!(m.tone, Tone::BrightField);
        assert_eq!(m.cutoff_pitch_nm, None);
        assert_eq!(m.dims.pitch_nm, None);
        assert_eq!(m.dims.cd_nm, Some(60.0));
        assert_eq!(out.aerial.len(), 480 * 480);
    }

    #[test]
    fn contact_array_default() {
        let out = simulate(&default_of(PresetId::ContactArray)).unwrap();
        let m = &out.meta;
        assert_eq!(m.tone, Tone::DarkField);
        assert_eq!(m.boundary, Boundary::Periodic);
        assert_eq!(m.source_points, 12288);
        assert_eq!(m.dims.pitch_nm, Some(120.0));
        assert_eq!(m.dims.cd_nm, Some(60.0));
        assert!(m.cutoff_pitch_nm.is_some());
        // The anchor is the hole centre: the brightest point of the tile.
        // 최대는 같은 영상의 타일 전체 극값이고 (C-13) 이 배열에서는 구멍 중심, 곧
        // 기준점에 있다. 전의 1e-3은 표시 표본과 기준점 사이의 거리를 덮는 여유였다.
        // 1e-5는 화면 넷째 자리 단위의 10분의 1이다. `STATS_EXTREMA_ABS`에 묶지
        // 않는다. 여기서 재는 것은 오라클 오차가 아니라 기준점 값과 극값이라는 서로
        // 다른 두 계산의 차이다.
        assert!(
            (out.stats.center - out.stats.max).abs() <= 1e-5,
            "centre {} max {}",
            out.stats.center,
            out.stats.max
        );
    }

    /// C-08: 점 수는 마스크 차원이 정한다. 접점 배열은 피치 480 nm에서 갈린다.
    #[test]
    fn source_points_follow_the_mask_c08() {
        let count = |preset, pitch_nm| {
            let s = Scenario {
                pitch_nm,
                ..default_of(preset)
            };
            simulate(&s).unwrap().meta.source_points
        };
        assert_eq!(count(PresetId::DenseLs, None), 6120);
        assert_eq!(count(PresetId::DenseLs, Some(1000.0)), 6120);
        assert_eq!(count(PresetId::ContactArray, Some(480.0)), 12288);
        assert_eq!(count(PresetId::ContactArray, Some(481.0)), 6120);
    }

    #[test]
    fn non_periodic_presets_have_the_isolated_tile() {
        for p in [PresetId::IsoLine, PresetId::LineEnd, PresetId::LShape] {
            let m = simulate(&default_of(p)).unwrap().meta;
            assert_eq!(m.tile_nm, [4096.0, 4096.0], "{p:?}");
            let count = if p == PresetId::IsoLine { 6120 } else { 1140 };
            assert_eq!(m.source_points, count, "{p:?}");
            assert_eq!(m.boundary, Boundary::Window, "{p:?}");
            assert_eq!(m.cutoff_pitch_nm, None, "{p:?}");
            assert_eq!(m.dims.pitch_nm, None, "{p:?}");
            assert_eq!(m.anchor_nm, [0.0, 0.0], "{p:?}");
        }
    }

    #[test]
    fn an_isolated_tile_below_4000_nm_cannot_be_built() {
        // PHYS-04: the grid constructor, not the UI, enforces the minimum.
        let o = OpticalConditions::ICCAD13;
        let e = GridSpec::new(3999.0, 3999.0, 120, 120, TileKind::Isolated, &o).unwrap_err();
        assert!(
            matches!(e, LithoError::IsolatedTileTooSmall { .. }),
            "{e:?}"
        );
        assert!(GridSpec::new(4000.0, 4000.0, 120, 120, TileKind::Isolated, &o).is_ok());
        assert_eq!(GridSpec::isolated(&o).unwrap().lx_nm(), 4096.0);
    }

    fn stats_at(p: PresetId, cd: f64) -> litho_core::Stats {
        simulate(&scenario(p, None, Some(cd), None)).unwrap().stats
    }

    #[test]
    fn one_nanometre_of_cd_changes_a_shown_number_for_every_preset() {
        // Success criterion 2: one of min, max, centre changes by at least 1e-3.
        for p in ALL {
            let (a, b) = (stats_at(p, 60.0), stats_at(p, 61.0));
            let change = (a.min - b.min)
                .abs()
                .max((a.max - b.max).abs())
                .max((a.center - b.center).abs());
            assert!(change >= 1e-3, "{p:?}: {a:?} vs {b:?}");
        }
    }

    #[test]
    fn one_nanometre_of_cd_changes_the_centre_value() {
        // The anchor of the L shape is the inner (concave) corner. Growing the CD moves
        // only the outer edges of the arms, so the centre value there moves by 2.6e-4
        // (measured, 0.23069 to 0.23095) while the minimum moves by 3.4e-3. The L shape
        // is therefore checked through the any-of-three test above, not through its centre.
        for p in ALL {
            if p == PresetId::LShape {
                continue;
            }
            let (a, b) = (stats_at(p, 60.0).center, stats_at(p, 61.0).center);
            assert!((a - b).abs() >= 1e-3, "{p:?}: {a} vs {b}");
        }
    }
}

mod geometry {
    use super::*;

    #[test]
    fn line_end_rects_are_the_two_mirrored_tips() {
        let m = mask_of(&scenario(PresetId::LineEnd, None, None, Some(100.0))).unwrap();
        let r = m.rects();
        assert_eq!(r.len(), 2);
        let mut y: Vec<(f64, f64)> = r.iter().map(|r| (r.y0, r.y1)).collect();
        y.sort_by(|a, b| a.0.total_cmp(&b.0));
        assert_eq!(y, [(-1550.0, -50.0), (50.0, 1550.0)]);
        for rect in r {
            assert_eq!((rect.x0, rect.x1), (-30.0, 30.0));
            assert_eq!(rect.value.re, 0.0);
            assert_eq!(rect.value.im, 0.0);
        }
        assert_eq!(m.background().re, 1.0);
    }

    #[test]
    fn line_end_tips_follow_the_gap() {
        let m = mask_of(&scenario(PresetId::LineEnd, None, Some(40.0), Some(101.0))).unwrap();
        let mut y: Vec<(f64, f64)> = m.rects().iter().map(|r| (r.y0, r.y1)).collect();
        y.sort_by(|a, b| a.0.total_cmp(&b.0));
        assert_eq!(y, [(-1550.5, -50.5), (50.5, 1550.5)]);
    }

    #[test]
    fn l_shape_is_two_non_overlapping_arms() {
        // Mask::new rejects overlapping rectangles, so building it at all is the check.
        let m = mask_of(&default_of(PresetId::LShape)).unwrap();
        let r = m.rects();
        assert_eq!(r.len(), 2);
        let vertical = r.iter().find(|r| r.height() > r.width()).unwrap();
        let horizontal = r.iter().find(|r| r.width() > r.height()).unwrap();
        // Vertical arm: x -CD..0, y 0..500. Horizontal arm: x -CD..250, y -CD..0.
        assert_eq!(
            (vertical.x0, vertical.x1, vertical.y0, vertical.y1),
            (-60.0, 0.0, 0.0, 500.0)
        );
        assert_eq!(
            (horizontal.x0, horizontal.x1, horizontal.y0, horizontal.y1),
            (-60.0, 250.0, -60.0, 0.0)
        );
        assert_eq!(vertical.height(), 500.0);
        assert_eq!(horizontal.x1, 250.0);
        assert!(!vertical.overlaps(horizontal));
    }

    #[test]
    fn contact_array_is_one_square_hole_in_a_dark_cell() {
        let m = mask_of(&default_of(PresetId::ContactArray)).unwrap();
        assert_eq!(m.background().re, 0.0);
        assert_eq!(m.cell_nm(), (120.0, 120.0));
        let r = m.rects();
        assert_eq!(r.len(), 1);
        assert_eq!(
            (r[0].x0, r[0].y0, r[0].x1, r[0].y1),
            (-30.0, -30.0, 30.0, 30.0)
        );
        assert_eq!(r[0].value.re, 1.0);
    }

    #[test]
    fn iso_line_spans_the_whole_tile_height() {
        let m = mask_of(&default_of(PresetId::IsoLine)).unwrap();
        assert_eq!(m.cell_nm(), (4096.0, 4096.0));
        let r = m.rects();
        assert_eq!(r.len(), 1);
        assert_eq!(
            (r[0].x0, r[0].y0, r[0].x1, r[0].y1),
            (-30.0, -2048.0, 30.0, 2048.0)
        );
    }

    #[test]
    fn mask_values_are_zero_and_one_only() {
        // D-13: the presets draw binary masks.
        for p in ALL {
            let m = mask_of(&default_of(p)).unwrap();
            for v in std::iter::once(m.background()).chain(m.rects().iter().map(|r| r.value)) {
                assert!(v.im == 0.0 && (v.re == 0.0 || v.re == 1.0), "{p:?}: {v}");
            }
        }
    }
}

mod rejection {
    use super::*;

    #[test]
    fn out_of_range_values_report_the_preset_range() {
        let v = validate(&scenario(PresetId::LShape, None, Some(201.0), None));
        assert_eq!(v.len(), 1);
        assert_eq!(v[0].field, Some(ParamField::Cd));
        assert_eq!(
            v[0].error,
            LithoError::OutOfRange {
                field: ParamField::Cd,
                value: 201.0,
                min: 10.0,
                max: 200.0
            }
        );
        let v = validate(&scenario(PresetId::LineEnd, None, None, Some(39.0)));
        assert_eq!(
            v[0].error,
            LithoError::OutOfRange {
                field: ParamField::Gap,
                value: 39.0,
                min: 40.0,
                max: 400.0
            }
        );
        let v = validate(&scenario(PresetId::LineEnd, None, Some(401.0), None));
        assert_eq!(
            v[0].error,
            LithoError::OutOfRange {
                field: ParamField::Cd,
                value: 401.0,
                min: 10.0,
                max: 400.0
            }
        );
    }

    #[test]
    fn periodic_presets_reject_a_cd_that_reaches_the_pitch() {
        for p in [PresetId::DenseLs, PresetId::ContactArray] {
            let v = validate(&scenario(p, Some(120.0), Some(120.0), None));
            assert_eq!(v.len(), 1, "{p:?}");
            assert_eq!(v[0].field, Some(ParamField::Cd));
            assert!(
                matches!(v[0].error, LithoError::CdNotLessThanPitch { .. }),
                "{p:?}"
            );
        }
    }

    #[test]
    fn fields_a_preset_does_not_use_are_ignored() {
        // The relation CD < pitch belongs to the periodic presets only; a stray pitch,
        // gap or NaN on a preset that has no such control changes nothing.
        for p in [PresetId::IsoLine, PresetId::LShape] {
            let s = scenario(p, Some(f64::NAN), None, Some(f64::NAN));
            assert!(validate(&s).is_empty(), "{p:?}");
            let plain = simulate(&default_of(p)).unwrap();
            assert_eq!(simulate(&s).unwrap().aerial, plain.aerial, "{p:?}");
        }
        let s = scenario(PresetId::LineEnd, Some(10.0), None, None);
        assert!(validate(&s).is_empty());
        let s = scenario(PresetId::DenseLs, None, None, Some(f64::NAN));
        assert!(validate(&s).is_empty());
        let s = scenario(PresetId::ContactArray, None, None, Some(1e9));
        assert!(validate(&s).is_empty());
    }

    #[test]
    fn a_cd_larger_than_the_pitch_is_fine_where_there_is_no_pitch() {
        // CD 150 on an isolated line is unrelated to any pitch value.
        let s = scenario(PresetId::IsoLine, Some(100.0), Some(150.0), None);
        assert!(validate(&s).is_empty());
    }

    #[test]
    fn nan_on_a_used_field_is_not_finite() {
        let v = validate(&scenario(PresetId::LineEnd, None, None, Some(f64::NAN)));
        assert_eq!(v.len(), 1);
        assert_eq!(
            v[0].error,
            LithoError::NotFinite {
                field: ParamField::Gap
            }
        );
    }
}

fn in_range_scenario(preset: PresetId, a: f64, b: f64) -> Scenario {
    // a and b in [0, 1] pick a point of each control's interval.
    let at = |f: ParamField, t: f64| {
        let spec = control(preset, f);
        (spec.min + t * (spec.max - spec.min)).round()
    };
    let mut s = default_of(preset);
    match preset {
        PresetId::DenseLs | PresetId::ContactArray => {
            let pitch = at(ParamField::Pitch, a);
            let cd_spec = control(preset, ParamField::Cd);
            // CD stays strictly below the pitch.
            let cd_max = cd_spec.max.min(pitch - 1.0);
            s.pitch_nm = Some(pitch);
            s.cd_nm = Some((cd_spec.min + b * (cd_max - cd_spec.min)).round());
        }
        PresetId::IsoLine | PresetId::LShape => s.cd_nm = Some(at(ParamField::Cd, a)),
        PresetId::LineEnd => {
            s.cd_nm = Some(at(ParamField::Cd, a));
            s.gap_nm = Some(at(ParamField::Gap, b));
        }
        _ => unreachable!("unknown preset"),
    }
    s
}

/// 컨트롤 하나에 넣는 값. 대부분은 범위 안(양 끝 포함)이라 풀이까지 간다.
#[derive(Clone, Copy, Debug)]
enum Pick {
    /// 비워 둔다.
    Empty,
    /// 범위를 0에서 1로 볼 때의 자리.
    Inside(f64),
    Low,
    High,
    /// 임의의 f64. NaN, 무한대, 비정규 수도 나온다.
    Any(f64),
}

fn pick() -> impl Strategy<Value = Pick> {
    prop_oneof![
        3 => Just(Pick::Empty),
        6 => (0.0f64..1.0).prop_map(Pick::Inside),
        3 => Just(Pick::Low),
        3 => Just(Pick::High),
        1 => proptest::num::f64::ANY.prop_map(Pick::Any),
    ]
}

impl Pick {
    fn value(self, min: f64, max: f64) -> Option<f64> {
        match self {
            Pick::Empty => None,
            Pick::Inside(t) => Some((min + t * (max - min)).clamp(min, max)),
            Pick::Low => Some(min),
            Pick::High => Some(max),
            Pick::Any(v) => Some(v),
        }
    }
}

/// `limit`보다 작은 가장 큰 f64. 서로 순서가 있는 두 값이 맞닿는 자리다.
fn just_below(limit: f64) -> f64 {
    f64::from_bits(limit.to_bits() - 1)
}

/// 앞의 값이 범위 안이면 그 바로 아래까지, 아니면 자기 범위의 끝까지.
fn upper(own_max: f64, limit: Option<f64>, limit_range: (f64, f64)) -> f64 {
    match limit {
        Some(l) if l >= limit_range.0 && l <= limit_range.1 => own_max.min(just_below(l)),
        _ => own_max,
    }
}

fn any_preset() -> impl Strategy<Value = PresetId> {
    proptest::sample::select(ALL.to_vec())
}

/// 프리셋이 쓰지 않는 칸에도 값을 넣는다. 그 값은 읽히지 않아야 한다.
fn any_dimensions() -> impl Strategy<Value = Scenario> {
    (any_preset(), pick(), pick(), pick()).prop_map(|(preset, p, c, g)| {
        let range = |f: ParamField| {
            info(preset)
                .controls
                .iter()
                .find(|s| s.field == f)
                .map_or((0.0, 500.0), |s| (s.min, s.max))
        };
        let pitch_range = range(ParamField::Pitch);
        let pitch = p.value(pitch_range.0, pitch_range.1);
        let (cd_min, cd_max) = range(ParamField::Cd);
        let cd_max = if fields(preset).contains(&ParamField::Pitch) {
            upper(cd_max, pitch, pitch_range)
        } else {
            cd_max
        };
        let (gap_min, gap_max) = range(ParamField::Gap);
        scenario(
            preset,
            pitch,
            c.value(cd_min, cd_max),
            g.value(gap_min, gap_max),
        )
    })
}

/// 형태가 읽지 않는 칸에도 값을 넣는다.
fn any_optics() -> impl Strategy<Value = Scenario> {
    let shapes: Vec<SourceShape> = optics_catalog().shapes.iter().map(|s| s.id).collect();
    (
        any_preset(),
        proptest::sample::select(shapes),
        [pick(), pick(), pick(), pick(), pick(), pick()],
    )
        .prop_map(|(preset, shape, [out, inner, angle, na, defocus, dose])| {
            let range = |f: ParamField| {
                optics_catalog()
                    .shapes
                    .iter()
                    .flat_map(|s| s.controls.clone())
                    .find(|c| c.field == f)
                    .map(|c| (c.min, c.max))
                    .expect("an optical control")
            };
            let of = |p: Pick, f: ParamField| p.value(range(f).0, range(f).1);
            let sigma_out = of(out, ParamField::SigmaOut);
            let (in_min, in_max) = range(ParamField::SigmaIn);
            let in_max = upper(in_max, sigma_out, range(ParamField::SigmaOut));
            Scenario {
                optics: OpticsInput {
                    shape: Some(shape),
                    sigma_out,
                    sigma_in: inner.value(in_min, in_max),
                    pole_angle: of(angle, ParamField::PoleAngle),
                    na: of(na, ParamField::Na),
                    defocus: of(defocus, ParamField::Defocus),
                    dose: of(dose, ParamField::Dose),
                },
                ..Scenario::of(preset)
            }
        })
}

/// 치수와 NA를 함께 바꾼다.
fn any_dimensions_and_na() -> impl Strategy<Value = Scenario> {
    (any_dimensions(), any_optics()).prop_map(|(s, o)| Scenario {
        optics: OpticsInput {
            na: o.optics.na,
            ..Default::default()
        },
        ..s
    })
}

/// 거절된 입력은 풀이에 닿지 않으므로, 아래 성질 테스트의 입력은 대부분 받아들여져야 한다.
/// 거절되는 것도 있어야 한다.
#[test]
fn most_generated_scenarios_reach_the_solver() {
    use proptest::strategy::ValueTree;
    use proptest::test_runner::TestRunner;
    fn accepted(strategy: impl Strategy<Value = Scenario>) -> f64 {
        const N: usize = 1000;
        let mut runner = TestRunner::deterministic();
        let count = (0..N)
            .filter(|_| {
                let s = strategy.new_tree(&mut runner).expect("a value").current();
                validate(&s).is_empty()
            })
            .count();
        count as f64 / N as f64
    }
    for (name, share) in [
        ("dimensions", accepted(any_dimensions())),
        ("optics", accepted(any_optics())),
        ("dimensions and NA", accepted(any_dimensions_and_na())),
    ] {
        println!("accepted, {name}: {share}");
        assert!((0.5..0.95).contains(&share), "{name}: {share}");
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(16))]

    #[test]
    fn dense_ls_in_range_dimensions_simulate(a in 0.0f64..=1.0, b in 0.0f64..=1.0) {
        let s = in_range_scenario(PresetId::DenseLs, a, b);
        prop_assert!(validate(&s).is_empty());
        let out = simulate(&s);
        prop_assert!(out.is_ok());
        prop_assert!(out.unwrap().aerial.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn iso_line_in_range_dimensions_simulate(a in 0.0f64..=1.0) {
        let s = in_range_scenario(PresetId::IsoLine, a, 0.0);
        prop_assert!(validate(&s).is_empty());
        prop_assert!(simulate(&s).is_ok());
    }

    #[test]
    fn line_end_in_range_dimensions_simulate(a in 0.0f64..=1.0, b in 0.0f64..=1.0) {
        let s = in_range_scenario(PresetId::LineEnd, a, b);
        prop_assert!(validate(&s).is_empty());
        prop_assert!(simulate(&s).is_ok());
    }

    #[test]
    fn contact_array_in_range_dimensions_simulate(a in 0.0f64..=1.0, b in 0.0f64..=1.0) {
        let s = in_range_scenario(PresetId::ContactArray, a, b);
        prop_assert!(validate(&s).is_empty());
        let out = simulate(&s);
        prop_assert!(out.is_ok());
        prop_assert!(out.unwrap().aerial.iter().all(|v| v.is_finite()));
    }

    #[test]
    fn l_shape_in_range_dimensions_simulate(a in 0.0f64..=1.0) {
        let s = in_range_scenario(PresetId::LShape, a, 0.0);
        prop_assert!(validate(&s).is_empty());
        prop_assert!(simulate(&s).is_ok());
    }

    #[test]
    fn no_preset_panics_on_arbitrary_numbers(s in any_dimensions()) {
        let v = validate(&s);
        match simulate(&s) {
            Ok(_) => prop_assert!(v.is_empty()),
            Err(e) => prop_assert_eq!(e.len(), v.len()),
        }
    }
}

/// 광학은 시나리오의 값이다(IMG-02). 범위는 광학 카탈로그 한 곳에만 있다(D-07).
mod optics {
    use super::*;

    fn with_na(preset: PresetId, na: f64) -> Scenario {
        Scenario {
            optics: OpticsInput {
                na: Some(na),
                ..Default::default()
            },
            ..Scenario::of(preset)
        }
    }

    #[test]
    fn a_new_scenario_has_no_dimensions_and_no_optics() {
        for preset in ALL {
            let s = Scenario::of(preset);
            assert_eq!(s.preset, preset);
            assert_eq!((s.pitch_nm, s.cd_nm, s.gap_nm), (None, None, None));
            assert_eq!(s.optics, OpticsInput::default());
            assert_eq!(s.optics.na, None);
        }
    }

    #[test]
    fn missing_and_null_optics_read_as_the_default() {
        for text in [
            r#"{"preset":"dense_ls"}"#,
            r#"{"preset":"dense_ls","optics":null}"#,
            r#"{"preset":"dense_ls","optics":{}}"#,
            r#"{"preset":"dense_ls","optics":{"na":null}}"#,
        ] {
            let s: Scenario = serde_json::from_str(text).unwrap();
            assert_eq!(s, Scenario::of(PresetId::DenseLs), "{text}");
        }
    }

    #[test]
    fn the_optics_catalog_ends_every_shape_with_na_defocus_and_dose() {
        for shape in optics_catalog().shapes {
            assert!(
                shape.controls.ends_with(&[
                    ControlSpec {
                        field: ParamField::Na,
                        default: OpticalConditions::ICCAD13.na,
                        min: 0.6,
                        max: 1.35,
                        step: 0.01,
                        unit: Unit::None,
                        digits: Some(2),
                    },
                    ControlSpec {
                        field: ParamField::Defocus,
                        default: 0.0,
                        min: -200.0,
                        max: 200.0,
                        step: 1.0,
                        unit: Unit::Nm,
                        digits: None,
                    },
                    ControlSpec {
                        field: ParamField::Dose,
                        default: 1.0,
                        min: 0.5,
                        max: 1.5,
                        step: 0.01,
                        unit: Unit::None,
                        digits: Some(2),
                    },
                ]),
                "{:?}: {:?}",
                shape.id,
                shape.controls
            );
        }
        for preset in ALL {
            for c in info(preset).controls {
                assert_eq!((c.step, c.unit, c.digits), (1.0, Unit::Nm, None));
            }
        }
    }

    #[test]
    fn na_defaults_to_the_reference_and_is_echoed_in_the_meta() {
        let default = simulate(&Scenario::of(PresetId::DenseLs)).unwrap();
        assert_eq!(default.meta.optics.na, 1.35);
        let lower = simulate(&with_na(PresetId::DenseLs, 0.8)).unwrap();
        assert_eq!(lower.meta.optics.na, 0.8);
        let cutoff = lower.meta.cutoff_pitch_nm.unwrap();
        assert!((cutoff.x - 193.0 / (0.8 * 1.9)).abs() < 1e-9);
    }

    #[test]
    fn the_grid_does_not_follow_na_c10() {
        for preset in ALL {
            let default = simulate(&Scenario::of(preset)).unwrap().meta;
            for na in [0.6, 0.85, 1.1] {
                let m = simulate(&with_na(preset, na)).unwrap().meta;
                assert_eq!(m.grid, default.grid, "{preset:?} NA {na}");
                assert_eq!(m.display_grid, default.display_grid, "{preset:?} NA {na}");
            }
        }
    }

    #[test]
    fn na_outside_the_range_or_not_finite_is_rejected_on_the_na_field() {
        assert!(validate(&with_na(PresetId::DenseLs, 0.6)).is_empty());
        assert!(validate(&with_na(PresetId::DenseLs, 1.35)).is_empty());
        for preset in ALL {
            for value in [0.59, 1.36] {
                let v = simulate(&with_na(preset, value)).unwrap_err();
                assert_eq!(v.len(), 1);
                assert_eq!(v[0].field, Some(ParamField::Na));
                assert_eq!(
                    v[0].error,
                    LithoError::OutOfRange {
                        field: ParamField::Na,
                        value,
                        min: 0.6,
                        max: 1.35
                    }
                );
            }
            let v = validate(&with_na(preset, f64::NAN));
            assert_eq!(v.len(), 1);
            assert_eq!(
                v[0].error,
                LithoError::NotFinite {
                    field: ParamField::Na
                }
            );
        }
    }

    #[test]
    fn dimension_and_na_violations_are_both_returned() {
        let s = Scenario {
            pitch_nm: Some(59.0),
            cd_nm: Some(30.0),
            ..with_na(PresetId::DenseLs, 1.36)
        };
        let fields: Vec<_> = validate(&s).iter().map(|v| v.field).collect();
        assert_eq!(fields, [Some(ParamField::Pitch), Some(ParamField::Na)]);
    }

    /// NA 0.8에서 피치 120의 1차광은 퓨필에 들어오지 못한다. 영상은 0차만 남아
    /// 균일하고 값은 `(1 - CD/P)^2`이다.
    #[test]
    fn a_blocked_first_order_leaves_a_uniform_quarter() {
        let out = simulate(&with_na(PresetId::DenseLs, 0.8)).unwrap();
        let (mut lo, mut hi, mut sum) = (f32::MAX, f32::MIN, 0.0f64);
        for &v in &out.aerial {
            lo = lo.min(v);
            hi = hi.max(v);
            sum += f64::from(v);
        }
        let mean = sum / out.aerial.len() as f64;
        assert!(f64::from(hi - lo) <= CUTOFF_CONTRAST, "{:e}", hi - lo);
        assert!((mean - 0.25).abs() <= CUTOFF_CONTRAST, "{mean}");
    }
}

mod illumination {
    //! 조명 형태, 시그마, 열림각. 규약 C-05, C-08.
    use super::*;

    const SHAPES: [SourceShape; 6] = [
        SourceShape::Conventional,
        SourceShape::Annular,
        SourceShape::DipoleX,
        SourceShape::DipoleY,
        SourceShape::Cquad,
        SourceShape::Quasar,
    ];

    fn with(preset: PresetId, optics: OpticsInput) -> Scenario {
        Scenario {
            optics,
            ..Scenario::of(preset)
        }
    }

    fn shaped(preset: PresetId, shape: SourceShape) -> Scenario {
        with(
            preset,
            OpticsInput {
                shape: Some(shape),
                ..Default::default()
            },
        )
    }

    /// 한 광학 값만 바꾼 입력.
    fn one(shape: SourceShape, field: ParamField, value: f64) -> OpticsInput {
        let mut o = OpticsInput {
            shape: Some(shape),
            ..Default::default()
        };
        match field {
            ParamField::SigmaOut => o.sigma_out = Some(value),
            ParamField::SigmaIn => o.sigma_in = Some(value),
            ParamField::PoleAngle => o.pole_angle = Some(value),
            ParamField::Na => o.na = Some(value),
            ParamField::Defocus => o.defocus = Some(value),
            _ => unreachable!("not an optical field"),
        }
        o
    }

    #[test]
    fn a_scenario_without_a_shape_is_annular_c08() {
        let m = simulate(&Scenario::of(PresetId::DenseLs)).unwrap().meta;
        assert_eq!(m.optics.shape, SourceShape::Annular);
        assert_eq!(m.optics.sigma_out, 0.9);
        assert_eq!(m.optics.sigma_in, Some(0.7));
        assert_eq!(m.optics.pole_angle_deg, None);
        assert_eq!(optics_catalog().default_shape, SourceShape::Annular);
    }

    #[test]
    fn each_shape_lists_its_own_controls_in_order() {
        use ParamField::{Defocus, Dose, Na, PoleAngle, SigmaIn, SigmaOut};
        let shapes = optics_catalog().shapes;
        let ids: Vec<_> = shapes.iter().map(|s| s.id).collect();
        assert_eq!(ids, SHAPES);
        for info in shapes {
            let fields: Vec<_> = info.controls.iter().map(|c| c.field).collect();
            let (group, want): (_, &[ParamField]) = match info.id {
                SourceShape::Conventional => {
                    (ShapeGroup::Conventional, &[SigmaOut, Na, Defocus, Dose])
                }
                SourceShape::Annular => {
                    (ShapeGroup::Annular, &[SigmaOut, SigmaIn, Na, Defocus, Dose])
                }
                SourceShape::DipoleX | SourceShape::DipoleY => (
                    ShapeGroup::Dipole,
                    &[SigmaOut, SigmaIn, PoleAngle, Na, Defocus, Dose],
                ),
                _ => (
                    ShapeGroup::Quadrupole,
                    &[SigmaOut, SigmaIn, PoleAngle, Na, Defocus, Dose],
                ),
            };
            assert_eq!(info.group, group, "{:?}", info.id);
            assert_eq!(fields, want, "{:?}", info.id);
            for c in &info.controls {
                let spec = (c.default, c.min, c.max, c.step, c.unit, c.digits);
                match c.field {
                    SigmaOut => assert_eq!(spec, (0.9, 0.3, 0.95, 0.01, Unit::None, Some(2))),
                    SigmaIn => assert_eq!(spec, (0.7, 0.0, 0.9, 0.01, Unit::None, Some(2))),
                    PoleAngle => assert_eq!(spec, (35.0, 15.0, 90.0, 1.0, Unit::Degree, Some(0))),
                    _ => {}
                }
            }
        }
    }

    #[test]
    fn the_shape_and_group_names_are_the_wire_names() {
        let info = serde_json::to_value(optics_catalog()).unwrap();
        assert_eq!(info["default_shape"], "annular");
        assert_eq!(info["shapes"][4]["id"], "cquad");
        assert_eq!(info["shapes"][4]["group"], "quadrupole");
        assert_eq!(info["shapes"][3]["controls"][2]["unit"], "degree");
        let s: Scenario = serde_json::from_str(
            r#"{"preset":"dense_ls","optics":
                {"shape":"dipole_x","sigma_out":0.8,"sigma_in":0.5,"pole_angle":45}}"#,
        )
        .unwrap();
        assert_eq!(
            s.optics,
            OpticsInput {
                shape: Some(SourceShape::DipoleX),
                sigma_out: Some(0.8),
                sigma_in: Some(0.5),
                pole_angle: Some(45.0),
                na: None,
                defocus: None,
                dose: None,
            }
        );
        let unknown = r#"{"preset":"dense_ls","optics":{"shape":"hexapole"}}"#;
        assert!(serde_json::from_str::<Scenario>(unknown).is_err());
    }

    #[test]
    fn a_value_outside_its_range_is_rejected_on_its_own_field() {
        use ParamField::{PoleAngle, SigmaIn, SigmaOut};
        // (필드, 최소, 최대, 범위 밖 두 값). 다른 시그마와 부딪치지 않는 값만 쓴다.
        let cases = [
            (SigmaOut, 0.3, 0.95, [0.29, 0.96]),
            (SigmaIn, 0.0, 0.9, [-0.01, 0.91]),
            (PoleAngle, 15.0, 90.0, [14.0, 91.0]),
        ];
        for (field, min, max, values) in cases {
            for preset in ALL {
                for value in values {
                    let s = with(preset, one(SourceShape::Quasar, field, value));
                    let v = simulate(&s).unwrap_err();
                    assert_eq!(v.len(), 1, "{field:?} {value}: {v:?}");
                    assert_eq!(v[0].field, Some(field));
                    assert_eq!(
                        v[0].error,
                        LithoError::OutOfRange {
                            field,
                            value,
                            min,
                            max
                        }
                    );
                }
                let s = with(preset, one(SourceShape::Quasar, field, f64::NAN));
                let v = validate(&s);
                assert_eq!(v.len(), 1, "{field:?} NaN: {v:?}");
                assert_eq!(v[0].error, LithoError::NotFinite { field });
            }
        }
    }

    #[test]
    fn a_value_the_shape_does_not_have_is_not_read() {
        let hidden = [
            (SourceShape::Conventional, ParamField::SigmaIn),
            (SourceShape::Conventional, ParamField::PoleAngle),
            (SourceShape::Annular, ParamField::PoleAngle),
        ];
        for preset in [PresetId::DenseLs, PresetId::IsoLine] {
            for (shape, field) in hidden {
                let plain = simulate(&shaped(preset, shape)).unwrap();
                for value in [f64::NAN, 999.0, -1.0, 0.92] {
                    let s = with(preset, one(shape, field, value));
                    assert!(validate(&s).is_empty(), "{shape:?} {field:?} {value}");
                    let out = simulate(&s).unwrap();
                    let bits = |a: &[f32]| a.iter().map(|v| v.to_bits()).collect::<Vec<_>>();
                    assert_eq!(bits(&out.aerial), bits(&plain.aerial));
                    assert_eq!(out.stats, plain.stats);
                    assert_eq!(out.meta, plain.meta);
                }
            }
        }
    }

    #[test]
    fn sigma_in_must_be_below_sigma_out() {
        let check = |optics: OpticsInput, sigma_in: f64, sigma_out: f64| {
            let v = simulate(&with(PresetId::DenseLs, optics)).unwrap_err();
            assert_eq!(v.len(), 1, "{v:?}");
            assert_eq!(v[0].field, Some(ParamField::SigmaIn));
            assert_eq!(
                v[0].error,
                LithoError::SigmaInNotLessThanSigmaOut {
                    sigma_in,
                    sigma_out,
                    min_difference: 0.01,
                }
            );
            let json = serde_json::to_value(&v[0]).unwrap();
            assert_eq!(json["field"], "sigma_in");
            assert_eq!(json["error"]["code"], "sigma_in_not_less_than_sigma_out");
            assert_eq!(json["error"]["params"]["sigma_in"], sigma_in);
            assert_eq!(json["error"]["params"]["sigma_out"], sigma_out);
        };
        // 비워 둔 값은 기본값으로 견준다.
        check(
            one(SourceShape::Annular, ParamField::SigmaOut, 0.6),
            0.7,
            0.6,
        );
        check(
            one(SourceShape::DipoleX, ParamField::SigmaIn, 0.9),
            0.9,
            0.9,
        );
        // 범위를 벗어난 값이 있으면 관계는 적지 않는다.
        let v = validate(&with(
            PresetId::DenseLs,
            one(SourceShape::Annular, ParamField::SigmaIn, 0.92),
        ));
        assert_eq!(v.len(), 1, "{v:?}");
        assert!(matches!(v[0].error, LithoError::OutOfRange { .. }));
        // 원형에는 안쪽 시그마가 없다.
        let s = with(
            PresetId::DenseLs,
            one(SourceShape::Conventional, ParamField::SigmaOut, 0.5),
        );
        assert!(validate(&s).is_empty());
    }

    /// 두 시그마의 차의 하한은 슬라이더의 한 칸인 0.01이다(C-08). 두 값의 차를 배정밀도로
    /// 구하면 0.01보다 조금 작게 나오는 자리가 있으므로(0.90 - 0.89) 모든 자리를 본다.
    #[test]
    fn a_ring_is_at_least_a_hundredth_thick_c08() {
        let ring = |shape, sigma_in, sigma_out| OpticsInput {
            shape: Some(shape),
            sigma_in: Some(sigma_in),
            sigma_out: Some(sigma_out),
            ..OpticsInput::default()
        };
        let violations = |preset, shape, sin, sout| validate(&with(preset, ring(shape, sin, sout)));
        for preset in ALL {
            for shape in SHAPES.into_iter().filter(|s| s.has_sigma_in()) {
                // 슬라이더와 입력칸은 백분의 일 단위의 십진수를 준다.
                for k in 30..=91 {
                    let (sin, sout) = (f64::from(k - 1) / 100.0, f64::from(k) / 100.0);
                    let v = violations(preset, shape, sin, sout);
                    assert!(v.is_empty(), "{preset:?} {shape:?} {sin}/{sout}: {v:?}");
                }
                for (sin, sout) in [(0.891, 0.9), (0.89, 0.895), (0.3, 0.3), (0.7, 0.6)] {
                    let v = violations(preset, shape, sin, sout);
                    assert_eq!(v.len(), 1, "{preset:?} {shape:?} {sin}/{sout}: {v:?}");
                    let json = serde_json::to_value(&v[0]).unwrap();
                    assert_eq!(json["field"], "sigma_in");
                    assert_eq!(json["error"]["code"], "sigma_in_not_less_than_sigma_out");
                    assert_eq!(json["error"]["params"]["min_difference"], 0.01);
                }
            }
        }
    }

    #[test]
    fn the_meta_echoes_what_the_shape_has() {
        for shape in SHAPES {
            let m = simulate(&shaped(PresetId::DenseLs, shape)).unwrap().meta;
            assert_eq!(m.optics.shape, shape);
            assert_eq!(m.optics.sigma_out, 0.9);
            assert_eq!(
                m.optics.sigma_in,
                (shape != SourceShape::Conventional).then_some(0.7),
                "{shape:?}"
            );
            assert_eq!(
                m.optics.pole_angle_deg,
                (!shape.pole_axes_deg().is_empty()).then_some(35.0),
                "{shape:?}"
            );
        }
    }

    #[test]
    fn the_limit_is_given_per_direction_of_the_pattern_c05() {
        let cutoff = |preset, shape| {
            simulate(&shaped(preset, shape))
                .unwrap()
                .meta
                .cutoff_pitch_nm
        };
        let near = |got: Option<f64>, want: f64| (got.unwrap() - want).abs() < 0.01;
        for shape in SHAPES {
            assert_eq!(cutoff(PresetId::IsoLine, shape), None, "{shape:?}");
        }
        let CutoffPitch { x, y } = cutoff(PresetId::DenseLs, SourceShape::DipoleX).unwrap();
        assert!(near(Some(x), 75.24) && y.is_none(), "{x} {y:?}");
        let CutoffPitch { x, y } = cutoff(PresetId::DenseLs, SourceShape::DipoleY).unwrap();
        assert!(near(Some(x), 149.70) && y.is_none(), "{x} {y:?}");
        let CutoffPitch { x, y } = cutoff(PresetId::ContactArray, SourceShape::DipoleX).unwrap();
        assert!(near(Some(x), 75.24) && near(y, 149.70), "{x} {y:?}");
        let json = serde_json::to_value(cutoff(PresetId::DenseLs, SourceShape::Annular)).unwrap();
        assert!(json["y"].is_null() && json["x"].is_f64(), "{json}");
    }

    /// 세로 라인(피치 120)은 x 방향 다이폴에서 대비가 있고 y 방향 다이폴에서 균일하다.
    #[test]
    fn a_dipole_images_only_its_own_direction_c05() {
        let x = simulate(&shaped(PresetId::DenseLs, SourceShape::DipoleX)).unwrap();
        let y = simulate(&shaped(PresetId::DenseLs, SourceShape::DipoleY)).unwrap();
        assert!(x.stats.max - x.stats.min > 0.1, "{:?}", x.stats);
        assert!(
            f64::from(y.stats.max - y.stats.min) <= CUTOFF_CONTRAST,
            "{:?}",
            y.stats
        );
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn no_preset_panics_on_an_arbitrary_illumination(s in any_optics()) {
        let v = validate(&s);
        match simulate(&s) {
            Ok(out) => {
                prop_assert!(v.is_empty());
                prop_assert!(out.aerial.iter().all(|x| x.is_finite()));
            }
            Err(e) => prop_assert_eq!(e.len(), v.len()),
        }
    }
}

mod defocus {
    //! 디포커스의 검증, 메타, 대칭. 규약 C-05.
    use super::*;

    fn with(preset: PresetId, defocus: f64) -> Scenario {
        Scenario {
            optics: OpticsInput {
                defocus: Some(defocus),
                ..Default::default()
            },
            ..Scenario::of(preset)
        }
    }

    #[test]
    fn a_value_outside_200_nm_or_not_finite_is_rejected_on_the_defocus_field() {
        for preset in ALL {
            for value in [-200.0, -0.5, 0.0, 200.0] {
                assert!(validate(&with(preset, value)).is_empty(), "{value}");
            }
            for value in [-201.0, 201.0, 200.5] {
                let v = simulate(&with(preset, value)).unwrap_err();
                assert_eq!(v.len(), 1, "{v:?}");
                assert_eq!(v[0].field, Some(ParamField::Defocus));
                assert_eq!(
                    v[0].error,
                    LithoError::OutOfRange {
                        field: ParamField::Defocus,
                        value,
                        min: -200.0,
                        max: 200.0
                    }
                );
            }
            for value in [f64::NAN, f64::INFINITY] {
                let v = validate(&with(preset, value));
                assert_eq!(v.len(), 1, "{v:?}");
                assert_eq!(
                    v[0].error,
                    LithoError::NotFinite {
                        field: ParamField::Defocus
                    }
                );
            }
        }
    }

    #[test]
    fn the_wire_name_is_defocus_and_the_meta_echoes_it_with_the_index() {
        let s: Scenario =
            serde_json::from_str(r#"{"preset":"dense_ls","optics":{"defocus":-80}}"#).unwrap();
        assert_eq!(s, with(PresetId::DenseLs, -80.0));
        let json = serde_json::to_value(optics_catalog()).unwrap();
        assert_eq!(json["shapes"][1]["controls"][3]["field"], "defocus");
        for (value, out) in [
            (0.0, simulate(&Scenario::of(PresetId::DenseLs)).unwrap()),
            (120.0, simulate(&with(PresetId::DenseLs, 120.0)).unwrap()),
        ] {
            assert_eq!(out.meta.optics.defocus_nm, value);
            assert_eq!(out.meta.optics.immersion_n, 1.44);
            assert_eq!(out.meta.optics.lambda_nm, 193.0);
        }
    }

    #[test]
    fn defocus_changes_the_statistics_and_its_sign_does_not_c05() {
        for preset in ALL {
            let focus = simulate(&Scenario::of(preset)).unwrap().stats;
            let beyond = simulate(&with(preset, 120.0)).unwrap().stats;
            let before = simulate(&with(preset, -120.0)).unwrap().stats;
            assert_ne!(beyond, focus, "{preset:?}");
            for (a, b) in [
                (beyond.min, before.min),
                (beyond.max, before.max),
                (beyond.center, before.center),
            ] {
                assert!(
                    f64::from((a - b).abs()) <= SYMMETRY_ABS,
                    "{preset:?}: {beyond:?} {before:?}"
                );
            }
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn no_preset_panics_on_an_arbitrary_na(s in any_dimensions_and_na()) {
        let v = validate(&s);
        match simulate(&s) {
            Ok(_) => prop_assert!(v.is_empty()),
            Err(e) => prop_assert_eq!(e.len(), v.len()),
        }
    }
}

/// 계산 등급(P-02). 미리보기는 격자가 아니라 광원점 수를 줄이고, 줄일 것이 없으면 결과를
/// 최종으로 적는다. 점 수는 C-08이다.
mod quality {
    use super::*;

    const PRESETS: [PresetId; 5] = [
        PresetId::DenseLs,
        PresetId::IsoLine,
        PresetId::LineEnd,
        PresetId::ContactArray,
        PresetId::LShape,
    ];

    fn preview(s: &Scenario) -> litho_core::SimOutput {
        simulate_with_sampler(s, Quality::Preview).unwrap().0
    }

    #[test]
    fn simulate_is_the_final_grade() {
        assert_eq!(Quality::default(), Quality::Final);
        for p in PRESETS {
            let s = default_of(p);
            let out = simulate(&s).unwrap();
            assert_eq!(out.meta.quality, Quality::Final, "{p:?}");
            assert_eq!(
                out,
                simulate_with_sampler(&s, Quality::Final).unwrap().0,
                "{p:?}"
            );
        }
    }

    #[test]
    fn the_grades_are_written_in_lower_case() {
        assert_eq!(serde_json::to_value(Quality::Preview).unwrap(), "preview");
        assert_eq!(serde_json::to_value(Quality::Final).unwrap(), "final");
    }

    #[test]
    fn a_preview_takes_fewer_source_points_only_where_the_final_is_slow_c08() {
        for (p, count, grade) in [
            (PresetId::DenseLs, 6120, Quality::Final),
            (PresetId::IsoLine, 6120, Quality::Final),
            (PresetId::ContactArray, 768, Quality::Preview),
            (PresetId::LineEnd, 192, Quality::Preview),
            (PresetId::LShape, 192, Quality::Preview),
        ] {
            let m = preview(&default_of(p)).meta;
            assert_eq!((m.source_points, m.quality), (count, grade), "{p:?}");
        }
        // 콘택의 미리보기 수는 피치와 무관하다.
        for pitch in [480.0, 481.0, 955.0] {
            let s = scenario(PresetId::ContactArray, Some(pitch), None, None);
            assert_eq!(preview(&s).meta.source_points, 768, "{pitch}");
        }
    }

    /// 점 수가 요청과 조금 다른 극 형태에서도 등급의 판정은 같다.
    #[test]
    fn every_shape_marks_the_grade_by_the_same_rule() {
        for shape in optics_catalog().shapes {
            for p in PRESETS {
                let s = Scenario {
                    optics: OpticsInput {
                        shape: Some(shape.id),
                        ..OpticsInput::default()
                    },
                    ..default_of(p)
                };
                let (low, full) = (preview(&s), simulate(&s).unwrap());
                let slow = !matches!(p, PresetId::DenseLs | PresetId::IsoLine);
                let context = format!("{p:?} {:?}", shape.id);
                if slow {
                    assert_eq!(low.meta.quality, Quality::Preview, "{context}");
                    assert!(
                        low.meta.source_points * 4 < full.meta.source_points,
                        "{context}: {} {}",
                        low.meta.source_points,
                        full.meta.source_points
                    );
                } else {
                    // 최종이라고 적은 미리보기는 최종과 비트까지 같다.
                    assert_eq!(low, full, "{context}");
                }
            }
        }
    }

    #[test]
    fn a_preview_keeps_the_grid_and_the_mask() {
        for p in PRESETS {
            let (low, full) = (preview(&default_of(p)), simulate(&default_of(p)).unwrap());
            assert_eq!(low.meta.grid, full.meta.grid, "{p:?}");
            assert_eq!(low.meta.display_grid, full.meta.display_grid, "{p:?}");
            assert_eq!(low.mask, full.mask, "{p:?}");
        }
    }

    #[test]
    fn the_same_scenario_and_grade_give_the_same_bits() {
        for p in [PresetId::ContactArray, PresetId::LShape] {
            let s = default_of(p);
            let (a, sampler) = simulate_with_sampler(&s, Quality::Preview).unwrap();
            let b = preview(&s);
            assert_eq!(a, b, "{p:?}");
            let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
            assert_eq!(bits(&a.aerial), bits(&b.aerial), "{p:?}");
            // 읽기값은 화면에 있는 미리보기 영상의 것이다(C-13).
            assert_eq!(sampler.sample(0.0, 0.0), Some(a.stats.center), "{p:?}");
            assert_ne!(a.aerial, simulate(&s).unwrap().aerial, "{p:?}");
        }
    }
}

/// 도즈는 결상에 들어가지 않고 임계선 `임계값 ÷ 도즈`만 옮긴다(D-22). 규약 C-14.
mod dose {
    use super::*;
    use litho_core::presets::RESIST_THRESHOLD;

    fn dosed(preset: PresetId, dose: f64) -> Scenario {
        Scenario {
            optics: OpticsInput {
                dose: Some(dose),
                ..OpticsInput::default()
            },
            ..Scenario::of(preset)
        }
    }

    #[test]
    fn the_dose_moves_the_threshold_line_and_nothing_else_c14() {
        // The value itself is pinned here and only here; the rest goes through the constant.
        assert_eq!(RESIST_THRESHOLD, 0.3131);
        for preset in [PresetId::DenseLs, PresetId::LineEnd] {
            let base = simulate(&Scenario::of(preset)).unwrap();
            assert_eq!(base.meta.optics.dose, 1.0);
            assert_eq!(base.meta.threshold_over_dose, RESIST_THRESHOLD);
            for dose in [0.5, 0.8, 1.25, 1.5] {
                let out = simulate(&dosed(preset, dose)).unwrap();
                assert_eq!(out.aerial, base.aerial, "{preset:?} {dose}");
                assert_eq!(out.stats, base.stats, "{preset:?} {dose}");
                assert_eq!(out.meta.optics.dose, dose);
                assert_eq!(out.meta.threshold, RESIST_THRESHOLD);
                assert_eq!(out.meta.threshold_over_dose, RESIST_THRESHOLD / dose);
                let json = serde_json::to_value(&out.meta).unwrap();
                assert_eq!(json["threshold_over_dose"], RESIST_THRESHOLD / dose);
                assert_eq!(
                    Simulator::new()
                        .compute(&dosed(preset, dose), Quality::Final)
                        .unwrap(),
                    out
                );
            }
        }
    }

    #[test]
    fn a_dose_outside_its_range_is_rejected_on_the_dose_field() {
        for preset in ALL {
            for dose in [0.5, 1.0, 1.5] {
                assert!(validate(&dosed(preset, dose)).is_empty(), "{dose}");
            }
            for value in [0.49, 1.51, -1.0, 0.0] {
                let v = simulate(&dosed(preset, value)).unwrap_err();
                assert_eq!(v.len(), 1, "{v:?}");
                assert_eq!(v[0].field, Some(ParamField::Dose));
                assert_eq!(
                    v[0].error,
                    LithoError::OutOfRange {
                        field: ParamField::Dose,
                        value,
                        min: 0.5,
                        max: 1.5
                    }
                );
            }
            let v = validate(&dosed(preset, f64::NAN));
            assert_eq!(
                v[0].error,
                LithoError::NotFinite {
                    field: ParamField::Dose
                }
            );
        }
        assert_eq!(serde_json::to_value(ParamField::Dose).unwrap(), "dose");
    }
}

/// 확산 길이는 도즈처럼 영상을 바꾸지 않는 레지스트의 값이다(D-35). 규약 C-16.
mod diffusion {
    use super::*;
    use litho_core::{DIFFUSION_CONTROL, RESIST_THICKNESS_NM, resist_catalog};

    fn diffused(preset: PresetId, diffusion_nm: f64) -> Scenario {
        Scenario {
            diffusion_nm: Some(diffusion_nm),
            ..Scenario::of(preset)
        }
    }

    #[test]
    fn a_scenario_without_a_length_is_computed_at_the_default() {
        for preset in ALL {
            let s = Scenario::of(preset);
            assert_eq!(s.diffusion_nm, None);
            let meta = simulate(&s).unwrap().meta;
            assert_eq!(meta.diffusion_nm, 5.0, "{preset:?}");
            assert_eq!(meta.resist_thickness_nm, 90.0, "{preset:?}");
            let json = serde_json::to_value(&meta).unwrap();
            assert_eq!(json["diffusion_nm"], 5.0);
            assert_eq!(json["resist_thickness_nm"], 90.0);
        }
    }

    #[test]
    fn the_length_is_read_and_written_and_left_out_when_missing() {
        let read: Scenario =
            serde_json::from_str(r#"{"preset": "dense_ls", "diffusion_nm": 12}"#).unwrap();
        assert_eq!(read.diffusion_nm, Some(12.0));
        assert_eq!(serde_json::to_value(read).unwrap()["diffusion_nm"], 12.0);
        let none = serde_json::to_value(Scenario::of(PresetId::DenseLs)).unwrap();
        assert!(!none.as_object().unwrap().contains_key("diffusion_nm"));
        let null: Scenario =
            serde_json::from_str(r#"{"preset": "dense_ls", "diffusion_nm": null}"#).unwrap();
        assert_eq!(null, Scenario::of(PresetId::DenseLs));
    }

    #[test]
    fn a_length_outside_its_range_is_rejected_on_the_diffusion_field() {
        for preset in ALL {
            for sigma in [0.0, 5.0, 50.0] {
                assert!(validate(&diffused(preset, sigma)).is_empty(), "{sigma}");
            }
            for value in [-1.0, 50.5] {
                let v = simulate(&diffused(preset, value)).unwrap_err();
                assert_eq!(v.len(), 1, "{v:?}");
                assert_eq!(v[0].field, Some(ParamField::Diffusion));
                assert_eq!(
                    v[0].error,
                    LithoError::OutOfRange {
                        field: ParamField::Diffusion,
                        value,
                        min: 0.0,
                        max: 50.0
                    }
                );
            }
            for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
                let v = validate(&diffused(preset, value));
                assert_eq!(v.len(), 1, "{v:?}");
                assert_eq!(
                    v[0].error,
                    LithoError::NotFinite {
                        field: ParamField::Diffusion
                    }
                );
            }
        }
        assert_eq!(
            serde_json::to_value(ParamField::Diffusion).unwrap(),
            "diffusion"
        );
    }

    #[test]
    fn the_resist_catalog_has_one_control_and_the_example_thickness() {
        let catalog = resist_catalog();
        assert_eq!(catalog.thickness_nm, 90.0);
        assert_eq!(RESIST_THICKNESS_NM, 90.0);
        assert_eq!(catalog.controls, [DIFFUSION_CONTROL]);
        let c = DIFFUSION_CONTROL;
        assert_eq!(c.field, ParamField::Diffusion);
        assert_eq!((c.min, c.max, c.step, c.default), (0.0, 50.0, 1.0, 5.0));
        assert_eq!(c.unit, Unit::Nm);
        assert_eq!(
            c.digits,
            control(PresetId::DenseLs, ParamField::Pitch).digits
        );
        let json = serde_json::to_value(&catalog).unwrap();
        assert_eq!(json["thickness_nm"], 90.0);
        assert_eq!(json["controls"][0]["field"], "diffusion");
    }

    /// 확산 길이는 광학 값이 아니므로 형태별 광학 컨트롤에 없다.
    #[test]
    fn the_length_is_not_an_optical_control() {
        for shape in optics_catalog().shapes {
            assert!(
                shape
                    .controls
                    .iter()
                    .all(|c| c.field != ParamField::Diffusion)
            );
        }
    }
}
