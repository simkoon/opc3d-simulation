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
