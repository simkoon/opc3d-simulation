//! Writes native aerial images to `target/validation/`, where the Vitest tests
//! compare the WASM build against them pixel by pixel: the default dense L/S, the
//! five preset defaults and two scenarios with non-default optics.

use litho_core::{OpticsInput, PresetId, Scenario, SourceShape, simulate};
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
    let scenario = Scenario::of(PresetId::DenseLs);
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
        let scenario = Scenario::of(preset);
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

/// Two scenarios away from the default optics. The file holds each scenario itself,
/// so `web/src/compute/wasm.parity.test.ts` computes exactly what was computed here.
#[test]
fn dump_non_default_optics() {
    let dir = validation_dir();
    fs::create_dir_all(&dir).unwrap();

    let scenarios = [
        (
            "contact_dipole",
            Scenario {
                optics: OpticsInput {
                    shape: Some(SourceShape::DipoleX),
                    na: Some(1.10),
                    defocus: Some(120.0),
                    ..Default::default()
                },
                ..Scenario::of(PresetId::ContactArray)
            },
        ),
        (
            "l_shape_quasar",
            Scenario {
                optics: OpticsInput {
                    shape: Some(SourceShape::Quasar),
                    defocus: Some(-80.0),
                    ..Default::default()
                },
                ..Scenario::of(PresetId::LShape)
            },
        ),
    ];
    let mut doc = serde_json::Map::new();
    for (name, scenario) in scenarios {
        let out = simulate(&scenario).expect("the scenario is valid");
        let mut bytes = Vec::with_capacity(out.aerial.len() * 4);
        for v in &out.aerial {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        fs::write(dir.join(format!("native_optics_{name}.f32")), bytes).unwrap();
        doc.insert(
            name.to_string(),
            serde_json::json!({
                "scenario": scenario,
                "stats": out.stats,
                "aerial_len": out.aerial.len(),
            }),
        );
    }
    fs::write(
        dir.join("native_optics.json"),
        serde_json::to_string_pretty(&serde_json::Value::Object(doc)).unwrap(),
    )
    .unwrap();
}
