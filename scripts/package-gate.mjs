#!/usr/bin/env node
// 새 패키지의 자동 게이트(D-39). 하나라도 어긋나면 0이 아닌 코드로 끝나고, 그때는 설치하지 않는다.
//
// 사용:
//   node scripts/package-gate.mjs --self-test   네트워크 없이 검사 함수를 지어낸 메타데이터로 확인한다.
//   node scripts/package-gate.mjs --pre         설치 전. 레지스트리의 버전, 게시일, integrity,
//                                               설치 스크립트, 저장소 주소를 확인한다.
//   node scripts/package-gate.mjs --post        설치 뒤. package.json의 버전 글자와 잠금 파일의
//                                               integrity를 확인하고 HEAD 대비 새 항목을 찍는다.
//
// 레지스트리에는 패키지 이름과 버전만 넘긴다. Node 내장 모듈만 쓴다.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PINNED = [
  { name: "three", version: "0.187.0", repository: "mrdoob/three.js" },
  {
    name: "@types/three",
    version: "0.187.0",
    repository: "DefinitelyTyped/DefinitelyTyped",
  },
  {
    name: "@react-three/fiber",
    version: "9.8.2",
    repository: "pmndrs/react-three-fiber",
  },
  { name: "@react-three/drei", version: "10.7.9", repository: "pmndrs/drei" },
];

const MIN_AGE_DAYS = 14;
const DAY_MS = 86_400_000;
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall"];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packagePath = resolve(root, "web/package.json");
const lockPath = resolve(root, "web/package-lock.json");

// 저장소 주소가 github.com의 그 저장소인지 본다. 호스트는 github.com과 정확히 같아야 하고,
// 이름이 일부로만 겹치는 주소는 받지 않는다. 게시자가 스스로 적는 값이라 출처의 증명은 아니다.
function isRepository(repository, expected) {
  const url = typeof repository === "string" ? repository : repository?.url;
  if (typeof url !== "string") return false;
  const match = url.match(
    /^(?:git\+)?(?:(?:https?|git|ssh):\/\/(?:git@)?|git@)github\.com[/:]([^/]+\/[^/#]+?)(?:\.git)?\/?$/i,
  );
  return match !== null && match[1].toLowerCase() === expected.toLowerCase();
}

// `npm view <이름>@<버전> --json`의 결과를 검사한다. 어긋난 것의 목록을 돌려준다.
function checkMetadata(pin, meta, now) {
  const failures = [];
  if (meta?.version !== pin.version) {
    failures.push(`version: ${meta?.version} (고정 ${pin.version})`);
  }
  const published = Date.parse(meta?.time?.[pin.version] ?? "");
  if (Number.isNaN(published)) {
    failures.push("age: 게시 시각이 없다");
  } else if (now - published <= MIN_AGE_DAYS * DAY_MS) {
    const days = ((now - published) / DAY_MS).toFixed(1);
    failures.push(`age: 게시 ${days}일 전 (${MIN_AGE_DAYS}일을 넘어야 한다)`);
  }
  if (!meta?.dist?.integrity?.startsWith("sha512-")) {
    failures.push(`integrity: ${meta?.dist?.integrity ?? "없음"}`);
  }
  const scripts = INSTALL_SCRIPTS.filter((s) => meta?.scripts?.[s]);
  if (scripts.length > 0) {
    failures.push(`install-script: ${scripts.join(", ")}`);
  }
  if (!isRepository(meta?.repository, pin.repository)) {
    failures.push(
      `repository: ${JSON.stringify(meta?.repository ?? null)} (고정 ${pin.repository})`,
    );
  }
  return failures;
}

function view(pin) {
  const out = execFileSync(
    "npm",
    ["view", `${pin.name}@${pin.version}`, "--json"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  return JSON.parse(out);
}

function pre() {
  const now = Date.now();
  let failed = false;
  for (const pin of PINNED) {
    const meta = view(pin);
    const failures = checkMetadata(pin, meta, now);
    const spec = `${pin.name}@${pin.version}`;
    if (failures.length > 0) {
      failed = true;
      console.log(`FAIL ${spec}: ${failures.join("; ")}`);
      continue;
    }
    const published = meta.time[pin.version];
    const days = Math.floor((now - Date.parse(published)) / DAY_MS);
    console.log(
      `PASS ${spec}: 게시 ${published} (${days}일 전), 설치 스크립트 없음, ` +
        `저장소 ${pin.repository}, ${meta.dist.integrity}`,
    );
  }
  return !failed;
}

function lockName(key) {
  return key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
}

function post() {
  const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  const lock = JSON.parse(readFileSync(lockPath, "utf8"));
  let failed = false;
  const fail = (message) => {
    failed = true;
    console.log(`FAIL ${message}`);
  };

  for (const pin of PINNED) {
    const spec = `${pin.name}@${pin.version}`;
    const declared =
      manifest.dependencies?.[pin.name] ??
      manifest.devDependencies?.[pin.name];
    if (declared !== pin.version) {
      fail(`${spec}: package.json의 글자가 "${declared}"이다`);
      continue;
    }
    const entry = lock.packages?.[`node_modules/${pin.name}`];
    const registry = view(pin).dist?.integrity;
    if (entry?.version !== pin.version) {
      fail(`${spec}: 잠금 파일의 버전이 ${entry?.version}이다`);
    } else if (!registry || entry.integrity !== registry) {
      fail(
        `${spec}: 잠금 파일 integrity ${entry.integrity} != 레지스트리 ${registry}`,
      );
    } else {
      console.log(`PASS ${spec}: ${entry.integrity} (레지스트리와 같음)`);
    }
  }

  const before = JSON.parse(
    execFileSync("git", ["show", "HEAD:web/package-lock.json"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const added = Object.entries(lock.packages)
    .filter(
      ([key, entry]) =>
        key !== "" && before.packages?.[key]?.version !== entry.version,
    )
    .sort(([a], [b]) => a.localeCompare(b));
  console.log(`HEAD 대비 새 잠금 항목 ${added.length}개`);
  for (const [key, entry] of added) {
    console.log(`  ${lockName(key)}@${entry.version}`);
    if (entry.hasInstallScript) {
      fail(`${lockName(key)}@${entry.version}: 설치 스크립트가 있다`);
    }
    if (!entry.integrity) {
      fail(`${lockName(key)}@${entry.version}: integrity가 없다`);
    }
  }
  return !failed;
}

function selfTest() {
  const now = Date.parse("2030-01-31T00:00:00Z");
  const pin = { name: "example", version: "1.2.3", repository: "owner/repo" };
  const daysAgo = (days) => new Date(now - days * DAY_MS).toISOString();
  const good = {
    version: "1.2.3",
    time: { "1.2.3": daysAgo(60) },
    dist: { integrity: "sha512-AAAA" },
    scripts: { build: "tsc" },
    repository: {
      type: "git",
      url: "git+https://github.com/owner/repo.git",
    },
  };
  // [이름, 바꾼 메타데이터, 기대하는 실패의 머리말. null이면 통과해야 한다]
  const cases = [
    ["정상", good, null],
    ["게시 3일 전", { ...good, time: { "1.2.3": daysAgo(3) } }, "age:"],
    ["다른 버전", { ...good, version: "1.2.4" }, "version:"],
    [
      "postinstall",
      { ...good, scripts: { postinstall: "node x.js" } },
      "install-script:",
    ],
    [
      "다른 저장소",
      {
        ...good,
        repository: { url: "git+https://github.com/other-owner/repo.git" },
      },
      "repository:",
    ],
    [
      "이름이 겹치는 다른 호스트",
      {
        ...good,
        repository: { url: "https://evilgithub.com/owner/repo" },
      },
      "repository:",
    ],
    [
      "경로에 github.com을 넣은 다른 호스트",
      {
        ...good,
        repository: { url: "https://evil.example/github.com/owner/repo" },
      },
      "repository:",
    ],
    [
      "ssh 꼴의 같은 저장소",
      { ...good, repository: "git+ssh://git@github.com/owner/repo.git" },
      null,
    ],
    ["integrity 없음", { ...good, dist: {} }, "integrity:"],
  ];

  let failed = false;
  for (const [label, meta, expected] of cases) {
    const failures = checkMetadata(pin, meta, now);
    const ok =
      expected === null
        ? failures.length === 0
        : failures.length === 1 && failures[0].startsWith(expected);
    if (!ok) failed = true;
    console.log(
      `${ok ? "ok" : "NOT OK"} ${label}: ${failures.join("; ") || "통과"}`,
    );
  }
  return !failed;
}

const modes = { "--self-test": selfTest, "--pre": pre, "--post": post };
const args = process.argv.slice(2);
if (args.length !== 1 || !Object.hasOwn(modes, args[0])) {
  console.error("사용: node scripts/package-gate.mjs --self-test|--pre|--post");
  process.exit(2);
}
if (!modes[args[0]]()) process.exit(1);
