//! SOCS kernel path: the aerial image of OPC Studio's `aerial()`. see docs/CONVENTIONS.md C-09
//!
//! `aerial = sum_i scale_i * | ifft2( fft2(dose * mask) .* K_i ) |^2` on a canvas that is
//! the mask padded with a zero guard band. The kernels live in index space, so the result
//! depends on the padded size and the mask pixels, not on a pixel size in nm. The app's
//! screen uses the Abbe path only (D-14); this path is the golden check of the
//! conventions and the engine of the later OPC iterations.

use super::kernel_bank::{KernelBank, SocsError};

/// Largest padded canvas side accepted by [`socs_aerial`] (holds the 2176 px canvas of
/// the ICCAD-13 use in Phase 4).
pub const MAX_SOCS_PAD_N: usize = 2304;

/// Side of the padded canvas, `side + 2 * guard`, limited to [`MAX_SOCS_PAD_N`].
fn padded_side(_side: usize, _guard: usize) -> Result<usize, SocsError> {
    todo!("checked arithmetic")
}

/// SOCS aerial image of `mask` (`h` rows of `w` values, row-major).
pub fn socs_aerial(
    _mask: &[f32],
    _h: usize,
    _w: usize,
    _bank: &KernelBank,
    _n_kernels: usize,
    _dose: f32,
    _guard: usize,
) -> Result<Vec<f32>, SocsError> {
    todo!("pad, transform, multiply at the corners, inverse transform, accumulate, crop")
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
            socs_aerial(&vec![1.0; 4], 2, 2, &b, 1, 1.0, 0),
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
