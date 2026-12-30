// 결과 면의 둘레의 점선(02.1-UI-SPEC "상태"). 뜻은 하나다: 보이는 것이 지금 입력의 최종 결과가 아니다.
// 웨이퍼와 레티클 판은 `scene-edge`와 밝기가 비슷해 1px 점선만으로는 보이지 않는다. 결과 위의 선과 같이
// 어두운 후광을 두른다. 무늬 단위(1 = 100 nm)이고 창의 중심이 원점이다.
//
// 늘 마운트하고 `visible`만 바꾼다. 상태가 바뀔 때 GPU 자원을 만들거나 버리지 않는다.

import { useMemo } from "react";
import { LAYER_TOP, UNIT_NM } from "../coords";
import type { SceneColors } from "../tokens";
import { OverlayLines } from "./OverlayLines";

/** 테두리는 무늬보다 바깥이고 맨 위의 층보다 조금 위다. */
const OUTSET = 1.08;
const HEIGHT = (2 * LAYER_TOP) / UNIT_NM.pattern;
/** 한 변의 점선 칸 수. 칸의 반이 선이다. */
const DASHES_PER_SIDE = 16;
const WIDTH = { core: 1.5, halo: 4 };

export function ResultFrame({
  side,
  shown,
  colors,
}: {
  side: number;
  shown: boolean;
  colors: SceneColors;
}) {
  const half = (side * OUTSET) / 2;
  const segments = useMemo(() => {
    const corners = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ];
    return new Float32Array(
      corners.flatMap(([x, z], i) => {
        const [u, v] = corners[(i + 1) % corners.length];
        return [x, HEIGHT, z, u, HEIGHT, v];
      }),
    );
  }, [half]);
  const size = half / DASHES_PER_SIDE;
  return (
    <OverlayLines
      segments={segments}
      color={colors["scene-edge"]}
      haloColor={colors["overlay-halo"]}
      width={WIDTH}
      dash={{ size, gap: size }}
      order={1}
      visible={shown}
    />
  );
}
