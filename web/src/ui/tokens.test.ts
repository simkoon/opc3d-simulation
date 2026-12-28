import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// 색과 간격은 index.css의 토큰에서만 온다(02-UI-SPEC "Spacing Scale", "Color"). 소스를 문자열로
// 읽어 검사한다. 검사기 자체는 아래의 합성 소스(반례)로 먼저 시험해, 아무것도 검사하지 않는 테스트가
// 통과하지 않게 한다(T-02-05).

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, "..");
const webRoot = resolve(srcRoot, "..");

/** 색 숫자를 가질 수 있는 파일. 토큰의 정의와 데이터 색(LUT)이다. */
const COLOR_FILES = ["index.css", "render/lut.ts"];

interface Violation {
  line: number;
  rule: string;
  text: string;
}

/** 주석을 지운다. 줄 번호가 밀리지 않게 줄바꿈은 남기고, 문자열 안의 `//`는 건드리지 않는다. */
function stripComments(source: string): string {
  return source.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match, literal: string | undefined) =>
      literal ?? match.replace(/[^\n]/g, ""),
  );
}

const PALETTE =
  "white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\\d{2,3}";

const COLOR_RULES: { rule: string; pattern: RegExp }[] = [
  { rule: "16진수 색", pattern: /#[0-9a-fA-F]{3,8}\b/g },
  { rule: "색 함수", pattern: /\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch)\(/g },
  {
    rule: "토큰이 아닌 색 클래스",
    pattern: new RegExp(
      `(?<![\\w-])(?:text|bg|border(?:-[trblxyse])?|fill|stroke|outline|ring|shadow|decoration|caret|accent|divide|placeholder|from|via|to)-(?:${PALETTE})(?![\\w-])`,
      "g",
    ),
  },
  {
    rule: "이름으로 적은 색",
    pattern:
      /\b(?:fill|stroke|color|stopColor|background|backgroundColor|borderColor)\s*[=:]\s*\{?\s*["'](?:white|black|red|green|blue|gray|grey)["']/g,
  },
];

const TRANSITION_RULES: { rule: string; pattern: RegExp }[] = [
  {
    rule: "transition: all",
    pattern:
      /(?<![\w-])transition-all(?![\w-])|transition(?:-property)?\s*:\s*all\b/g,
  },
];

/** 간격 클래스(`p`, `m`, `gap`, `space` 계열)와 그 값. 요소 크기(`h`, `w`, `min-` 등)는 보지 않는다. */
const SPACING =
  /(?<![\w-])-?(?:p[xytrblse]?|m[xytrblse]?|gap(?:-[xy])?|space-[xy])-(\[[^\]]*\]|\([^)]*\)|[a-z0-9.]+)(?![\w-])/g;

/** 4의 배수 눈금: 0, 4, 8, 16, 24, 32px. `auto`는 간격 값이 아니다. */
const SPACING_VALUES = new Set(["0", "1", "2", "4", "6", "8", "auto"]);

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split("\n").length;
}

function scan(
  source: string,
  rules: { rule: string; pattern: RegExp }[],
): Violation[] {
  const found: Violation[] = [];
  for (const { rule, pattern } of rules) {
    for (const m of source.matchAll(pattern)) {
      found.push({ line: lineOf(source, m.index), rule, text: m[0] });
    }
  }
  return found;
}

function spacingViolations(source: string): Violation[] {
  return [...source.matchAll(SPACING)]
    .filter((m) => !SPACING_VALUES.has(m[1]))
    .map((m) => ({
      line: lineOf(source, m.index),
      rule: "척도 밖의 간격",
      text: m[0],
    }));
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== "wasm-pkg") out.push(...listFiles(full));
    } else out.push(full);
  }
  return out.sort();
}

const sources = listFiles(srcRoot)
  .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((file) => ({
    name: relative(srcRoot, file),
    path: relative(webRoot, file),
    text: stripComments(readFileSync(file, "utf8")),
  }));

function report(path: string, violations: Violation[]): string[] {
  return violations.map((v) => `${path}:${v.line} ${v.rule}: ${v.text}`);
}

describe("검사기 자체 (합성 소스)", () => {
  const colors = (src: string) => scan(stripComments(src), COLOR_RULES);
  const spacing = (src: string) => spacingViolations(stripComments(src));

  it.each([
    'const c = "#fff";',
    'const c = "rgb(0, 0, 0)";',
    'const c = "rgba(15, 23, 42, 0.6)";',
    'const c = "hsl(0 0% 0%)";',
    '<p className="text-white" />',
    '<p className="hover:bg-slate-200" />',
    '<line stroke="black" />',
  ])("색 위반을 잡는다: %s", (src) => {
    expect(colors(src).length).toBeGreaterThan(0);
  });

  it.each(["gap-3", "mt-0.5", "p-[10px]", "-mt-3", "sm:px-3", "gap-x-3"])(
    "척도 밖의 간격을 잡는다: %s",
    (cls) => {
      expect(spacing(`<p className="${cls}" />`)).toHaveLength(1);
    },
  );

  it.each(["gap-4", "h-7", "w-[320px]", "bg-panel", "text-on-accent"])(
    "척도 안의 값과 크기, 토큰 색은 잡지 않는다: %s",
    (cls) => {
      const src = `<p className="${cls}" />`;
      expect([...colors(src), ...spacing(src)]).toEqual([]);
    },
  );

  it("크기 클래스의 끝 글자를 간격으로 읽지 않는다", () => {
    expect(
      spacing('<p className="min-h-11 max-w-[240px] bottom-3" />'),
    ).toEqual([]);
    expect(spacing('<p className="m-0 mx-auto -m-1" />')).toEqual([]);
  });

  it("주석 안의 색은 보지 않고 줄 번호를 지킨다", () => {
    const found = colors('// #2924\n/* rgb(0,0,0)\n*/\nconst c = "#000";');
    expect(found.map((v) => v.line)).toEqual([4]);
  });

  it("transition-all과 transition: all을 잡는다", () => {
    const check = (src: string) => scan(src, TRANSITION_RULES);
    expect(check('<p className="transition-all" />')).toHaveLength(1);
    expect(check("a { transition: all 0.3s; }")).toHaveLength(1);
    expect(check("a { transition-property: all; }")).toHaveLength(1);
    expect(check('<p className="transition-opacity" />')).toEqual([]);
  });
});

describe("web/src의 토큰 규칙", () => {
  it("검사 대상 파일이 있다", () => {
    expect(
      sources.filter((s) => s.name.endsWith(".tsx")).length,
    ).toBeGreaterThan(10);
    for (const name of COLOR_FILES) {
      expect(sources.map((s) => s.name)).toContain(name);
    }
  });

  it("색 숫자와 토큰이 아닌 색은 index.css와 render/lut.ts 밖에 없다", () => {
    const found = sources
      .filter((s) => !COLOR_FILES.includes(s.name))
      .flatMap((s) => report(s.path, scan(s.text, COLOR_RULES)));
    expect(found, found.join("\n")).toEqual([]);
  });

  it("간격은 0, 4, 8, 16, 24, 32px뿐이고 임의 값을 쓰지 않는다", () => {
    const found = sources
      .filter((s) => !s.name.endsWith(".css"))
      .flatMap((s) => report(s.path, spacingViolations(s.text)));
    expect(found, found.join("\n")).toEqual([]);
  });

  it("transition-all과 transition: all이 없다", () => {
    const found = sources.flatMap((s) =>
      report(s.path, scan(s.text, TRANSITION_RULES)),
    );
    expect(found, found.join("\n")).toEqual([]);
  });
});
