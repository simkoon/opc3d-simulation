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
}
