import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { clampCenter, clearOf, freeY, projectPoint } from "./project";

const W = 800;
const H = 500;

/** (0, 0, 10)에서 원점을 보는 카메라 */
function camera() {
  const c = new PerspectiveCamera(35, W / H, 0.1, 100);
  c.position.set(0, 0, 10);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

const project = (x: number, y: number, z: number) =>
  projectPoint(new Vector3(x, y, z), camera(), W, H);

describe("projectPoint", () => {
  it("카메라가 보는 점은 상자의 가운데다", () => {
    const p = project(0, 0, 0);
    expect(p.visible).toBe(true);
    expect(p.x).toBeCloseTo(W / 2, 6);
    expect(p.y).toBeCloseTo(H / 2, 6);
  });

  it("오른쪽의 점은 x가 크고 위의 점은 y가 작다(CSS 좌표)", () => {
    expect(project(1, 0, 0).x).toBeGreaterThan(W / 2);
    expect(project(0, 1, 0).y).toBeLessThan(H / 2);
  });

  it("카메라 뒤의 점은 보이지 않는다", () => {
    expect(project(0, 0, 20).visible).toBe(false);
  });

  it("넘긴 임시 벡터를 쓰고 점은 바꾸지 않는다", () => {
    const point = new Vector3(1, 2, 3);
    const scratch = new Vector3();
    projectPoint(point, camera(), W, H, scratch);
    expect(point.toArray()).toEqual([1, 2, 3]);
    expect(scratch.lengthSq()).toBeGreaterThan(0);
  });
});

describe("clearOf", () => {
  const badge = { left: 8, top: 8, width: 200, height: 40 };
  const size = { width: 100, height: 20 };

  it("겹치지 않으면 그대로다", () => {
    expect(clearOf(300, 20, size, badge)).toBe(20);
    expect(clearOf(100, 80, size, badge)).toBe(80);
  });

  it("겹치면 피할 상자의 4px 아래로 내린다", () => {
    // 아래 끝 48 + 4 + 높이의 절반 10
    expect(clearOf(100, 30, size, badge)).toBe(62);
    expect(clearOf(240, 50, size, badge)).toBe(62);
  });
});

describe("clampCenter", () => {
  it("상자 안의 가운데는 그대로 두고 밖이면 가장자리에서 여유만큼 안으로 당긴다", () => {
    expect(clampCenter(200, 100, 400)).toBe(200);
    expect(clampCenter(390, 100, 400)).toBe(346);
    expect(clampCenter(10, 100, 400)).toBe(54);
  });
});

describe("clearOf의 above", () => {
  const label = { width: 100, height: 20 };
  const cover = { left: 250, top: 260, width: 100, height: 140 };

  it("겹치는 라벨을 상자의 4px 위로 올리고 겹치지 않으면 그대로 둔다", () => {
    expect(clearOf(260, 280, label, cover, true)).toBe(246);
    expect(clearOf(100, 280, label, cover, true)).toBe(280);
  });
});

describe("freeY", () => {
  const size = { width: 80, height: 20 };
  const box = (left: number, top: number) => ({
    left,
    top,
    width: 80,
    height: 20,
  });

  it("겹치는 것이 없으면 바라는 자리다", () => {
    expect(freeY(100, 50, size, [box(300, 40)], 400)).toBe(50);
  });

  it("겹치면 가까운 쪽으로 위나 아래에 선다", () => {
    expect(freeY(100, 52, size, [box(60, 40)], 400)).toBe(74);
    expect(freeY(100, 48, size, [box(60, 40)], 400)).toBe(26);
  });

  it("쌓인 것들 너머의 첫 빈 자리다", () => {
    expect(freeY(100, 52, size, [box(60, 40), box(60, 64)], 400)).toBe(26);
  });

  it("그 열이 다 찼으면 null이다", () => {
    const tall = { left: 60, top: 0, width: 80, height: 400 };
    expect(freeY(100, 50, size, [tall], 400)).toBeNull();
    expect(freeY(300, 50, size, [tall], 400)).toBe(50);
  });

  it("상자 밖으로 나가지 않는다", () => {
    expect(freeY(100, -30, size, [], 400)).toBe(14);
    expect(freeY(100, 500, size, [], 400)).toBe(386);
    expect(freeY(100, 12, size, [box(60, 8)], 400)).toBe(42);
  });
});
