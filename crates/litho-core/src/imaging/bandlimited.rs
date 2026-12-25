//! 대역 제한 영상 객체. see docs/CONVENTIONS.md C-04, C-10
//!
//! 계산 격자의 표본으로 정방향 스펙트럼을 한 번만 만들고, 표시 격자 업샘플과
//! 임의의 점의 값을 그 스펙트럼에서 계산한다. 픽셀 중심 표본(C-04)을 따르고
//! 짝수 격자의 Nyquist 지수는 버린다(C-10).

use super::fft2::Fft2;
use rustfft::num_complex::Complex32;

/// 한 영상의 대역 제한 보간. 스펙트럼은 [`BandLimited::new`]에서 한 번 만든다.
pub struct BandLimited {
    nx: usize,
    ny: usize,
    /// 정방향 계수, FFT 순서의 row-major `[ky][kx]`(C-02).
    c: Vec<Complex32>,
}

impl BandLimited {
    /// 실수 영상 `nx` x `ny`의 스펙트럼을 만든다.
    ///
    /// # Panics
    ///
    /// `i.len() != nx * ny`면 panic한다.
    pub fn new(i: &[f32], nx: usize, ny: usize) -> Self {
        assert_eq!(i.len(), nx * ny, "image size mismatch");
        let mut c: Vec<Complex32> = i.iter().map(|&v| Complex32::new(v, 0.0)).collect();
        Fft2::new(nx, ny).forward(&mut c);
        Self { nx, ny, c }
    }

    /// 대역 안 부호 있는 지수의 최댓값 `(hx, hy)`. 짝수 격자의 Nyquist는 빠진다.
    fn half_band(&self) -> (i64, i64) {
        (((self.nx - 1) / 2) as i64, ((self.ny - 1) / 2) as i64)
    }

    /// 부호 있는 지수 `(kx, ky)`의 계수.
    fn coefficient(&self, kx: i64, ky: i64) -> Complex32 {
        let (nx, ny) = (self.nx, self.ny);
        self.c[ky.rem_euclid(ny as i64) as usize * nx + kx.rem_euclid(nx as i64) as usize]
    }

    /// 각 축을 정수 `factor`배로 업샘플한다. 출력 픽셀 `j`의 중심은
    /// `-L/2 + (j + 1/2) * px / factor`다(C-04).
    ///
    /// # Panics
    ///
    /// `factor == 0`이면 panic한다.
    pub fn upsample(&self, factor: usize) -> Vec<f32> {
        assert!(factor > 0, "factor must be positive");
        let (nx, ny) = (self.nx, self.ny);
        let (mx, my) = (nx * factor, ny * factor);
        let mut d = vec![Complex32::new(0.0, 0.0); mx * my];
        let (hx, hy) = self.half_band();
        for ky in -hy..=hy {
            for kx in -hx..=hx {
                let src = self.coefficient(kx, ky);
                // 표본 원점을 입력 픽셀 중심에서 출력 픽셀 중심으로 옮긴다.
                let ang = std::f64::consts::PI
                    * (kx as f64 * (1.0 / mx as f64 - 1.0 / nx as f64)
                        + ky as f64 * (1.0 / my as f64 - 1.0 / ny as f64));
                let ph = Complex32::new(ang.cos() as f32, ang.sin() as f32);
                d[ky.rem_euclid(my as i64) as usize * mx + kx.rem_euclid(mx as i64) as usize] =
                    src * ph;
            }
        }
        Fft2::new(mx, my).inverse(&mut d);
        d.iter().map(|z| z.re).collect()
    }

    /// 타일 중심에서 잰 `(x_nm, y_nm)`의 보간값. 타일 크기는 `lx_nm` x `ly_nm`이다.
    pub fn sample(&self, lx_nm: f64, ly_nm: f64, x_nm: f64, y_nm: f64) -> f32 {
        let (nx, ny) = (self.nx, self.ny);
        let (hx, hy) = self.half_band();
        let mut sum = 0.0f64;
        for ky in -hy..=hy {
            for kx in -hx..=hx {
                let v = self.coefficient(kx, ky);
                // 픽셀 중심 위상(C-04)을 되돌린 뒤 (x, y)에서 합성한다.
                let ang = std::f64::consts::TAU
                    * (kx as f64 * x_nm / lx_nm + ky as f64 * y_nm / ly_nm)
                    - std::f64::consts::PI
                        * (kx as f64 * (1.0 / nx as f64 - 1.0)
                            + ky as f64 * (1.0 / ny as f64 - 1.0));
                sum += v.re as f64 * ang.cos() - v.im as f64 * ang.sin();
            }
        }
        sum as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::imaging::{fourier_upsample, sample_bandlimited};
    use std::f64::consts::TAU;

    /// `upsample.rs` 단위 테스트의 해석해 픽스처와 같은 격자와 타일.
    const NX: usize = 54;
    const NY: usize = 30;
    const LX: f64 = 1890.0;
    const LY: f64 = 1050.0;

    fn truth(x: f64, y: f64) -> f64 {
        0.5 + 0.3 * (TAU * 3.0 * x / LX).cos() + 0.2 * (TAU * 2.0 * y / LY).cos()
    }

    /// `n` x `m` 격자의 픽셀 중심(C-04)에서 `f(x, y)`를 뜬다.
    fn sampled(nx: usize, ny: usize, lx: f64, ly: f64, f: impl Fn(f64, f64) -> f64) -> Vec<f32> {
        let mut v = vec![0.0f32; nx * ny];
        for iy in 0..ny {
            for ix in 0..nx {
                let x = -lx / 2.0 + (ix as f64 + 0.5) * lx / nx as f64;
                let y = -ly / 2.0 + (iy as f64 + 0.5) * ly / ny as f64;
                v[iy * nx + ix] = f(x, y) as f32;
            }
        }
        v
    }

    /// 값이 고르지 않은 작은 격자(결정적 의사 난수).
    fn uneven(n: usize) -> Vec<f32> {
        let mut s = 7u64;
        (0..n)
            .map(|_| {
                s = s
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                (s >> 33) as f32 / (1u64 << 31) as f32
            })
            .collect()
    }

    #[test]
    fn the_object_gives_the_bits_of_the_two_public_functions() {
        let cases = [
            (sampled(NX, NY, LX, LY, truth), NX, NY),
            (uneven(12 * 10), 12, 10),
        ];
        for (image, nx, ny) in &cases {
            let (nx, ny) = (*nx, *ny);
            let band = BandLimited::new(image, nx, ny);
            for factor in [1, 3, 4] {
                let a = band.upsample(factor);
                let b = fourier_upsample(image, nx, ny, factor);
                assert_eq!(a.len(), b.len());
                for (p, q) in a.iter().zip(&b) {
                    assert_eq!(p.to_bits(), q.to_bits(), "{nx}x{ny} x{factor}");
                }
            }
            for (x, y) in [(0.0, 0.0), (7.3, -11.1), (-640.2, 301.7)] {
                let a = band.sample(LX, LY, x, y);
                let b = sample_bandlimited(image, nx, ny, LX, LY, x, y);
                assert_eq!(a.to_bits(), b.to_bits(), "{nx}x{ny} ({x},{y})");
            }
        }
    }
}
