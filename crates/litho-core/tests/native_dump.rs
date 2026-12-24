//! Writes the native aerial image of the default dense L/S scenario to
//! `target/validation/`, where the Vitest parity test compares the WASM build
//! against it pixel by pixel.

use litho_core::{PresetId, Scenario, simulate};
use std::fs;
use std::path::PathBuf;

fn validation_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("target")
        .join("validation")
}

#[test]
fn dump_default_dense_ls() {
    let scenario = Scenario {
        preset: PresetId::DenseLs,
        pitch_nm: None,
        cd_nm: None,
        gap_nm: None,
    };
    let out = simulate(&scenario).expect("the default dense L/S is valid");

    let dir = validation_dir();
    fs::create_dir_all(&dir).unwrap();

    let mut bytes = Vec::with_capacity(out.aerial.len() * 4);
    for v in &out.aerial {
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    fs::write(dir.join("native_dense_ls.f32"), bytes).unwrap();

    let doc = serde_json::json!({
        "shape": out.meta.display_grid,
        "stats": out.stats,
        "meta": out.meta,
    });
    fs::write(
        dir.join("native_dense_ls.json"),
        serde_json::to_string_pretty(&doc).unwrap(),
    )
    .unwrap();

    assert_eq!(out.meta.grid, [54, 54]);
    assert_eq!(out.aerial.len(), 216 * 216);
}

/// Every preset at its default dimensions, in display order, with the name used in file names.
const PRESETS: [(PresetId, &str); 5] = [
    (PresetId::DenseLs, "dense_ls"),
    (PresetId::IsoLine, "iso_line"),
    (PresetId::LineEnd, "line_end"),
    (PresetId::ContactArray, "contact_array"),
    (PresetId::LShape, "l_shape"),
];

/// Statistics, grid, source point count and array sum of the five presets at their
/// defaults, for `web/src/compute/wasm.presets.test.ts` to compare the WASM build
/// against. The aerial image of each preset is written too (`native_<id>.f32`), so
/// the test can report the largest pixel difference.
#[test]
fn dump_default_presets() {
    let dir = validation_dir();
    fs::create_dir_all(&dir).unwrap();

    let mut doc = serde_json::Map::new();
    for (preset, name) in PRESETS {
        let scenario = Scenario {
            preset,
            pitch_nm: None,
            cd_nm: None,
            gap_nm: None,
        };
        let out = simulate(&scenario).expect("a default preset is valid");
        let sum: f64 = out.aerial.iter().map(|&v| f64::from(v)).sum();

        let mut bytes = Vec::with_capacity(out.aerial.len() * 4);
        for v in &out.aerial {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        fs::write(dir.join(format!("native_{name}.f32")), bytes).unwrap();

        doc.insert(
            name.to_string(),
            serde_json::json!({
                "stats": out.stats,
                "grid": out.meta.grid,
                "display_grid": out.meta.display_grid,
                "source_points": out.meta.source_points,
                "aerial_len": out.aerial.len(),
                "aerial_sum": sum,
            }),
        );
    }
    fs::write(
        dir.join("native_presets.json"),
        serde_json::to_string_pretty(&serde_json::Value::Object(doc)).unwrap(),
    )
    .unwrap();
}
