import { PlaneGeometry } from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { describe, expect, it } from "vitest";
import type { ViewMeta } from "../render/view";
import { contourSegments, matchesWindow, patternSize } from "./pattern";
import { pullShader } from "./results/OverlayLines";

// 결과 무늬의 자리와 방향(SCN-02). 2D의 위쪽(+y)이 3D의 뒤쪽(-z)이고 오른쪽(+x)은 그대로라, L 형상처럼
// 대칭이 아닌 무늬가 거울로 보이지 않는다.

const meta = {
  tile_nm: [4096, 4096],
  display_grid: [1024, 1024],
  anchor_nm: [100, 200],
  boundary: "window",
  dims: { pitch_nm: null, cd_nm: 60, gap_nm: null },
} as unknown as ViewMeta;

describe("patternSize", () => {
  it("관심 영역 한 변을 무늬 단위(1 = 100 nm)로 준다", () => {
    expect(patternSize(meta)).toBe(12);
  });
});

describe("contourSegments", () => {
  // ㄴ자: 오른쪽(+x)으로 갔다가 위(+y)로 간다.
  const points = new Float32Array([100, 200, 400, 200, 400, 800]);
  const segments = contourSegments(
    points,
    new Uint32Array([0, 3]),
    { cx: 100, cy: 200 },
    100,
    0,
  );

  it("꺾은선의 이웃한 점을 선분의 쌍으로 푼다", () => {
    expect(segments).toHaveLength(2 * 2 * 3);
  });

  it("창의 중심이 원점이고 +x는 +x, +y는 -z다", () => {
    expect([...segments]).toEqual([0, 0, -0, 3, 0, -0, 3, 0, -0, 3, 0, -6]);
  });

  it("점이 하나뿐인 선과 빈 배열은 선분이 없다", () => {
    const none = new Uint32Array([0, 1]);
    expect(
      contourSegments(points, none, { cx: 0, cy: 0 }, 100, 0),
    ).toHaveLength(0);
    expect(
      contourSegments(
        new Float32Array(),
        new Uint32Array([0]),
        { cx: 0, cy: 0 },
        100,
        0,
      ),
    ).toHaveLength(0);
  });
});

describe("지도 평면의 방향", () => {
  it("x축으로 -90도 돌린 평면에서 uv (0, 0)은 왼쪽 앞(-x, +z)이다", () => {
    const plane = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const { uv, position } = plane.attributes;
    for (let i = 0; i < uv.count; i++) {
      // u가 0에서 1로 가면 웨이퍼 +x, v가 0에서 1로 가면 웨이퍼 +y(장면 -z)다.
      expect(Math.sign(position.getX(i))).toBe(uv.getX(i) * 2 - 1);
      expect(Math.sign(position.getZ(i))).toBe(1 - uv.getY(i) * 2);
    }
  });
});

describe("matchesWindow", () => {
  const view = { cx: 100, cy: 200, halfWidth: 600 };

  it("관심 영역의 창으로 읽은 컨투어만 장면에 놓는다", () => {
    expect(matchesWindow([-500, 700, -400, 800], view)).toBe(true);
    expect(matchesWindow([-2048, 2048, -2048, 2048], view)).toBe(false);
  });
});

describe("pullShader", () => {
  it("three의 선 셰이더에서 두 끝점을 카메라 쪽으로 당긴다", () => {
    const pulled = pullShader(new LineMaterial().vertexShader);
    expect(pulled).toContain("start.xyz *=");
    expect(pulled).toContain("end.xyz *=");
  });

  it("셰이더의 모양이 바뀌면 던진다", () => {
    expect(() => pullShader("void main() {}")).toThrow();
  });
});
