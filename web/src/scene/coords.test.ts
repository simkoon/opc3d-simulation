import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { LAYER, UNIT_NM, waferToScene } from "./coords";

// 웨이퍼 좌표를 장면 좌표로 옮기는 규칙(SCN-02). 2D의 위쪽(+y)이 3D의 뒤쪽(-z)이다.

describe("waferToScene", () => {
  it("[x/unit, h/unit, -y/unit]이다", () => {
    expect(waferToScene(-30, 250, 0, 100)).toEqual([-0.3, 0, -2.5]);
    expect(waferToScene(120, -60, 90, 100)).toEqual([1.2, 0.9, 0.6]);
  });

  it("XY 평면에 만든 점을 x축으로 -90도 돌린 것과 같다", () => {
    const turned = new Vector3(-0.3, 2.5, 0.9).applyAxisAngle(
      new Vector3(1, 0, 0),
      -Math.PI / 2,
    );
    const [x, y, z] = waferToScene(-30, 250, 90, 100);
    expect(turned.x).toBeCloseTo(x, 12);
    expect(turned.y).toBeCloseTo(y, 12);
    expect(turned.z).toBeCloseTo(z, 12);
  });
});

describe("층의 높이", () => {
  it("지도 < 타깃 < 컨투어이고 이웃한 층의 간격이 0보다 크다", () => {
    expect(LAYER.map).toBe(0);
    expect(LAYER.target - LAYER.map).toBeGreaterThan(0);
    expect(LAYER.contour - LAYER.target).toBeGreaterThan(0);
  });

  it("장면 단위 1은 패턴과 마스크에서 100 nm다", () => {
    expect(UNIT_NM).toEqual({ pattern: 100, mask: 100 });
  });
});
