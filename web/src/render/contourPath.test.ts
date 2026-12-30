import { describe, expect, it } from "vitest";
import { polylinesToPath } from "./contourPath";
import type { View } from "./view";

// 관심 영역 반폭 100 nm를 플롯 1000으로 그린다. 1 nm가 5다.
const view: View = { cx: 0, cy: 0, halfWidth: 100 };
const size = { width: 1000, height: 1000 };
const path = (points: number[], offsets: number[], at: View = view) =>
  polylinesToPath(
    new Float32Array(points),
    new Uint32Array(offsets),
    at,
    size,
  );

describe("polylinesToPath", () => {
  it("한 변 100 nm의 닫힌 정사각형은 M L L L Z이고 nm의 +y가 위쪽이다", () => {
    // 반시계: 왼쪽 아래에서 시작해 첫 점을 끝에 되풀이한다.
    const square = [-50, -50, 50, -50, 50, 50, -50, 50, -50, -50];
    expect(path(square, [0, 5])).toBe(
      "M 250.00 750.00 L 750.00 750.00 L 750.00 250.00 L 250.00 250.00 Z",
    );
  });

  it("열린 선은 닫지 않고, 여러 선은 차례로 잇는다", () => {
    expect(path([0, 0, 10, 0, 0, 20, 0, 40], [0, 2, 4])).toBe(
      "M 500.00 500.00 L 550.00 500.00 M 500.00 400.00 L 500.00 300.00",
    );
  });

  it("표시 영역의 중심이 옮겨지면 좌표도 옮겨진다. 영역 밖의 점도 버리지 않는다", () => {
    expect(
      path([0, 0, 500, 0], [0, 2], { cx: 100, cy: 0, halfWidth: 100 }),
    ).toBe("M 0.00 500.00 L 2500.00 500.00");
  });

  it("빈 입력은 빈 문자열이다", () => {
    expect(path([], [0])).toBe("");
    expect(path([], [])).toBe("");
  });

  it("T-02.1-14: 점 배열 밖을 가리키는 오프셋은 읽지 않는다", () => {
    expect(path([0, 0, 10, 0], [0, 9])).toBe(
      "M 500.00 500.00 L 550.00 500.00",
    );
    expect(path([0, 0, 10, 0], [0, 2, 9])).toBe(
      "M 500.00 500.00 L 550.00 500.00",
    );
  });
});
