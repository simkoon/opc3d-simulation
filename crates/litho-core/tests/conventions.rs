//! The conventions document and the tests are tied together by machine:
//! every `### C-NN` heading of `docs/CONVENTIONS.md` must be cited by a test
//! source, and the C-12 table must carry the constants of
//! `tests/support/tolerances.rs` with the same values (PHYS-01, T-01-12).

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn document() -> String {
    let path = manifest().join("../../docs/CONVENTIONS.md");
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

/// Convention IDs of the `### C-NN` headings, in document order.
fn heading_ids(doc: &str) -> Vec<String> {
    doc.lines()
        .filter_map(|l| l.strip_prefix("### C-"))
        .filter_map(|rest| {
            let digits: String = rest.chars().take(2).collect();
            let next = rest.chars().nth(2);
            (digits.len() == 2
                && digits.chars().all(|c| c.is_ascii_digit())
                && next.is_none_or(|c| !c.is_ascii_digit()))
            .then(|| format!("C-{digits}"))
        })
        .collect()
}

fn rust_sources(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("read tests directory") {
        let path = entry.expect("directory entry").path();
        if path.is_dir() {
            rust_sources(&path, out);
        } else if path.extension().is_some_and(|e| e == "rs") {
            out.push(path);
        }
    }
}

#[test]
fn the_document_has_at_least_ten_unique_convention_headings() {
    let ids = heading_ids(&document());
    let unique: BTreeSet<&String> = ids.iter().collect();
    assert!(ids.len() >= 10, "only {} headings: {ids:?}", ids.len());
    assert_eq!(
        unique.len(),
        ids.len(),
        "duplicate convention IDs in {ids:?}"
    );
}

#[test]
fn every_convention_id_is_cited_by_a_test_source() {
    let ids = heading_ids(&document());
    let mut files = Vec::new();
    rust_sources(&manifest().join("tests"), &mut files);
    let sources: Vec<(PathBuf, String)> = files
        .into_iter()
        .filter(|p| p.file_name().is_some_and(|n| n != "conventions.rs"))
        .map(|p| {
            let text = fs::read_to_string(&p).expect("read test source");
            (p, text)
        })
        .collect();
    assert!(!sources.is_empty(), "no test sources found");
    let missing: Vec<&String> = ids
        .iter()
        .filter(|id| !sources.iter().any(|(_, text)| text.contains(id.as_str())))
        .collect();
    assert!(
        missing.is_empty(),
        "convention IDs that no test under tests/ cites: {missing:?}"
    );
}

#[test]
fn the_engine_only_cites_convention_ids_the_document_defines() {
    // Reports an ID that exists on only one side: code citing an undefined ID.
    let defined: BTreeSet<String> = heading_ids(&document()).into_iter().collect();
    let mut files = Vec::new();
    rust_sources(&manifest().join("src"), &mut files);
    let mut undefined = BTreeSet::new();
    for path in files {
        let text = fs::read_to_string(&path).expect("read engine source");
        for (at, _) in text.match_indices("C-") {
            let id: String = text[at..].chars().take(4).collect();
            if id.len() == 4
                && id[2..].chars().all(|c| c.is_ascii_digit())
                && !defined.contains(&id)
            {
                undefined.insert(format!("{id} in {}", path.display()));
            }
        }
    }
    assert!(
        undefined.is_empty(),
        "engine cites undefined IDs: {undefined:?}"
    );
}

#[test]
fn the_c12_table_lists_every_tolerance_constant_with_its_value() {
    let doc = document();
    let start = doc.find("### C-12").expect("C-12 heading");
    let rest = &doc[start + 1..];
    let end = rest.find("\n## ").map_or(doc.len(), |e| start + 1 + e);
    let section = &doc[start..end];

    let src = fs::read_to_string(manifest().join("tests/support/tolerances.rs"))
        .expect("read tolerances.rs");
    let mut found = 0;
    for line in src.lines() {
        let Some(rest) = line.strip_prefix("pub const ") else {
            continue;
        };
        let (name, tail) = rest.split_once(':').expect("const name");
        let value = tail
            .split_once('=')
            .expect("const value")
            .1
            .trim()
            .trim_end_matches(';')
            .trim();
        let row = section
            .lines()
            .find(|l| l.starts_with('|') && l.contains(&format!("`{name}`")))
            .unwrap_or_else(|| panic!("C-12 table has no row for {name}"));
        let cell = row.split('|').nth(2).unwrap_or("").trim();
        assert_eq!(cell, value, "C-12 row for {name} has a different value");
        found += 1;
    }
    assert!(found >= 11, "only {found} tolerance constants were checked");
}
