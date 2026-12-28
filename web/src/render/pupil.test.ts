import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  imagesOverlap,
  isGrid,
  nearestGroups,
  onlyZero,
  outerRadius,
  passState,
  readOrders,
  sectorPath,
  smallDots,
  spectrumPixels,
  toPicture,
} from "./pupil";

/** [m, n, pass]만 다른 차수 목록. 위치는 간격 1로 둔다. */
const marks = (list: [number, number, number][]) =>
  list.map(([m, n, pass]) => ({ m, n, x: m, y: n, pass }));

describe("차수의 상태", () => {
  it("정확히 1이면 full, 정확히 0이면 blocked, 나머지는 partial이다", () => {
    expect(passState(1)).toBe("full");
    expect(passState(0)).toBe("blocked");
    for (const p of [0.3116, 0.999999, 1e-7]) {
      expect(passState(p)).toBe("partial");
    }
  });

  it("0과 1 사이의 모든 비율은 partial이다", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.double({ min: 0, max: 1, noNaN: true }),
        async (p) => {
          const want = p === 1 ? "full" : p === 0 ? "blocked" : "partial";
          expect(passState(p)).toBe(want);
        },
      ),
    );
  });
});

describe("배열 읽기", () => {
  it("여섯 수씩 [m, n, x, y, amplitude, pass]다", () => {
    const flat = new Float32Array([
      -1, 0, -1.5, 0, 0.25, 0.5, 0, 2, 0, 2.5, 0.125, 1,
    ]);
    expect(readOrders(flat)).toEqual([
      { m: -1, n: 0, x: -1.5, y: 0, pass: 0.5 },
      { m: 0, n: 2, x: 0, y: 2.5, pass: 1 },
    ]);
    expect(readOrders(new Float32Array())).toEqual([]);
  });
});

describe("그리는 방법", () => {
  it("간격이 광원 바깥 지름보다 좁으면 상이 겹친다", () => {
    // 피치 120과 70, NA 1.35, σ_out 0.9
    expect(imagesOverlap(193 / 120, 0.9 * 1.35)).toBe(true);
    expect(imagesOverlap(193 / 70, 0.9 * 1.35)).toBe(false);
    expect(imagesOverlap(2, 1)).toBe(false);
  });

  it("간격이 12px보다 좁으면 점을 작게 그린다", () => {
    expect(smallDots(0.25)).toBe(false);
    expect(smallDots(0.2499)).toBe(true);
    expect(smallDots(193 / 1000)).toBe(true);
  });

  it("광원의 바깥 반지름은 조각의 가장 큰 r_out이다", () => {
    const arc = (r_out: number) => ({
      r_in: 0,
      r_out,
      start_deg: 0,
      span_deg: 360,
    });
    expect(outerRadius([arc(0.5), arc(1.2)])).toBe(1.2);
    expect(outerRadius([])).toBe(0);
  });

  it("그림의 좌표는 1당 48px이고 가운데가 (158.5, 98.5)이며 +y가 위다", () => {
    expect(toPicture(0, 0)).toEqual({ x: 158.5, y: 98.5 });
    expect(toPicture(1, 1)).toEqual({ x: 206.5, y: 50.5 });
  });

  it("고리 조각의 경로: 원, 고리, 극", () => {
    const arcs = (d: string) => d.split("A").length - 1;
    const ring = { r_in: 0, r_out: 1, start_deg: 0, span_deg: 360 };
    expect(arcs(sectorPath(ring))).toBe(2);
    expect(arcs(sectorPath({ ...ring, r_in: 0.5 }))).toBe(4);
    // 위쪽 극(90도 둘레)은 화면에서 음의 y에 있다.
    const pole = { r_in: 0.5, r_out: 1, start_deg: 90, span_deg: 30 };
    const d = sectorPath(pole);
    expect(arcs(d)).toBe(2);
    expect(d.startsWith("M0,-48")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
  });

  it("스펙트럼의 행 0(-y)은 canvas의 마지막 행이고 크기는 불투명도다", () => {
    const pixels = spectrumPixels(new Float32Array([0, 1, 0.5, 0.25]), 2, 2);
    const alpha = [0, 1, 2, 3].map((i) => pixels[4 * i + 3]);
    expect(alpha).toEqual([128, 64, 0, 255]);
    expect([...pixels.slice(0, 3)]).toEqual([255, 255, 255]);
  });
});

describe("가까운 차수 묶음", () => {
  it("라인은 ±m끼리 묶고 가까운 것부터다", () => {
    const list = marks([
      [-3, 0, 0],
      [-1, 0, 0.3],
      [0, 0, 1],
      [1, 0, 0.3],
      [3, 0, 0],
    ]);
    expect(isGrid(list)).toBe(false);
    expect(nearestGroups(list)).toEqual([
      { m: 0, n: 0, pass: 1 },
      { m: 1, n: 0, pass: 0.3 },
      { m: 3, n: 0, pass: 0 },
    ]);
  });

  it("콘택은 (±1, 0)과 (0, ±1)을 합치지 않고 네 묶음까지다", () => {
    const list: [number, number, number][] = [];
    for (let n = -2; n <= 2; n++) {
      for (let m = -2; m <= 2; m++) {
        const pass =
          m === 0 && n === 0 ? 1 : (Math.abs(m) * 2 + Math.abs(n)) / 10;
        list.push([m, n, pass]);
      }
    }
    expect(isGrid(marks(list))).toBe(true);
    expect(nearestGroups(marks(list))).toEqual([
      { m: 0, n: 0, pass: 1 },
      { m: 1, n: 0, pass: 0.2 },
      { m: 0, n: 1, pass: 0.1 },
      { m: 1, n: 1, pass: 0.3 },
    ]);
  });

  it("0차 말고 통과하는 빛이 없는지 본다", () => {
    expect(
      onlyZero(
        marks([
          [-1, 0, 0],
          [0, 0, 1],
          [1, 0, 0],
        ]),
      ),
    ).toBe(true);
    expect(
      onlyZero(
        marks([
          [0, 0, 1],
          [1, 0, 0.001],
        ]),
      ),
    ).toBe(false);
  });
});
