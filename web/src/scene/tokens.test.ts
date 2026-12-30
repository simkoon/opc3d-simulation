import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CONE_OPACITY,
  GLASS_OPACITY,
  NOT_COMPUTED_OPACITY,
  readSceneColors,
  SCENE_COLOR_NAMES,
  WAFER_LOOK,
  WATER_OPACITY,
} from "./tokens";

// 장면의 색은 index.css의 토큰에서만 온다(D-30). 값은 02.1-UI-SPEC "장면 토큰"의 표다.

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(here, "../index.css"), "utf8");

const SCENE_TOKENS: Record<string, string> = {
  "scene-body": "#66738a",
  "scene-body-dim": "#3a4456",
  "scene-edge": "#97a4ba",
  "scene-glass": "#a9cbe0",
  "scene-water": "#4fa8c4",
  "scene-wafer": "#2a3344",
  "scene-substrate": "#2a313d",
  "scene-resist": "#d99a6b",
  "scene-resist-side": "#b07a54",
  "scene-resist-cut": "#f5c696",
  "scene-cut": "#ccd4e0",
  "scene-base": "#1f2631",
  "scene-chrome": "#9aa5b6",
  "scene-quartz": "#18202b",
};

function declared(name: string): string | undefined {
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim();
}

/** index.css의 선언을 돌려주는 가짜 style. 브라우저처럼 없는 변수는 빈 글자다. */
function cssStyle(blank?: string) {
  return {
    getPropertyValue: (name: string) =>
      name === blank ? "" : ` ${declared(name) ?? ""}`,
  };
}

describe("장면 토큰", () => {
  it("scene-* 토큰 열네 개가 UI-SPEC의 값으로 index.css에 있다", () => {
    const found = Object.fromEntries(
      [...css.matchAll(/--color-(scene-[a-z-]+):\s*([^;]+);/g)].map((m) => [
        m[1],
        m[2].trim().toLowerCase(),
      ]),
    );
    expect(found).toEqual(SCENE_TOKENS);
  });

  it("장면이 읽는 이름은 모두 index.css에 있고 scene-* 토큰을 빠뜨리지 않는다", () => {
    for (const name of SCENE_COLOR_NAMES) {
      expect(declared(`--color-${name}`), `--color-${name}`).toBeDefined();
    }
    expect(SCENE_COLOR_NAMES).toEqual(
      expect.arrayContaining(Object.keys(SCENE_TOKENS)),
    );
  });

  it("readSceneColors는 이름마다 CSS 변수의 값을 앞뒤 공백 없이 돌려준다", () => {
    const colors = readSceneColors(cssStyle());
    expect(Object.keys(colors)).toEqual([...SCENE_COLOR_NAMES]);
    for (const name of SCENE_COLOR_NAMES) {
      expect(colors[name]).toBe(declared(`--color-${name}`));
    }
  });

  it("값이 빈 토큰이 있으면 그 이름을 말하며 던진다", () => {
    expect(() => readSceneColors(cssStyle("--color-scene-resist-cut"))).toThrow(
      "--color-scene-resist-cut",
    );
  });

  it("재질의 불투명도는 UI-SPEC의 값이다", () => {
    expect([
      GLASS_OPACITY,
      WATER_OPACITY,
      CONE_OPACITY,
      NOT_COMPUTED_OPACITY,
    ]).toEqual([0.28, 0.45, 0.18, 0.4]);
  });

  it("웨이퍼는 high에서 거울 같은 금속이고 low에서 비금속의 평면이다", () => {
    // 환경 반사가 없는 금속은 검게 죽는다(D-42 L3).
    expect(WAFER_LOOK.high.metalness).toBe(1);
    expect(WAFER_LOOK.high.roughness).toBeLessThanOrEqual(0.15);
    expect(WAFER_LOOK.low.metalness).toBe(0);
    expect(WAFER_LOOK.low.roughness).toBeGreaterThanOrEqual(0.5);
  });
});
