import { describe, expect, it } from "vitest";
import {
  DEFAULT_VIEW,
  LEVELS,
  levelOf,
  nextStation,
  SCREENS,
  SHOWS,
  STATIONS,
  type Station,
  stationOfLevel,
  stationOfStep,
  stepOfStation,
} from "./viewState";

// 보기 상태의 허용 값과 단계·축척의 대응(02.1-UI-SPEC "Scale Ladder", "3D 화면에서 단계를 누르면").

describe("허용 값", () => {
  it("URL이 받는 값은 고정 목록이다", () => {
    expect(SCREENS).toEqual(["3d", "2d"]);
    expect(STATIONS).toEqual([
      "overview",
      "laser",
      "source",
      "reticle",
      "lens",
      "hood",
      "stage",
      "mask",
      "wafer",
      "field",
      "pattern",
    ]);
    expect(LEVELS).toEqual(["machine", "mask", "wafer", "field", "pattern"]);
    expect(SHOWS).toEqual(["light", "resist"]);
  });

  it("기본값은 3D의 장비 전체, 빛의 세기, 단면 없음이다", () => {
    expect(DEFAULT_VIEW).toEqual({
      screen: "3d",
      at: "overview",
      show: "light",
      section: false,
    });
  });
});

describe("축척 단계", () => {
  it("장비 안의 정거장은 machine이고 나머지는 같은 이름이다", () => {
    expect(STATIONS.map(levelOf)).toEqual([
      "machine",
      "machine",
      "machine",
      "machine",
      "machine",
      "machine",
      "machine",
      "mask",
      "wafer",
      "field",
      "pattern",
    ]);
  });

  it("사다리 칸을 고르면 그 정거장으로 간다", () => {
    expect(LEVELS.map(stationOfLevel)).toEqual([
      "overview",
      "mask",
      "wafer",
      "field",
      "pattern",
    ]);
  });
});

describe("지금 단계", () => {
  it.each(["light", "resist"] as const)(
    "pattern이 아닌 정거장은 표시(%s)와 상관없다",
    (show) => {
      const want: [Station, string | null][] = [
        ["overview", null],
        ["laser", "source"],
        ["source", "source"],
        ["reticle", "mask"],
        ["mask", "mask"],
        ["lens", "pupil"],
        ["hood", "pupil"],
        ["stage", "wafer"],
        ["wafer", "wafer"],
        ["field", "wafer"],
      ];
      for (const [at, step] of want) {
        expect(stepOfStation(at, show), at).toBe(step);
      }
    },
  );

  it("pattern은 빛의 세기면 aerial, 레지스트면 wafer다", () => {
    expect(stepOfStation("pattern", "light")).toBe("aerial");
    expect(stepOfStation("pattern", "resist")).toBe("wafer");
  });

  it("단계를 누르면 가는 곳", () => {
    expect(stationOfStep("source")).toEqual({ at: "source" });
    expect(stationOfStep("mask")).toEqual({ at: "reticle" });
    expect(stationOfStep("pupil")).toEqual({ at: "lens" });
    expect(stationOfStep("aerial")).toEqual({ at: "pattern", show: "light" });
    expect(stationOfStep("wafer")).toEqual({ at: "wafer", show: "resist" });
  });
});

describe("다음 축척 버튼", () => {
  it("네 정거장에만 있다", () => {
    expect(nextStation("reticle")).toEqual({ at: "mask", key: "next.mask" });
    expect(nextStation("stage")).toEqual({ at: "wafer", key: "next.wafer" });
    expect(nextStation("wafer")).toEqual({ at: "field", key: "next.field" });
    expect(nextStation("field")).toEqual({
      at: "pattern",
      key: "next.pattern",
    });
    for (const at of [
      "overview",
      "laser",
      "source",
      "lens",
      "hood",
      "mask",
      "pattern",
    ] as const) {
      expect(nextStation(at), at).toBeNull();
    }
  });
});
