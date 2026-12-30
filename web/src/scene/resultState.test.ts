import { describe, expect, it } from "vitest";
import type { SimStatus } from "../store/simStore";
import { resultState, showsLightMap } from "./resultState";

// 장면에 그려진 결과가 지금 입력의 것인가(02.1-UI-SPEC "상태").

const of = (
  status: SimStatus,
  resultQuality: "final" | "preview" | null,
  showComputing = false,
) => resultState({ status, resultQuality, showComputing });

describe("resultState", () => {
  it("첫 결과 전에는 none이다", () => {
    expect(of("engine-loading", null)).toBe("none");
    expect(of("computing-first", null)).toBe("none");
  });

  it("ready는 결과의 등급이다", () => {
    expect(of("ready", "final")).toBe("final");
    expect(of("ready", "preview")).toBe("preview");
  });

  it("계산 중 표시는 150ms 뒤에만이고 그 전에는 그려진 등급을 따른다", () => {
    expect(of("recomputing", "final", true)).toBe("computing");
    expect(of("recomputing", "final")).toBe("final");
    expect(of("recomputing", "preview")).toBe("preview");
  });

  it("계산되지 않음은 그대로다", () => {
    expect(of("not-computed", "final")).toBe("not-computed");
    expect(of("not-computed", null)).toBe("not-computed");
  });

  it("멈춘 엔진은 none이다(본문이 오류 블록이다)", () => {
    expect(of("engine-failed", null)).toBe("none");
    expect(of("engine-crashed", "final")).toBe("none");
  });
});

describe("showsLightMap", () => {
  it("빛의 세기 표시는 늘 지도다", () => {
    expect(showsLightMap("light", "final", true)).toBe(true);
  });

  it("레지스트 표시는 남은 것이 없어도 지도가 아니라 잘린 면이 있다", () => {
    // 전면에서 없어진 결과도 레지스트 결과가 있다.
    expect(showsLightMap("resist", "final", true)).toBe(false);
    expect(showsLightMap("resist", "preview", true)).toBe(false);
  });

  it("계산되지 않음에서 남은 레지스트가 없으면 흐린 지도를 둔다", () => {
    expect(showsLightMap("resist", "not-computed", false)).toBe(true);
    expect(showsLightMap("resist", "not-computed", true)).toBe(false);
  });
});
