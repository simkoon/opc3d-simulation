//! Structured errors. The engine never produces user-facing sentences: every
//! error carries machine-readable parameters and a stable `code`, and the UI
//! layer owns the wording (D-07, D-19). `Display` text is for developers only.

use serde::Serialize;

/// Which user-facing control a violation belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum ParamField {
    /// Pitch of a periodic pattern (also used for the tile length of a grid).
    Pitch,
    /// Critical dimension of the drawn feature.
    Cd,
    /// Tip-to-tip gap.
    Gap,
    /// Image-side numerical aperture.
    Na,
    /// Outer radius of the illumination source.
    SigmaOut,
    /// Inner radius of the illumination source.
    SigmaIn,
    /// Opening angle of one pole of the source.
    PoleAngle,
    /// Distance of the wafer plane from focus.
    Defocus,
    /// Relative exposure dose.
    Dose,
    /// Diffusion length of the resist (C-16).
    Diffusion,
}

/// Grid axis.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum Axis {
    /// The x axis.
    X,
    /// The y axis.
    Y,
}

/// Why a scenario or a grid was rejected before any computation.
#[derive(Clone, Debug, PartialEq, Serialize, thiserror::Error)]
#[serde(tag = "code", content = "params", rename_all = "snake_case")]
#[non_exhaustive]
pub enum LithoError {
    /// CD must be smaller than the pitch.
    #[error("CD {cd_nm} nm must be smaller than pitch {pitch_nm} nm")]
    CdNotLessThanPitch {
        /// Entered CD in nm.
        cd_nm: f64,
        /// Entered pitch in nm.
        pitch_nm: f64,
    },
    /// The inner radius of the source must be below the outer one, by a margin.
    #[error("sigma_in {sigma_in} must be at least {min_difference} below sigma_out {sigma_out}")]
    SigmaInNotLessThanSigmaOut {
        /// Inner sigma.
        sigma_in: f64,
        /// Outer sigma.
        sigma_out: f64,
        /// Smallest accepted `sigma_out - sigma_in`.
        min_difference: f64,
    },
    /// A value is outside its allowed interval.
    #[error("{field:?} = {value} is outside [{min}, {max}]")]
    OutOfRange {
        /// The offending control.
        field: ParamField,
        /// The value that was given.
        value: f64,
        /// Lower bound.
        min: f64,
        /// Upper bound.
        max: f64,
    },
    /// A value is NaN or infinite.
    #[error("{field:?} is not finite")]
    NotFinite {
        /// The offending control.
        field: ParamField,
    },
    /// The pixel is too coarse to represent the aerial image without aliasing.
    #[error("pixel {pixel_nm} nm exceeds lambda/(4NA) = {max_pixel_nm} nm on axis {axis:?}")]
    PixelTooCoarse {
        /// The axis that failed.
        axis: Axis,
        /// Pixel size in nm.
        pixel_nm: f64,
        /// Largest allowed pixel in nm.
        max_pixel_nm: f64,
        /// Numerical aperture in use.
        na: f64,
        /// Wavelength in nm.
        lambda_nm: f64,
    },
    /// An isolated-feature tile is too small for the boundary to be negligible.
    #[error("isolated tile {tile_nm} nm is below the {min_tile_nm} nm minimum")]
    IsolatedTileTooSmall {
        /// Tile size in nm.
        tile_nm: f64,
        /// Minimum tile size in nm.
        min_tile_nm: f64,
    },
    /// The grid has more samples per axis than the engine allows.
    #[error("grid size {n} exceeds the maximum {max_n}")]
    GridTooLarge {
        /// Requested samples per axis.
        n: usize,
        /// Allowed samples per axis.
        max_n: usize,
    },
    /// A contour window with a side that is not finite and positive (C-17).
    #[error("window x [{x0}, {x1}] y [{y0}, {y1}] is not a rectangle")]
    InvalidWindow {
        /// Left side in nm.
        x0: f64,
        /// Right side in nm.
        x1: f64,
        /// Lower side in nm.
        y0: f64,
        /// Upper side in nm.
        y1: f64,
    },
    /// A contour grid spacing that is not a positive number (C-17).
    #[error("contour grid spacing {step_nm} nm is not positive")]
    InvalidContourStep {
        /// Requested largest spacing in nm.
        step_nm: f64,
    },
    /// Two mask rectangles overlap in their interiors.
    #[error("mask rectangles {a} and {b} overlap")]
    OverlappingFeatures {
        /// Index of the first rectangle.
        a: usize,
        /// Index of the second rectangle.
        b: usize,
    },
}

impl LithoError {
    pub(crate) fn pixel_too_coarse(
        axis: Axis,
        pixel_nm: f64,
        max_pixel_nm: f64,
        na: f64,
        lambda_nm: f64,
    ) -> Self {
        Self::PixelTooCoarse {
            axis,
            pixel_nm,
            max_pixel_nm,
            na,
            lambda_nm,
        }
    }

    pub(crate) fn isolated_tile_too_small(tile_nm: f64, min_tile_nm: f64) -> Self {
        Self::IsolatedTileTooSmall {
            tile_nm,
            min_tile_nm,
        }
    }

    pub(crate) fn grid_too_large(n: usize, max_n: usize) -> Self {
        Self::GridTooLarge { n, max_n }
    }
}

/// A rejected input, tagged with the control it belongs to (if any).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Violation {
    /// The control to attach the message to; `None` for errors that no control owns.
    pub field: Option<ParamField>,
    /// The structured reason.
    pub error: LithoError,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cd_not_less_than_pitch_serializes_code_and_params() {
        let e = LithoError::CdNotLessThanPitch {
            cd_nm: 120.0,
            pitch_nm: 100.0,
        };
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["code"], "cd_not_less_than_pitch");
        assert_eq!(v["params"]["cd_nm"], 120.0);
        assert_eq!(v["params"]["pitch_nm"], 100.0);
    }

    #[test]
    fn violation_serializes_field_snake_case_and_null() {
        let with = Violation {
            field: Some(ParamField::Cd),
            error: LithoError::NotFinite {
                field: ParamField::Cd,
            },
        };
        let v = serde_json::to_value(&with).unwrap();
        assert_eq!(v["field"], "cd");
        assert_eq!(v["error"]["code"], "not_finite");
        let without = Violation {
            field: None,
            error: LithoError::OverlappingFeatures { a: 0, b: 1 },
        };
        let v = serde_json::to_value(&without).unwrap();
        assert!(v["field"].is_null());
    }

    #[test]
    fn pixel_too_coarse_axis_is_snake_case() {
        let e = LithoError::pixel_too_coarse(Axis::X, 40.96, 35.74, 1.35, 193.0);
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["code"], "pixel_too_coarse");
        assert_eq!(v["params"]["axis"], "x");
    }

    #[test]
    fn display_is_developer_english() {
        let e = LithoError::GridTooLarge { n: 600, max_n: 512 };
        assert_eq!(e.to_string(), "grid size 600 exceeds the maximum 512");
    }
}
