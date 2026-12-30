import { describe, expect, it } from "vitest";
import { FIELD_MM, WAFER_DIAMETER_MM } from "./dimensions";
import { fieldGrid, waferOutline } from "./fields";

const [W, H] = FIELD_MM;
const R = WAFER_DIAMETER_MM / 2;

/** 시험이 따로 센 값: 중심이 (26i, 33j)이고 네 꼭짓점이 원 안인 정수 쌍 */
function countByCorners(): number {
  let count = 0;
  for (let i = -20; i <= 20; i++) {
    for (let j = -20; j <= 20; j++) {
      const inside = [-1, 1].every((sx) =>
        [-1, 1].every(
          (sy) =>
            (W * i + (sx * W) / 2) ** 2 + (H * j + (sy * H) / 2) ** 2 <= R * R,
        ),
      );
      if (inside) count++;
    }
  }
  return count;
}

describe("fieldGrid", () => {
  const fields = fieldGrid(WAFER_DIAMETER_MM, FIELD_MM);

  it("모든 필드의 네 꼭짓점이 원 안에 있다", () => {
    for (const { xMm, yMm } of fields) {
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          expect(
            Math.hypot(xMm + (sx * W) / 2, yMm + (sy * H) / 2),
          ).toBeLessThanOrEqual(R);
        }
      }
    }
  });

  it("가운데 필드가 하나 있고 그것만 center다", () => {
    const center = fields.filter((f) => f.center);
    expect(center).toEqual([{ xMm: 0, yMm: 0, center: true }]);
  });

  it("x와 y에 대해 대칭이다", () => {
    // `+ 0`은 -0을 0으로 만든다.
    const keys = new Set(fields.map((f) => `${f.xMm},${f.yMm}`));
    for (const { xMm, yMm } of fields) {
      expect(keys).toContain(`${-xMm + 0},${yMm}`);
      expect(keys).toContain(`${xMm},${-yMm + 0}`);
    }
  });

  it("수가 따로 센 값과 같다", () => {
    expect(fields).toHaveLength(countByCorners());
    expect(new Set(fields.map((f) => `${f.xMm},${f.yMm}`)).size).toBe(
      fields.length,
    );
  });

  it("지름이 필드 대각선보다 작으면 비어 있다", () => {
    expect(fieldGrid(Math.hypot(W, H) - 0.001, FIELD_MM)).toEqual([]);
  });
});

describe("waferOutline", () => {
  const depth = 6;
  const segments = 128;
  const points = waferOutline(R, depth, segments);
  const radii = points.map(([x, y]) => Math.hypot(x, y));
  // 홈의 꼭짓점은 아래쪽(-y)의 하나다.
  const notch = points.findIndex(([, y], i) => radii[i] < R - 1e-9 && y < 0);

  it("첫 점과 끝 점이 같은 닫힌 꺾은선이다", () => {
    expect(points.length).toBeGreaterThan(segments);
    expect(points.at(-1)).toEqual(points[0]);
  });

  it("홈 밖의 점은 반지름 위에 있고 홈의 꼭짓점은 깊이만큼 안이다", () => {
    expect(notch).toBeGreaterThanOrEqual(0);
    expect(points[notch][0]).toBeCloseTo(0, 9);
    expect(points[notch][1]).toBeCloseTo(-(R - depth), 9);
    radii.forEach((radius, i) => {
      expect(radius).toBeLessThanOrEqual(R + 1e-9);
      if (i !== notch) expect(radius).toBeCloseTo(R, 9);
    });
  });

  it("홈의 반폭은 깊이 정도이고 둘레에 다른 빈 곳이 없다", () => {
    const [before, after] = [points[notch - 1], points[notch + 1] ?? points[0]];
    expect(Math.abs(before[0])).toBeCloseTo(depth, 1);
    expect(Math.abs(after[0])).toBeCloseTo(depth, 1);
    const arc = (2 * Math.PI * R) / segments;
    for (let i = 1; i < points.length; i += 1) {
      if (i === notch || i === notch + 1) continue;
      const [a, b] = [points[i - 1], points[i]];
      expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeLessThanOrEqual(arc);
    }
  });

  it.each([
    [0, 128],
    [-1, 128],
    [150, 0],
    [150, -3],
  ])("반지름 %d, 분할 수 %d이면 던진다", (radius, count) => {
    expect(() => waferOutline(radius, depth, count)).toThrow();
  });
});
