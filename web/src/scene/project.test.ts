import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  clampCenter,
  clearOf,
  dockDirection,
  dockStack,
  freeY,
  outsideBox,
  projectPoint,
  underCover,
} from "./project";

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

describe("outsideBox", () => {
  const at = (x: number, y: number, visible = true) => ({ x, y, visible });

  it("상자 밖의 점과 카메라 뒤의 점은 참이다", () => {
    expect(outsideBox(at(-1, 100), W, H)).toBe(true);
    expect(outsideBox(at(W + 1, 100), W, H)).toBe(true);
    expect(outsideBox(at(100, -1), W, H)).toBe(true);
    expect(outsideBox(at(100, H + 1), W, H)).toBe(true);
    expect(outsideBox(at(100, 100, false), W, H)).toBe(true);
  });

  it("안의 점과 가장자리 위의 점은 거짓이다", () => {
    expect(outsideBox(at(100, 100), W, H)).toBe(false);
    for (const [x, y] of [
      [0, 0],
      [W, H],
      [0, H],
      [W, 0],
    ]) {
      expect(outsideBox(at(x, y), W, H)).toBe(false);
    }
  });
});

describe("dockDirection", () => {
  const towards = (x: number, y: number, z: number) =>
    dockDirection(project(x, y, z), W, H);

  it("상자의 가운데에서 더 많이 벗어난 축의 쪽이다", () => {
    expect(towards(20, 1, 0)).toBe("right");
    expect(towards(-20, 1, 0)).toBe("left");
    expect(towards(1, 20, 0)).toBe("up");
    expect(towards(1, -20, 0)).toBe("down");
  });

  it("상자의 가로세로 비를 따른다(상자의 어느 변을 넘는지)", () => {
    // 가운데에서 가로 500, 세로 400이다. 세로가 상자의 절반(250)을 더 크게 넘는다.
    expect(
      dockDirection({ x: W / 2 + 500, y: H / 2 + 400, visible: true }, W, H),
    ).toBe("down");
  });

  it("상자 안의 점도 가운데에서 본 쪽이다", () => {
    const inside = (x: number, y: number) =>
      dockDirection({ x, y, visible: true }, W, H);
    expect(inside(20, H / 2 + 10)).toBe("left");
    expect(inside(W / 2 - 10, H - 20)).toBe("down");
  });

  it("카메라 뒤의 점도 그 점이 실제로 있는 쪽이다", () => {
    // 카메라는 z = 10에서 -z를 본다. z = 20은 뒤다. 투영한 좌표는 뒤집혀 있다.
    expect(towards(5, 0, 20)).toBe("right");
    expect(towards(-5, 0, 20)).toBe("left");
    expect(towards(0, 5, 20)).toBe("up");
    expect(towards(0, -5, 20)).toBe("down");
  });
});

describe("underCover", () => {
  const at = (x: number, y: number) => ({ x, y, visible: true });
  const rect = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
  });
  const under = (x: number, y: number, ...covers: ReturnType<typeof rect>[]) =>
    underCover(at(x, y), covers, W, H);

  const middle = rect(100, 100, 200, 50);

  it("겹침 안의 점은 참이고 어느 겹침에도 들지 않는 점은 거짓이다", () => {
    expect(under(150, 120, middle)).toBe(true);
    expect(under(50, 50, middle)).toBe(false);
    expect(under(500, 300, middle, rect(480, 280, 40, 40))).toBe(true);
    expect(under(150, 120)).toBe(false);
  });

  it("변 위의 점은 안이다", () => {
    for (const [x, y] of [
      [100, 100],
      [300, 150],
      [100, 150],
      [200, 100],
    ]) {
      expect(under(x, y, middle), `${x},${y}`).toBe(true);
    }
  });

  it("모서리의 겹침과 상자 가장자리 사이의 8px 틈에 든 점도 가린 것이다", () => {
    // 왼쪽과 아래가 가장자리에서 8px이다(표시 토글의 자리).
    const toggle = rect(8, H - 44, 120, 36);
    expect(under(3, H - 30, toggle)).toBe(true);
    expect(under(50, H - 3, toggle)).toBe(true);
    expect(under(3, H - 3, toggle)).toBe(true);
    // 오른쪽과 위도 같다(상태 칩의 자리).
    const chip = rect(W - 108, 8, 100, 30);
    expect(under(W - 3, 20, chip)).toBe(true);
    expect(under(W - 50, 3, chip)).toBe(true);
  });

  it("크기가 없는 상자는 아무것도 가리지 않는다", () => {
    // 화면에 없는 요소의 상자다. 원점의 점도 가리지 않는다.
    expect(under(0, 0, rect(0, 0, 0, 0))).toBe(false);
  });

  it("가장자리에서 9px 떨어진 변은 넓히지 않는다", () => {
    const off = rect(9, H - 45, 120, 36);
    expect(under(4, H - 30, off)).toBe(false);
    expect(under(50, H - 4, off)).toBe(false);
    expect(under(9, H - 30, off)).toBe(true);
  });

  it("가운데 아래의 겹침은 아래로만 넓어진다", () => {
    const bar = rect(300, H - 44, 200, 36);
    expect(under(400, H - 3, bar)).toBe(true);
    expect(under(400, H - 45, bar)).toBe(false);
    expect(under(299, H - 30, bar)).toBe(false);
    expect(under(501, H - 30, bar)).toBe(false);
  });
});

describe("dockStack", () => {
  it("시작 y부터 4px 간격으로 쌓은 가운데 y를 준다", () => {
    expect(dockStack([20, 40, 20], 50, 500)).toEqual([
      { column: 0, y: 60 },
      { column: 0, y: 94 },
      { column: 0, y: 128 },
    ]);
  });

  it("상자의 높이를 넘는 것부터는 다음 열의 시작으로 넘긴다", () => {
    // 첫 열: 50~90, 94~134. 셋째는 138~178이 160을 넘는다.
    expect(dockStack([40, 40, 40, 40, 40], 50, 160)).toEqual([
      { column: 0, y: 70 },
      { column: 0, y: 114 },
      { column: 1, y: 70 },
      { column: 1, y: 114 },
      { column: 2, y: 70 },
    ]);
  });

  it("아래 끝이 높이와 같으면 그 열에 남는다", () => {
    expect(dockStack([40, 40], 0, 84)).toEqual([
      { column: 0, y: 20 },
      { column: 0, y: 64 },
    ]);
  });

  it("한 칸도 안 들어가는 높이에서도 열마다 하나는 둔다", () => {
    expect(dockStack([40, 40], 50, 60)).toEqual([
      { column: 0, y: 70 },
      { column: 1, y: 70 },
    ]);
  });
});
