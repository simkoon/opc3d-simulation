//! see docs/CONVENTIONS.md C-13, C-14

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::{LithoError, ParamField};
    use crate::optics::SourceShape;
    use crate::presets::{
        CutOrientation, OpticsInput, PresetId, Quality, Scenario, SimOutput, simulate,
    };

    fn dosed(preset: PresetId, dose: f64) -> Scenario {
        Scenario {
            optics: OpticsInput {
                dose: Some(dose),
                ..OpticsInput::default()
            },
            ..Scenario::of(preset)
        }
    }

    fn bits(out: &SimOutput) -> (Vec<u32>, Vec<u32>, [u32; 3]) {
        let of = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect();
        let s = out.stats;
        (
            of(&out.aerial),
            of(&out.mask),
            [s.min, s.max, s.center].map(f32::to_bits),
        )
    }

    #[test]
    fn dose_080_puts_the_threshold_line_at_028125() {
        let meta = simulate(&dosed(PresetId::DenseLs, 0.8)).unwrap().meta;
        assert_eq!(meta.threshold, 0.225);
        assert_eq!(meta.optics.dose, 0.8);
        assert!((meta.threshold_over_dose - 0.28125).abs() < 1e-12);
    }

    #[test]
    fn dose_does_not_change_the_image_or_the_stats() {
        for preset in [PresetId::DenseLs, PresetId::ContactArray, PresetId::LShape] {
            let base = simulate(&dosed(preset, 1.0)).unwrap();
            for dose in [0.5, 1.5] {
                let out = simulate(&dosed(preset, dose)).unwrap();
                assert_eq!(bits(&out), bits(&base), "{preset:?} {dose}");
            }
        }
    }

    #[test]
    fn dose_alone_reuses_the_image_and_gives_what_a_new_simulator_gives() {
        let mut kept = Simulator::new();
        for preset in [PresetId::DenseLs, PresetId::LineEnd] {
            let before = kept.solves;
            kept.compute(&Scenario::of(preset), Quality::Final).unwrap();
            for dose in [1.25, 0.5, 1.0] {
                let s = dosed(preset, dose);
                let reused = kept.compute(&s, Quality::Final).unwrap();
                let fresh = Simulator::new().compute(&s, Quality::Final).unwrap();
                assert_eq!(bits(&reused), bits(&fresh), "{preset:?} {dose}");
                assert_eq!(reused, fresh, "{preset:?} {dose}");
            }
            assert_eq!(kept.solves, before + 1, "{preset:?}");
        }
    }

    #[test]
    fn dose_preview_takes_a_held_final_image_and_a_final_does_not_take_a_preview() {
        let preset = PresetId::LShape;
        let mut held = Simulator::new();
        let full = held.compute(&Scenario::of(preset), Quality::Final).unwrap();
        let low = held.compute(&dosed(preset, 1.2), Quality::Preview).unwrap();
        assert_eq!(held.solves, 1);
        assert_eq!(low.meta.quality, Quality::Final);
        assert_eq!(bits(&low), bits(&full));
        assert_eq!(low.meta.optics.dose, 1.2);

        let mut held = Simulator::new();
        let low = held
            .compute(&Scenario::of(preset), Quality::Preview)
            .unwrap();
        assert_eq!(low.meta.quality, Quality::Preview);
        let low = held.compute(&dosed(preset, 1.2), Quality::Preview).unwrap();
        assert_eq!((held.solves, low.meta.quality), (1, Quality::Preview));
        let full = held.compute(&dosed(preset, 1.2), Quality::Final).unwrap();
        assert_eq!((held.solves, full.meta.quality), (2, Quality::Final));
    }

    #[test]
    fn dose_out_of_range_is_a_violation_and_the_next_valid_dose_reuses_the_image() {
        let mut held = Simulator::new();
        assert_eq!(held.sample(0.0, 0.0), None);
        let line = |s: &Simulator| s.line(CutOrientation::Horizontal, 0.0, -600.0, 600.0);
        assert_eq!(line(&held), None);
        let first = held
            .compute(&Scenario::of(PresetId::DenseLs), Quality::Final)
            .unwrap();
        assert_eq!(held.sample(0.0, 0.0), Some(first.stats.center));
        assert!(line(&held).is_some());

        for dose in [0.49, 1.51, f64::NAN] {
            let v = held
                .compute(&dosed(PresetId::DenseLs, dose), Quality::Final)
                .unwrap_err();
            assert_eq!(v.len(), 1, "{v:?}");
            assert_eq!(v[0].field, Some(ParamField::Dose));
            match v[0].error {
                LithoError::OutOfRange { min, max, .. } => assert_eq!((min, max), (0.5, 1.5)),
                LithoError::NotFinite { .. } => assert!(dose.is_nan()),
                ref other => panic!("{other:?}"),
            }
            assert_eq!(held.sample(0.0, 0.0), None);
            assert_eq!(line(&held), None);
        }

        held.compute(&dosed(PresetId::DenseLs, 0.7), Quality::Final)
            .unwrap();
        assert_eq!(held.solves, 1);
        assert_eq!(held.sample(0.0, 0.0), Some(first.stats.center));
        assert!(line(&held).is_some());
    }

    #[test]
    fn dose_reuse_needs_every_other_input_to_be_the_same() {
        let optics = |change: fn(&mut OpticsInput)| {
            let mut s = Scenario::of(PresetId::ContactArray);
            change(&mut s.optics);
            s
        };
        let changed = [
            Scenario::of(PresetId::DenseLs),
            Scenario {
                pitch_nm: Some(130.0),
                ..Scenario::of(PresetId::ContactArray)
            },
            Scenario {
                cd_nm: Some(61.0),
                ..Scenario::of(PresetId::ContactArray)
            },
            optics(|o| o.shape = Some(SourceShape::Quasar)),
            optics(|o| o.sigma_out = Some(0.8)),
            optics(|o| o.sigma_in = Some(0.5)),
            optics(|o| o.na = Some(1.2)),
            optics(|o| o.defocus = Some(10.0)),
        ];
        for s in changed {
            let mut held = Simulator::new();
            held.compute(&Scenario::of(PresetId::ContactArray), Quality::Final)
                .unwrap();
            held.compute(&s, Quality::Final).unwrap();
            assert_eq!(held.solves, 2, "{s:?}");
        }
        // 그 형태에 없는 값이 숫자가 아니어도 도즈만 바뀐 것으로 안다.
        let odd = |dose: f64| Scenario {
            optics: OpticsInput {
                shape: Some(SourceShape::Conventional),
                pole_angle: Some(f64::NAN),
                dose: Some(dose),
                ..OpticsInput::default()
            },
            ..Scenario::of(PresetId::LShape)
        };
        let mut held = Simulator::new();
        held.compute(&odd(1.0), Quality::Final).unwrap();
        let low = held.compute(&odd(1.1), Quality::Preview).unwrap();
        assert_eq!((held.solves, low.meta.quality), (1, Quality::Final));
    }
}
