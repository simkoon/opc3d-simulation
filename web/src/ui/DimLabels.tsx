// 치수선의 값(D-31, D-37). 장면 위에 겹치는 보통의 글자이고 포인터를 가로채지 않는다. 등록만 하면 자리는
// 장면이 투영해 쓴다. 글자는 장면이 치수에서 지어 넘긴다. `scene/`을 가져오지 않는다.

import { useLayoutEffect, useRef } from "react";
import { registerLabel } from "../state/labels";

export interface DimLabel {
  /** 치수선의 id. testid이기도 하다. */
  id: string;
  text: string;
}

function Label({ id, text }: DimLabel) {
  const element = useRef<HTMLSpanElement>(null);
  useLayoutEffect(
    () => (element.current ? registerLabel(id, element.current) : undefined),
    [id],
  );
  return (
    <span
      ref={element}
      data-testid={id}
      // 자리를 잡기 전에는 보이지 않는다. 뒤의 visibility와 transform은 LabelProjector가 쓴다.
      style={{ visibility: "hidden" }}
      className="pointer-events-none absolute top-0 left-0 rounded-sm border border-line bg-overlay-chip px-2 text-label whitespace-nowrap text-ink"
    >
      {text}
    </span>
  );
}

export function DimLabels({ labels }: { labels: readonly DimLabel[] }) {
  return labels.map((label) => <Label key={label.id} {...label} />);
}
