// 장비의 부품과 정거장의 대응(D-28, 02.1-UI-SPEC "Part Selection"). 라벨 버튼(`ui/`)과 3D 형상(`scene/`)이
// 함께 쓰므로 three와 React를 가져오지 않는 여기에 둔다. 선택된 부품은 따로 저장하지 않는다. 지금 보는
// 곳(`view.at`)의 부품이다.

import type { OpticsField } from "../compute/types";
import type { StepId } from "../ui/processSteps";
import type { Station } from "./viewState";

/** 빛이 지나는 순서다. 라벨의 DOM 순서이자 Tab 순서다. */
export const PART_IDS = [
  "laser",
  "illuminator",
  "reticle",
  "lens",
  "hood",
  "stage",
] as const;

export type PartId = (typeof PART_IDS)[number];

/** 누른 곳에서 이 거리(px)를 넘게 움직였으면 선택이 아니라 회전이다. 라벨과 형상이 같다. */
export const CLICK_SLOP_PX = 6;

export function stationOfPart(id: PartId): Station {
  return id === "illuminator" ? "source" : id;
}

/** 부품이 없는 곳(장비 전체, nm와 mm의 단계)은 null이다. */
export function partOfStation(at: Station): PartId | null {
  return PART_IDS.find((id) => stationOfPart(id) === at) ?? null;
}

/** 컨트롤 한 줄 */
const row = (field: OpticsField) => `[data-region="${field}"]`;
const slider = (field: OpticsField) =>
  `[data-testid="control-${field}-slider"] [role="slider"]`;

export interface PartTarget {
  /** 모두 CSS 선택자다. 바꿀 값이 없는 부품은 비어 있고 포커스가 라벨에 남는다. */
  scroll: string | null;
  focus: string | null;
  highlight: string[];
}

const FIXED: PartTarget = { scroll: null, focus: null, highlight: [] };

/** 부품을 고르면 가는 컨트롤(02.1-UI-SPEC "부품과 가는 곳") */
export const PART_TARGETS: Record<PartId, PartTarget> = {
  laser: FIXED,
  illuminator: {
    scroll: "#illumination-group",
    focus: '#illumination-group [data-testid^="illum-"][aria-checked="true"]',
    highlight: ["#illumination-group"],
  },
  reticle: {
    scroll: "#preset-group",
    focus: '#preset-group [role="radio"][aria-checked="true"]',
    highlight: ["#preset-group", "#dims-group"],
  },
  lens: {
    scroll: row("na"),
    focus: slider("na"),
    highlight: [row("na"), row("defocus")],
  },
  hood: FIXED,
  stage: {
    scroll: row("defocus"),
    focus: slider("defocus"),
    highlight: [row("defocus"), row("dose")],
  },
};

/** 3D에서 단계를 누르면 테두리를 켜는 곳(02.1-UI-SPEC "Process Rail"). 포커스는 누른 버튼에 남는다. */
export const STEP_HIGHLIGHT: Record<StepId, string[]> = {
  source: ["#illumination-group"],
  mask: ["#preset-group"],
  pupil: [row("na"), row("defocus")],
  aerial: [row("dose")],
  wafer: ["#resist-group"],
};

/**
 * 지금 가리키는 부품. 포인터를 움직일 때마다 바뀔 수 있어 스토어에 두지 않는다. 늦게 듣는 쪽도 지금
 * 값을 받는다.
 */
function pointed() {
  let current: PartId | null = null;
  const listeners = new Set<(id: PartId | null) => void>();
  return {
    set(id: PartId | null): void {
      if (id === current) return;
      current = id;
      for (const listener of listeners) listener(id);
    },
    on(listener: (id: PartId | null) => void): () => void {
      listeners.add(listener);
      listener(current);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** 형상이나 라벨 위의 포인터. 둘의 호버가 함께 켜진다. */
export const { set: setHoverPart, on: onHoverPart } = pointed();
/** 라벨의 포커스. 형상의 모서리선이 알려 준다. */
export const { set: setFocusPart, on: onFocusPart } = pointed();

const selections = new Set<(id: PartId) => void>();

/** 부품을 골랐다. 카메라를 옮기는 것은 부른 쪽이고, 여기는 컨트롤로 가는 쪽에 알린다. */
export function selectPart(id: PartId): void {
  for (const listener of selections) listener(id);
}

export function onSelectPart(listener: (id: PartId) => void): () => void {
  selections.add(listener);
  return () => {
    selections.delete(listener);
  };
}
