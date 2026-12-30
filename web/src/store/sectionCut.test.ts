import { describe, expect, it } from "vitest";
import type { CutPosition, Meta } from "../compute/types";
import { drawnCutOf, roiCut, selectDrawnLive } from "./simStore";

// 2D와 3D가 함께 쓰는 컷라인의 규칙: 그려 둔 것이 지금 것이 아니면 그 표본이 읽은 자리다.

const stored: CutPosition = { orientation: "vertical", position_nm: 0 };
const sampled = { orientation: "horizontal" as const, positionNm: 250 };

/** 관심 영역 반폭 600 nm, 중심 (0, 0) */
const meta = {
  tile_nm: [1920, 1920],
  boundary: "isolated",
  dims: {},
  anchor_nm: [0, 0],
} as unknown as Meta;

describe("drawnCutOf", () => {
  it("지금 결과면 스토어의 컷라인이라 옮기는 즉시 따라간다", () => {
    expect(drawnCutOf(stored, true, sampled)).toBe(stored);
  });

  it("지금 결과가 아니면 그려 둔 표본의 방향과 자리다", () => {
    expect(drawnCutOf(stored, false, sampled)).toEqual({
      orientation: "horizontal",
      position_nm: 250,
    });
  });

  it("표본이 없으면 스토어의 컷라인이다", () => {
    expect(drawnCutOf(stored, false, null)).toBe(stored);
  });
});

describe("roiCut", () => {
  it("2D의 타일 전체에서 옮긴 자리는 관심 영역 안으로 당긴다", () => {
    const far: CutPosition = { orientation: "horizontal", position_nm: 800 };
    expect(roiCut(far, true, null, meta)).toEqual({
      orientation: "horizontal",
      position_nm: 600,
    });
  });

  it("지금 결과가 아니면 표본의 자리를 자른다", () => {
    expect(roiCut(stored, false, sampled, meta)).toEqual({
      orientation: "horizontal",
      position_nm: 250,
    });
  });

  it("창을 모르면 자르지 않는다", () => {
    expect(roiCut(stored, true, null, null)).toBeNull();
  });
});

describe("selectDrawnLive", () => {
  const state = {
    meta: { preset: "dense_ls" } as Meta,
    violations: [],
    scenario: { preset: "dense_ls" as const },
    resultVersion: 3,
  };

  it("그린 번호가 지금 번호이고 패턴이 같으면 지금 것이다", () => {
    expect(selectDrawnLive(state, 3)).toBe(true);
  });

  it("앞의 입체를 두어 번호가 뒤처졌으면 아니다", () => {
    expect(selectDrawnLive(state, 2)).toBe(false);
    expect(selectDrawnLive(state, undefined)).toBe(false);
  });

  it("새 패턴의 결과를 기다리는 동안은 아니다", () => {
    expect(
      selectDrawnLive({ ...state, scenario: { preset: "line_end" } }, 3),
    ).toBe(false);
  });
});
