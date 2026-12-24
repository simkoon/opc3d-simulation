//! SOCS kernel bank parser (`LKB1`). see docs/CONVENTIONS.md C-09
//!
//! A bank is a set of `n` frequency-domain kernels of `h x w` complex values and `n`
//! weights. The bytes are provided by the caller; the library does not embed a bank.
//! The header decides how much memory is needed, so it is range checked before any
//! allocation: the same parser reads bytes fetched in the browser in a later phase.
//!
//! Layout, all little-endian: magic `LKB1`, `u32` n, h, w, `f32` scales `[n]`, then
//! `f32` (re, im) data `[n][h][w]` row-major with DC at `(h / 2, w / 2)`.

use rustfft::num_complex::Complex32;

/// Largest kernel count a bank header may declare.
pub const BANK_MAX_N: u32 = 64;
/// Largest kernel height or width a bank header may declare.
pub const BANK_MAX_DIM: u32 = 64;

const MAGIC: &[u8; 4] = b"LKB1";
const HEADER_LEN: usize = 16;

/// Why a kernel bank or a SOCS computation was rejected.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum SocsError {
    /// The first four bytes are not `LKB1`.
    #[error("kernel bank magic is not LKB1")]
    BadMagic,
    /// The header declares a size outside the accepted range.
    #[error("kernel bank header out of range: n = {n}, h = {h}, w = {w}")]
    HeaderOutOfRange {
        /// Declared kernel count.
        n: u32,
        /// Declared kernel height.
        h: u32,
        /// Declared kernel width.
        w: u32,
    },
    /// The byte length does not match the header.
    #[error("kernel bank has {actual} bytes, expected {expected}")]
    Truncated {
        /// Length the header implies.
        expected: usize,
        /// Length that was given.
        actual: usize,
    },
    /// A scale or kernel value is NaN or infinite.
    #[error("kernel bank contains a value that is not finite")]
    NotFinite,
    /// More kernels were asked for than the bank holds.
    #[error("{requested} kernels requested but the bank holds {available}")]
    TooManyKernels {
        /// Kernels asked for.
        requested: usize,
        /// Kernels in the bank.
        available: usize,
    },
    /// The padded canvas is smaller than a kernel, so the kernel would alias.
    #[error(
        "padded canvas {padded_h} x {padded_w} is smaller than the {kernel_h} x {kernel_w} kernel"
    )]
    PaddedGridTooSmall {
        /// Padded canvas height.
        padded_h: usize,
        /// Padded canvas width.
        padded_w: usize,
        /// Kernel height.
        kernel_h: usize,
        /// Kernel width.
        kernel_w: usize,
    },
    /// The mask length is not `h * w` (or a side is zero).
    #[error("mask has {len} values, expected {h} x {w}")]
    MaskSizeMismatch {
        /// Values given.
        len: usize,
        /// Mask height.
        h: usize,
        /// Mask width.
        w: usize,
    },
    /// The padded canvas exceeds [`crate::imaging::MAX_SOCS_PAD_N`] on a side.
    #[error("padded canvas side {n} exceeds the maximum {max_n}")]
    GridTooLarge {
        /// Padded side that was asked for.
        n: usize,
        /// Largest accepted side.
        max_n: usize,
    },
}

/// A parsed SOCS kernel bank.
#[derive(Clone, Debug, PartialEq)]
pub struct KernelBank {
    n: usize,
    h: usize,
    w: usize,
    scales: Vec<f32>,
    data: Vec<Complex32>,
}

impl KernelBank {
    /// Parse an `LKB1` byte string.
    ///
    /// The header is checked (magic, ranges, exact length) before anything is allocated,
    /// so a hostile header cannot make this function reserve memory.
    pub fn from_bytes(bytes: &[u8]) -> Result<KernelBank, SocsError> {
        let truncated = |expected: usize| SocsError::Truncated {
            expected,
            actual: bytes.len(),
        };
        if bytes.len() < HEADER_LEN {
            return Err(truncated(HEADER_LEN));
        }
        if &bytes[..4] != MAGIC {
            return Err(SocsError::BadMagic);
        }
        let word = |at: usize| {
            u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
        };
        let (n, h, w) = (word(4), word(8), word(12));
        if !(1..=BANK_MAX_N).contains(&n)
            || !(1..=BANK_MAX_DIM).contains(&h)
            || !(1..=BANK_MAX_DIM).contains(&w)
        {
            return Err(SocsError::HeaderOutOfRange { n, h, w });
        }
        let (n, h, w) = (n as usize, h as usize, w as usize);
        // Every factor is at most 64, so these cannot overflow; the checks keep it true
        // if the limits are ever raised.
        let values = n
            .checked_mul(h)
            .and_then(|v| v.checked_mul(w))
            .ok_or_else(|| truncated(usize::MAX))?;
        let expected = values
            .checked_mul(8)
            .and_then(|v| v.checked_add(n.checked_mul(4)?))
            .and_then(|v| v.checked_add(HEADER_LEN))
            .ok_or_else(|| truncated(usize::MAX))?;
        if bytes.len() != expected {
            return Err(truncated(expected));
        }
        let f32_at = |at: usize| {
            f32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]])
        };
        let scales: Vec<f32> = (0..n).map(|i| f32_at(HEADER_LEN + 4 * i)).collect();
        let base = HEADER_LEN + 4 * n;
        let data: Vec<Complex32> = (0..values)
            .map(|i| Complex32::new(f32_at(base + 8 * i), f32_at(base + 8 * i + 4)))
            .collect();
        if !scales.iter().all(|v| v.is_finite())
            || !data.iter().all(|c| c.re.is_finite() && c.im.is_finite())
        {
            return Err(SocsError::NotFinite);
        }
        Ok(KernelBank {
            n,
            h,
            w,
            scales,
            data,
        })
    }

    /// Number of kernels.
    pub fn n(&self) -> usize {
        self.n
    }

    /// Kernel height (rows).
    pub fn h(&self) -> usize {
        self.h
    }

    /// Kernel width (columns).
    pub fn w(&self) -> usize {
        self.w
    }

    /// Weights, one per kernel; each multiplies the intensity of its kernel.
    pub fn scales(&self) -> &[f32] {
        &self.scales
    }

    /// Kernel `i` as `h * w` values, row-major, DC at `(h / 2, w / 2)`.
    ///
    /// # Panics
    ///
    /// Panics if `i >= n()`.
    pub fn kernel(&self, i: usize) -> &[Complex32] {
        assert!(i < self.n, "kernel index out of range");
        &self.data[i * self.h * self.w..(i + 1) * self.h * self.w]
    }
}

#[cfg(test)]
pub(crate) mod test_support {
    use super::*;

    /// Bytes of a bank with `scales` and `kernels` (`[n][h][w]`, (re, im)).
    pub fn bank_bytes(h: u32, w: u32, scales: &[f32], kernels: &[Vec<(f32, f32)>]) -> Vec<u8> {
        let mut b = Vec::new();
        b.extend_from_slice(MAGIC);
        b.extend_from_slice(&(scales.len() as u32).to_le_bytes());
        b.extend_from_slice(&h.to_le_bytes());
        b.extend_from_slice(&w.to_le_bytes());
        for s in scales {
            b.extend_from_slice(&s.to_le_bytes());
        }
        for k in kernels {
            assert_eq!(k.len(), (h * w) as usize);
            for (re, im) in k {
                b.extend_from_slice(&re.to_le_bytes());
                b.extend_from_slice(&im.to_le_bytes());
            }
        }
        b
    }

    /// A kernel with a one at DC and zeros elsewhere.
    pub fn delta(h: usize, w: usize) -> Vec<(f32, f32)> {
        let mut k = vec![(0.0, 0.0); h * w];
        k[(h / 2) * w + w / 2] = (1.0, 0.0);
        k
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::*;
    use super::*;

    fn header(n: u32, h: u32, w: u32) -> Vec<u8> {
        let mut b = MAGIC.to_vec();
        for v in [n, h, w] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b
    }

    #[test]
    fn a_synthetic_bank_round_trips_c09() {
        let k0: Vec<(f32, f32)> = (0..9).map(|i| (i as f32, -(i as f32))).collect();
        let k1: Vec<(f32, f32)> = (0..9).map(|i| (0.5 * i as f32, 1.0)).collect();
        let bytes = bank_bytes(3, 3, &[2.5, 0.25], &[k0.clone(), k1.clone()]);
        let bank = KernelBank::from_bytes(&bytes).expect("valid bank");
        assert_eq!((bank.n(), bank.h(), bank.w()), (2, 3, 3));
        assert_eq!(bank.scales(), &[2.5, 0.25]);
        for (i, k) in [k0, k1].iter().enumerate() {
            let got: Vec<(f32, f32)> = bank.kernel(i).iter().map(|c| (c.re, c.im)).collect();
            assert_eq!(&got, k, "kernel {i}");
        }
    }

    #[test]
    fn a_wrong_magic_is_rejected() {
        let mut bytes = bank_bytes(3, 3, &[1.0], &[delta(3, 3)]);
        bytes[3] = b'2';
        assert_eq!(KernelBank::from_bytes(&bytes), Err(SocsError::BadMagic));
    }

    #[test]
    fn a_header_that_asks_for_gigabytes_fails_before_allocating_c09() {
        // n = 0xFFFFFFFF with nothing behind the header: must end at once.
        let bytes = header(u32::MAX, 35, 35);
        assert_eq!(bytes.len(), 16);
        assert!(matches!(
            KernelBank::from_bytes(&bytes),
            Err(SocsError::HeaderOutOfRange { n: u32::MAX, .. })
        ));
    }

    #[test]
    fn every_header_dimension_has_a_range_c09() {
        for (n, h, w) in [
            (65, 3, 3),
            (0, 3, 3),
            (1, 65, 3),
            (1, 3, 65),
            (1, 0, 3),
            (1, 3, 0),
            (1, u32::MAX, u32::MAX),
        ] {
            assert!(
                matches!(
                    KernelBank::from_bytes(&header(n, h, w)),
                    Err(SocsError::HeaderOutOfRange { .. })
                ),
                "({n}, {h}, {w})"
            );
        }
    }

    #[test]
    fn a_length_that_does_not_match_the_header_is_truncated() {
        let good = bank_bytes(3, 3, &[1.0, 1.0], &[delta(3, 3), delta(3, 3)]);
        let short = &good[..good.len() - 1];
        assert!(matches!(
            KernelBank::from_bytes(short),
            Err(SocsError::Truncated { .. })
        ));
        let mut long = good.clone();
        long.push(0);
        assert!(matches!(
            KernelBank::from_bytes(&long),
            Err(SocsError::Truncated { .. })
        ));
        // Shorter than the header itself.
        assert!(matches!(
            KernelBank::from_bytes(&good[..10]),
            Err(SocsError::Truncated { .. })
        ));
        assert!(matches!(
            KernelBank::from_bytes(&[]),
            Err(SocsError::Truncated { .. })
        ));
    }

    #[test]
    fn a_value_that_is_not_finite_is_rejected() {
        let mut k = delta(3, 3);
        k[0] = (f32::NAN, 0.0);
        let bytes = bank_bytes(3, 3, &[1.0], &[k]);
        assert_eq!(KernelBank::from_bytes(&bytes), Err(SocsError::NotFinite));
        let bytes = bank_bytes(3, 3, &[f32::INFINITY], &[delta(3, 3)]);
        assert_eq!(KernelBank::from_bytes(&bytes), Err(SocsError::NotFinite));
    }
}
