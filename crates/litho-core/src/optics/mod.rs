//! Optical conditions of the exposure tool. see docs/CONVENTIONS.md C-08
//!
//! In Phase 1 every optical value originates from [`OpticalConditions::ICCAD13`]
//! (D-10): 193 nm immersion, NA 1.35, annular 0.7/0.9, no defocus, 4x reduction.

pub mod pupil;
pub mod source;

pub use pupil::pupil_contains;
pub use source::{
    SOURCE_ANGLES_ISOLATED, SOURCE_ANGLES_PERIODIC, SOURCE_RINGS_ISOLATED, SOURCE_RINGS_PERIODIC,
    SourcePoint, annular_points,
};

/// Optical conditions. Lengths are wafer nanometres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OpticalConditions {
    /// Exposure wavelength in nm.
    pub lambda_nm: f64,
    /// Image-side numerical aperture.
    pub na: f64,
    /// Inner radius of the annular source, in units of NA/lambda.
    pub sigma_in: f64,
    /// Outer radius of the annular source, in units of NA/lambda.
    pub sigma_out: f64,
    /// Defocus in nm (0 in Phase 1).
    pub defocus_nm: f64,
    /// Relative dose (1.0 in Phase 1).
    pub dose: f64,
    /// Reduction factor mask -> wafer.
    pub magnification: f64,
}

impl OpticalConditions {
    /// The ICCAD-13 reference condition used throughout Phase 1.
    pub const ICCAD13: Self = Self {
        lambda_nm: 193.0,
        na: 1.35,
        sigma_in: 0.7,
        sigma_out: 0.9,
        defocus_nm: 0.0,
        dose: 1.0,
        magnification: 4.0,
    };

    /// Pupil cutoff frequency NA/lambda in cycles per nm.
    pub fn pupil_radius(&self) -> f64 {
        self.na / self.lambda_nm
    }

    /// Largest pixel that still samples the aerial image without aliasing: lambda / (4 NA).
    pub fn max_pixel_nm(&self) -> f64 {
        self.lambda_nm / (4.0 * self.na)
    }

    /// Smallest pitch whose first diffraction order can reach the pupil:
    /// lambda / (NA (1 + sigma_out)).
    pub fn cutoff_pitch_nm(&self) -> f64 {
        self.lambda_nm / (self.na * (1.0 + self.sigma_out))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iccad13_matches_decision_d10() {
        let o = OpticalConditions::ICCAD13;
        assert_eq!(o.lambda_nm, 193.0);
        assert_eq!(o.na, 1.35);
        assert_eq!(o.sigma_in, 0.7);
        assert_eq!(o.sigma_out, 0.9);
        assert_eq!(o.defocus_nm, 0.0);
        assert_eq!(o.dose, 1.0);
        assert_eq!(o.magnification, 4.0);
    }

    #[test]
    fn derived_lengths() {
        let o = OpticalConditions::ICCAD13;
        assert!((o.pupil_radius() - 1.35 / 193.0).abs() < 1e-15);
        assert!((o.max_pixel_nm() - 35.7407).abs() < 1e-3);
        assert!((o.cutoff_pitch_nm() - 75.2).abs() < 0.1);
        assert!((o.cutoff_pitch_nm() - 193.0 / (1.35 * 1.9)).abs() < 1e-12);
    }
}
