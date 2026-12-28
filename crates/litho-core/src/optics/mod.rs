//! Optical conditions of the exposure tool. see docs/CONVENTIONS.md C-08
//!
//! A scenario chooses the shape, sigmas, pole angle, NA, defocus and dose; what it leaves
//! out comes from [`OpticalConditions::ICCAD13`] (D-10): annular 0.7/0.9, NA 1.35, in
//! focus, dose 1.0. The wavelength (193 nm), the immersion index (1.44) and the 4x
//! reduction are always the ones given there.

pub mod orders;
pub mod pupil;
pub mod source;

pub use orders::{
    ORDER_WINDOW, Order, PupilContent, PupilData, SPECTRUM_NX, SPECTRUM_NY, SPECTRUM_STEP,
    SourceArc, pupil_data,
};
pub(crate) use pupil::{LimitedPupil, PhaseTable, Reach};
pub use pupil::{defocus_phase, pupil_contains};
pub use source::{
    CONTACT_FINE_PITCH_MAX_NM, SOURCES_2D, SOURCES_2D_PREVIEW, SOURCES_CONTACT_COARSE,
    SOURCES_CONTACT_FINE, SOURCES_CONTACT_PREVIEW, SOURCES_LINE, SourcePoint, SourceShape,
    annular_points, source_points,
};

/// Optical conditions. Lengths are wafer nanometres.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OpticalConditions {
    /// Exposure wavelength in nm.
    pub lambda_nm: f64,
    /// Image-side numerical aperture.
    pub na: f64,
    /// Illumination shape.
    pub shape: SourceShape,
    /// Inner radius of the source, in units of NA/lambda. A conventional source has none.
    pub sigma_in: f64,
    /// Outer radius of the source, in units of NA/lambda.
    pub sigma_out: f64,
    /// Full opening angle of one pole in degrees; only pole shapes read it.
    pub pole_angle_deg: f64,
    /// Defocus in nm; positive with the wafer beyond focus along the light (C-05).
    pub defocus_nm: f64,
    /// Refractive index of the immersion liquid, the medium of the focal plane.
    pub immersion_n: f64,
    /// Relative dose. It does not enter the image; it moves the threshold line (C-14).
    pub dose: f64,
    /// Reduction factor mask -> wafer.
    pub magnification: f64,
}

impl OpticalConditions {
    /// The ICCAD-13 reference condition: the default of every optical value.
    pub const ICCAD13: Self = Self {
        lambda_nm: 193.0,
        na: 1.35,
        shape: SourceShape::Annular,
        sigma_in: 0.7,
        sigma_out: 0.9,
        pole_angle_deg: 35.0,
        defocus_nm: 0.0,
        // Water at 193 nm: the dispersion formula (Daimon and Masumura, 21.5 C) gives
        // 1.437 and the literature writes 1.44. The two images of the default dense
        // L/S differ by 8.2e-4 at 200 nm defocus and not at all in focus, below 1e-3.
        immersion_n: 1.44,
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

    /// `sigma_in`, or 0 for a shape without an inner radius.
    pub fn inner_sigma(&self) -> f64 {
        if self.shape.has_sigma_in() {
            self.sigma_in
        } else {
            0.0
        }
    }

    /// Smallest pitch along x and along y whose first diffraction order can reach the
    /// pupil, `[x, y]` in nm (C-05, C-08).
    pub fn cutoff_pitches_nm(&self) -> [f64; 2] {
        [0.0, 90.0].map(|axis| self.cutoff_pitch_along(axis))
    }

    /// The limit for the direction `axis_deg` (0 for x, 90 for y).
    ///
    /// A first order at `lambda/(NA P)` enters the pupil from a source point `(r, phi)`
    /// when it is at most `r cos(phi) + sqrt(1 - r^2 sin^2(phi))`, `phi` from the axis.
    /// That falls with `phi` and peaks in `r` at `cot(phi)`, so the smallest angle
    /// between the source and the axis and `r = clamp(cot(phi), sigma_in, sigma_out)`
    /// give the reach. It comes from the continuous source region, not from the source
    /// points, so it does not move with their number.
    fn cutoff_pitch_along(&self, axis_deg: f64) -> f64 {
        let half = self.pole_angle_deg / 2.0;
        let axes = self.shape.pole_axes_deg();
        let phi_deg = axes
            .iter()
            .map(|a| {
                // Angle from the pole centre to the axis line, in [0, 90].
                let off = (a - axis_deg).rem_euclid(180.0);
                (off.min(180.0 - off) - half).max(0.0)
            })
            .fold(if axes.is_empty() { 0.0 } else { 90.0 }, f64::min);
        let (sin, cos) = phi_deg.to_radians().sin_cos();
        let r = if phi_deg == 0.0 {
            self.sigma_out
        } else {
            (cos / sin).max(self.inner_sigma()).min(self.sigma_out)
        };
        let reach = r * cos + (1.0 - (r * sin).powi(2)).max(0.0).sqrt();
        self.lambda_nm / (self.na * reach)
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
        assert_eq!(o.shape, SourceShape::Annular);
        assert_eq!(o.pole_angle_deg, 35.0);
        assert_eq!(o.defocus_nm, 0.0);
        assert_eq!(o.immersion_n, 1.44);
        assert_eq!(o.dose, 1.0);
        assert_eq!(o.magnification, 4.0);
    }

    #[test]
    fn derived_lengths() {
        let o = OpticalConditions::ICCAD13;
        assert!((o.pupil_radius() - 1.35 / 193.0).abs() < 1e-15);
        assert!((o.max_pixel_nm() - 35.7407).abs() < 1e-3);
        let [x, _] = o.cutoff_pitches_nm();
        assert!((x - 75.2).abs() < 0.1);
        assert!((x - 193.0 / (1.35 * 1.9)).abs() < 1e-12);
    }
}
