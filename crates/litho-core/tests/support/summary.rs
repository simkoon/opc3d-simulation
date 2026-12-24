//! Validation summary recorder. see docs/CONVENTIONS.md C-12
//!
//! Every test binary appends its measured values to
//! `target/validation/parts/<binary>.json`; after each `record` all parts are
//! merged into `target/validation/summary.json`:
//!
//! ```text
//! { schema_version: 1, generated_at, git_sha,
//!   tests: [{ id, requirement, kind, metric, value, tolerance, basis, status }] }
//! ```
//!
//! `kind` is `pass_fail` or `report`; `status` is `pass`, `fail` or `report`.
//! A part file is started fresh the first time a process records into it, so a
//! test that was removed does not leave a stale entry behind; recording the
//! same `id` again in one run replaces the earlier entry.

use serde_json::{Value, json};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

/// How a measured value is judged against its tolerance.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cmp {
    /// Pass when `value <= tolerance`.
    AtMost,
    /// Pass when `value >= tolerance`.
    AtLeast,
    /// Reported only; there is no pass criterion.
    Report,
}

/// One measured value.
#[derive(Clone, Debug)]
pub struct Entry {
    pub id: String,
    pub requirement: String,
    pub metric: String,
    pub value: f64,
    pub tolerance: f64,
    pub basis: String,
    pub cmp: Cmp,
}

impl Entry {
    fn new(
        id: &str,
        requirement: &str,
        metric: &str,
        value: f64,
        tolerance: f64,
        basis: &str,
        cmp: Cmp,
    ) -> Entry {
        Entry {
            id: id.to_string(),
            requirement: requirement.to_string(),
            metric: metric.to_string(),
            value,
            tolerance,
            basis: basis.to_string(),
            cmp,
        }
    }

    /// A pass/fail entry that passes when `value <= tolerance`.
    pub fn at_most(
        id: &str,
        requirement: &str,
        metric: &str,
        value: f64,
        tolerance: f64,
        basis: &str,
    ) -> Entry {
        Entry::new(
            id,
            requirement,
            metric,
            value,
            tolerance,
            basis,
            Cmp::AtMost,
        )
    }

    /// A pass/fail entry that passes when `value >= tolerance` (a floor).
    pub fn at_least(
        id: &str,
        requirement: &str,
        metric: &str,
        value: f64,
        tolerance: f64,
        basis: &str,
    ) -> Entry {
        Entry::new(
            id,
            requirement,
            metric,
            value,
            tolerance,
            basis,
            Cmp::AtLeast,
        )
    }

    /// A value that is reported without a pass criterion.
    pub fn report(id: &str, requirement: &str, metric: &str, value: f64, basis: &str) -> Entry {
        Entry::new(id, requirement, metric, value, f64::NAN, basis, Cmp::Report)
    }

    /// Whether the value meets its tolerance (always true for reports).
    pub fn passes(&self) -> bool {
        match self.cmp {
            Cmp::AtMost => self.value <= self.tolerance,
            Cmp::AtLeast => self.value >= self.tolerance,
            Cmp::Report => true,
        }
    }

    fn to_json(&self) -> Value {
        let (kind, status, comparison) = match self.cmp {
            Cmp::AtMost => ("pass_fail", self.status(), "<="),
            Cmp::AtLeast => ("pass_fail", self.status(), ">="),
            Cmp::Report => ("report", "report", "none"),
        };
        json!({
            "id": self.id,
            "requirement": self.requirement,
            "kind": kind,
            "metric": self.metric,
            "value": self.value,
            "tolerance": if self.tolerance.is_nan() { Value::Null } else { json!(self.tolerance) },
            "comparison": comparison,
            "basis": self.basis,
            "status": status,
        })
    }

    fn status(&self) -> &'static str {
        if self.passes() { "pass" } else { "fail" }
    }
}

/// `<workspace>/target/validation`.
pub fn default_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("target")
        .join("validation")
}

/// Record into the shared `target/validation/summary.json`.
pub fn record(entry: Entry) {
    record_in(&default_dir(), entry);
}

static LOCK: Mutex<()> = Mutex::new(());
static STARTED: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

/// Name of the running test binary without cargo's hash suffix.
fn binary_name() -> String {
    let exe = std::env::current_exe().ok();
    let stem = exe
        .as_deref()
        .and_then(|p| p.file_stem())
        .and_then(|s| s.to_str())
        .unwrap_or("tests");
    match stem.rsplit_once('-') {
        Some((name, hash)) if hash.chars().all(|c| c.is_ascii_hexdigit()) => name.to_string(),
        _ => stem.to_string(),
    }
}

fn git_sha() -> String {
    Command::new("git")
        .args(["rev-parse", "HEAD"])
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

/// UTC time as ISO-8601 `YYYY-MM-DDTHH:MM:SSZ` (civil-from-days, no date crate).
fn utc_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

fn write_atomically(path: &Path, text: &str) {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, text).expect("write validation file");
    fs::rename(&tmp, path).expect("move validation file into place");
}

/// Record `entry` under `dir` (parts file of this binary plus the merged summary).
pub fn record_in(dir: &Path, entry: Entry) {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let parts_dir = dir.join("parts");
    fs::create_dir_all(&parts_dir).expect("create validation directory");
    let part = parts_dir.join(format!("{}.json", binary_name()));

    let first_in_process = STARTED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(part.clone());
    let mut list: Vec<Value> = if first_in_process {
        Vec::new()
    } else {
        fs::read_to_string(&part)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    };
    list.retain(|v| v["id"] != json!(entry.id));
    list.push(entry.to_json());
    write_atomically(&part, &serde_json::to_string_pretty(&list).unwrap());

    // Merge every part, in file-name order, into one summary.
    let mut files: Vec<PathBuf> = fs::read_dir(&parts_dir)
        .expect("read parts directory")
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .collect();
    files.sort();
    let mut tests: Vec<Value> = Vec::new();
    for f in files {
        if let Some(Value::Array(items)) = fs::read_to_string(&f)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
        {
            tests.extend(items);
        }
    }
    let summary = json!({
        "schema_version": 1,
        "generated_at": utc_now(),
        "git_sha": git_sha(),
        "tests": tests,
    });
    write_atomically(
        &dir.join("summary.json"),
        &serde_json::to_string_pretty(&summary).unwrap(),
    );
}
