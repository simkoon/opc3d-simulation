#!/usr/bin/env node
// README의 검증 표를 테스트가 남긴 요약 파일에서 만든다(D-18).
//
// 사용:
//   node scripts/update-readme-validation.mjs            README의 마커 사이를 다시 쓴다.
//   node scripts/update-readme-validation.mjs --check    파일을 쓰지 않고, README 표의 항목 id와 허용오차가
//                                                        요약 파일과 같은지만 본다.
//
// 입력: target/validation/summary.json (cargo test가 쓴다), target/validation/wasm_timing.json (Vitest가 쓴다).
// 실측값과 시간은 기계마다 끝자리가 다르므로 --check는 비교하지 않는다. Node 내장 모듈만 쓴다.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const summaryPath = resolve(root, "target/validation/summary.json");
const timingPath = resolve(root, "target/validation/wasm_timing.json");
const readmePath = resolve(root, "README.md");

const START = "<!-- validation:start -->";
const END = "<!-- validation:end -->";
const HEAD_PASS = "#### 통과 기준";
const HEAD_REPORT = "#### 보고 전용";
const PRESET_ORDER = [
  "dense_ls",
  "iso_line",
  "line_end",
  "contact_array",
  "l_shape",
];

const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== "--check");
if (unknown.length > 0) {
  console.error(`알 수 없는 인자: ${unknown.join(" ")}`);
  console.error(
    "사용: node scripts/update-readme-validation.mjs [--check]",
  );
  process.exit(2);
}
const checkOnly = args.includes("--check");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readJson(path, hint) {
  if (!existsSync(path)) {
    fail(`${path.slice(root.length + 1)}이 없다. 먼저 ${hint}`);
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return fail(`${path.slice(root.length + 1)}을 읽을 수 없다: ${e.message}`);
  }
}

// ---- 숫자 모양 ----

/** 허용오차: 필요한 만큼의 자리로, 작은 수는 지수 표기(1e-6)로. */
function fmtTolerance(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "-";
  if (v === 0) return "0";
  const abs = Math.abs(v);
  if (abs >= 0.1 && abs < 10000) return String(v);
  return v.toExponential().replace("e+", "e");
}

/** 실측값: 유효숫자 2자리. */
function fmtValue(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "-";
  if (v === 0) return "0";
  const rounded = Number(v.toPrecision(2));
  const abs = Math.abs(rounded);
  if (abs >= 0.01 && abs < 1000) return String(rounded);
  return rounded.toExponential().replace("e+", "e");
}

function comparisonSign(entry) {
  return entry.comparison === ">=" ? "≥" : "≤";
}

function fmtToleranceCell(entry) {
  return `${comparisonSign(entry)} ${fmtTolerance(entry.tolerance)}`;
}

function cell(text) {
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\|/g, "\\|");
}

// ---- 요약 파일 ----

const CARGO_HINT =
  "cargo test --workspace --release --locked (또는 cargo test -p litho-core --release)를 돌린다.";
const summary = readJson(summaryPath, CARGO_HINT);
if (!Array.isArray(summary.tests) || summary.tests.length === 0) {
  fail(`target/validation/summary.json에 항목이 없다. 먼저 ${CARGO_HINT}`);
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const entries = [...summary.tests].sort(byId);
const passFail = entries.filter((e) => e.kind === "pass_fail");
const reports = entries.filter((e) => e.kind === "report");
if (passFail.length + reports.length !== entries.length) {
  fail("kind가 pass_fail도 report도 아닌 항목이 요약 파일에 있다.");
}
const failing = passFail.filter((e) => e.status !== "pass");
if (failing.length > 0) {
  fail(
    `통과하지 못한 항목이 있어 README를 쓰지 않는다: ${failing.map((e) => e.id).join(", ")}`,
  );
}
const ids = entries.map((e) => e.id);
if (new Set(ids).size !== ids.length) {
  fail("요약 파일에 같은 id가 두 번 나온다.");
}

// ---- README ----

if (!existsSync(readmePath)) fail("README.md가 없다.");
const readme = readFileSync(readmePath, "utf8");
const startAt = readme.indexOf(START);
const endAt = readme.indexOf(END);
if (startAt < 0 || endAt < 0 || endAt < startAt) {
  fail(`README.md에 ${START}와 ${END} 마커가 순서대로 있어야 한다.`);
}

/** 마커 사이의 표에서 "id → 허용오차 칸"을 읽는다. 통과 기준 표와 보고 전용 표를 나눠 읽는다. */
function parseTables(body) {
  const tables = { pass: new Map(), report: new Set() };
  let section = null;
  for (const line of body.split("\n")) {
    if (line.startsWith(HEAD_PASS)) section = "pass";
    else if (line.startsWith(HEAD_REPORT)) section = "report";
    else if (line.startsWith("#")) section = null;
    if (!section || !line.startsWith("| `")) continue;
    const cells = line
      .slice(1, line.lastIndexOf("|"))
      .split(/(?<!\\)\|/)
      .map((c) => c.trim());
    const id = cells[0].replace(/^`|`$/g, "");
    if (section === "pass") tables.pass.set(id, cells[3]);
    else tables.report.add(id);
  }
  return tables;
}

if (checkOnly) {
  const found = parseTables(readme.slice(startAt + START.length, endAt));
  const problems = [];
  const expectPass = new Map(passFail.map((e) => [e.id, fmtToleranceCell(e)]));
  for (const [id, tol] of expectPass) {
    if (!found.pass.has(id)) problems.push(`통과 기준 표에 없다: ${id}`);
    else if (found.pass.get(id) !== tol) {
      problems.push(
        `허용오차가 다르다: ${id} (README ${found.pass.get(id)}, 요약 ${tol})`,
      );
    }
  }
  for (const id of found.pass.keys()) {
    if (!expectPass.has(id)) problems.push(`요약에 없는 항목이 README에 있다: ${id}`);
  }
  const expectReport = new Set(reports.map((e) => e.id));
  for (const id of expectReport) {
    if (!found.report.has(id)) problems.push(`보고 전용 표에 없다: ${id}`);
  }
  for (const id of found.report) {
    if (!expectReport.has(id))
      problems.push(`요약에 없는 보고 항목이 README에 있다: ${id}`);
  }
  if (problems.length > 0) {
    console.error("README의 검증 표가 테스트 요약과 어긋난다.");
    for (const p of problems) console.error(`  - ${p}`);
    console.error(
      "cargo test를 돌린 뒤 node scripts/update-readme-validation.mjs 로 표를 다시 만든다.",
    );
    process.exit(1);
  }
  console.log(
    `README의 검증 표가 요약과 맞는다(통과 기준 ${passFail.length}개, 보고 전용 ${reports.length}개).`,
  );
  process.exit(0);
}

// ---- 쓰기 ----

const timing = readJson(
  timingPath,
  "cd web && npm run build:wasm && npx vitest run src/compute/wasm.presets.test.ts 를 돌린다.",
);
const timingRows = [];
for (const name of PRESET_ORDER) {
  const p = timing.presets?.[name];
  if (!p || !Number.isFinite(p.median_ms)) {
    fail(
      `wasm_timing.json에 ${name}의 시간이 없다. cd web && npx vitest run src/compute/wasm.presets.test.ts 를 돌린다.`,
    );
  }
  timingRows.push(
    `| \`${name}\` | ${p.source_points} | ${p.median_ms.toFixed(0)} |`,
  );
}

const passRows = passFail.map(
  (e) =>
    `| \`${e.id}\` | ${cell(e.requirement)} | ${cell(e.metric)} | ${cell(fmtToleranceCell(e))} | ${fmtValue(e.value)} | ${cell(e.basis)} |`,
);
const reportRows = reports.map(
  (e) =>
    `| \`${e.id}\` | ${cell(e.metric)} | ${fmtValue(e.value)} | ${cell(e.basis)} |`,
);

const generated = [
  "",
  "표는 `scripts/update-readme-validation.mjs`가 `target/validation/summary.json`에서 만든다. 손으로 고치지 않는다. 실측값은 유효숫자 2자리이고 기계마다 끝자리가 다를 수 있어서, CI는 항목 id와 허용오차만 요약과 비교한다.",
  "",
  `${HEAD_PASS} (${passFail.length}개)`,
  "",
  "| 항목 | 요구사항 | 측정량 | 허용오차 | 실측값 | 근거 |",
  "|---|---|---|---|---|---|",
  ...passRows,
  "",
  `${HEAD_REPORT} (${reports.length}개)`,
  "",
  "| 항목 | 측정량 | 실측값 | 근거 |",
  "|---|---|---|---|",
  ...reportRows,
  "",
  "#### 프리셋별 WASM 계산 시간",
  "",
  "기본 치수에서 워밍업 1회 뒤 5회의 중앙값이다. 개발 기계에서 잰 값이고 통과 기준이 아니다(공유 러너에서 흔들린다).",
  "",
  "| 프리셋 | 광원점 수 | 중앙값(ms) |",
  "|---|---|---|",
  ...timingRows,
  "",
].join("\n");

const next = `${readme.slice(0, startAt + START.length)}\n${generated}${readme.slice(endAt)}`;
if (next === readme) {
  console.log("README의 검증 표가 이미 최신이다.");
} else {
  writeFileSync(readmePath, next);
  console.log(
    `README의 검증 표를 다시 썼다(통과 기준 ${passFail.length}개, 보고 전용 ${reports.length}개).`,
  );
}
