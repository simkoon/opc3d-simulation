// DOM 라벨을 장면의 점에 붙인다(D-37). 프레임을 그릴 때마다 점을 투영해 등록된 요소의
// `style.transform`과 `style.visibility`만 쓴다. React 상태를 바꾸지 않는다. 같은 상자에
// `data-avoid-labels`가 붙은 겹침이 있으면 라벨을 그 아래로 내리고, `data-lift-labels`가 붙은
// 겹침(표시 토글, 시점 버튼)이 있으면 그 위로 올린다.

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { Vector3 } from "three";
import { getLabels, onLabels } from "../state/labels";
import { clampCenter, clearOf, projectPoint } from "./project";

export interface Anchor {
  id: string;
  position: [number, number, number];
  /** 라벨의 왼쪽 끝을 점의 오른쪽에 둔다. 없으면 라벨의 가운데가 점이다. */
  align?: "start";
}

/** 점의 오른쪽에 두는 라벨과 점 사이 */
const START_GAP_PX = 6;

export function LabelProjector({ anchors }: { anchors: readonly Anchor[] }) {
  const invalidate = useThree((s) => s.invalidate);
  const point = useRef(new Vector3());
  const scratch = useRef(new Vector3());

  // 카메라가 쉬는 중에 라벨이나 자리가 생기면 한 프레임을 더 그린다.
  useEffect(() => onLabels(() => invalidate()), [invalidate]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 자리의 목록이 바뀌면 다시 그린다.
  useEffect(() => invalidate(), [anchors, invalidate]);

  // 컨트롤의 갱신(우선순위 -1) 다음, 그리기 직전이다.
  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld();
    for (const [id, element] of getLabels()) {
      const anchor = anchors.find((a) => a.id === id);
      const at =
        anchor &&
        projectPoint(
          point.current.set(...anchor.position),
          camera,
          size.width,
          size.height,
          scratch.current,
        );
      // 자리가 없거나, 카메라 뒤이거나, 상자 밖이면 숨긴다.
      if (
        !at?.visible ||
        at.x < 0 ||
        at.x > size.width ||
        at.y < 0 ||
        at.y > size.height
      ) {
        element.style.visibility = "hidden";
        continue;
      }
      // 좁은 상자에서 글자가 옆으로 잘리지 않게 한다.
      const shift =
        anchor?.align === "start" ? element.offsetWidth / 2 + START_GAP_PX : 0;
      const x = clampCenter(at.x + shift, element.offsetWidth, size.width);
      const size2d = {
        width: element.offsetWidth,
        height: element.offsetHeight,
      };
      const parent = element.parentElement;
      // 위쪽의 겹침(축척 배지, 상태 칩, 가운데의 말)은 위에서부터 차례로 피한다.
      let y = at.y;
      for (const avoid of parent?.querySelectorAll<HTMLElement>(
        "[data-avoid-labels]",
      ) ?? []) {
        y = clearOf(x, y, size2d, {
          left: avoid.offsetLeft,
          top: avoid.offsetTop,
          width: avoid.offsetWidth,
          height: avoid.offsetHeight,
        });
      }
      // 아래의 겹침(표시 토글, 시점 버튼)은 다른 겹침 안에 있어 화면 좌표로 잰다. 둘 다 피한다.
      for (const lift of parent?.querySelectorAll<HTMLElement>(
        "[data-lift-labels]",
      ) ?? []) {
        if (!parent) break;
        const outer = parent.getBoundingClientRect();
        const cover = lift.getBoundingClientRect();
        y = clearOf(
          x,
          y,
          size2d,
          {
            left: cover.left - outer.left - parent.clientLeft,
            top: cover.top - outer.top - parent.clientTop,
            width: cover.width,
            height: cover.height,
          },
          true,
        );
      }
      element.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
      element.style.visibility = "visible";
    }
  });
  return null;
}
