//! 마지막으로 푼 영상을 들고 있다가, 도즈만 다른 요청에는 다시 풀지 않고 메타만 새로 쓴다.
//! see docs/CONVENTIONS.md C-13, C-14

use crate::error::Violation;
use crate::optics::SourceShape;
use crate::presets::{
    CutOrientation, ImageSampler, OpticsInput, PresetId, Quality, Scenario, SimOutput,
    diffusion_of, dose_of, simulate_with_sampler, validate,
};

/// 영상을 정하는 입력: 도즈와 확산 길이를 뺀 시나리오 전부다. 수는 비트로 견주므로, 그 형태가 읽지 않는
/// 값에 NaN이 남아 있어도 같은 입력으로 안다.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ImageKey {
    preset: PresetId,
    shape: Option<SourceShape>,
    values: [Option<u64>; 8],
}

impl ImageKey {
    fn of(s: &Scenario) -> Self {
        // 필드를 모두 풀어 쓴다. 새 입력이 생기면 여기서 컴파일이 멈춘다.
        let Scenario {
            preset,
            pitch_nm,
            cd_nm,
            gap_nm,
            optics,
            // 확산은 도즈처럼 영상을 바꾸지 않고 결과만 바꾼다(C-16).
            diffusion_nm: _,
        } = *s;
        let OpticsInput {
            shape,
            sigma_out,
            sigma_in,
            pole_angle,
            na,
            defocus,
            dose: _,
        } = optics;
        let values = [
            pitch_nm, cd_nm, gap_nm, sigma_out, sigma_in, pole_angle, na, defocus,
        ];
        Self {
            preset,
            shape,
            values: values.map(|v| v.map(f64::to_bits)),
        }
    }
}

struct Held {
    key: ImageKey,
    out: SimOutput,
    sampler: ImageSampler,
}

impl Held {
    /// 이 영상이 그 입력과 등급의 답이 되는가. 최종 영상은 미리보기 요청에도 쓴다.
    fn answers(&self, key: ImageKey, quality: Quality) -> bool {
        self.key == key && (self.out.meta.quality == Quality::Final || quality == Quality::Preview)
    }
}

/// [`simulate_with_sampler`]에 영상 재사용을 더한 계산기(C-14).
#[derive(Default)]
pub struct Simulator {
    held: Option<Held>,
    /// 마지막 계산이 입력 위반으로 끝났다. 그동안 읽기는 `None`이다.
    rejected: bool,
    /// 영상을 새로 푼 횟수.
    #[cfg(test)]
    solves: usize,
}

impl Simulator {
    /// 영상이 없는 계산기.
    pub fn new() -> Self {
        Self::default()
    }

    /// 시나리오를 계산한다. 도즈와 확산 길이를 뺀 입력이 들고 있는 영상과 같고 그 영상의 등급으로
    /// 충분하면 결상을 다시 풀지 않는다. 이때 결과의 `meta.quality`는 들고 있는 영상의 것이다.
    pub fn compute(&mut self, s: &Scenario, quality: Quality) -> Result<SimOutput, Vec<Violation>> {
        let violations = validate(s);
        self.rejected = !violations.is_empty();
        if self.rejected {
            // 영상은 남긴다. 다음 유효한 도즈가 다시 쓴다.
            return Err(violations);
        }
        let key = ImageKey::of(s);
        let held = match self.held.take() {
            Some(held) if held.answers(key, quality) => held,
            _ => match simulate_with_sampler(s, quality) {
                Ok((out, sampler)) => {
                    #[cfg(test)]
                    {
                        self.solves += 1;
                    }
                    Held { key, out, sampler }
                }
                Err(violations) => {
                    self.rejected = true;
                    return Err(violations);
                }
            },
        };
        let mut out = held.out.clone();
        out.meta.set_dose(dose_of(s));
        out.meta.set_diffusion(diffusion_of(s));
        self.held = Some(held);
        Ok(out)
    }

    fn image(&self) -> Option<&ImageSampler> {
        let held = self.held.as_ref().filter(|_| !self.rejected)?;
        Some(&held.sampler)
    }

    /// [`ImageSampler::sample`]. 영상이 없거나 마지막 계산이 위반이면 `None`이다.
    pub fn sample(&self, x_nm: f64, y_nm: f64) -> Option<f32> {
        self.image()?.sample(x_nm, y_nm)
    }

    /// [`ImageSampler::line`]. 영상이 없거나 마지막 계산이 위반이면 `None`이다.
    pub fn line(
        &self,
        orientation: CutOrientation,
        position_nm: f64,
        from_nm: f64,
        to_nm: f64,
    ) -> Option<Vec<f32>> {
        self.image()?.line(orientation, position_nm, from_nm, to_nm)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::{LithoError, ParamField};
    use crate::optics::SourceShape;
    use crate::presets::{
        CutOrientation, OpticsInput, PresetId, Quality, RESIST_THRESHOLD, Scenario, SimOutput,
        simulate,
    };
    use crate::resist::{CONTOUR_STEP_NM, ResistRead, Window};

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
    fn dose_080_divides_the_threshold_by_the_dose() {
        let meta = simulate(&dosed(PresetId::DenseLs, 0.8)).unwrap().meta;
        assert_eq!(meta.threshold, 0.3131);
        assert_eq!(meta.optics.dose, 0.8);
        assert!((meta.threshold_over_dose - RESIST_THRESHOLD / 0.8).abs() < 1e-12);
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
    fn dose_alone_keeps_the_pupil_data_of_the_held_image_c15() {
        let contact = |dose: f64| Scenario {
            pitch_nm: Some(1000.0),
            cd_nm: Some(600.0),
            ..dosed(PresetId::ContactArray, dose)
        };
        let mut held = Simulator::new();
        let low = held.compute(&contact(1.0), Quality::Preview).unwrap();
        let again = held.compute(&contact(1.2), Quality::Preview).unwrap();
        assert_eq!(held.solves, 1);
        assert_eq!(again.pupil, low.pupil);
        let full = held.compute(&contact(1.2), Quality::Final).unwrap();
        assert_eq!(held.solves, 2);
        assert_ne!(full.pupil, low.pupil);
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

    fn diffused(preset: PresetId, diffusion_nm: f64) -> Scenario {
        Scenario {
            diffusion_nm: Some(diffusion_nm),
            ..Scenario::of(preset)
        }
    }

    #[test]
    fn diffusion_alone_reuses_the_image_c16() {
        for preset in [PresetId::DenseLs, PresetId::LineEnd] {
            let mut held = Simulator::new();
            let base = held
                .compute(&diffused(preset, 0.0), Quality::Final)
                .unwrap();
            assert_eq!(base.meta.diffusion_nm, 0.0);
            for sigma in [5.0, 20.0] {
                let out = held
                    .compute(&diffused(preset, sigma), Quality::Final)
                    .unwrap();
                assert_eq!(bits(&out), bits(&base), "{preset:?} {sigma}");
                assert_eq!(out.meta.diffusion_nm, sigma);
                // Nothing else of the result moves.
                let mut same = out.clone();
                same.meta.diffusion_nm = base.meta.diffusion_nm;
                assert_eq!(same, base, "{preset:?} {sigma}");
                let fresh = Simulator::new()
                    .compute(&diffused(preset, sigma), Quality::Final)
                    .unwrap();
                assert_eq!(out, fresh, "{preset:?} {sigma}");
            }
            assert_eq!(held.solves, 1, "{preset:?}");
        }
    }

    #[test]
    fn diffusion_out_of_range_is_a_violation_and_does_not_solve() {
        let mut held = Simulator::new();
        for sigma in [-1.0, 50.5, f64::NAN, f64::INFINITY] {
            let v = held
                .compute(&diffused(PresetId::DenseLs, sigma), Quality::Final)
                .unwrap_err();
            assert_eq!(v.len(), 1, "{v:?}");
            assert_eq!(v[0].field, Some(ParamField::Diffusion));
            assert_eq!(held.sample(0.0, 0.0), None);
        }
        assert_eq!(held.solves, 0);
    }

    fn contour_of(held: &mut Simulator) -> ResistRead {
        let window = Window::new(-240.0, 240.0, -240.0, 240.0).unwrap();
        held.resist(window, CONTOUR_STEP_NM).unwrap().unwrap()
    }

    #[test]
    fn resist_reuses_the_blurred_coefficients_until_the_length_changes_c16() {
        let mut held = Simulator::new();
        held.compute(&Scenario::of(PresetId::DenseLs), Quality::Final)
            .unwrap();
        assert_eq!(held.blurs, 0);
        let first = contour_of(&mut held);
        assert_eq!(contour_of(&mut held), first);
        assert_eq!(held.blurs, 1);

        held.compute(&dosed(PresetId::DenseLs, 0.8), Quality::Final)
            .unwrap();
        let low = contour_of(&mut held);
        assert_eq!((held.solves, held.blurs), (1, 1));
        assert_eq!(low.level, RESIST_THRESHOLD / 0.8);
        assert_ne!(low.contours, first.contours);

        held.compute(&diffused(PresetId::DenseLs, 10.0), Quality::Final)
            .unwrap();
        let soft = contour_of(&mut held);
        assert_eq!((held.solves, held.blurs), (1, 2));
        assert_eq!(soft.diffusion_nm, 10.0);
        let mut fresh = Simulator::new();
        fresh
            .compute(&diffused(PresetId::DenseLs, 10.0), Quality::Final)
            .unwrap();
        assert_eq!(contour_of(&mut fresh), soft);
    }

    #[test]
    fn resist_drops_the_blurred_coefficients_of_a_replaced_image_c16() {
        let changed = |na: f64| Scenario {
            optics: OpticsInput {
                na: Some(na),
                ..OpticsInput::default()
            },
            ..diffused(PresetId::DenseLs, 10.0)
        };
        let mut held = Simulator::new();
        held.compute(&changed(1.35), Quality::Final).unwrap();
        let wide = contour_of(&mut held);
        held.compute(&changed(1.2), Quality::Final).unwrap();
        let narrow = contour_of(&mut held);
        // The same length, another image: the coefficients are made again.
        assert_eq!((held.solves, held.blurs), (2, 2));
        assert_ne!(narrow.contours, wide.contours);
        let mut fresh = Simulator::new();
        fresh.compute(&changed(1.2), Quality::Final).unwrap();
        assert_eq!(contour_of(&mut fresh), narrow);

        // A preview image that a final one replaces.
        let s = Scenario::of(PresetId::LShape);
        let mut held = Simulator::new();
        held.compute(&s, Quality::Preview).unwrap();
        let preview = contour_of(&mut held);
        held.compute(&s, Quality::Final).unwrap();
        let full = contour_of(&mut held);
        assert_eq!((held.solves, held.blurs), (2, 2));
        assert_ne!(full.contours, preview.contours);
    }
}
