//! Phase 1의 Abbe 풀이. 비교 기준이므로 고치지 않는다.
//!
//! `tests/optics_identity.rs`가 지금 엔진의 풀이를 이 풀이와 같은 기계에서 함께 돌려
//! 비트까지 비교한다. 엔진의 풀이를 빠르게 바꿔도 여기는 그대로 둔다. 광원점마다 전체
//! 버퍼를 채우고 2D 역변환을 한 번 하며, 세기를 f64로 더하고 f32로 한 번 바꾼다.
//! FFT는 공개 함수 [`fft2_inverse`]를 부른다.

use litho_core::{
    Complex32, GridSpec, OpticalConditions, SourcePoint, Spectrum, fft2_inverse, pupil_contains,
    sample_phase,
};

/// 계산 격자의 aerial 세기. `[iy][ix]` 행 우선, clear field = 1.0.
///
/// # Panics
///
/// 스펙트럼의 크기가 격자와 다르면 패닉한다.
pub fn legacy_abbe_aerial(
    spectrum: &Spectrum,
    grid: &GridSpec,
    sources: &[SourcePoint],
    optics: &OpticalConditions,
) -> Vec<f32> {
    let (nx, ny) = (grid.nx(), grid.ny());
    assert!(
        spectrum.nx() == nx && spectrum.ny() == ny,
        "spectrum size does not match the grid"
    );
    let rp = optics.pupil_radius();
    let (lx, ly) = (grid.lx_nm(), grid.ly_nm());

    // Non-zero coefficients with the pixel-centre phase (C-04) folded in. They do not
    // depend on the source point, so only the pupil test runs inside the source loop.
    let mut entries: Vec<(usize, f64, f64, Complex32)> = Vec::new();
    let (hx, hy) = (((nx - 1) / 2) as i64, ((ny - 1) / 2) as i64);
    for my in -hy..=hy {
        for mx in -hx..=hx {
            let a = spectrum.at(mx, my);
            if a.re == 0.0 && a.im == 0.0 {
                continue;
            }
            let idx = my.rem_euclid(ny as i64) as usize * nx + mx.rem_euclid(nx as i64) as usize;
            entries.push((
                idx,
                mx as f64 / lx,
                my as f64 / ly,
                a * sample_phase(mx, my, nx, ny),
            ));
        }
    }

    let mut buf = vec![Complex32::new(0.0, 0.0); nx * ny];
    let mut acc = vec![0.0f64; nx * ny];
    let mut clear = 0.0f64;
    for s in sources {
        if pupil_contains(s.fx, s.fy, rp) {
            clear += s.w;
        }
        buf.fill(Complex32::new(0.0, 0.0));
        let mut any = false;
        for &(idx, fx, fy, a) in &entries {
            if pupil_contains(fx + s.fx, fy + s.fy, rp) {
                buf[idx] = a;
                any = true;
            }
        }
        if !any {
            continue;
        }
        fft2_inverse(&mut buf, nx, ny);
        for (o, e) in acc.iter_mut().zip(&buf) {
            *o += s.w * f64::from(e.norm_sqr());
        }
    }
    let norm = if clear > 0.0 { clear } else { 1.0 };
    acc.iter().map(|&v| (v / norm) as f32).collect()
}
