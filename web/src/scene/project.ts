// 장면의 점을 장면 상자의 CSS px로 옮긴다. DOM 라벨의 자리에 쓴다(D-37).

import { type Camera, Vector3 } from "three";

export interface Projected {
  /** 왼쪽 위가 원점인 CSS px */
  x: number;
  y: number;
  /** 카메라 앞에 있다. 상자 안인지는 쓰는 쪽이 본다. */
  visible: boolean;
}

/**
 * `camera`의 `matrixWorld`는 최신이어야 한다. `point`는 바꾸지 않는다. 프레임마다 부르는 쪽은
 * `scratch`를 넘겨 벡터를 만들지 않게 한다.
 */
export function projectPoint(
  point: Vector3,
  camera: Camera,
  width: number,
  height: number,
  scratch: Vector3 = new Vector3(),
): Projected {
  scratch.copy(point).applyMatrix4(camera.matrixWorldInverse);
  // 카메라는 -z를 본다.
  const visible = scratch.z < 0;
  scratch.applyMatrix4(camera.projectionMatrix);
  return {
    x: ((scratch.x + 1) / 2) * width,
    y: ((1 - scratch.y) / 2) * height,
    visible,
  };
}

/**
 * 가운데가 (x, y)인 라벨이 `avoid`(왼쪽 위 기준의 상자)에 겹치면 그 4px 아래(`above`면 위)의 y를,
 * 아니면 y를 준다. 좁거나 낮은 화면에서 라벨이 축척 배지나 시점 버튼 밑에 깔리지 않게 한다.
 */
export function clearOf(
  x: number,
  y: number,
  label: { width: number; height: number },
  avoid: { left: number; top: number; width: number; height: number },
  above = false,
): number {
  const overlaps =
    x - label.width / 2 < avoid.left + avoid.width &&
    x + label.width / 2 > avoid.left &&
    y - label.height / 2 < avoid.top + avoid.height &&
    y + label.height / 2 > avoid.top;
  if (!overlaps) return y;
  return above
    ? avoid.top - 4 - label.height / 2
    : avoid.top + avoid.height + 4 + label.height / 2;
}

/** 라벨의 가운데 x를 상자 안에 남긴다. 양옆에 `margin`을 둔다. */
export function clampCenter(
  x: number,
  width: number,
  boxWidth: number,
  margin = 4,
): number {
  const half = width / 2 + margin;
  return Math.max(half, Math.min(boxWidth - half, x));
}

type Rect = { left: number; top: number; width: number; height: number };

/**
 * 가운데가 (x, y)인 라벨이 `taken`의 어느 것에도 겹치지 않는 가장 가까운 y. 가로는 옮기지 않는다. 그
 * 열에 빈 자리가 없으면 null이다.
 */
export function freeY(
  x: number,
  y: number,
  label: { width: number; height: number },
  taken: readonly Rect[],
  boxHeight: number,
  gap = 4,
): number | null {
  const half = label.height / 2;
  const clamp = (v: number) =>
    Math.max(half + gap, Math.min(boxHeight - half - gap, v));
  const beside = taken.filter(
    (r) =>
      x - label.width / 2 < r.left + r.width && x + label.width / 2 > r.left,
  );
  const free = (v: number) =>
    v === clamp(v) &&
    beside.every(
      (r) => v - half >= r.top + r.height + gap || v + half <= r.top - gap,
    );
  const wanted = clamp(y);
  if (free(wanted)) return wanted;
  const found = beside
    .flatMap((r) => [r.top - gap - half, r.top + r.height + gap + half])
    .filter(free)
    .sort((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];
  return found ?? null;
}

/** 카메라 뒤이거나 상자 밖인 점. 가장자리 위의 점은 안이다. */
export function outsideBox(
  at: Projected,
  width: number,
  height: number,
): boolean {
  return !at.visible || at.x < 0 || at.x > width || at.y < 0 || at.y > height;
}

export type DockDirection = "up" | "down" | "left" | "right";

/**
 * 점이 `covers`의 어느 상자 밑에 있다. 상자의 변 가운데 장면 상자의 가장자리에서 `inset` 이하로 떨어진
 * 변은 가장자리까지 넓혀, 겹침과 가장자리 사이의 좁은 틈에 든 점도 가린 것으로 센다. 0.5px은 화면에서
 * 잰 좌표의 반올림 여유다. 변 위의 점은 안이고, 크기가 없는 상자는 아무것도 가리지 않는다.
 */
export function underCover(
  at: Projected,
  covers: readonly Rect[],
  width: number,
  height: number,
  inset = 8,
): boolean {
  const reach = inset + 0.5;
  return covers.some((cover) => {
    if (cover.width <= 0 || cover.height <= 0) return false;
    const right = cover.left + cover.width;
    const bottom = cover.top + cover.height;
    return (
      at.x >= (cover.left <= reach ? 0 : cover.left) &&
      at.x <= (width - right <= reach ? width : right) &&
      at.y >= (cover.top <= reach ? 0 : cover.top) &&
      at.y <= (height - bottom <= reach ? height : bottom)
    );
  });
}

/**
 * 상자의 가운데에서 본 점의 쪽. 장면 밖의 점과 겹침 밑의 점에 쓴다. 상자의 절반으로 나눈 거리가 큰
 * 축, 곧 가운데에서 그은 선이 향하는 변이다. 카메라 뒤의 점은 투영이 가운데를 두고 뒤집히므로 다시 뒤집는다.
 */
export function dockDirection(
  at: Projected,
  width: number,
  height: number,
): DockDirection {
  const flip = at.visible ? 1 : -1;
  const across = flip * (at.x / width - 0.5);
  const along = flip * (at.y / height - 0.5);
  if (Math.abs(across) > Math.abs(along)) return across < 0 ? "left" : "right";
  return along < 0 ? "up" : "down";
}

/**
 * `start`부터 `gap` 간격으로 위에서 아래로 쌓은 자리. 라벨의 아래 끝이 `boxHeight`를 넘으면 다음 열의
 * `start`로 간다. 열마다 하나는 둔다. `y`는 라벨의 가운데다.
 */
export function dockStack(
  heights: readonly number[],
  start: number,
  boxHeight: number,
  gap = 4,
): { column: number; y: number }[] {
  let column = 0;
  let top = start;
  return heights.map((height) => {
    if (top > start && top + height > boxHeight) {
      column += 1;
      top = start;
    }
    const y = top + height / 2;
    top += height + gap;
    return { column, y };
  });
}
