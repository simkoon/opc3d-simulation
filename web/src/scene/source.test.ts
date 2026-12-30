import { describe, expect, it } from "vitest";
import type { SourceArc } from "../compute/types";
import { sourceOutlines, sourceToScene } from "./source";

type Ring = [number, number][];

/** 다각형의 넓이(신발끈) */
const area = (ring: Ring) =>
  Math.abs(
    ring.reduce((sum, [x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length];
      return sum + x * v - u * y;
    }, 0),
  ) / 2;

const arc = (
  r_in: number,
  r_out: number,
  start_deg: number,
  span_deg: number,
): SourceArc => ({ r_in, r_out, start_deg, span_deg });

const expected = ({ r_in, r_out, span_deg }: SourceArc, k: number) =>
  ((Math.PI * (r_out ** 2 - r_in ** 2) * span_deg) / 360) * k ** 2;

const net = ({ outer, hole }: { outer: Ring; hole?: Ring }) =>
  area(outer) - (hole ? area(hole) : 0);

const K = 0.063;

describe("sourceOutlines", () => {
  it.each([
    ["환형 전체", arc(0.6, 0.9, 0, 360)],
    ["원형", arc(0, 0.5, 0, 360)],
    ["극 하나", arc(0.6, 0.9, -22.5, 45)],
    ["부채꼴", arc(0, 0.9, 30, 90)],
    ["넓은 호", arc(0.3, 0.9, 100, 250)],
  ])("%s의 넓이가 식과 1% 안에서 같다", (_, a) => {
    const [outline] = sourceOutlines([a], K);
    expect(Math.abs(net(outline) / expected(a, K) - 1)).toBeLessThan(0.01);
  });

  it("360도는 바깥 고리와 구멍 하나이고, 안쪽 반경이 0이면 구멍이 없다", () => {
    const [ring] = sourceOutlines([arc(0.6, 0.9, 0, 360)], K);
    expect(ring.hole).toBeDefined();
    const [disc] = sourceOutlines([arc(0, 0.9, 0, 360)], K);
    expect(disc.hole).toBeUndefined();
  });

  it("다이폴은 조각 둘, 쿼드러폴은 넷이다", () => {
    const dipole = [0, 180].map((s) => arc(0.6, 0.9, s - 20, 40));
    const quad = [45, 135, 225, 315].map((s) => arc(0.6, 0.9, s - 20, 40));
    expect(sourceOutlines(dipole, K)).toHaveLength(2);
    expect(sourceOutlines(quad, K)).toHaveLength(4);
  });

  it("+y는 장면의 뒤쪽이다: 0~90도 조각은 x >= 0, z <= 0", () => {
    const [outline] = sourceOutlines([arc(0.5, 0.9, 0, 90)], K);
    for (const point of outline.outer) {
      const [x, y, z] = sourceToScene(...point);
      expect(x).toBeGreaterThanOrEqual(-1e-12);
      expect(y).toBe(0);
      expect(z).toBeLessThanOrEqual(1e-12);
    }
  });
});
