// 웨이퍼의 둘레와 그 위의 노광 필드 배치(D-31, D-42 L3). 노광 필드 배치는 예시다. 실제 장비의 배치가 아니다. 그림에만 쓰고
// 어떤 결과에도 들어가지 않는다. three를 가져오지 않는다.

export interface Field {
  /** 필드 중심의 웨이퍼 좌표(mm). 원점은 웨이퍼의 중심이다. */
  xMm: number;
  yMm: number;
  /** 웨이퍼 가운데의 필드 */
  center: boolean;
}

/**
 * 가운데 필드의 중심을 웨이퍼 중심에 두는 격자. 네 꼭짓점이 모두 원 안에 드는 필드만 준다.
 */
export function fieldGrid(
  diameterMm: number,
  fieldMm: readonly [number, number],
): Field[] {
  const radius = diameterMm / 2;
  const [w, h] = fieldMm;
  const columns = Math.floor(radius / w);
  const rows = Math.floor(radius / h);
  const fields: Field[] = [];
  for (let j = -rows; j <= rows; j++) {
    for (let i = -columns; i <= columns; i++) {
      // 원점에서 가장 먼 꼭짓점이 안이면 넷이 모두 안이다.
      if (
        Math.hypot(Math.abs(i * w) + w / 2, Math.abs(j * h) + h / 2) > radius
      ) {
        continue;
      }
      fields.push({ xMm: i * w, yMm: j * h, center: i === 0 && j === 0 });
    }
  }
  return fields;
}

/**
 * 아래쪽(-y)에 직각 V 홈이 있는 원의 둘레. 홈의 오른쪽에서 반시계 방향으로 돌아 홈의 꼭짓점을 지나
 * 첫 점으로 닫는다. 원판의 모양과 가장자리 선이 같은 점을 쓴다. 단위는 받은 그대로다.
 */
export function waferOutline(
  radius: number,
  notchDepth: number,
  segments: number,
): [number, number][] {
  if (!(radius > 0) || !(segments > 0)) {
    throw new Error("waferOutline: 반지름과 분할 수는 0보다 커야 한다");
  }
  // 홈의 반폭은 깊이와 같다(직각 홈).
  const half = notchDepth / radius;
  const start = -Math.PI / 2 + half;
  const length = 2 * Math.PI - 2 * half;
  const points = Array.from({ length: segments + 1 }, (_, i) => {
    const angle = start + (length * i) / segments;
    return [radius * Math.cos(angle), radius * Math.sin(angle)] as [
      number,
      number,
    ];
  });
  points.push([0, -(radius - notchDepth)], [...points[0]]);
  return points;
}
