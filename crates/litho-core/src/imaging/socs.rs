//! SOCS kernel path: the aerial image of OPC Studio's `aerial()`. see docs/CONVENTIONS.md C-09
//!
//! `aerial = sum_i scale_i * | ifft2( fft2(dose * mask) .* K_i ) |^2` on a canvas that is
//! the mask padded with a zero guard band. The kernels live in index space, so the result
//! depends on the padded size and the mask pixels, not on a pixel size in nm. The app's
//! screen uses the Abbe path only (D-14); this path is the golden check of the
//! conventions and the engine of the later OPC iterations.

use super::fft2::{fft2_forward, fft2_inverse};
use super::kernel_bank::{KernelBank, SocsError};
use rustfft::num_complex::Complex32;

/// Largest padded canvas side accepted by [`socs_aerial`] (holds the 2176 px canvas of
/// the ICCAD-13 use in Phase 4).
pub const MAX_SOCS_PAD_N: usize = 2304;

/// Side of the padded canvas, `side + 2 * guard`, limited to [`MAX_SOCS_PAD_N`].
fn padded_side(side: usize, guard: usize) -> Result<usize, SocsError> {
    let too_large = |n: usize| SocsError::GridTooLarge {
        n,
        max_n: MAX_SOCS_PAD_N,
    };
    let padded = guard
        .checked_mul(2)
        .and_then(|g| g.checked_add(side))
        .ok_or_else(|| too_large(usize::MAX))?;
    if padded > MAX_SOCS_PAD_N {
        return Err(too_large(padded));
    }
    Ok(padded)
}

/// SOCS aerial image of `mask` (`h` rows of `w` values, row-major, `[iy][ix]`, C-03).
///
/// The mask is multiplied by `dose` (before the FFT, so the intensity scales with
/// `dose^2`), centred on a zero canvas of `(h + 2 guard) x (w + 2 guard)` and transformed
/// with the forward FFT of C-02 (DC is the mean, at `[0][0]`). For each of the first
/// `n_kernels` kernels the spectrum is multiplied by the kernel placed at the four
/// low-frequency corners: kernel index `(r, c)` has the signed frequency
/// `(r - h_k / 2, c - w_k / 2)`, which lands on spectrum index `rem_euclid(size)` of that
/// frequency; frequencies outside the kernel are zero. After the unscaled inverse FFT the
/// intensities `scale_i * |field|^2` are summed and the central `h x w` is returned.
///
/// The result is not normalized: a clear field gives the sum of `scale_i * |K_i(DC)|^2`
/// (about 0.9515 for the ICCAD-13 focus bank), not 1.
pub fn socs_aerial(
    mask: &[f32],
    h: usize,
    w: usize,
    bank: &KernelBank,
    n_kernels: usize,
    dose: f32,
    guard: usize,
) -> Result<Vec<f32>, SocsError> {
    if n_kernels > bank.n() {
        return Err(SocsError::TooManyKernels {
            requested: n_kernels,
            available: bank.n(),
        });
    }
    let mismatch = || SocsError::MaskSizeMismatch {
        len: mask.len(),
        h,
        w,
    };
    if h == 0 || w == 0 || h.checked_mul(w).ok_or_else(mismatch)? != mask.len() {
        return Err(mismatch());
    }
    let (ph, pw) = (padded_side(h, guard)?, padded_side(w, guard)?);
    let (kh, kw) = (bank.h(), bank.w());
    if ph < kh || pw < kw {
        return Err(SocsError::PaddedGridTooSmall {
            padded_h: ph,
            padded_w: pw,
            kernel_h: kh,
            kernel_w: kw,
        });
    }

    let mut spectrum = vec![Complex32::new(0.0, 0.0); ph * pw];
    for iy in 0..h {
        for ix in 0..w {
            spectrum[(guard + iy) * pw + guard + ix] =
                Complex32::new(dose * mask[iy * w + ix], 0.0);
        }
    }
    fft2_forward(&mut spectrum, pw, ph);

    // Spectrum index of every kernel row and column (the corner wrap).
    let rows: Vec<usize> = (0..kh)
        .map(|r| (r as i64 - (kh / 2) as i64).rem_euclid(ph as i64) as usize)
        .collect();
    let cols: Vec<usize> = (0..kw)
        .map(|c| (c as i64 - (kw / 2) as i64).rem_euclid(pw as i64) as usize)
        .collect();

    let mut acc = vec![0.0f32; ph * pw];
    let mut field = vec![Complex32::new(0.0, 0.0); ph * pw];
    for i in 0..n_kernels {
        field.fill(Complex32::new(0.0, 0.0));
        let kernel = bank.kernel(i);
        for (r, &iy) in rows.iter().enumerate() {
            for (c, &ix) in cols.iter().enumerate() {
                field[iy * pw + ix] = spectrum[iy * pw + ix] * kernel[r * kw + c];
            }
        }
        fft2_inverse(&mut field, pw, ph);
        let scale = bank.scales()[i];
        for (a, f) in acc.iter_mut().zip(&field) {
            *a += scale * f.norm_sqr();
        }
    }

    let mut out = Vec::with_capacity(h * w);
    for iy in 0..h {
        let start = (guard + iy) * pw + guard;
        out.extend_from_slice(&acc[start..start + w]);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::super::kernel_bank::test_support::*;
    use super::*;

    fn bank(h: u32, w: u32, scales: &[f32], kernels: &[Vec<(f32, f32)>]) -> KernelBank {
        KernelBank::from_bytes(&bank_bytes(h, w, scales, kernels)).expect("valid test bank")
    }

    #[test]
    fn a_delta_kernel_returns_the_squared_canvas_mean_c09() {
        // Only DC passes: the field is the mean of the padded canvas, here 64 / 256.
        let b = bank(3, 3, &[1.0], &[delta(3, 3)]);
        let out = socs_aerial(&vec![1.0; 64], 8, 8, &b, 1, 1.0, 4).expect("computes");
        assert_eq!(out.len(), 64);
        for v in out {
            assert!((v - 0.0625).abs() < 1e-6, "{v}");
        }
    }

    #[test]
    fn an_all_pass_kernel_returns_the_squared_mask_c09() {
        // 16 x 16 canvas, no guard; one cosine period across the whole canvas.
        let n = 16usize;
        let mask: Vec<f32> = (0..n * n)
            .map(|i| {
                let (ix, iy) = ((i % n) as f32, (i / n) as f32);
                0.5 + 0.25 * (std::f32::consts::TAU * ix / n as f32).cos()
                    + 0.125 * (std::f32::consts::TAU * iy / n as f32).sin()
            })
            .collect();
        let ones = vec![(1.0f32, 0.0f32); 25];
        let b = bank(5, 5, &[1.0], &[ones]);
        let out = socs_aerial(&mask, n, n, &b, 1, 1.0, 0).expect("computes");
        for (o, m) in out.iter().zip(&mask) {
            assert!((o - m * m).abs() < 1e-5, "{o} vs {}", m * m);
        }
    }

    #[test]
    fn dose_scales_the_intensity_by_its_square_and_scale_linearly_c09() {
        let base = bank(3, 3, &[1.0], &[delta(3, 3)]);
        let triple = bank(3, 3, &[3.0], &[delta(3, 3)]);
        let mask: Vec<f32> = (0..64).map(|i| (i % 7) as f32 / 7.0).collect();
        let a = socs_aerial(&mask, 8, 8, &base, 1, 1.0, 4).unwrap();
        let d = socs_aerial(&mask, 8, 8, &base, 1, 2.0, 4).unwrap();
        let s = socs_aerial(&mask, 8, 8, &triple, 1, 1.0, 4).unwrap();
        for i in 0..a.len() {
            assert!((d[i] - 4.0 * a[i]).abs() < 1e-5, "dose at {i}");
            assert!((s[i] - 3.0 * a[i]).abs() < 1e-5, "scale at {i}");
        }
    }

    #[test]
    fn the_kernels_add_incoherently_c09() {
        let b = bank(3, 3, &[1.0, 2.0], &[delta(3, 3), delta(3, 3)]);
        let one = bank(3, 3, &[1.0], &[delta(3, 3)]);
        let mask = vec![1.0; 64];
        let two = socs_aerial(&mask, 8, 8, &b, 2, 1.0, 4).unwrap();
        let first = socs_aerial(&mask, 8, 8, &b, 1, 1.0, 4).unwrap();
        let ref1 = socs_aerial(&mask, 8, 8, &one, 1, 1.0, 4).unwrap();
        assert!((two[0] - 3.0 * ref1[0]).abs() < 1e-6);
        assert!((first[0] - ref1[0]).abs() < 1e-6);
    }

    #[test]
    fn a_kernel_off_dc_moves_the_field_by_that_frequency_c09() {
        // The mask is 0.5 + 0.5 cos(2 pi y / n): DC 0.5 and +-1 along y with 0.25 each.
        // A kernel that passes only +1 (or only -1) along y leaves a unit-modulus
        // exponential of amplitude 0.25, so the intensity is flat at 0.0625.
        let n = 16usize;
        let mask: Vec<f32> = (0..n * n)
            .map(|i| 0.5 + 0.5 * (std::f32::consts::TAU * (i / n) as f32 / n as f32).cos())
            .collect();
        let mut k = vec![(0.0f32, 0.0f32); 9];
        k[2 * 3 + 1] = (1.0, 0.0); // row 2 = frequency +1 along y, column 1 = 0 along x
        let b = bank(3, 3, &[1.0], &[k]);
        let out = socs_aerial(&mask, n, n, &b, 1, 1.0, 0).unwrap();
        for v in out {
            assert!((v - 0.0625).abs() < 1e-6, "{v}");
        }
        // The -1 frequency along y has the same magnitude: kernel row 0, column 1.
        let mut k = vec![(0.0f32, 0.0f32); 9];
        k[1] = (1.0, 0.0);
        let b = bank(3, 3, &[1.0], &[k]);
        let out = socs_aerial(&mask, n, n, &b, 1, 1.0, 0).unwrap();
        assert!((out[0] - 0.0625).abs() < 1e-6);
        // A frequency along x sees nothing: the mask is constant along x.
        let mut k = vec![(0.0f32, 0.0f32); 9];
        k[3 + 2] = (1.0, 0.0);
        let b = bank(3, 3, &[1.0], &[k]);
        let out = socs_aerial(&mask, n, n, &b, 1, 1.0, 0).unwrap();
        assert!(out.iter().all(|v| v.abs() < 1e-8));
    }

    #[test]
    fn bad_arguments_are_structured_errors_c09() {
        let b = bank(3, 3, &[1.0], &[delta(3, 3)]);
        let mask = vec![1.0; 64];
        assert_eq!(
            socs_aerial(&mask, 8, 8, &b, 2, 1.0, 4),
            Err(SocsError::TooManyKernels {
                requested: 2,
                available: 1
            })
        );
        // A 2 x 2 canvas without guard is smaller than the 3 x 3 kernel.
        assert!(matches!(
            socs_aerial(&[1.0; 4], 2, 2, &b, 1, 1.0, 0),
            Err(SocsError::PaddedGridTooSmall { .. })
        ));
        assert!(matches!(
            socs_aerial(&mask[..63], 8, 8, &b, 1, 1.0, 4),
            Err(SocsError::MaskSizeMismatch { .. })
        ));
        assert!(matches!(
            socs_aerial(&[], 0, 0, &b, 1, 1.0, 4),
            Err(SocsError::MaskSizeMismatch { .. })
        ));
        assert!(matches!(
            socs_aerial(&mask, 8, 8, &b, 1, 1.0, MAX_SOCS_PAD_N),
            Err(SocsError::GridTooLarge { .. })
        ));
        // A product that overflows usize must be an error, not a wrap.
        assert!(matches!(
            socs_aerial(&mask, usize::MAX, 2, &b, 1, 1.0, 0),
            Err(SocsError::MaskSizeMismatch { .. })
        ));
        assert!(matches!(
            socs_aerial(&mask, 8, 8, &b, 1, 1.0, usize::MAX),
            Err(SocsError::GridTooLarge { .. })
        ));
    }

    #[test]
    fn the_padded_side_is_limited_to_max_socs_pad_n_c09() {
        let edge = (MAX_SOCS_PAD_N - 8) / 2;
        assert_eq!(padded_side(8, edge), Ok(MAX_SOCS_PAD_N));
        assert_eq!(
            padded_side(8, edge + 1),
            Err(SocsError::GridTooLarge {
                n: MAX_SOCS_PAD_N + 2,
                max_n: MAX_SOCS_PAD_N
            })
        );
        assert!(matches!(
            padded_side(usize::MAX, 1),
            Err(SocsError::GridTooLarge { .. })
        ));
        assert!(matches!(
            padded_side(8, usize::MAX / 2 + 1),
            Err(SocsError::GridTooLarge { .. })
        ));
    }
}
