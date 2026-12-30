import { createElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { mountScene } from "../testRoot";
import type { SceneColors } from "../tokens";
import type { SceneResult } from "../useResult";
import { ResistPlan } from "./ResistPlan";
import { Section } from "./Section";

// `key`가 든 객체를 JSX에 펼치면 React가 개발 모드에서 `console.error`를 낸다(IN-30). 배포 빌드에는
// 나타나지 않아 e2e의 콘솔 검사에 걸리지 않는다.

const colors = new Proxy({} as SceneColors, { get: () => "#88aaff" });

const result = {
  meta: {
    tile_nm: [1920, 1920],
    boundary: "isolated",
    dims: {},
    anchor_nm: [0, 0],
    resist_thickness_nm: 90,
  },
  resist: { state: "all_resist", windowNm: [-600, 600, -600, 600] },
  cut: {
    orientation: "horizontal",
    positionNm: 0,
    intervals: new Float32Array([-100, 100]),
  },
} as unknown as SceneResult;

describe("결과에 묶인 재질의 JSX", () => {
  it.each<[string, ReactElement]>([
    ["평면도", createElement(ResistPlan, { result, colors })],
    [
      "잘린 면",
      createElement(Section, { result, colors, onIntervals: () => {} }),
    ],
  ])("%s는 key가 든 객체를 펼치지 않는다", async (_, element) => {
    const errors: string[] = [];
    const spy = vi
      .spyOn(console, "error")
      .mockImplementation((...args) => errors.push(args.map(String).join(" ")));
    const scene = await mountScene(element);
    // 재질이 실제로 만들어졌는가
    expect(scene.resources().materials.length).toBeGreaterThanOrEqual(2);
    await scene.render(null);
    spy.mockRestore();
    expect(errors).toEqual([]);
  });
});
