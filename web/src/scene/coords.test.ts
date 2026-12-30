import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  fitRect,
  LAYER,
  UNIT_NM,
  uvToScene,
  waferToScene,
  windowUv,
} from "./coords";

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

describe("창의 점, 텍스처 좌표, 장면 좌표", () => {
  // 중심이 원점이 아닌 창. 중심을 빼는 것을 잊으면 걸린다.
  const window = { cx: 100, cy: -50, halfWidth: 600 };

  it("창의 -x, -y 끝이 (0, 0)이고 +x, +y 끝이 (1, 1)이다", () => {
    expect(windowUv(-500, -650, window)).toEqual([0, 0]);
    expect(windowUv(700, 550, window)).toEqual([1, 1]);
    expect(windowUv(100, -50, window)).toEqual([0.5, 0.5]);
    expect(windowUv(-500, 550, window)).toEqual([0, 1]);
  });

  it("uvToScene은 창의 중심을 원점에 둔 waferToScene과 같은 점이다", () => {
    for (const [x, y] of [
      [-500, -650],
      [700, 550],
      [130, 42],
      [-260, 310],
      [555, -333],
    ]) {
      const [u, v] = windowUv(x, y, window);
      const got = uvToScene(u, v, window, 100);
      const want = waferToScene(x - window.cx, y - window.cy, 0, 100);
      for (let i = 0; i < 3; i++) expect(got[i]).toBeCloseTo(want[i], 9);
    }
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

describe("fitRect", () => {
  it("정사각 창은 한 변을 채운다", () => {
    expect(fitRect(720, 720, 0.21)).toEqual({
      width: 0.21,
      height: 0.21,
      scale: 0.21 / 720,
    });
  });

  it("가로세로 비를 지킨다", () => {
    const wide = fitRect(1200, 600, 3);
    expect(wide.width).toBeCloseTo(3);
    expect(wide.height).toBeCloseTo(1.5);
    const tall = fitRect(600, 1200, 3);
    expect(tall.width).toBeCloseTo(1.5);
    expect(tall.height).toBeCloseTo(3);
  });
});
