import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  anchorCursor,
  cursorFromPointer,
  cursorInView,
  type SampleMeta,
  sampleBilinear,
  stepCursor,
} from "./sample";
import { nmToPlot, type View } from "./view";

// 합성 메타: 표시 격자 8x8, 타일 80 nm -> 표시 픽셀 10 nm.
const meta: SampleMeta = {
  tile_nm: [80, 80],
  display_grid: [8, 8],
  anchor_nm: [0, 0],
};
const GW = 8;
const PX = 10;

/** 픽셀 (ix, iy)의 중심 좌표(C-04). 행 0이 가장 아래(-y)다(C-03). */
const centreX = (ix: number) => -40 + (ix + 0.5) * PX;
const centreY = (iy: number) => -40 + (iy + 0.5) * PX;

/** 값이 한눈에 보이는 배열: data[iy][ix] = 10 * iy + ix */
function indexed(): Float32Array {
  const a = new Float32Array(GW * GW);
  for (let iy = 0; iy < GW; iy++)
    for (let ix = 0; ix < GW; ix++) a[iy * GW + ix] = 10 * iy + ix;
  return a;
}

describe("sampleBilinear", () => {
  it("픽셀 중심에서는 그 픽셀의 값을 그대로 돌려준다", () => {
    const data = indexed();
    for (let iy = 0; iy < GW; iy++)
      for (let ix = 0; ix < GW; ix++) {
        expect(sampleBilinear(data, meta, centreX(ix), centreY(iy))).toBe(
          10 * iy + ix,
        );
      }
  });

  it("행 0이 가장 아래다: y가 -y쪽 끝이면 행 0의 값이다", () => {
    const data = indexed();
    expect(sampleBilinear(data, meta, centreX(3), -39)).toBe(3);
    expect(sampleBilinear(data, meta, centreX(3), 39)).toBe(73);
  });

  it("두 픽셀 중심의 한가운데에서는 두 값의 평균이다", () => {
    const data = indexed();
    // x 방향: 열 2와 열 3 사이
    expect(
      sampleBilinear(data, meta, (centreX(2) + centreX(3)) / 2, centreY(4)),
    ).toBeCloseTo((42 + 43) / 2, 6);
    // y 방향: 행 4와 행 5 사이
    expect(
      sampleBilinear(data, meta, centreX(2), (centreY(4) + centreY(5)) / 2),
    ).toBeCloseTo((42 + 52) / 2, 6);
    // 픽셀 네 개의 한가운데(원점)
    expect(sampleBilinear(data, meta, 0, 0)).toBeCloseTo(
      (33 + 34 + 43 + 44) / 4,
      6,
    );
  });

  it("타일 가장자리 반 픽셀 안쪽에서는 가장 가까운 픽셀 값으로 clamp한다", () => {
    const data = indexed();
    expect(sampleBilinear(data, meta, -40, -40)).toBe(0);
    expect(sampleBilinear(data, meta, -38, -38)).toBe(0);
    expect(sampleBilinear(data, meta, 40, 40)).toBe(77);
    expect(sampleBilinear(data, meta, 38, 38)).toBe(77);
  });

  it("타일 밖 좌표와 크기가 맞지 않는 배열은 null이다", () => {
    const data = indexed();
    expect(sampleBilinear(data, meta, 40.001, 0)).toBeNull();
    expect(sampleBilinear(data, meta, -40.001, 0)).toBeNull();
    expect(sampleBilinear(data, meta, 0, 40.001)).toBeNull();
    expect(sampleBilinear(data, meta, 0, -40.001)).toBeNull();
    expect(sampleBilinear(data, meta, Number.NaN, 0)).toBeNull();
    expect(sampleBilinear(new Float32Array(10), meta, 0, 0)).toBeNull();
  });

  it("가로와 세로 픽셀 크기가 다른 표시 격자도 각자의 픽셀로 읽는다", () => {
    const m: SampleMeta = {
      tile_nm: [60, 40],
      display_grid: [6, 2],
      anchor_nm: [0, 0],
    };
    // 픽셀 10 x 20 nm. data[iy][ix] = 100 * iy + ix
    const data = new Float32Array(12);
    for (let iy = 0; iy < 2; iy++)
      for (let ix = 0; ix < 6; ix++) data[iy * 6 + ix] = 100 * iy + ix;
    expect(sampleBilinear(data, m, -25, -10)).toBe(0);
    expect(sampleBilinear(data, m, 25, 10)).toBe(105);
    expect(sampleBilinear(data, m, 0, 0)).toBeCloseTo(52.5, 6);
  });

  it("a + b*x + c*y 꼴의 배열은 타일 안쪽 어디서나 정확하다 (속성)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.double({ min: -0.01, max: 0.01, noNaN: true }),
        fc.double({ min: -0.01, max: 0.01, noNaN: true }),
        // 첫 픽셀 중심과 마지막 픽셀 중심 사이(= 선형 보간이 정확한 구간)
        fc.double({ min: centreX(0), max: centreX(GW - 1), noNaN: true }),
        fc.double({ min: centreY(0), max: centreY(GW - 1), noNaN: true }),
        (a, b, c, x, y) => {
          const data = new Float32Array(GW * GW);
          for (let iy = 0; iy < GW; iy++)
            for (let ix = 0; ix < GW; ix++)
              data[iy * GW + ix] = a + b * centreX(ix) + c * centreY(iy);
          const v = sampleBilinear(data, meta, x, y);
          expect(v).not.toBeNull();
          expect(Math.abs((v as number) - (a + b * x + c * y))).toBeLessThan(
            1e-4,
          );
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("anchorCursor", () => {
  it("메타의 기준점 좌표를 돌려준다", () => {
    expect(anchorCursor({ ...meta, anchor_nm: [12, -34] })).toEqual({
      xNm: 12,
      yNm: -34,
    });
  });
});

describe("stepCursor", () => {
  const view: View = { cx: 0, cy: 0, halfWidth: 40 };

  it("커서가 null이면 기준점에서 시작한다", () => {
    expect(stepCursor(null, 0, 0, meta, view)).toEqual({ xNm: 0, yNm: 0 });
    expect(stepCursor(null, 1, 0, meta, view)).toEqual({ xNm: PX, yNm: 0 });
  });

  it("한 칸은 표시 픽셀 하나이고 +y가 위쪽이다", () => {
    const c = { xNm: 0, yNm: 0 };
    expect(stepCursor(c, 1, 0, meta, view)).toEqual({ xNm: 10, yNm: 0 });
    expect(stepCursor(c, -1, 0, meta, view)).toEqual({ xNm: -10, yNm: 0 });
    expect(stepCursor(c, 0, 1, meta, view)).toEqual({ xNm: 0, yNm: 10 });
    expect(stepCursor(c, 0, -3, meta, view)).toEqual({ xNm: 0, yNm: -30 });
  });

  it("결과는 표시 영역 안으로 clamp된다", () => {
    const small: View = { cx: 5, cy: -5, halfWidth: 20 };
    const c = { xNm: 20, yNm: -20 };
    expect(stepCursor(c, 10, -10, meta, small)).toEqual({
      xNm: 25,
      yNm: -25,
    });
    expect(stepCursor(c, -100, 100, meta, small)).toEqual({
      xNm: -15,
      yNm: 15,
    });
  });

  it("표시 영역이 타일보다 커도 타일 밖으로 나가지 않는다", () => {
    const big: View = { cx: 0, cy: 0, halfWidth: 100 };
    const r = stepCursor({ xNm: 30, yNm: 30 }, 50, 50, meta, big);
    expect(r).toEqual({ xNm: 40, yNm: 40 });
  });

  it("속성: 어떤 이동이든 결과가 표시 영역과 타일 안에 있다", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -40, max: 40, noNaN: true }),
        fc.double({ min: -40, max: 40, noNaN: true }),
        fc.integer({ min: -30, max: 30 }),
        fc.integer({ min: -30, max: 30 }),
        fc.double({ min: -20, max: 20, noNaN: true }),
        fc.double({ min: 1, max: 40, noNaN: true }),
        (x, y, dx, dy, cx, hw) => {
          const v: View = { cx, cy: -cx / 2, halfWidth: hw };
          const r = stepCursor({ xNm: x, yNm: y }, dx, dy, meta, v);
          expect(r.xNm).toBeGreaterThanOrEqual(Math.max(cx - hw, -40) - 1e-9);
          expect(r.xNm).toBeLessThanOrEqual(Math.min(cx + hw, 40) + 1e-9);
          expect(r.yNm).toBeGreaterThanOrEqual(
            Math.max(-cx / 2 - hw, -40) - 1e-9,
          );
          expect(r.yNm).toBeLessThanOrEqual(Math.min(-cx / 2 + hw, 40) + 1e-9);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("cursorFromPointer", () => {
  const view: View = { cx: 10, cy: -20, halfWidth: 30 };

  it("plotToNm과 같은 좌표를 돌려준다(왕복)", () => {
    fc.assert(
      fc.property(
        fc.double({ min: -30, max: 30, noNaN: true }),
        fc.double({ min: -30, max: 30, noNaN: true }),
        (xRel, yRel) => {
          const x = 10 + xRel;
          const y = -20 + yRel;
          const p = nmToPlot(view, 400, x, y);
          const c = cursorFromPointer(view, 400, p.x, p.y);
          expect(c).not.toBeNull();
          expect(Math.abs((c?.xNm ?? 1e9) - x)).toBeLessThan(1e-6);
          expect(Math.abs((c?.yNm ?? 1e9) - y)).toBeLessThan(1e-6);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("플롯의 모서리와 가운데", () => {
    expect(cursorFromPointer(view, 200, 100, 100)).toEqual({
      xNm: 10,
      yNm: -20,
    });
    expect(cursorFromPointer(view, 200, 0, 0)).toEqual({ xNm: -20, yNm: 10 });
    expect(cursorFromPointer(view, 200, 200, 200)).toEqual({
      xNm: 40,
      yNm: -50,
    });
  });

  it("플롯 밖이거나 크기가 0이면 null이다", () => {
    expect(cursorFromPointer(view, 200, -0.5, 100)).toBeNull();
    expect(cursorFromPointer(view, 200, 100, 200.5)).toBeNull();
    expect(cursorFromPointer(view, 0, 0, 0)).toBeNull();
    expect(cursorFromPointer(view, 200, Number.NaN, 5)).toBeNull();
  });
});

describe("cursorInView", () => {
  const view: View = { cx: 10, cy: -20, halfWidth: 30 };
  it("경계를 포함한 표시 영역 안이면 true다", () => {
    expect(cursorInView({ xNm: 10, yNm: -20 }, view)).toBe(true);
    expect(cursorInView({ xNm: 40, yNm: -50 }, view)).toBe(true);
    expect(cursorInView({ xNm: -20, yNm: 10 }, view)).toBe(true);
  });
  it("영역 밖이면 false다", () => {
    expect(cursorInView({ xNm: 40.01, yNm: -20 }, view)).toBe(false);
    expect(cursorInView({ xNm: 10, yNm: 10.01 }, view)).toBe(false);
    expect(cursorInView({ xNm: -20.01, yNm: -20 }, view)).toBe(false);
  });
});
