//! Area-coverage rasterizer and its equivalence with the analytic spectrum (PHYS-03).
//! see docs/CONVENTIONS.md C-11
//!
//! The app's Abbe path takes the analytic spectrum of the rectangles. That spectrum is
//! the limit of the area-coverage raster as the pixel goes to zero, so two things have
//! to hold for PHYS-03 to be more than a claim:
//!
//! * the rasterizer itself is right (sub-pixel edges, area, binary at integer edges,
//!   periodic wrap), and
//! * the raster path (raster -> `spectrum_from_raster` -> Abbe) gives the same
//!   coefficients and the same aerial image as the analytic path, and it also sees a
//!   1 nm change of CD.
//!
//! Assumption A8 (docs/CONVENTIONS.md): this equivalence, not a raster on the screen
//! path, is the evidence offered for PHYS-03. The summary entries say so.

mod support;

use litho_core::optics::{SOURCE_ANGLES_ISOLATED, SOURCE_RINGS_ISOLATED};
use litho_core::{
    Complex64, GridSpec, Mask, OpticalConditions, PresetId, Rect, Scenario, SimOutput, abbe_aerial,
    annular_points, mask_of, mask_spectrum, rasterize, sample_bandlimited, simulate,
    spectrum_from_raster,
};
use support::summary::{self, Entry};
use support::tolerances::{CD_SENSITIVITY_MIN, RASTER_PATH_AERIAL_ABS, SPECTRUM_VS_RASTER_REL};

const O: OpticalConditions = OpticalConditions::ICCAD13;

/// The rasterizer does exact area arithmetic in f64 and casts to f32 at the end, so
/// the coverage steps below are exact up to the f32 cast of a value of order one.
const COVERAGE_ABS: f64 = 1e-6;
/// Area sums are exact up to the f32 cast of each pixel.
const AREA_REL: f64 = 1e-6;

const BASIS_A8: &str = "앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다. \
이 항목은 래스터 경로와의 동치를 잰다(가정 A8)";

fn scenario(preset: PresetId, pitch: Option<f64>, cd: Option<f64>) -> Scenario {
    Scenario {
        preset,
        pitch_nm: pitch,
        cd_nm: cd,
        gap_nm: None,
    }
}

fn chrome(x0: f64, y0: f64, x1: f64, y1: f64) -> Rect {
    Rect::new(x0, y0, x1, y1, Complex64::new(0.0, 0.0))
}

fn bright(rects: Vec<Rect>, cell: f64) -> Mask {
    Mask::new(Complex64::new(1.0, 0.0), rects, (cell, cell)).unwrap()
}

mod raster {
    use super::*;

    /// 4 nm pixels on the isolated 4096 nm tile.
    const TILE: f64 = 4096.0;
    const N: usize = 1024;

    fn at(mask: &Mask) -> Vec<f32> {
        rasterize(mask, TILE, TILE, N, N)
    }

    #[test]
    fn moving_an_edge_by_one_nanometre_changes_the_boundary_pixel_by_a_quarter_c11() {
        // Chrome x -30..e, y -100..100 on a bright field; rows -100..100 are 50 pixel rows.
        let rows = 50usize;
        let mut worst = 0.0f64;
        for e in 49..=56 {
            let a = at(&bright(vec![chrome(-30.0, -100.0, e as f64, 100.0)], TILE));
            let b = at(&bright(
                vec![chrome(-30.0, -100.0, e as f64 + 1.0, 100.0)],
                TILE,
            ));
            let mut changed = 0usize;
            for (va, vb) in a.iter().zip(&b) {
                let d = (*va as f64 - *vb as f64).abs();
                if d != 0.0 {
                    changed += 1;
                    worst = worst.max((d - 0.25).abs());
                }
            }
            // One pixel column changes, in each of the 50 rows, and by exactly 0.25.
            assert_eq!(changed, rows, "edge {e} -> {}", e + 1);
        }
        summary::record(Entry::at_most(
            "raster.subpixel_edge_step",
            "PHYS-03",
            "max |change of boundary-pixel coverage - 0.25| for a 1 nm edge move on 4 nm pixels",
            worst,
            COVERAGE_ABS,
            "면적 커버리지 래스터: 4 nm 픽셀에서 에지를 1 nm 옮길 때 경계 픽셀이 정확히 0.25 바뀐다",
        ));
        assert!(worst <= COVERAGE_ABS, "worst {worst}");
    }

    #[test]
    fn a_horizontal_edge_moves_the_same_way_c11() {
        let a = at(&bright(vec![chrome(-100.0, -30.0, 100.0, 50.0)], TILE));
        let b = at(&bright(vec![chrome(-100.0, -30.0, 100.0, 51.0)], TILE));
        let changed: Vec<f64> = a
            .iter()
            .zip(&b)
            .map(|(x, y)| (*x as f64 - *y as f64).abs())
            .filter(|d| *d != 0.0)
            .collect();
        assert_eq!(changed.len(), 50);
        for d in changed {
            assert!((d - 0.25).abs() <= COVERAGE_ABS, "{d}");
        }
    }

    #[test]
    fn the_chrome_area_is_the_sum_of_one_minus_value_c11() {
        let px2 = (TILE / N as f64).powi(2);
        // Non-integer edges and two rectangles (an L), on a coarser grid as well.
        let masks = [
            bright(vec![chrome(-30.5, -2048.0, 30.5, 2048.0)], TILE),
            bright(
                vec![
                    chrome(-61.3, 0.0, 0.0, 500.0),
                    chrome(-61.3, -61.3, 250.0, 0.0),
                ],
                TILE,
            ),
        ];
        for mask in &masks {
            let area: f64 = mask.rects().iter().map(|r| r.width() * r.height()).sum();
            for n in [256usize, 512, 1024] {
                let r = rasterize(mask, TILE, TILE, n, n);
                let px2 = if n == N {
                    px2
                } else {
                    (TILE / n as f64).powi(2)
                };
                let sum: f64 = r.iter().map(|v| (1.0 - *v as f64) * px2).sum();
                assert!(
                    (sum - area).abs() <= AREA_REL * area,
                    "n {n}: {sum} vs {area}"
                );
            }
        }
    }

    #[test]
    fn dark_field_area_is_the_sum_of_values_c11() {
        let hole = Rect::new(-30.5, -30.5, 30.5, 30.5, Complex64::new(1.0, 0.0));
        let mask = Mask::new(Complex64::new(0.0, 0.0), vec![hole], (120.0, 120.0)).unwrap();
        // One cell, 2 nm pixels: the cell is its own tile.
        let r = rasterize(&mask, 120.0, 120.0, 60, 60);
        let sum: f64 = r.iter().map(|v| *v as f64 * 4.0).sum();
        assert!((sum - 61.0 * 61.0).abs() <= AREA_REL * 61.0 * 61.0, "{sum}");
    }

    #[test]
    fn edges_on_pixel_boundaries_give_only_zero_and_one_c11() {
        let mask = bright(
            vec![
                chrome(-32.0, -100.0, 40.0, 100.0),
                chrome(60.0, -8.0, 64.0, 8.0),
            ],
            TILE,
        );
        let r = at(&mask);
        assert!(r.iter().all(|v| *v == 0.0 || *v == 1.0));
        assert!(r.contains(&0.0) && r.contains(&1.0));
    }

    #[test]
    fn values_stay_between_zero_and_one_c11() {
        let mask = bright(vec![chrome(-30.7, -2048.0, 30.3, 2048.0)], TILE);
        let r = at(&mask);
        assert!(r.iter().all(|v| (0.0..=1.0).contains(v)));
    }

    #[test]
    fn the_layout_is_row_major_with_row_zero_at_minus_y_c11() {
        // Chrome only at y in 100..200 (+y): it must land in the upper rows of the array.
        let mask = bright(vec![chrome(-100.0, 100.0, 100.0, 200.0)], TILE);
        let r = at(&mask);
        let first_dark_row = (0..N).find(|iy| r[iy * N + N / 2] < 0.5).unwrap();
        // Row i covers -2048 + 4 i .. -2048 + 4 (i + 1): y = 100 is row 537.
        assert_eq!(first_dark_row, (100 + 2048) / 4);
        // x grows with the column index.
        let mask = bright(vec![chrome(100.0, -100.0, 200.0, 100.0)], TILE);
        let r = at(&mask);
        let first_dark_col = (0..N).find(|ix| r[(N / 2) * N + ix] < 0.5).unwrap();
        assert_eq!(first_dark_col, (100 + 2048) / 4);
    }

    #[test]
    fn a_dense_tile_holds_sixteen_lines_that_join_across_the_tile_edge_c11() {
        let mask = mask_of(&scenario(PresetId::DenseLs, None, None)).unwrap();
        assert_eq!(mask.cell_nm(), (120.0, 120.0));
        let n = 480usize; // 1920 nm / 4 nm
        let r = rasterize(&mask, 1920.0, 1920.0, n, n);
        // The line is the full cell height, so every row is the same.
        for iy in 1..n {
            assert_eq!(&r[iy * n..(iy + 1) * n], &r[..n], "row {iy}");
        }
        let row = &r[..n];
        // Count cyclic runs of pixels that hold any chrome.
        let dark: Vec<bool> = row.iter().map(|v| *v < 1.0).collect();
        let runs = (0..n)
            .filter(|&i| dark[i] && !dark[(i + n - 1) % n])
            .count();
        assert_eq!(runs, 16);
        // A line is centred on the tile edge: both end pixels hold chrome, and a
        // half-line (30 nm) leaves 7.5 pixels at each end.
        assert!(dark[0] && dark[n - 1]);
        assert_eq!(row[0], 0.0);
        assert_eq!(row[n - 1], 0.0);
        // The line centred on the tile centre is whole: 15 pixels of chrome, two
        // half-covered pixels at 30 nm = 7.5 px each side of the centre.
        let centre = n / 2;
        assert_eq!(row[centre], 0.0);
        assert_eq!(row[centre - 1], 0.0);
    }

    #[test]
    fn the_dense_tile_has_the_chrome_area_fraction_of_the_cell_c11() {
        let mask = mask_of(&scenario(PresetId::DenseLs, Some(100.0), Some(37.0))).unwrap();
        // Pitch 100: 20 cells make a 2000 nm tile.
        let n = 500usize;
        let r = rasterize(&mask, 2000.0, 2000.0, n, n);
        let mean: f64 = r.iter().map(|v| *v as f64).sum::<f64>() / (n * n) as f64;
        assert!((mean - (1.0 - 0.37)).abs() <= AREA_REL, "{mean}");
    }

    #[test]
    fn simulate_returns_the_mask_on_the_display_grid_c11() {
        let SimOutput { mask, meta, .. } =
            simulate(&scenario(PresetId::IsoLine, None, None)).unwrap();
        let [nx, ny] = meta.display_grid;
        assert_eq!(mask.len(), nx * ny);
        assert!(mask.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!(mask.contains(&0.0) && mask.contains(&1.0));
    }

    #[test]
    fn the_contact_mask_has_a_bright_hole_centre_and_dark_between_holes_c11() {
        let out = simulate(&scenario(PresetId::ContactArray, None, None)).unwrap();
        let [nx, ny] = out.meta.display_grid;
        assert_eq!(out.mask.len(), nx * ny);
        // Display pixel centres: 1920 / 216 = 8.89 nm. The hole centre is the tile
        // centre; the tile is 16 x 16 cells, so the next hole is 120 nm away and the
        // cell corner (60, 60) nm from it is chrome.
        let px = out.meta.display_pixel_nm;
        let idx = |x: f64, y: f64| {
            let ix = ((x + out.meta.tile_nm[0] / 2.0) / px).floor() as usize;
            let iy = ((y + out.meta.tile_nm[1] / 2.0) / px).floor() as usize;
            iy * nx + ix
        };
        assert_eq!(out.mask[idx(0.0, 0.0)], 1.0);
        assert_eq!(out.mask[idx(60.0, 60.0)], 0.0);
        assert_eq!(out.mask[idx(120.0, 0.0)], 1.0);
        assert_eq!(out.mask[idx(60.0, 0.0)], 0.0);
        assert!(out.mask.iter().all(|v| (0.0..=1.0).contains(v)));
        // Hole area fraction of the dark cell is (60/120)^2.
        let mean: f64 = out.mask.iter().map(|v| *v as f64).sum::<f64>() / out.mask.len() as f64;
        assert!((mean - 0.25).abs() <= 1e-3, "{mean}");
    }

    #[test]
    fn simulate_mask_is_the_rasterized_scenario_mask_c11() {
        for p in [PresetId::DenseLs, PresetId::LineEnd, PresetId::LShape] {
            let s = scenario(p, None, None);
            let out = simulate(&s).unwrap();
            let m = mask_of(&s).unwrap();
            let [nx, ny] = out.meta.display_grid;
            let again = rasterize(&m, out.meta.tile_nm[0], out.meta.tile_nm[1], nx, ny);
            assert_eq!(out.mask, again, "{p:?}");
        }
    }
}

mod spectrum_vs_raster {
    use super::*;

    /// 2 nm raster pixels, as in the research plan.
    const RASTER_PX_NM: f64 = 2.0;

    fn raster_size(l: f64) -> usize {
        (l / RASTER_PX_NM).round() as usize
    }

    /// Largest coefficient difference over the whole spectrum, relative to |a_0|.
    fn spectrum_gap(mask: &Mask, grid: &GridSpec) -> (f64, f64) {
        let (rnx, rny) = (raster_size(grid.lx_nm()), raster_size(grid.ly_nm()));
        let raster = rasterize(mask, grid.lx_nm(), grid.ly_nm(), rnx, rny);
        let from_raster = spectrum_from_raster(&raster, rnx, rny, grid, &O);
        let analytic = mask_spectrum(mask, grid, &O);
        assert_eq!(
            (from_raster.nx(), from_raster.ny()),
            (analytic.nx(), analytic.ny())
        );
        let a0 = analytic.at(0, 0).norm() as f64;
        let mut worst = 0.0f64;
        for (a, b) in from_raster.coeffs().iter().zip(analytic.coeffs()) {
            worst = worst.max(((a - b).norm()) as f64);
        }
        (worst / a0, a0)
    }

    fn check(id: &str, what: &str, mask: &Mask, grid: &GridSpec) {
        let (rel, a0) = spectrum_gap(mask, grid);
        summary::record(Entry::at_most(
            &format!("spectrum_vs_raster.{id}"),
            "PHYS-03",
            &format!("max |a_raster - a_analytic| / |a_0| over the band, {what}, 2 nm raster"),
            rel,
            SPECTRUM_VS_RASTER_REL,
            BASIS_A8,
        ));
        assert!(
            rel <= SPECTRUM_VS_RASTER_REL,
            "{id}: {rel:.3e} (|a_0| = {a0:.4})"
        );
    }

    fn isolated_grid() -> GridSpec {
        GridSpec::isolated(&O).unwrap()
    }

    #[test]
    fn isolated_line_cd_61_has_the_same_coefficients_in_both_paths_c11() {
        // Edges at +-30.5 nm: not on any raster boundary.
        let mask = mask_of(&scenario(PresetId::IsoLine, None, Some(61.0))).unwrap();
        check(
            "iso_line_cd61",
            "isolated line CD 61",
            &mask,
            &isolated_grid(),
        );
    }

    #[test]
    fn the_l_shape_has_the_same_coefficients_in_both_paths_c11() {
        let mask = mask_of(&scenario(PresetId::LShape, None, Some(61.0))).unwrap();
        check("l_shape_cd61", "L shape CD 61", &mask, &isolated_grid());
    }

    #[test]
    fn the_line_end_has_the_same_coefficients_in_both_paths_c11() {
        let mask = mask_of(&Scenario {
            preset: PresetId::LineEnd,
            pitch_nm: None,
            cd_nm: Some(61.0),
            gap_nm: Some(101.0),
        })
        .unwrap();
        check(
            "line_end_cd61",
            "line end CD 61 gap 101",
            &mask,
            &isolated_grid(),
        );
    }

    #[test]
    fn periodic_presets_have_the_same_coefficients_in_both_paths_c11() {
        for (id, what, preset) in [
            (
                "dense_ls_cd61",
                "dense L/S pitch 120 CD 61",
                PresetId::DenseLs,
            ),
            (
                "contact_array_cd61",
                "contact array pitch 120 CD 61",
                PresetId::ContactArray,
            ),
        ] {
            let s = scenario(preset, Some(120.0), Some(61.0));
            let mask = mask_of(&s).unwrap();
            let grid = GridSpec::periodic(120.0, &O).unwrap();
            check(id, what, &mask, &grid);
        }
    }

    fn isolated_sources() -> Vec<litho_core::SourcePoint> {
        annular_points(
            O.sigma_in,
            O.sigma_out,
            SOURCE_RINGS_ISOLATED,
            SOURCE_ANGLES_ISOLATED,
            O.pupil_radius(),
        )
    }

    /// Aerial image of an isolated line through the raster path, and the analytic one.
    fn both_aerials(cd: f64) -> (Vec<f32>, Vec<f32>, GridSpec) {
        let grid = isolated_grid();
        let mask = mask_of(&scenario(PresetId::IsoLine, None, Some(cd))).unwrap();
        let sources = isolated_sources();
        let rn = raster_size(grid.lx_nm());
        let raster = rasterize(&mask, grid.lx_nm(), grid.ly_nm(), rn, rn);
        let via_raster = abbe_aerial(
            &spectrum_from_raster(&raster, rn, rn, &grid, &O),
            &grid,
            &sources,
            &O,
        );
        let analytic = abbe_aerial(&mask_spectrum(&mask, &grid, &O), &grid, &sources, &O);
        (via_raster, analytic, grid)
    }

    fn centre(image: &[f32], grid: &GridSpec) -> f64 {
        sample_bandlimited(
            image,
            grid.nx(),
            grid.ny(),
            grid.lx_nm(),
            grid.ly_nm(),
            0.0,
            0.0,
        ) as f64
    }

    #[test]
    fn the_raster_path_gives_the_same_aerial_image_c11() {
        let (via_raster, analytic, _) = both_aerials(61.0);
        let worst = via_raster
            .iter()
            .zip(&analytic)
            .map(|(a, b)| (*a as f64 - *b as f64).abs())
            .fold(0.0, f64::max);
        summary::record(Entry::at_most(
            "spectrum_vs_raster.aerial_iso_line",
            "PHYS-03",
            "max |I_raster_path - I_analytic_path| over the compute grid, isolated line CD 61, clear field = 1",
            worst,
            RASTER_PATH_AERIAL_ABS,
            BASIS_A8,
        ));
        assert!(worst <= RASTER_PATH_AERIAL_ABS, "worst {worst:.3e}");
    }

    #[test]
    fn a_one_nanometre_cd_change_reaches_the_raster_path_aerial_image_c11() {
        let (a, _, grid) = both_aerials(60.0);
        let (b, _, _) = both_aerials(61.0);
        let change = (centre(&a, &grid) - centre(&b, &grid)).abs();
        summary::record(Entry::at_least(
            "spectrum_vs_raster.raster_path_cd_sensitivity",
            "PHYS-03",
            "|centre intensity change| of a 1 nm CD change (60 to 61) through the raster path",
            change,
            CD_SENSITIVITY_MIN,
            "래스터 경로(면적 커버리지 -> 스펙트럼 -> Abbe)에서도 1 nm CD 변화가 영상에 반영된다. \
앱 화면의 Abbe 경로는 해석 스펙트럼을 입력으로 쓴다(가정 A8)",
        ));
        assert!(change >= CD_SENSITIVITY_MIN, "change {change:.3e}");
    }
}
