import { describe, expect, it } from "vitest";
import { FIELD_MM, WAFER_DIAMETER_MM } from "./dimensions";
import { fieldGrid } from "./fields";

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
