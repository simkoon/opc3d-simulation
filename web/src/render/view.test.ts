import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeView,
  nmToPlot,
  plotToNm,
  ROI_MIN_HALF_WIDTH_NM,
  tileRectInPlot,
  type View,
  type ViewMeta,
  viewToSourceRect,
  visibleRectInPlot,
} from "./view";

function meta(over: Partial<ViewMeta> = {}): ViewMeta {
  return {
    tile_nm: [1920, 1920],
    display_grid: [216, 216],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
    ...over,
  };
}

describe("computeView", () => {
  it("밀집 L/S 기본값의 관심 영역은 반폭 600이다", () => {
    expect(computeView("roi", meta())).toEqual({
      cx: 0,
      cy: 0,
      halfWidth: 600,
    });
    expect(ROI_MIN_HALF_WIDTH_NM).toBe(600);
  });

  it("피치 400이면 반폭이 3 x 피치와 타일 반폭 중 작은 쪽(1000)이다", () => {
    const m = meta({
      tile_nm: [2000, 2000],
      dims: { pitch_nm: 400, cd_nm: 60, gap_nm: null },
    });
    expect(computeView("roi", m).halfWidth).toBe(1000);
  });

  it("고립 프리셋은 600이다", () => {
    const m = meta({
      tile_nm: [4096, 4096],
      boundary: "window",
      dims: { pitch_nm: null, cd_nm: 60, gap_nm: null },
    });
    expect(computeView("roi", m)).toEqual({ cx: 0, cy: 0, halfWidth: 600 });
  });

  it("전체 보기는 타일 긴 변의 절반이고 중심이 (0, 0)이다", () => {
    expect(computeView("full", meta())).toEqual({
      cx: 0,
      cy: 0,
      halfWidth: 960,
    });
    expect(
      computeView(
        "full",
        meta({ tile_nm: [2000, 1000], anchor_nm: [100, 50] }),
      ),
    ).toEqual({ cx: 0, cy: 0, halfWidth: 1000 });
  });

  it("기준점이 타일 가장자리 근처여도 관심 영역은 타일 밖으로 나가지 않는다", () => {
    const v = computeView("roi", meta({ anchor_nm: [900, -950] }));
    expect(v.halfWidth).toBe(600);
    expect(v.cx).toBe(360);
    expect(v.cy).toBe(-360);
  });

  it("속성: 관심 영역은 항상 타일 안에 있다", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1000, max: 5000, noNaN: true }),
        fc.double({ min: 1000, max: 5000, noNaN: true }),
        fc.double({ min: -2500, max: 2500, noNaN: true }),
        fc.double({ min: -2500, max: 2500, noNaN: true }),
        fc.double({ min: 40, max: 800, noNaN: true }),
        (tx, ty, ax, ay, pitch) => {
          const m = meta({
            tile_nm: [tx, ty],
            anchor_nm: [ax, ay],
            dims: { pitch_nm: pitch, cd_nm: 30, gap_nm: null },
          });
          const v = computeView("roi", m);
          expect(v.cx - v.halfWidth).toBeGreaterThanOrEqual(-tx / 2 - 1e-9);
          expect(v.cx + v.halfWidth).toBeLessThanOrEqual(tx / 2 + 1e-9);
          expect(v.cy - v.halfWidth).toBeGreaterThanOrEqual(-ty / 2 - 1e-9);
          expect(v.cy + v.halfWidth).toBeLessThanOrEqual(ty / 2 + 1e-9);
        },
      ),
    );
  });
});

describe("viewToSourceRect", () => {
  it("전체 보기는 표시 격자 전체다", () => {
    const m = meta();
    expect(viewToSourceRect(computeView("full", m), m)).toEqual({
      sx: 0,
      sy: 0,
      sw: 216,
      sh: 216,
    });
  });

  it("관심 영역은 표시 픽셀 단위의 부분 사각형이다", () => {
    const m = meta();
    const r = viewToSourceRect(computeView("roi", m), m);
    // 표시 픽셀은 1920 / 216 nm, 표시 폭은 1200 nm다.
    expect(r.sw).toBeCloseTo(135, 9);
    expect(r.sh).toBeCloseTo(135, 9);
    expect(r.sx).toBeCloseTo(40.5, 9);
    expect(r.sy).toBeCloseTo(40.5, 9);
  });

  it("행 0이 아래(-y)이므로 +y 쪽 표시 영역은 소스의 위쪽(작은 sy)이다", () => {
    const m = meta();
    const up = viewToSourceRect({ cx: 0, cy: 300, halfWidth: 600 }, m);
    const down = viewToSourceRect({ cx: 0, cy: -300, halfWidth: 600 }, m);
    expect(up.sy).toBeCloseTo((960 - 900) / (1920 / 216), 9);
    expect(down.sy).toBeCloseTo((960 - 300) / (1920 / 216), 9);
    expect(up.sy).toBeLessThan(down.sy);
    // x는 +x가 오른쪽이다.
    const right = viewToSourceRect({ cx: 300, cy: 0, halfWidth: 600 }, m);
    const left = viewToSourceRect({ cx: -300, cy: 0, halfWidth: 600 }, m);
    expect(right.sx).toBeGreaterThan(left.sx);
  });

  it("정사각이 아닌 타일의 전체 보기는 타일과 겹치는 부분만 고른다", () => {
    const m = meta({ tile_nm: [2000, 1000], display_grid: [200, 100] });
    const v = computeView("full", m);
    const r = viewToSourceRect(v, m);
    expect(r).toEqual({ sx: 0, sy: 0, sw: 200, sh: 100 });
    // 플롯에서는 위아래가 비어 있다(정사각 플롯 안에 타일 비율을 지킨다).
    const rect = visibleRectInPlot(v, 100, m);
    expect(rect.x).toBeCloseTo(0, 9);
    expect(rect.w).toBeCloseTo(100, 9);
    expect(rect.h).toBeCloseTo(50, 9);
    expect(rect.y).toBeCloseTo(25, 9);
  });
});

describe("nmToPlot / plotToNm", () => {
  it("플롯의 위쪽이 +y이고 왼쪽이 -x다", () => {
    const v: View = { cx: 100, cy: -50, halfWidth: 600 };
    expect(nmToPlot(v, 400, 100, -50 + 600)).toEqual({ x: 200, y: 0 });
    expect(nmToPlot(v, 400, 100 - 600, -50)).toEqual({ x: 0, y: 200 });
    expect(nmToPlot(v, 400, 100 + 600, -50 - 600)).toEqual({ x: 400, y: 400 });
  });

  it("속성: plotToNm(nmToPlot(p))는 p와 같다", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -3000, max: 3000, noNaN: true }),
        fc.double({ min: -3000, max: 3000, noNaN: true }),
        fc.double({ min: 100, max: 2500, noNaN: true }),
        fc.double({ min: 100, max: 1000, noNaN: true }),
        fc.double({ min: -5000, max: 5000, noNaN: true }),
        fc.double({ min: -5000, max: 5000, noNaN: true }),
        (cx, cy, halfWidth, size, x, y) => {
          const v: View = { cx, cy, halfWidth };
          const p = nmToPlot(v, size, x, y);
          const q = plotToNm(v, size, p.x, p.y);
          expect(Math.abs(q.x - x)).toBeLessThan(1e-9);
          expect(Math.abs(q.y - y)).toBeLessThan(1e-9);
        },
      ),
    );
  });
});

describe("tileRectInPlot", () => {
  it("전체 보기에서는 플롯 전체이고, 관심 영역에서는 플롯 밖으로 넘친다", () => {
    const m = meta();
    const full = tileRectInPlot(computeView("full", m), 100, m);
    expect(full.x).toBeCloseTo(0, 9);
    expect(full.y).toBeCloseTo(0, 9);
    expect(full.w).toBeCloseTo(100, 9);
    expect(full.h).toBeCloseTo(100, 9);
    const roi = tileRectInPlot(computeView("roi", m), 100, m);
    expect(roi.w).toBeCloseTo(160, 9);
    expect(roi.x).toBeCloseTo(-30, 9);
  });
});
