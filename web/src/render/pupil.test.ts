import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  hasUndrawnLight,
  imagedOrders,
  imagesOverlap,
  isGrid,
  MIN_SOURCE_PX,
  minStrokePx,
  nearestGroups,
  ORIGIN,
  onlyZero,
  outerRadius,
  outlinesFit,
  PICTURE,
  PX_PER_UNIT,
  passState,
  placeNames,
  readOrders,
  sectorPath,
  sectorWidthPx,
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

describe("광원의 상을 그리는 차수", () => {
  const line = marks([
    [-2, 0, 0],
    [-1, 0, 0.3],
    [0, 0, 1],
    [1, 0, 0.3],
    [2, 0, 0],
  ]);
  const grid = marks([
    [0, -1, 0.3],
    [-1, 0, 0.3],
    [0, 0, 1],
    [1, 0, 0.3],
    [0, 1, 0.3],
  ]);
  const names = (list: { m: number; n: number }[]) =>
    list.map((o) => `${o.m},${o.n}`);

  it("겹치지 않으면 모든 차수에 그린다", () => {
    expect(imagedOrders(line, 2.5, 1.2)).toEqual(line);
    expect(imagedOrders(grid, 2.5, 1.2)).toEqual(grid);
  });

  it("라인은 겹쳐도 이름이 보이는 간격이면 0차와 ±1차에 그린다. 0차가 맨 앞이다", () => {
    // 32px = 간격 2/3
    for (const spacing of [193 / 80, 193 / 120, 2 / 3]) {
      expect(names(imagedOrders(line, spacing, 1.215))).toEqual([
        "0,0",
        "-1,0",
        "1,0",
      ]);
    }
    expect(names(imagedOrders(line, 0.66, 1.215))).toEqual(["0,0"]);
  });

  it("콘택은 겹치면 0차에만 그린다", () => {
    expect(names(imagedOrders(grid, 193 / 120, 1.215))).toEqual(["0,0"]);
  });

  it("상을 그리지 않은 차수의 빛이 렌즈에 들어오는지 본다", () => {
    expect(hasUndrawnLight(line, imagedOrders(line, 193 / 120, 1.215))).toBe(
      false,
    );
    expect(hasUndrawnLight(grid, imagedOrders(grid, 193 / 120, 1.215))).toBe(
      true,
    );
    // 그리지 않은 차수가 모두 막혀 있으면 아니다.
    const blocked = grid.map((o) => ({ ...o, pass: o.m || o.n ? 0 : 1 }));
    expect(hasUndrawnLight(blocked, imagedOrders(blocked, 1, 1.215))).toBe(
      false,
    );
  });
});

describe("차수 이름의 자리", () => {
  type Box = { left: number; right: number; top: number; bottom: number };
  /** 글자가 차지하는 상자. 12px 글자를 브라우저에서 잰 크기에 여유를 둔다. */
  const textBox = (x: number, y: number, width: number): Box => ({
    left: x - width / 2,
    right: x + width / 2,
    top: y - 12,
    bottom: y + 3,
  });
  const meet = (a: Box, b: Box) =>
    a.left < b.right &&
    b.left < a.right &&
    a.top < b.bottom &&
    b.top < a.bottom;
  /** 원의 선(2px)에 닿는가: 상자에서 가장 가까운 거리와 먼 거리 사이에 반지름이 든다. */
  const touchesCircle = (b: Box, r: number) => {
    const xs = [b.left - ORIGIN.x, b.right - ORIGIN.x];
    const ys = [b.top - ORIGIN.y, b.bottom - ORIGIN.y];
    const near = (v: number[]) => Math.max(v[0], 0, -v[1]);
    const far = (v: number[]) => Math.max(Math.abs(v[0]), Math.abs(v[1]));
    return (
      Math.hypot(near(xs), near(ys)) < r + 1 &&
      Math.hypot(far(xs), far(ys)) > r - 1
    );
  };

  const lattice = (spacing: number, grid: boolean) => {
    const list = [];
    for (let n = grid ? -2 : 0; n <= (grid ? 2 : 0); n++) {
      for (let m = -3; m <= 3; m++) {
        list.push({ m, n, x: m * spacing, y: n * spacing, pass: 0.5 });
      }
    }
    return list;
  };

  it("NA 0.60~1.35, 피치 60~1000의 라인과 콘택에서 원, 점, 다른 글자와 겹치지 않는다", () => {
    const bad: string[] = [];
    for (let na100 = 60; na100 <= 135; na100++) {
      const r = (na100 / 100) * PX_PER_UNIT;
      const na = {
        left: ORIGIN.x + r * Math.SQRT1_2 + 4,
        right: ORIGIN.x + r * Math.SQRT1_2 + 4 + 47,
        top: ORIGIN.y + r * Math.SQRT1_2,
        bottom: ORIGIN.y + r * Math.SQRT1_2 + 15,
      };
      for (let pitch = 60; pitch <= 1000; pitch++) {
        for (const grid of [false, true]) {
          const spacing = 193 / pitch;
          const list = lattice(spacing, grid);
          const placed = placeNames(list, spacing, na100 / 100);
          const named =
            spacing * PX_PER_UNIT < 32
              ? [list.find((o) => o.m === 0 && o.n === 0)]
              : list.filter((o) => Math.abs(o.m) + Math.abs(o.n) <= 1);
          const visible = named.filter((o) => {
            const p = toPicture(o?.x ?? 0, o?.y ?? 0);
            return (
              p.x >= 0 &&
              p.x <= PICTURE.width &&
              p.y >= 0 &&
              p.y <= PICTURE.height
            );
          });
          const at = `NA ${na100 / 100} pitch ${pitch} ${grid ? "grid" : "line"}`;
          if (placed.length !== visible.length) bad.push(`${at}: 이름의 수`);
          const boxes = placed.map((l) =>
            textBox(l.x, l.y, l.mark.m || l.mark.n ? 26 : 18),
          );
          boxes.forEach((b, i) => {
            const { m, n } = placed[i].mark;
            const where = `${at} (${m},${n})`;
            if (touchesCircle(b, r)) bad.push(`${where}: 원`);
            if (
              b.left < 0 ||
              b.right > PICTURE.width ||
              b.top < 0 ||
              b.bottom > PICTURE.height
            )
              bad.push(`${where}: 그림 밖`);
            if (meet(b, na)) bad.push(`${where}: NA 글자`);
            if (boxes.some((other, k) => k > i && meet(b, other)))
              bad.push(`${where}: 다른 이름`);
            // 간격이 40px 아래면 높은 차수의 점까지 모두 피할 자리가 없을 수 있다. 이름이 있는 점은
            // 언제나 피한다.
            const avoid = spacing * PX_PER_UNIT < 40 ? named : list;
            const dot = avoid.some((o) => {
              const p = toPicture(o?.x ?? 0, o?.y ?? 0);
              return meet(b, {
                left: p.x - 4,
                right: p.x + 4,
                top: p.y - 4,
                bottom: p.y + 4,
              });
            });
            // 간격이 32px보다 좁으면 0차 이름만 있고 이웃 점이 그 밑에 온다. 글자 뒤의 후광이 읽게 한다.
            if (dot && spacing * PX_PER_UNIT >= 32) bad.push(`${where}: 점`);
          });
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
    expect(bad.length).toBe(0);
  });

  it("원에 걸리지 않으면 차수 점의 바깥쪽에 적는다", () => {
    const spacing = 193 / 120;
    const list = lattice(spacing, false);
    const at = (m: number) => {
      const label = placeNames(list, spacing, 1.35).find((l) => l.mark.m === m);
      if (!label) throw new Error(`${m}차의 이름이 없다`);
      return {
        x: label.x - toPicture(m * spacing, 0).x,
        y: label.y - ORIGIN.y,
      };
    };
    expect(at(1).x).toBeGreaterThan(0);
    expect(at(-1).x).toBeLessThan(0);
    expect(Math.abs(at(1).y)).toBeLessThanOrEqual(5);
    // 0차는 점 아래다.
    expect(at(0)).toEqual({ x: 0, y: 16 });
  });
});

describe("얇은 광원의 최소 그림 두께", () => {
  const ring = (sin: number, sout: number, na: number) => ({
    r_in: sin * na,
    r_out: sout * na,
    start_deg: 0,
    span_deg: 360,
  });

  it("고리의 폭은 반지름 차이이고, 극은 가운데 반지름의 호 길이와 견주어 좁은 쪽이다", () => {
    // 시그마 차 0.01은 NA 0.60에서 0.288px, 1.35에서 0.648px이다.
    expect(sectorWidthPx(ring(0.89, 0.9, 0.6))).toBeCloseTo(0.288, 6);
    expect(sectorWidthPx(ring(0.89, 0.9, 1.35))).toBeCloseTo(0.648, 6);
    // 반지름 8.64px의 15도 쐐기는 고리 방향의 폭(8.64px)보다 호(1.13px)가 좁다.
    const wedge = { r_in: 0, r_out: 0.18, start_deg: -7.5, span_deg: 15 };
    expect(sectorWidthPx(wedge)).toBeCloseTo(4.32 * (Math.PI / 12), 6);
  });

  it("최소 두께보다 좁은 만큼만 선을 더하고 보통 두께에는 더하지 않는다", () => {
    const thin = ring(0.89, 0.9, 0.6);
    expect(sectorWidthPx(thin) + minStrokePx(thin)).toBeCloseTo(
      MIN_SOURCE_PX,
      6,
    );
    expect(MIN_SOURCE_PX).toBe(1.5);
    // 기본 광학의 고리(13px)와 NA 0.60의 고리(5.8px)
    expect(minStrokePx(ring(0.7, 0.9, 1.35))).toBe(0);
    expect(minStrokePx(ring(0.7, 0.9, 0.6))).toBe(0);
  });

  it("겹친 상의 윤곽은 채움이 남을 만큼 두꺼울 때만 다시 긋는다", () => {
    // 바탕색 테두리 3px이 채움의 양쪽 1.5px을 덮는다. 4.5px이면 1.5px이 남는다.
    expect(outlinesFit([ring(0.7, 0.9, 1.35)])).toBe(true);
    expect(outlinesFit([ring(0.7, 0.9, 0.6)])).toBe(true);
    expect(outlinesFit([ring(0.89, 0.9, 1.35)])).toBe(false);
    // NA 1.35에서 시그마 차 0.07은 4.5px, 0.06은 3.9px이다.
    expect(outlinesFit([ring(0.83, 0.9, 1.35)])).toBe(true);
    expect(outlinesFit([ring(0.84, 0.9, 1.35)])).toBe(false);
  });
});
