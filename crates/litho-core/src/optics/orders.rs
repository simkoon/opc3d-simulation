//! What the pupil view draws: the outline of the source, the diffraction orders of a
//! repeating pattern with the fraction of each that enters the lens, or the continuous
//! spectrum of a pattern that stands alone. see docs/CONVENTIONS.md C-15
//!
//! Every coordinate here is a direction sine `lambda f` (= n sin(theta)), so the NA
//! circle has radius NA.

use super::{OpticalConditions, SourcePoint, pupil_contains};
use crate::mask::{Mask, cell_coefficient, mask_transform, spans_cell_height};
use serde::Serialize;

/// Orders with `|x|` and `|y|` up to this are listed. The first order of the smallest
/// pitch, 60 nm, sits at 3.22. The window does not follow the NA: a narrower one would
/// hide the orders that the lens blocks.
pub const ORDER_WINDOW: f64 = 3.3;
/// Spacing of the samples of a continuous spectrum.
pub const SPECTRUM_STEP: f64 = 1.0 / 48.0;
/// Samples of a continuous spectrum along x. The middle one is the origin.
pub const SPECTRUM_NX: usize = 317;
/// Samples of a continuous spectrum along y. The middle one is the origin.
pub const SPECTRUM_NY: usize = 197;
/// A coefficient this small is zero: what is left of `sin(pi n)` after rounding, for the
/// even orders of a line of half the pitch and the y orders of a line as tall as its cell.
const ZERO_AMPLITUDE: f64 = 1e-12;

/// Everything the pupil view draws, of one solved image.
#[derive(Clone, Debug, PartialEq)]
pub struct PupilData {
    /// Numerical aperture: the radius of the pupil.
    pub na: f64,
    /// Outline of the source region, centred on the origin.
    pub source: Vec<SourceArc>,
    /// What the mask sends towards the lens.
    pub content: PupilContent,
}

/// One connected piece of the source: an annular sector. It is the outline of the
/// continuous region, not the quadrature points.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct SourceArc {
    /// Inner radius.
    pub r_in: f64,
    /// Outer radius.
    pub r_out: f64,
    /// Where the sector starts, in degrees counter-clockwise from +x.
    pub start_deg: f64,
    /// Its opening angle in degrees; 360 for a whole ring or disc.
    pub span_deg: f64,
}

/// Orders of a repeating pattern, or the spectrum of one that does not repeat.
#[derive(Clone, Debug, PartialEq)]
pub enum PupilContent {
    /// Discrete diffraction orders.
    Orders {
        /// Distance between neighbouring orders, `lambda / pitch`.
        spacing: f64,
        /// The orders with light in the window of [`ORDER_WINDOW`], row by row from -y.
        orders: Vec<Order>,
    },
    /// A spectrum without orders. The tile the image is computed on does repeat, but its
    /// harmonics belong to the computation and not to the mask, so they are not shown.
    Continuous {
        /// Samples along x.
        nx: usize,
        /// Samples along y; 1 for lines that do not end, whose light stays on the x axis.
        ny: usize,
        /// Spacing of the samples.
        step: f64,
        /// Whether light passes the background, a delta function at the origin that is
        /// not in `magnitude`.
        background: bool,
        /// Row-major `[iy][ix]` magnitude over its own largest value, row 0 at -y.
        magnitude: Vec<f32>,
    },
}

/// One diffraction order.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Order {
    /// Order along x.
    pub m: i32,
    /// Order along y.
    pub n: i32,
    /// Direction sine along x, `m lambda / pitch`.
    pub x: f64,
    /// Direction sine along y.
    pub y: f64,
    /// Magnitude of the mask's Fourier coefficient.
    pub amplitude: f64,
    /// Fraction of the source weight whose light of this order enters the pupil.
    pub pass: f64,
}

/// The pupil data of the image that `sources` solved. `periodic` says whether the mask's
/// cell is the period of the pattern or only the tile it is computed on.
pub fn pupil_data(
    mask: &Mask,
    sources: &[SourcePoint],
    optics: &OpticalConditions,
    periodic: bool,
) -> PupilData {
    PupilData {
        na: optics.na,
        source: source_arcs(optics),
        content: if periodic {
            orders(mask, sources, optics)
        } else {
            continuous(mask, optics.lambda_nm)
        },
    }
}

fn source_arcs(optics: &OpticalConditions) -> Vec<SourceArc> {
    let (r_in, r_out) = (
        optics.inner_sigma() * optics.na,
        optics.sigma_out * optics.na,
    );
    let arc = |start_deg, span_deg| SourceArc {
        r_in,
        r_out,
        start_deg,
        span_deg,
    };
    let axes = optics.shape.pole_axes_deg();
    if axes.is_empty() {
        return vec![arc(0.0, 360.0)];
    }
    let angle = optics.pole_angle_deg;
    axes.iter()
        .map(|axis| arc(axis - angle / 2.0, angle))
        .collect()
}

fn orders(mask: &Mask, sources: &[SourcePoint], optics: &OpticalConditions) -> PupilContent {
    let (cx, cy) = mask.cell_nm();
    let lambda = optics.lambda_nm;
    let reach = |cell: f64| (ORDER_WINDOW * cell / lambda).floor() as i32;
    let (m_max, n_max) = (reach(cx), reach(cy));
    let mut orders = Vec::new();
    for n in -n_max..=n_max {
        for m in -m_max..=m_max {
            let amplitude = cell_coefficient(mask, m.into(), n.into()).norm();
            if amplitude <= ZERO_AMPLITUDE {
                continue;
            }
            let (fx, fy) = (f64::from(m) / cx, f64::from(n) / cy);
            orders.push(Order {
                m,
                n,
                x: lambda * fx,
                y: lambda * fy,
                amplitude,
                pass: pass_fraction(fx, fy, sources, optics),
            });
        }
    }
    PupilContent::Orders {
        spacing: lambda / cx,
        orders,
    }
}

/// Fraction of the source weight for which `(fx, fy)` plus the source point lies in the
/// pupil. Both sums run over the points in the same order, so a whole order gives exactly
/// 1 and a blocked one exactly 0.
fn pass_fraction(fx: f64, fy: f64, sources: &[SourcePoint], optics: &OpticalConditions) -> f64 {
    let rp = optics.pupil_radius();
    let sigma = optics.sigma_out;
    // Every source point is inside the radius sigma_out * rp, so an order this close to
    // the axis passes whole and one this far passes nothing. Most orders of a large
    // contact pitch are far and need no count.
    if pupil_contains(fx, fy, rp * (1.0 - sigma)) {
        return 1.0;
    }
    if !pupil_contains(fx, fy, rp * (1.0 + sigma)) {
        return 0.0;
    }
    let (mut through, mut total) = (0.0, 0.0);
    for s in sources {
        total += s.w;
        if pupil_contains(fx + s.fx, fy + s.fy, rp) {
            through += s.w;
        }
    }
    through / total
}

fn continuous(mask: &Mask, lambda_nm: f64) -> PupilContent {
    let line = spans_cell_height(mask);
    let axis = |count: usize| -> Vec<f64> {
        (0..count)
            .map(|i| (i as f64 - (count / 2) as f64) * SPECTRUM_STEP / lambda_nm)
            .collect()
    };
    let fx = axis(SPECTRUM_NX);
    let fy = (!line).then(|| axis(SPECTRUM_NY));
    let values: Vec<f64> = mask_transform(mask, &fx, fy.as_deref())
        .iter()
        .map(|c| c.norm())
        .collect();
    let max = values.iter().copied().fold(0.0, f64::max);
    let scale = if max > 0.0 { 1.0 / max } else { 0.0 };
    PupilContent::Continuous {
        nx: SPECTRUM_NX,
        ny: fy.map_or(1, |f| f.len()),
        step: SPECTRUM_STEP,
        background: mask.background().norm() > 0.0,
        magnitude: values.iter().map(|v| (v * scale) as f32).collect(),
    }
}
