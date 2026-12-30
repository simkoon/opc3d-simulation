import { describe, expect, it, vi } from "vitest";
import { PARTS } from "../scene/dimensions";
import {
  onFocusPart,
  onHoverPart,
  onSelectPart,
  PART_IDS,
  PART_TARGETS,
  partOfStation,
  STEP_HIGHLIGHT,
  selectPart,
  setFocusPart,
  setHoverPart,
  stationOfPart,
} from "./parts";

describe("부품과 정거장", () => {
  it("부품은 빛의 순서이고 장면의 부품과 같다", () => {
    expect(PART_IDS).toEqual([
      "laser",
      "illuminator",
      "reticle",
      "lens",
      "hood",
      "stage",
    ]);
    expect(Object.keys(PARTS)).toEqual([...PART_IDS]);
  });

  it("조명계는 source이고 나머지는 같은 이름이다", () => {
    expect(PART_IDS.map(stationOfPart)).toEqual([
      "laser",
      "source",
      "reticle",
      "lens",
      "hood",
      "stage",
    ]);
  });

  it("정거장의 부품은 그 역이고 부품이 없는 곳은 null이다", () => {
    for (const id of PART_IDS) {
      expect(partOfStation(stationOfPart(id))).toBe(id);
    }
    for (const at of ["overview", "mask", "wafer", "field", "pattern"]) {
      expect(partOfStation(at as "overview")).toBeNull();
    }
  });
});

describe("호버, 포커스, 선택의 알림", () => {
  it.each([
    ["호버", setHoverPart, onHoverPart],
    ["포커스", setFocusPart, onFocusPart],
  ])("%s는 바뀔 때만 알리고 늦게 들어도 지금 값을 받는다", (_, set, on) => {
    const first = vi.fn();
    const off = on(first);
    expect(first).toHaveBeenLastCalledWith(null);
    set("lens");
    set("lens");
    expect(first.mock.calls).toEqual([[null], ["lens"]]);
    const late = vi.fn();
    const offLate = on(late);
    expect(late.mock.calls).toEqual([["lens"]]);
    set(null);
    expect(first).toHaveBeenLastCalledWith(null);
    off();
    offLate();
    set("hood");
    expect(first).toHaveBeenCalledTimes(3);
    set(null);
  });

  it("선택은 누를 때마다 알린다", () => {
    const listener = vi.fn();
    const off = onSelectPart(listener);
    selectPart("stage");
    selectPart("stage");
    expect(listener.mock.calls).toEqual([["stage"], ["stage"]]);
    off();
    selectPart("laser");
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

const row = (field: string) => `[data-region="${field}"]`;

describe("부품과 단계가 가는 컨트롤", () => {
  it("여섯 부품의 표다. 레이저와 후드는 바꿀 값이 없다", () => {
    expect(Object.keys(PART_TARGETS)).toEqual([...PART_IDS]);
    for (const id of ["laser", "hood"] as const) {
      expect(PART_TARGETS[id]).toEqual({
        scroll: null,
        focus: null,
        highlight: [],
      });
    }
  });

  it("조명계와 레티클 스테이지는 고른 칸으로 간다", () => {
    expect(PART_TARGETS.illuminator.focus).toBe(
      '#illumination-group [data-testid^="illum-"][aria-checked="true"]',
    );
    expect(PART_TARGETS.illuminator.highlight).toEqual(["#illumination-group"]);
    expect(PART_TARGETS.reticle.focus).toBe(
      '#preset-group [role="radio"][aria-checked="true"]',
    );
    expect(PART_TARGETS.reticle.highlight).toEqual([
      "#preset-group",
      "#dims-group",
    ]);
  });

  it("투영 렌즈는 NA, 웨이퍼 스테이지는 디포커스 슬라이더다", () => {
    expect(PART_TARGETS.lens.focus).toBe(
      '[data-testid="control-na-slider"] [role="slider"]',
    );
    expect(PART_TARGETS.lens.highlight).toEqual([row("na"), row("defocus")]);
    expect(PART_TARGETS.stage.focus).toBe(
      '[data-testid="control-defocus-slider"] [role="slider"]',
    );
    expect(PART_TARGETS.stage.highlight).toEqual([row("defocus"), row("dose")]);
  });

  it("다섯 단계의 테두리다", () => {
    expect(STEP_HIGHLIGHT).toEqual({
      source: ["#illumination-group"],
      mask: ["#preset-group"],
      pupil: [row("na"), row("defocus")],
      aerial: [row("dose")],
      wafer: ["#resist-group"],
    });
  });
});
