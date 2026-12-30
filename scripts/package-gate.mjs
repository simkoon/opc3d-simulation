#!/usr/bin/env node
// 새 패키지의 자동 게이트(D-39). 하나라도 어긋나면 0이 아닌 코드로 끝나고, 그때는 설치하지 않는다.
// 게시 14일, integrity, 설치 스크립트는 직접 의존성과 전이 의존성 모두에 건다. 저장소 주소는 고정
// 목록(PINNED)에만 견준다.
//
// 사용:
//   node scripts/package-gate.mjs --self-test   네트워크 없이 검사 함수를 지어낸 메타데이터로 확인한다.
//   node scripts/package-gate.mjs --pre         설치 전. 레지스트리의 버전, 게시일, integrity,
//                                               설치 스크립트, 저장소 주소를 확인한다.
//   node scripts/package-gate.mjs --post [<커밋>] [--lock <파일>]
//                                               설치 뒤. package.json의 버전 글자와 잠금 파일의
//                                               integrity를 확인한다. 기준 커밋(없으면 HEAD) 대비
//                                               새로 들었거나 version, resolved, integrity가 바뀐
//                                               잠금 항목은 모두 resolved가 npm 레지스트리인지
//                                               보고, 레지스트리를 조회해 게시일, integrity, 설치
//                                               스크립트를 확인한다. 기준의 직접 의존성에 없고
//                                               PINNED에도 없는 새 직접 의존성은 떨어뜨린다.
//                                               --lock은 web/package-lock.json 대신 그 파일을
//                                               검사한다(고친 사본이 떨어지는지 볼 때 쓴다).
//                                               잠금 파일을 커밋한 뒤에는 설치 전의 커밋을 준다.
//                                               기준 없이 돌렸는데 HEAD와 같으면 실패한다.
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
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];

const REGISTRY = "https://registry.npmjs.org/";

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

// `npm view <이름>@<버전> --json`의 결과에서 어느 패키지에나 거는 것(버전, 게시일, integrity, 설치
// 스크립트)을 검사한다. 어긋난 것의 목록을 돌려준다.
function checkRelease(pin, meta, now) {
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
  return failures;
}

// 고정 목록의 패키지는 저장소 주소까지 본다.
function checkMetadata(pin, meta, now) {
  const failures = checkRelease(pin, meta, now);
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

function directNames(manifest) {
  return new Set(
    DEPENDENCY_FIELDS.flatMap((field) => Object.keys(manifest?.[field] ?? {})),
  );
}

// 버전이 같아도 내려받는 곳이나 파일의 해시가 바뀌면 다른 항목이다.
function differs(before, entry) {
  return (
    before?.version !== entry.version ||
    before?.resolved !== entry.resolved ||
    before?.integrity !== entry.integrity
  );
}

// 설치 뒤의 검사. 파일, git, 레지스트리에 직접 손대지 않고 받은 값만 본다. --self-test가 지어낸
// 값을 넣는다.
function checkLock({ pins, manifest, lock, before, baseGiven, view, now }) {
  const failures = [];
  const passes = [];
  // 조회는 잠금 항목의 키에 든 이름으로 한다. 항목에 적힌 name을 믿으면 다른 패키지를 검사하게 된다.
  const seen = new Map();
  // 같은 이름과 버전은 한 번만 조회한다. 조회하지 못하면 실패로 적고 null을 돌려준다.
  const lookup = (pin) => {
    const spec = `${pin.name}@${pin.version}`;
    if (!seen.has(spec)) {
      try {
        seen.set(spec, view(pin));
      } catch (error) {
        failures.push(
          `${spec}: 레지스트리를 조회하지 못했다 (${error.message})`,
        );
        seen.set(spec, null);
      }
    }
    return seen.get(spec);
  };
  for (const pin of pins) {
    const spec = `${pin.name}@${pin.version}`;
    const declared =
      manifest.dependencies?.[pin.name] ?? manifest.devDependencies?.[pin.name];
    if (declared !== pin.version) {
      failures.push(`${spec}: package.json의 글자가 "${declared}"이다`);
      continue;
    }
    const entry = lock.packages?.[`node_modules/${pin.name}`];
    const meta = lookup(pin);
    if (meta === null) continue;
    const registry = meta.dist?.integrity;
    if (entry?.version !== pin.version) {
      failures.push(`${spec}: 잠금 파일의 버전이 ${entry?.version}이다`);
    } else if (!registry || entry.integrity !== registry) {
      failures.push(
        `${spec}: 잠금 파일 integrity ${entry.integrity} != 레지스트리 ${registry}`,
      );
    } else {
      passes.push(`${spec}: ${entry.integrity} (레지스트리와 같음)`);
    }
  }

  // 기본 기준(HEAD)은 커밋 전의 설치만 본다. 커밋한 뒤에는 아무것도 보지 않으므로 통과시키지 않는다.
  if (
    !baseGiven &&
    JSON.stringify(before.packages) === JSON.stringify(lock.packages)
  ) {
    failures.push(
      "견줄 것이 없다: 잠금 파일이 HEAD와 같다. --post <설치 전 커밋>으로 기준을 준다",
    );
  }

  const changed = Object.entries(lock.packages)
    .filter(
      ([key, entry]) => key !== "" && differs(before.packages?.[key], entry),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [key, entry] of changed) {
    const pin = { name: lockName(key), version: entry.version };
    const spec = `${pin.name}@${pin.version}`;
    if (!entry.resolved?.startsWith(REGISTRY)) {
      failures.push(`${spec}: 레지스트리 밖의 주소 ${entry.resolved}`);
    }
    if (entry.hasInstallScript) {
      failures.push(`${spec}: 설치 스크립트가 있다`);
    }
    // `link` 항목처럼 버전이 없으면 조회할 것이 없다.
    if (!pin.version) {
      failures.push(`${spec}: 레지스트리 항목이 아니다`);
      continue;
    }
    const meta = lookup(pin);
    if (meta === null) continue;
    for (const f of checkRelease(pin, meta, now)) {
      failures.push(`${spec}: ${f}`);
    }
    if (!entry.integrity || entry.integrity !== meta.dist?.integrity) {
      failures.push(
        `${spec}: 잠금 파일 integrity ${entry.integrity} != 레지스트리 ${meta.dist?.integrity}`,
      );
    }
  }

  const known = directNames(before.packages?.[""]);
  for (const name of directNames(manifest)) {
    if (!known.has(name) && !pins.some((pin) => pin.name === name)) {
      failures.push(`${name}: PINNED에 없는 새 직접 의존성이다`);
    }
  }
  return { failures, passes, changed };
}

function post({ base, lockFile }) {
  const manifest = JSON.parse(readFileSync(packagePath, "utf8"));
  const lock = JSON.parse(readFileSync(lockFile ?? lockPath, "utf8"));
  const ref = base ?? "HEAD";
  const before = JSON.parse(
    execFileSync("git", ["show", `${ref}:web/package-lock.json`], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const { failures, passes, changed } = checkLock({
    pins: PINNED,
    manifest,
    lock,
    before,
    baseGiven: base !== undefined,
    view,
    now: Date.now(),
  });
  for (const line of passes) console.log(`PASS ${line}`);
  console.log(`${ref} 대비 새로 들었거나 바뀐 잠금 항목 ${changed.length}개`);
  for (const [key, entry] of changed) {
    console.log(`  ${lockName(key)}@${entry.version}`);
  }
  for (const line of failures) console.log(`FAIL ${line}`);
  console.log(
    failures.length === 0
      ? `PASS 잠금 항목 ${changed.length}개를 검사했고 어긋난 것이 없다`
      : `FAIL 잠금 항목 ${changed.length}개를 검사했고 ${failures.length}건이 어긋난다`,
  );
  return failures.length === 0;
}

// --post의 인자: 기준 커밋 하나와 --lock <파일>. 모르는 것이 있으면 null이다.
function postOptions(rest) {
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === "--lock" && rest[i + 1] && !options.lockFile) {
      i += 1;
      options.lockFile = resolve(rest[i]);
    } else if (!rest[i].startsWith("-") && !options.base) {
      options.base = rest[i];
    } else {
      return null;
    }
  }
  return options;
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
  return selfTestLock(now, good) && !failed;
}

// --post의 검사를 지어낸 잠금 파일과 레지스트리로 확인한다. 직접 의존성 example 하나가 전이
// 의존성 dep 하나를 끌고 들어온 설치다.
function selfTestLock(now, good) {
  const pins = [
    { name: "example", version: "1.2.3", repository: "owner/repo" },
  ];
  const daysAgo = (days) => new Date(now - days * DAY_MS).toISOString();
  const release = {
    version: "2.0.0",
    time: { "2.0.0": daysAgo(60) },
    dist: { integrity: "sha512-DEP" },
  };
  const tarball = (name, version) =>
    `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;
  const example = {
    version: "1.2.3",
    resolved: tarball("example", "1.2.3"),
    integrity: "sha512-AAAA",
  };
  const dep = {
    version: "2.0.0",
    resolved: tarball("dep", "2.0.0"),
    integrity: "sha512-DEP",
  };
  const manifest = { dependencies: { example: "1.2.3" } };
  const lock = {
    packages: {
      "": manifest,
      "node_modules/example": example,
      "node_modules/dep": dep,
    },
  };
  const before = { packages: { "": { dependencies: {} } } };
  const withDep = (changes) => ({
    packages: {
      ...lock.packages,
      "node_modules/dep": { ...dep, ...changes },
    },
  });
  const extra = { ...manifest.dependencies, extra: "2.0.0" };

  // [이름, 바꾼 입력, 하나뿐이어야 하는 실패에 든 글. null이면 통과해야 한다]
  const cases = [
    ["잠금: 정상", {}, null],
    [
      "잠금: 게시 1일 전의 전이 의존성",
      { dep: { ...release, time: { "2.0.0": daysAgo(1) } } },
      "dep@2.0.0: age:",
    ],
    [
      "잠금: 전이 의존성의 integrity가 레지스트리와 다름",
      { lock: withDep({ integrity: "sha512-EVIL" }) },
      "dep@2.0.0: 잠금 파일 integrity",
    ],
    [
      "잠금: 레지스트리에만 보이는 전이 의존성의 postinstall",
      { dep: { ...release, scripts: { postinstall: "node x.js" } } },
      "dep@2.0.0: install-script:",
    ],
    [
      "잠금: 조회되지 않는 전이 의존성",
      { dep: undefined },
      "dep@2.0.0: 레지스트리를 조회하지 못했다",
    ],
    [
      "잠금: PINNED에 없는 새 직접 의존성",
      {
        manifest: { dependencies: extra },
        lock: {
          packages: {
            "": { dependencies: extra },
            "node_modules/example": example,
            "node_modules/extra": dep,
          },
        },
        extra: release,
      },
      "extra: PINNED에 없는 새 직접 의존성",
    ],
    [
      "잠금: 버전은 같고 resolved의 호스트만 바뀜",
      {
        before: lock,
        lock: withDep({ resolved: "https://evil.example/dep-2.0.0.tgz" }),
      },
      "dep@2.0.0: 레지스트리 밖의 주소",
    ],
    [
      "잠금: 버전은 같고 integrity만 바뀜",
      { before: lock, lock: withDep({ integrity: "sha512-EVIL" }) },
      "dep@2.0.0: 잠금 파일 integrity",
    ],
    [
      "잠금: 새 항목의 resolved가 이름만 겹치는 호스트",
      {
        lock: withDep({
          resolved: "https://registry.npmjs.org.evil.example/dep-2.0.0.tgz",
        }),
      },
      "dep@2.0.0: 레지스트리 밖의 주소",
    ],
    [
      "잠금: 버전은 같고 다른 패키지의 이름, 주소, 해시를 적은 항목",
      {
        before: lock,
        lock: withDep({
          name: "other",
          resolved: tarball("other", "2.0.0"),
          integrity: "sha512-OTHER",
        }),
      },
      "dep@2.0.0: 잠금 파일 integrity",
    ],
    [
      "잠금: 커밋한 뒤 기준 커밋 없이 돌림",
      { before: lock, baseGiven: false },
      "견줄 것이 없다",
    ],
    [
      "잠금: 기준 커밋을 주었고 바뀐 항목이 없음",
      { before: lock, baseGiven: true },
      null,
    ],
  ];

  let failed = false;
  for (const [label, changes, expected] of cases) {
    const registry = {
      "example@1.2.3": good,
      "dep@2.0.0": "dep" in changes ? changes.dep : release,
      "extra@2.0.0": changes.extra,
    };
    const fake = (pin) => {
      const meta = registry[`${pin.name}@${pin.version}`];
      if (meta === undefined) throw new Error("E404");
      return meta;
    };
    const { failures } = checkLock({
      pins,
      manifest: changes.manifest ?? manifest,
      lock: changes.lock ?? lock,
      before: changes.before ?? before,
      baseGiven: changes.baseGiven ?? true,
      view: fake,
      now,
    });
    const ok =
      expected === null
        ? failures.length === 0
        : failures.length === 1 && failures[0].includes(expected);
    if (!ok) failed = true;
    console.log(
      `${ok ? "ok" : "NOT OK"} ${label}: ${failures.join("; ") || "통과"}`,
    );
  }
  return !failed;
}

const modes = { "--self-test": selfTest, "--pre": pre, "--post": post };
const [mode, ...rest] = process.argv.slice(2);
let options = null;
if (mode === "--post") options = postOptions(rest);
else if (rest.length === 0) options = {};
if (!Object.hasOwn(modes, mode ?? "") || options === null) {
  console.error(
    "사용: node scripts/package-gate.mjs --self-test | --pre | --post [<커밋>] [--lock <파일>]",
  );
  process.exit(2);
}
if (!modes[mode](options)) process.exit(1);
