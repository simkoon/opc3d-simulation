// 코어가 준 nm 점 배열을 SVG path로 옮긴다. 좌표만 옮긴다. 임계하고 자르는 일은 코어가 했고,
// 보이는 영역 밖은 SVG가 가린다.

import { nmToPlot, type View } from "./view";

/**
 * 꺾은선 여럿의 `d`. `points`는 `[x, y, x, y, …]`(웨이퍼 nm), `offsets`는 선마다 시작 점 번호이고
 * 끝에 전체 점 수가 온다. `size`는 표시 영역 전체가 차지하는 좌표 크기다. 첫 점을 끝에 되풀이한
 * 선은 `Z`로 닫는다. 그릴 것이 없으면 빈 문자열이다.
 */
export function polylinesToPath(
  points: Float32Array,
  offsets: Uint32Array,
  view: View,
  size: { width: number; height: number },
): string {
  const commands: string[] = [];
  // 점 배열 밖을 가리키는 오프셋은 읽지 않는다(T-02.1-14).
  const count = Math.floor(points.length / 2);
  for (let line = 0; line + 1 < offsets.length; line++) {
    const start = offsets[line];
    const end = Math.min(offsets[line + 1], count);
    if (end - start < 2) continue;
    const closed =
      points[2 * start] === points[2 * end - 2] &&
      points[2 * start + 1] === points[2 * end - 1];
    for (let i = start; i < (closed ? end - 1 : end); i++) {
      // y는 히트맵과 같은 변환을 써 위가 +y다(C-03).
      const { x } = nmToPlot(view, size.width, points[2 * i], 0);
      const { y } = nmToPlot(view, size.height, 0, points[2 * i + 1]);
      commands.push(
        `${i === start ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`,
      );
    }
    if (closed) commands.push("Z");
  }
  return commands.join(" ");
}
