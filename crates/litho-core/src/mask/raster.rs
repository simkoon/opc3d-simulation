//! Area-coverage rasterizer and the spectrum of a raster. see docs/CONVENTIONS.md C-11
//!
//! The rasterizer draws a [`Mask`] on a pixel grid: each pixel holds the area-weighted
//! mix of the background and the rectangle values it overlaps, so an edge that moves
//! by 1 nm changes the boundary pixel by `1 nm / pixel` instead of snapping to a pixel.
//! The mask panel, the SOCS kernel path and the equivalence tests use it. The app's
//! Abbe path takes the analytic spectrum, which is the limit of this raster as the
//! pixel goes to zero (assumption A8).
//!
//! [`spectrum_from_raster`] goes the other way: raster -> FFT -> divide out the box
//! filter of the pixels -> undo the sample-position phase. It exists to show that the
//! two routes agree and to feed a raster mask into the Abbe solver.

use super::Mask;
use super::spectrum::{Spectrum, band_limit};
use crate::grid::GridSpec;
use crate::imaging::{fft2_forward, sample_phase};
use crate::optics::OpticalConditions;
use rustfft::num_complex::{Complex32, Complex64};

/// Coverage of `[lo, hi]` over the `n` pixels of a tile of length `tile` centred on 0,
/// summed over the copies of the interval shifted by whole `cell` lengths.
///
/// The tile holds a whole number of cells, so the cell-periodic extension clipped to
/// the tile is exactly the tile with its edges wrapped. Copies of one rectangle never
/// overlap each other (the rectangle lies inside its cell), so the sum is a coverage.
fn axis_coverage(lo: f64, hi: f64, cell: f64, tile: f64, n: usize) -> Vec<f64> {
    let px = tile / n as f64;
    let origin = -tile / 2.0;
    let mut cov = vec![0.0f64; n];
    // Shifts k for which [lo + k cell, hi + k cell] can touch the tile.
    let k_min = ((-tile / 2.0 - hi) / cell).ceil() as i64;
    let k_max = ((tile / 2.0 - lo) / cell).floor() as i64;
    for k in k_min..=k_max {
        let (a, b) = (lo + k as f64 * cell, hi + k as f64 * cell);
        // One pixel of slack on each side; pixels without overlap add exactly zero.
        let first = (((a - origin) / px).floor() as i64 - 1).max(0);
        let last = (((b - origin) / px).ceil() as i64 + 1).min(n as i64 - 1);
        for i in first..=last {
            let p0 = origin + i as f64 * px;
            let p1 = origin + (i + 1) as f64 * px;
            let overlap = b.min(p1) - a.max(p0);
            if overlap > 0.0 {
                cov[i as usize] += overlap / px;
            }
        }
    }
    for c in &mut cov {
        // Rounding of the pixel bounds can push a full pixel to 1 + 1e-16.
        *c = c.min(1.0);
    }
    cov
}

/// Rasterize `mask` on a tile of `lx_nm` x `ly_nm` with `nx` x `ny` pixels.
///
/// Pixel `i` covers `-L/2 + i px` to `-L/2 + (i + 1) px` from the tile centre. The value
/// is `background + sum (value_r - background) * coverage_r`, real part, where the
/// coverage of a rectangle is the product of its overlap fractions along x and y
/// (exact, because the rectangles do not overlap). A mask cell smaller than the tile is
/// repeated over the tile and wraps at the tile edge. The output is row-major
/// `[iy][ix]` with row 0 at `-y` (C-03).
///
/// # Panics
///
/// Panics if a pixel count is zero, a tile length is not positive and finite, or the
/// tile is not a whole number of mask cells. These are invariants of the preset code.
pub fn rasterize(mask: &Mask, lx_nm: f64, ly_nm: f64, nx: usize, ny: usize) -> Vec<f32> {
    assert!(nx > 0 && ny > 0, "raster must be non-empty");
    assert!(
        lx_nm.is_finite() && ly_nm.is_finite() && lx_nm > 0.0 && ly_nm > 0.0,
        "tile must be positive and finite"
    );
    let (cx, cy) = mask.cell_nm();
    for (tile, cell) in [(lx_nm, cx), (ly_nm, cy)] {
        let repeats = tile / cell;
        assert!(
            repeats >= 1.0 - 1e-9 && (repeats - repeats.round()).abs() <= 1e-6,
            "tile must hold a whole number of mask cells"
        );
    }
    let bg = mask.background().re;
    let mut acc = vec![bg; nx * ny];
    for r in mask.rects() {
        let dv = (r.value - mask.background()).re;
        if dv == 0.0 {
            continue;
        }
        let cov_x = axis_coverage(r.x0, r.x1, cx, lx_nm, nx);
        let cov_y = axis_coverage(r.y0, r.y1, cy, ly_nm, ny);
        for (iy, row) in acc.chunks_exact_mut(nx).enumerate() {
            let cy = cov_y[iy];
            if cy == 0.0 {
                continue;
            }
            for (v, cx) in row.iter_mut().zip(&cov_x) {
                *v += dv * cy * cx;
            }
        }
    }
    acc.into_iter().map(|v| v as f32).collect()
}

/// `sin(pi z) / (pi z)`.
fn sinc(z: f64) -> f64 {
    if z == 0.0 {
        1.0
    } else {
        (std::f64::consts::PI * z).sin() / (std::f64::consts::PI * z)
    }
}

/// Fourier coefficients of the tile of `grid` from an area-coverage `raster`.
///
/// `raster` is `rnx` x `rny` over the same tile, row-major `[iy][ix]`. A pixel value is
/// the box average of the mask over the pixel, so the forward FFT holds
/// `a_m * sinc(mx/rnx) * sinc(my/rny)` times the sample-position phase (C-04); both are
/// divided out. Only the coefficients the pupil can see are kept, in the layout of
/// [`super::mask_spectrum`]. The error against the analytic spectrum is the aliasing
/// of the raster: it falls with the pixel size.
///
/// # Panics
///
/// Panics if `raster.len() != rnx * rny`, or the raster is too coarse to hold the band
/// of `grid` below its Nyquist frequency.
pub fn spectrum_from_raster(
    raster: &[f32],
    rnx: usize,
    rny: usize,
    grid: &GridSpec,
    optics: &OpticalConditions,
) -> Spectrum {
    assert_eq!(raster.len(), rnx * rny, "raster size mismatch");
    let (bx, by) = band_limit(grid, optics);
    assert!(
        bx < (rnx / 2) as i64 && by < (rny / 2) as i64,
        "raster is too coarse for the band of the grid"
    );
    let mut buf: Vec<Complex32> = raster.iter().map(|&v| Complex32::new(v, 0.0)).collect();
    fft2_forward(&mut buf, rnx, rny);

    let (nx, ny) = (grid.nx(), grid.ny());
    let mut coeffs = vec![Complex32::new(0.0, 0.0); nx * ny];
    for my in -by..=by {
        for mx in -bx..=bx {
            let src =
                buf[my.rem_euclid(rny as i64) as usize * rnx + mx.rem_euclid(rnx as i64) as usize];
            let box_filter = sinc(mx as f64 / rnx as f64) * sinc(my as f64 / rny as f64);
            // The raster sample positions are those of C-04 on the raster grid.
            let phase = sample_phase(mx, my, rnx, rny);
            let a = Complex64::new(src.re as f64, src.im as f64)
                / box_filter
                / Complex64::new(phase.re as f64, phase.im as f64);
            let ix = mx.rem_euclid(nx as i64) as usize;
            let iy = my.rem_euclid(ny as i64) as usize;
            coeffs[iy * nx + ix] = Complex32::new(a.re as f32, a.im as f32);
        }
    }
    Spectrum::from_coeffs(nx, ny, coeffs)
}
