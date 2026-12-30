// 조리개 고리와 빛의 원뿔이 NA를 따르는 규칙(D-28). 고리의 가장 큰 크기는 컨트롤 사양의 최댓값에서 온다.

import { describe, expect, it } from "vitest";
import { apertureRatio, CONE_MAX_DEG, coneHalfAngleDeg } from "./beam";

/** 시험용 범위. 값은 실제 컨트롤과 달라도 된다. */
const SPEC = { min: 0.5, max: 2 };

describe("apertureRatio", () => {
  it("최댓값에서 1이고 범위 안에서는 NA에 비례한다", () => {
    expect(apertureRatio(2, SPEC)).toBe(1);
    expect(apertureRatio(1, SPEC)).toBeCloseTo(0.5, 12);
    expect(apertureRatio(1.5, SPEC)).toBeCloseTo(0.75, 12);
  });

  it("단조 증가한다", () => {
    const ratios = [0.5, 0.8, 1.1, 1.4, 1.7, 2].map(
      (na) => apertureRatio(na, SPEC) ?? Number.NaN,
    );
    expect(ratios).toEqual([...ratios].sort((a, b) => a - b));
    expect(new Set(ratios).size).toBe(ratios.length);
  });

  it("범위 밖의 값은 범위의 끝으로 당긴다", () => {
    expect(apertureRatio(9, SPEC)).toBe(1);
    expect(apertureRatio(Number.POSITIVE_INFINITY, SPEC)).toBe(1);
    expect(apertureRatio(0, SPEC)).toBeCloseTo(0.25, 12);
    expect(apertureRatio(-3, SPEC)).toBeCloseTo(0.25, 12);
  });

  it("NaN이면 null이다", () => {
    expect(apertureRatio(Number.NaN, SPEC)).toBeNull();
  });
});

describe("coneHalfAngleDeg", () => {
  it("비가 커지면 커지고 0보다 크며 가장 큰 각 이하다", () => {
    const angles = [0.1, 0.3, 0.5, 0.7, 0.9, 1].map(coneHalfAngleDeg);
    for (const [i, angle] of angles.entries()) {
      expect(angle).toBeGreaterThan(0);
      expect(angle).toBeLessThanOrEqual(CONE_MAX_DEG);
      if (i > 0) expect(angle).toBeGreaterThan(angles[i - 1]);
    }
    expect(coneHalfAngleDeg(1)).toBe(CONE_MAX_DEG);
  });
});
