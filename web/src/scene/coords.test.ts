import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { OVERLAY_WIDTHS } from "../ui/PlotInteraction";
import {
  fitRect,
  LAYER,
  LAYER_STEP,
  LAYER_TOP,
  OVERLAY_3D,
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
  it("지도 < 컨투어 < 타깃이고 이웃한 층의 간격이 0보다 크다", () => {
    expect(LAYER.map).toBe(0);
    expect(LAYER.contour - LAYER.map).toBeGreaterThan(0);
    expect(LAYER.target - LAYER.contour).toBeGreaterThan(0);
  });

  it("선의 높이가 아닌 곳의 거리는 전과 같은 수다", () => {
    // 판을 내리는 거리와 남은 레지스트를 올리는 거리(1 nm), 테두리 높이의 기준(2 nm)
    const levels = Object.values(LAYER).sort((a, b) => a - b);
    const steps = levels.slice(1).map((level, i) => level - levels[i]);
    expect(LAYER_STEP).toBe(Math.min(...steps));
    expect(LAYER_STEP).toBe(1);
    expect(LAYER_TOP).toBe(Math.max(...levels));
    expect(LAYER_TOP).toBe(2);
  });

  it("타깃은 컨투어보다 가늘고 뒤에 그려진다", () => {
    // 같은 자리여도 둘 다 보인다(D-42 L9). 컨투어는 2D와 같은 굵기다.
    const { target, contour, order } = OVERLAY_3D;
    expect(target.core).toBeLessThan(contour.core);
    expect(target.halo).toBeLessThan(contour.halo);
    expect(contour).toEqual(OVERLAY_WIDTHS.contour);
    // 컨투어의 심(order.contour + 1)보다 타깃의 후광(order.target)이 뒤다.
    expect(order.target).toBeGreaterThan(order.contour + 1);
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
