//! Binary circular pupil. see docs/CONVENTIONS.md C-05, C-08
//!
//! Phase 2 adds the defocus phase factor here; Phase 1 has only the aperture.

/// Whether the frequency `(fx, fy)` (cycles/nm) lies inside the pupil of radius `rp`.
pub fn pupil_contains(fx: f64, fy: f64, rp: f64) -> bool {
    fx * fx + fy * fy <= rp * rp
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inside_edge_and_outside() {
        assert!(pupil_contains(0.0, 0.0, 1.0));
        assert!(pupil_contains(0.6, 0.8, 1.0));
        assert!(!pupil_contains(0.7, 0.8, 1.0));
        assert!(pupil_contains(-0.5, 0.5, 1.0));
    }

    const LAMBDA: f64 = 193.0;
    const N: f64 = 1.44;
    const NA_MAX: f64 = 1.35;

    #[test]
    fn the_phase_is_zero_on_axis_and_negative_off_axis_beyond_focus_c05() {
        let rp2 = (NA_MAX / LAMBDA).powi(2);
        assert_eq!(defocus_phase(0.0, 200.0, LAMBDA, N), 0.0);
        assert_eq!(defocus_phase(rp2, 0.0, LAMBDA, N), 0.0);
        let beyond = defocus_phase(rp2, 100.0, LAMBDA, N);
        assert!(beyond < 0.0, "{beyond}");
        assert_eq!(defocus_phase(rp2, -100.0, LAMBDA, N), -beyond);
        // 작은 |f|에서는 근축식과 같아진다.
        let small = rp2 * 1e-6;
        let paraxial = -std::f64::consts::PI * LAMBDA * 100.0 * small / N;
        let exact = defocus_phase(small, 100.0, LAMBDA, N);
        assert!((exact / paraxial - 1.0).abs() < 1e-5, "{exact} {paraxial}");
    }

    #[test]
    fn the_table_matches_the_direct_phase_c05() {
        let rp = NA_MAX / LAMBDA;
        for z in [-295.3, -200.0, 1.0, 200.0, 295.3] {
            let table = PhaseTable::new(rp, z, LAMBDA, N);
            let mut worst = 0.0f64;
            for i in 0..=100_003 {
                let f2 = rp * rp * i as f64 / 100_003.0;
                let (sin, cos) = defocus_phase(f2, z, LAMBDA, N).sin_cos();
                let got = table.at(f2);
                worst = worst
                    .max((f64::from(got.re) - cos).abs())
                    .max((f64::from(got.im) - sin).abs());
            }
            assert!(worst < 5e-7, "z {z}: {worst:e}");
        }
    }

    /// `|f|^2 = rp^2`는 마지막 칸의 시작이라 그 뒤 칸 하나를 더 읽는다.
    #[test]
    fn the_guard_cell_keeps_the_end_inside_and_the_root_real() {
        let rp = NA_MAX / LAMBDA;
        let table = PhaseTable::new(rp, 200.0, LAMBDA, N);
        assert_eq!(table.values.len(), PHASE_CELLS + 2);
        for f2 in [0.0, rp * rp, rp * rp * (1.0 + 1e-15)] {
            let v = table.at(f2);
            assert!(v.re.is_finite() && v.im.is_finite(), "{f2}: {v}");
        }
        let guard = rp * rp * (PHASE_CELLS + 1) as f64 / PHASE_CELLS as f64;
        assert!(N * N - LAMBDA * LAMBDA * guard > 0.0);
        // 근호 안이 음수가 되는 주파수에서도 NaN이 나오지 않는다.
        assert!(defocus_phase(4.0 * rp * rp, 200.0, LAMBDA, N).is_finite());
    }
}
