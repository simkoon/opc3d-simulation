import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// D-19: 화면의 모든 문자열은 사전(ko.ts)의 키로 둔다. 컴포넌트에 문자열 리터럴을 쓰지 않는다.
// 가정 A12: Biome에 JSX 리터럴 금지 규칙이 있는지에 기대지 않고 이 테스트로 검사한다.
// TypeScript 7에는 옛 컴파일러 API가 없어서 소스를 문자열로 읽어 검사한다. 검사기 자체는 아래의
// 합성 소스(반례)로 먼저 시험한다.

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, "..");
const webRoot = resolve(srcRoot, "..");

/** 사전 키 가운데 코드가 접두로 이어 붙여 읽는 것들. 접두 참조로 인정한다. */
const DYNAMIC_PREFIXES = [
  "error.",
  "preset.",
  "tone.",
  "fixed.",
  "illum.",
  "orient.",
  "shape.",
] as const;

/** `}` 뒤에 오는 이 단어들은 JSX 글자가 아니라 코드다. */
const JS_KEYWORDS =
  /^\s*(?:else|catch|finally|interface|type|function|const|let|var|return|export|import|class|enum|while|for|if|switch|case|default|async|await)\b/;

const ATTRIBUTES = ["aria-label", "title", "alt", "placeholder"] as const;

interface Violation {
  line: number;
  rule: string;
  text: string;
}

/** 주석을 지운다. 줄 번호가 밀리지 않게 줄바꿈은 남기고, 문자열 안의 `//`는 건드리지 않는다. */
function stripComments(source: string): string {
  let out = "";
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 2;
        continue;
      }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      i++;
      continue;
    }
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      i += 2;
      while (
        i < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        if (source[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function lineOf(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (source[i] === "\n") line++;
  return line;
}

/** 주석을 지운 소스에서 D-19 위반을 찾는다: (1) 한글, (2) 속성의 문자열 값, (3) JSX 사이의 맨 글자. */
function findLiteralViolations(stripped: string): Violation[] {
  const found: Violation[] = [];
  const add = (index: number, rule: string, text: string) =>
    found.push({ line: lineOf(stripped, index), rule, text: text.trim() });

  // (1) 한글 음절이 하나라도 있으면 위반이다. 코드 어디에 있어도 사전 밖의 문자열이다.
  for (const m of stripped.matchAll(/[가-힣]+/g)) {
    add(m.index ?? 0, "한글 음절", m[0]);
  }

  // (2) aria-label, title, alt, placeholder 속성에 문자열 리터럴이 값으로 오면 위반이다.
  for (const name of ATTRIBUTES) {
    const re = new RegExp(
      `(?<![\\w-])${name}\\s*=\\s*(?:\\{\\s*)?(["'\`])`,
      "g",
    );
    for (const m of stripped.matchAll(re)) {
      add(m.index ?? 0, `${name} 속성의 문자열 값`, m[0]);
    }
  }

  // (3) JSX 태그 사이에 글자로 시작하는 맨 텍스트가 있으면 위반이다.
  //     태그의 끝(`>`)이나 표현식의 끝(`}`) 바로 뒤의 글자가 `<`나 `{`로 끝나는 경우만 본다.
  for (const m of stripped.matchAll(/([>}])([^<>{}]+)(?=[<{])/g)) {
    const text = m[2];
    const at = m.index ?? 0;
    if (!/^\s*[A-Za-z]/.test(text)) continue;
    if (/[();=&|?:;]/.test(text)) continue; // 식의 일부이지 글자가 아니다
    if (m[1] === ">") {
      const before = stripped[at - 1];
      if (before === "=" || before === "-") continue; // 화살표 함수, ->
      const open = stripped.lastIndexOf("<", at);
      const tag = stripped.slice(open, at + 1);
      if (!/^<\/?(?:[A-Za-z][\w.]*)?(?:\s[^<>]*)?\/?>$/s.test(tag)) continue;
    } else if (JS_KEYWORDS.test(text)) {
      continue; // `} else {`, `}\n\ninterface X {` 같은 코드의 이어짐이다
    }
    add(at + 1, "JSX 사이의 맨 텍스트", text);
  }
  // 태그 바로 뒤의 `{"문자열"}`도 문자열 리터럴이다. 공백만 있는 `{" "}`는 글자가 아니므로 둔다.
  for (const m of stripped.matchAll(/>\s*\{\s*(["'`])\s*[^"'`\s]/g)) {
    add(m.index ?? 0, "JSX 자식의 문자열 리터럴", m[0]);
  }
  return found;
}

function listFiles(dir: string, accept: (name: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "wasm-pkg" || name === "node_modules") continue;
      out.push(...listFiles(full, accept));
    } else if (accept(name)) out.push(full);
  }
  return out;
}

/** 검사 대상: App.tsx와 ui/*.tsx. */
function componentFiles(): string[] {
  const ui = listFiles(
    join(srcRoot, "ui"),
    (n) => n.endsWith(".tsx") && !n.endsWith(".test.tsx"),
  );
  return [join(srcRoot, "App.tsx"), ...ui].sort();
}

describe("검사기 자체 (합성 소스)", () => {
  const check = (src: string) => findLiteralViolations(stripComments(src));

  it("주석 안의 한글과 글자는 무시한다", () => {
    expect(check("// 한글 주석\n/* 한글\n주석 */\nconst a = 1;")).toEqual([]);
    expect(check('const u = "a//b"; // 끝')).toEqual([]);
  });

  it("코드의 한글을 잡고 줄 번호를 낸다", () => {
    const v = check('const a = 1;\nconst b = "안녕";');
    expect(v).toHaveLength(1);
    expect(v[0].line).toBe(2);
  });

  it("속성의 문자열 값을 잡고 사전 호출은 통과시킨다", () => {
    expect(check('<a aria-label="Close" />')).toHaveLength(1);
    expect(check("<a title='x' />")).toHaveLength(1);
    expect(check('<img alt={"x"} />')).toHaveLength(1);
    expect(check("<input placeholder={`x`} />")).toHaveLength(1);
    expect(check('<a aria-label={t("a.b")} title={label} alt={x} />')).toEqual(
      [],
    );
    expect(check('<a aria-labelledby="id" />')).toEqual([]);
  });

  it("JSX 사이의 맨 텍스트를 잡는다", () => {
    expect(check("<p>Hello</p>")).toHaveLength(1);
    expect(check("<p>{count} items</p>")).toHaveLength(1);
    expect(check('<p>{"text"}</p>')).toHaveLength(1);
    expect(check('<p>{" "}{t("a.b")}</p>')).toEqual([]);
    expect(check("if (a) {\n  x();\n} else {\n  y();\n}")).toEqual([]);
    expect(check('<p>{t("a.b")}</p>')).toEqual([]);
    expect(check("<p>\n  {t('a.b')}\n</p>")).toEqual([]);
  });

  it("식 안의 비교와 화살표 함수는 글자로 보지 않는다", () => {
    expect(check("const f = (a: number) => a > 1 && b < 2;")).toEqual([]);
    expect(check("const g = () => <div className='x' />;")).toEqual([]);
    expect(check("const h = x > y ? <A /> : null;")).toEqual([]);
    expect(check("const k = (a: Array<string>) => a.length;")).toEqual([]);
  });
});

describe("D-19 사전 규칙", () => {
  const files = componentFiles();

  it("검사 대상 파일이 있다", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it("컴포넌트에 한글 음절, 속성 문자열 값, JSX의 맨 텍스트가 없다 (1~3)", () => {
    const violations: string[] = [];
    for (const file of files) {
      const stripped = stripComments(readFileSync(file, "utf8"));
      for (const v of findLiteralViolations(stripped)) {
        violations.push(
          `${relative(webRoot, file)}:${v.line} ${v.rule}: ${v.text}`,
        );
      }
    }
    expect(violations, violations.join("\n")).toEqual([]);
  });

  it("i18next가 의존성에 없다 (4)", () => {
    const pkg = JSON.parse(
      readFileSync(join(webRoot, "package.json"), "utf8"),
    ) as Record<string, Record<string, string> | undefined>;
    const all = Object.keys({
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
      ...pkg.optionalDependencies,
    });
    expect(all.filter((n) => n.toLowerCase().includes("i18next"))).toEqual([]);
  });

  it("사전의 모든 키가 다른 소스에서 한 번 이상 참조된다 (5)", () => {
    const koPath = join(srcRoot, "i18n/ko.ts");
    const keys = [
      ...stripComments(readFileSync(koPath, "utf8")).matchAll(
        /^\s*"([a-z][\w.]*)"\s*:/gm,
      ),
    ].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(50);

    const others = listFiles(
      srcRoot,
      (n) => /\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n),
    )
      .filter((f) => f !== koPath)
      .map((f) => stripComments(readFileSync(f, "utf8")));

    const referenced = (key: string) => {
      const literal = [`"${key}"`, `'${key}'`, `\`${key}\``];
      if (others.some((text) => literal.some((l) => text.includes(l))))
        return true;
      // 동적으로 만드는 키: 접두로 시작하는 템플릿(`error.${...}`)이 어딘가에 있으면 인정한다.
      const prefix = DYNAMIC_PREFIXES.find((p) => key.startsWith(p));
      if (!prefix) return false;
      return others.some(
        (text) =>
          text.includes(`\`${prefix}\${`) || text.includes(`"${prefix}" +`),
      );
    };
    const unused = keys.filter((k) => !referenced(k));
    expect(unused, `참조되지 않는 키: ${unused.join(", ")}`).toEqual([]);
  });
});
