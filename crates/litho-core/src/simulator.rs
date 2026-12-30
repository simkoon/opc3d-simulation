//! 마지막으로 푼 영상을 들고 있다가, 도즈나 확산 길이만 다른 요청에는 다시 풀지 않고 메타만
//! 새로 쓴다. 인쇄 컨투어도 그 영상에서 읽는다.
//! see docs/CONVENTIONS.md C-13, C-14, C-16, C-17

use crate::BandLimited;
use crate::error::{Axis, LithoError, Violation};
use crate::optics::SourceShape;
use crate::presets::{
    Boundary, CUT_POINTS, CutOrientation, ImageSampler, OpticsInput, PresetId, Quality, Scenario,
    SimOutput, diffusion_of, dose_of, simulate_with_sampler, validate,
};
use crate::resist::{DoseLimit, ResistLine, ResistRead, Window, contour, target};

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
    /// 영상을 푼 시나리오. 키가 같은 동안 도형은 같다.
    scenario: Scenario,
    out: SimOutput,
    sampler: ImageSampler,
    /// 마지막으로 성공한 `compute`의 확산 길이(nm). `out.meta`는 영상을 푼 때의 것이다.
    diffusion_nm: f64,
    /// 마지막으로 성공한 `compute`의 임계선 `임계값 ÷ 도즈`.
    level: f64,
    /// 확산을 씌운 계수와 그 길이의 비트. 영상과 함께 버려진다.
    blurred: Option<(u64, BandLimited)>,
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
    /// 확산을 씌운 계수를 새로 만든 횟수.
    #[cfg(test)]
    blurs: usize,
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
        let mut held = match self.held.take() {
            Some(held) if held.answers(key, quality) => held,
            _ => match simulate_with_sampler(s, quality) {
                Ok((out, sampler)) => {
                    #[cfg(test)]
                    {
                        self.solves += 1;
                    }
                    Held {
                        key,
                        scenario: *s,
                        diffusion_nm: out.meta.diffusion_nm,
                        level: out.meta.threshold_over_dose,
                        blurred: None,
                        out,
                        sampler,
                    }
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
        held.diffusion_nm = out.meta.diffusion_nm;
        held.level = out.meta.threshold_over_dose;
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

    /// 들고 있는 영상을 마지막 `compute`의 확산 길이로 흐리고, `window`에 인쇄되는 모양을
    /// 그 임계선으로 뽑는다(C-16, C-17). 영상이 없거나 마지막 계산이 위반이면 `Ok(None)`이다.
    ///
    /// 고립 패턴의 영상은 타일 안에서만 뜻이 있어 창을 타일 안으로 자른다. 주기 패턴의 창은
    /// 타일 밖이어도 그대로 읽는다. 확산을 씌운 계수는 길이가 바뀌거나 영상을 새로 풀 때만
    /// 다시 만든다. 결과의 `limit`은 이 창의 세기 극값에서 정한 도즈다.
    ///
    /// # Errors
    ///
    /// 창이 직사각형이 아니거나 고립 패턴의 타일과 겹치지 않으면
    /// [`LithoError::InvalidWindow`]다. 그 밖은 [`contour::extract`]의 오류다.
    pub fn resist(
        &mut self,
        window: Window,
        max_step_nm: f64,
    ) -> Result<Option<ResistRead>, LithoError> {
        if self.image().is_none() {
            return Ok(None);
        }
        // 자르기 전에 본다. 뒤집힌 창이나 NaN은 자르면 다른 창이 될 수 있다.
        let window = Window::new(window.x0, window.x1, window.y0, window.y1)?;
        let Some((held, blurred)) = self.diffused()? else {
            return Ok(None);
        };
        let [lx, ly] = held.sampler.tile_nm();
        let window = match held.out.meta.boundary {
            Boundary::Window => clipped(window, lx, ly)?,
            Boundary::Periodic => window,
        };
        let contours = contour::extract(blurred, lx, ly, window, held.level, max_step_nm)?;
        Ok(Some(ResistRead {
            limit: DoseLimit::of(contours.value_range),
            contours,
            level: held.level,
            diffusion_nm: held.diffusion_nm,
            target: target::target_outlines(&held.scenario, window),
        }))
    }

    /// `along` 방향으로 뻗고 다른 좌표가 `position_nm`인 줄의 `[from_nm, to_nm]`에서, 확산 뒤
    /// 세기의 표본과 레지스트가 남는 구간(C-16, C-17). 영상이 없거나 마지막 계산이 위반이면
    /// `Ok(None)`이다.
    ///
    /// 주기 패턴의 줄은 타일 밖이어도 그대로 읽는다. 고립 패턴은 [`resist`](Self::resist)의
    /// 창처럼 범위를 타일 안으로 자르고 [`ResistLine::range_nm`]에 읽은 범위를 담는다.
    ///
    /// # Errors
    ///
    /// 위치나 범위가 유한하지 않거나 `to_nm <= from_nm`이거나, 고립 패턴의 타일과 겹치지
    /// 않으면 그 줄을 폭 0인 창으로 적은 [`LithoError::InvalidWindow`]다. 범위가 가장 긴
    /// 컨투어 격자보다 길면 [`LithoError::GridTooLarge`]다.
    pub fn resist_line(
        &mut self,
        along: Axis,
        position_nm: f64,
        from_nm: f64,
        to_nm: f64,
    ) -> Result<Option<ResistLine>, LithoError> {
        if self.image().is_none() {
            return Ok(None);
        }
        let refused = || {
            let across = (position_nm, position_nm);
            let ((x0, x1), (y0, y1)) = match along {
                Axis::Y => (across, (from_nm, to_nm)),
                _ => ((from_nm, to_nm), across),
            };
            LithoError::InvalidWindow { x0, x1, y0, y1 }
        };
        if !(position_nm.is_finite() && (to_nm - from_nm).is_finite() && to_nm > from_nm) {
            return Err(refused());
        }
        let Some((held, blurred)) = self.diffused()? else {
            return Ok(None);
        };
        let [lx, ly] = held.sampler.tile_nm();
        let (mut from, mut to) = (from_nm, to_nm);
        if held.out.meta.boundary == Boundary::Window {
            let (length, width) = match along {
                Axis::Y => (ly, lx),
                _ => (lx, ly),
            };
            from = from.max(-length / 2.0);
            to = to.min(length / 2.0);
            if position_nm.abs() > width / 2.0 || to <= from {
                return Err(refused());
            }
        }
        let line = blurred.folded(lx, ly, along, position_nm);
        let intervals = contour::intervals(&line, from, to, held.level)?;
        Ok(Some(ResistLine {
            blurred: blurred.line(lx, ly, along, position_nm, (from, to), CUT_POINTS),
            range_nm: [from, to],
            intervals,
        }))
    }

    /// 확산을 씌운 영상의 `(x_nm, y_nm)` 값. 확산 0이면 [`sample`](Self::sample)과 비트까지
    /// 같고, `None`인 조건도 같다.
    pub fn sample_blurred(&mut self, x_nm: f64, y_nm: f64) -> Option<f32> {
        // 길이는 `compute`가 검사한 값이라 흐림은 실패하지 않는다.
        let (held, blurred) = self.diffused().ok()??;
        let [lx, ly] = held.sampler.tile_nm();
        // NaN은 비교가 거짓이라 여기서 걸러진다.
        (x_nm.abs() <= lx / 2.0 && y_nm.abs() <= ly / 2.0)
            .then(|| blurred.sample(lx, ly, x_nm, y_nm))
    }

    /// 마지막 계산의 영상과 거기에 그 확산 길이를 씌운 계수. 영상이 없거나 마지막 계산이
    /// 위반이면 `None`이다. 계수는 길이가 바뀌거나 영상을 새로 풀 때만 다시 만든다.
    fn diffused(&mut self) -> Result<Option<(&Held, &BandLimited)>, LithoError> {
        let Some(held) = self.held.as_mut().filter(|_| !self.rejected) else {
            return Ok(None);
        };
        let length = held.diffusion_nm.to_bits();
        if held
            .blurred
            .as_ref()
            .is_none_or(|&(made_for, _)| made_for != length)
        {
            let [lx, ly] = held.sampler.tile_nm();
            let image = held
                .sampler
                .band()
                .gaussian_blurred(lx, ly, held.diffusion_nm)?;
            #[cfg(test)]
            {
                self.blurs += 1;
            }
            held.blurred = Some((length, image));
        }
        Ok(held.blurred.as_ref().map(|(_, image)| (&*held, image)))
    }
}

/// `window`와 원점이 가운데인 `lx` x `ly` 타일의 겹친 부분. 겹치지 않으면 청한 창의 오류다.
fn clipped(window: Window, lx: f64, ly: f64) -> Result<Window, LithoError> {
    let Window { x0, x1, y0, y1 } = window;
    Window::new(
        x0.max(-lx / 2.0),
        x1.min(lx / 2.0),
        y0.max(-ly / 2.0),
        y1.min(ly / 2.0),
    )
    .map_err(|_| LithoError::InvalidWindow { x0, x1, y0, y1 })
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

    #[test]
    fn resist_line_and_sample_blurred_share_the_blurred_coefficients_c16() {
        let mut held = Simulator::new();
        held.compute(&Scenario::of(PresetId::DenseLs), Quality::Final)
            .unwrap();
        held.sample_blurred(0.0, 0.0).unwrap();
        held.resist_line(crate::Axis::X, 0.0, -240.0, 240.0)
            .unwrap()
            .unwrap();
        contour_of(&mut held);
        assert_eq!((held.solves, held.blurs), (1, 1));
    }
}
