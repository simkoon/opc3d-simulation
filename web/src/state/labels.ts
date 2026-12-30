// 장면 위에 겹치는 DOM 라벨의 등록부(D-37). DOM은 `ui/`가 그리고 자리는 `scene/`이 프레임마다
// 쓴다. 프레임마다 읽으므로 React 상태에 넣지 않는다. three를 가져오지 않는다.

/** 글자 상자이거나 부품 라벨의 지시선(SVG)이다. */
export type LabelElement = HTMLElement | SVGElement;

const labels = new Map<string, LabelElement>();
const listeners = new Set<() => void>();

export function registerLabel(id: string, element: LabelElement): () => void {
  labels.set(id, element);
  for (const listener of listeners) listener();
  return () => {
    // 같은 id를 새 요소가 가져갔으면 그것은 둔다.
    if (labels.get(id) === element) labels.delete(id);
  };
}

export function getLabels(): ReadonlyMap<string, LabelElement> {
  return labels;
}

/** 새 라벨이 등록될 때 부른다. demand 루프가 쉬는 중이면 한 프레임을 더 그려야 자리를 잡는다. */
export function onLabels(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
