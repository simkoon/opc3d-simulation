import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { niceTicks, scaleBarLength } from "./ticks";

// 1, 2, 5 × 10^k 꼴인지(부동소수 오차는 12자리 반올림으로 흡수한다)
function isNiceStep(v: number): boolean {
  if (!(v > 0)) return false;
  const k = Math.floor(Math.log10(v) + 1e-12);
  const m = Number((v / 10 ** k).toPrecision(9));
  return m === 1 || m === 2 || m === 5;
}

function nextNiceStep(v: number): number {
  const k = Math.floor(Math.log10(v) + 1e-12);
  const m = Number((v / 10 ** k).toPrecision(9));
  const next = m === 1 ? 2 : m === 2 ? 5 : 10;
  return next * 10 ** k;
}

describe("niceTicks", () => {
  it("알려진 구간의 눈금", () => {
    expect(niceTicks(-600, 600)).toEqual([-600, -400, -200, 0, 200, 400, 600]);
    expect(niceTicks(-2048, 2048)).toEqual([-2000, -1000, 0, 1000, 2000]);
    expect(niceTicks(-960, 960)).toEqual([-500, 0, 500]);
  });

  it("퇴화한 구간에는 눈금이 없다", () => {
    expect(niceTicks(5, 5)).toEqual([]);
    expect(niceTicks(10, 0)).toEqual([]);
    expect(niceTicks(0, Number.NaN)).toEqual([]);
  });

  const interval = fc
    .tuple(
      fc.double({ min: 10, max: 10000, noNaN: true }),
      fc.double({ min: -5000, max: 5000, noNaN: true }),
    )
    .map(([width, center]) => ({
      min: center - width / 2,
      max: center + width / 2,
    }));

  it("속성: 개수 3~8, 1-2-5 간격, 간격의 정수배, 오름차순, 구간 안", () => {
    fc.assert(
      fc.property(interval, ({ min, max }) => {
        const ticks = niceTicks(min, max);
        expect(ticks.length).toBeGreaterThanOrEqual(3);
        expect(ticks.length).toBeLessThanOrEqual(8);
        const step = ticks[1] - ticks[0];
        expect(isNiceStep(step)).toBe(true);
        for (let i = 0; i < ticks.length; i++) {
          expect(ticks[i]).toBeGreaterThanOrEqual(min);
          expect(ticks[i]).toBeLessThanOrEqual(max);
          const q = ticks[i] / step;
          expect(Math.abs(q - Math.round(q))).toBeLessThan(1e-9);
          if (i > 0) expect(ticks[i]).toBeGreaterThan(ticks[i - 1]);
        }
      }),
    );
  });

  it("속성: 4~6개를 만드는 1-2-5 간격이 있으면 결과도 4~6개다", () => {
    fc.assert(
      fc.property(interval, ({ min, max }) => {
        // 가능한 모든 1-2-5 간격을 직접 세어 본다.
        let canMakeFourToSix = false;
        for (let k = -2; k <= 5; k++) {
          for (const m of [1, 2, 5]) {
            const step = m * 10 ** k;
            // 4~6개가 될 수 없는 간격(폭/간격이 3 미만이거나 8 초과)은 세지 않는다.
            const ratio = (max - min) / step;
            if (ratio < 3 || ratio > 8) continue;
            let n = 0;
            for (
              let i = Math.ceil(min / step) - 1;
              i <= Math.floor(max / step) + 1;
              i++
            ) {
              const v = Number((i * step).toPrecision(12));
              if (v >= min && v <= max) n++;
            }
            if (n >= 4 && n <= 6) canMakeFourToSix = true;
          }
        }
        const count = niceTicks(min, max).length;
        if (canMakeFourToSix) {
          expect(count).toBeGreaterThanOrEqual(4);
          expect(count).toBeLessThanOrEqual(6);
        }
      }),
    );
  });
});

describe("scaleBarLength", () => {
  it("알려진 너비의 길이", () => {
    expect(scaleBarLength(1200)).toBe(200);
    expect(scaleBarLength(4096)).toBe(500);
    expect(scaleBarLength(1920)).toBe(200);
    expect(scaleBarLength(1000)).toBe(200);
  });

  it("속성: 1-2-5 꼴이고 너비의 20% 이하이며 다음 단계는 20%를 넘는다", () => {
    fc.assert(
      fc.property(fc.double({ min: 50, max: 10000, noNaN: true }), (width) => {
        const len = scaleBarLength(width);
        expect(isNiceStep(len)).toBe(true);
        expect(len).toBeLessThanOrEqual(width / 5);
        expect(nextNiceStep(len)).toBeGreaterThan(width / 5);
      }),
    );
  });
});
