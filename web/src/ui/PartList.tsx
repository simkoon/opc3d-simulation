// 장비 부품의 라벨(D-28, D-37, 02.1-UI-SPEC "Part Selection"). 장면 위에 겹치는 보통의 DOM 목록이고 빛의
// 순서가 DOM 순서이자 Tab 순서다. 자리는 장면이 프레임마다 투영해 쓴다. 3D를 누르지 않아도 여기에서
// 모든 부품에 닿는다. 600px보다 좁으면 장면에 겹치지 않고 캔버스 아래의 2열 목록이 된다(등록하지 않으므로
// 장면이 자리를 쓰지 않고 지시선도 없다). `scene/`을 가져오지 않는다.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { registerLabel } from "../state/labels";
import {
  CLICK_SLOP_PX,
  onHoverPart,
  PART_IDS,
  type PartId,
  partOfStation,
  selectPart,
  setFocusPart,
  setHoverPart,
} from "../state/parts";
import { levelOf } from "../state/viewState";
import { useSimStore } from "../store/simStore";
import { goToPart } from "./choosePart";
import { DockArrowIcon } from "./icons";
import { focusRing } from "./ParamRow";

export const PART_NAMES = {
  laser: "part.laser",
  illuminator: "part.illuminator",
  reticle: "part.reticle",
  lens: "part.lens",
  hood: "part.hood",
  stage: "part.stage",
} as const;

/** 값을 끼우지 않는 설명 */
const DESCRIPTIONS = {
  illuminator: "part.illuminator.desc",
  reticle: "part.reticle.desc",
  lens: "part.lens.desc",
  stage: "part.stage.desc",
} as const;

/** 파장과 굴절률은 코어가 준 결과의 값이다. 결과 전에는 아직 모르므로 설명이 없다. */
export function usePartDescription(id: PartId | null): string | null {
  const lambda = useSimStore((s) => s.meta?.optics.lambda_nm);
  const n = useSimStore((s) => s.meta?.optics.immersion_n);
  if (id === null) return null;
  if (id === "laser") {
    return lambda === undefined
      ? null
      : t("part.laser.desc", { lambda: formatDim(lambda) });
  }
  if (id === "hood") {
    return n === undefined ? null : t("part.hood.desc", { n: formatDim(n) });
  }
  return t(DESCRIPTIONS[id]);
}

/**
 * 고른 칸은 면과 테두리와 `accent` 글자다. 자리는 장면이 `translate`로 쓰므로 `press`의 `scale`과 겹치지
 * 않는다. 강제 색에서는 바탕이 사라져 선택을 `Highlight` 테두리로 남긴다.
 */
const buttonShape = `press h-11 cursor-pointer select-none whitespace-nowrap rounded-sm border border-line bg-overlay-chip px-2 py-0 text-label font-semibold text-ink hover:bg-raised data-hover:bg-raised aria-[current=true]:border-accent aria-[current=true]:bg-accent-soft aria-[current=true]:text-accent compact:h-6 forced-colors:aria-[current=true]:border-2 forced-colors:aria-[current=true]:border-[Highlight] ${focusRing}`;
/**
 * 점이 장면 밖인 라벨(`data-docked`)은 조용한 모양이다: 보통 굵기의 `ink-secondary`, 투명한 테두리, 앞에
 * 방향 화살표. 칩 바탕과 크기는 그대로다. 고른 칸(`aria-current`)의 모양이 앞선다.
 */
const dockedShape =
  "data-docked:flex data-docked:items-center data-docked:gap-1 not-aria-[current=true]:data-docked:border-transparent not-aria-[current=true]:data-docked:font-normal not-aria-[current=true]:data-docked:text-ink-secondary";
const labelClass = `group pointer-events-auto absolute top-0 left-0 touch-pan-y ${buttonShape} ${dockedShape}`;
const listedClass = `w-full ${buttonShape}`;

function PartLabel({
  id,
  selected,
  hovered,
  listed,
}: {
  id: PartId;
  selected: boolean;
  hovered: boolean;
  /** 캔버스 아래의 목록이다. 장면이 자리를 잡지 않는다. */
  listed: boolean;
}) {
  const element = useRef<HTMLButtonElement>(null);
  useLayoutEffect(
    () =>
      !listed && element.current
        ? registerLabel(`part-${id}`, element.current)
        : undefined,
    [id, listed],
  );
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const description = usePartDescription(id);
  const descriptionId = `part-${id}-desc`;
  return (
    <li>
      <button
        ref={element}
        type="button"
        data-testid={`part-${id}`}
        data-hover={hovered ? "" : undefined}
        aria-current={selected ? "true" : undefined}
        aria-describedby={description ? descriptionId : undefined}
        // 장면 위의 라벨은 자리를 잡기 전에는 보이지 않는다.
        style={listed ? undefined : { visibility: "hidden" }}
        // 라벨에서 시작한 끌기, 핀치, 휠은 장면이 캔버스에 넘긴다.
        data-camera-passthrough={listed ? undefined : ""}
        onPointerDown={(e) => {
          pressed.current = { x: e.clientX, y: e.clientY };
        }}
        onClick={(e) => {
          const from = pressed.current;
          pressed.current = null;
          // 키보드의 click(detail 0)은 늘 선택이다.
          if (
            e.detail > 0 &&
            from &&
            Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_SLOP_PX
          ) {
            return;
          }
          goToPart(id);
          selectPart(id);
        }}
        // 터치에는 호버가 없다.
        onPointerEnter={(e) => {
          if (e.pointerType !== "touch") setHoverPart(id);
        }}
        onPointerLeave={() => setHoverPart(null)}
        onFocus={() => setFocusPart(id)}
        onBlur={() => setFocusPart(null)}
        className={listed ? listedClass : labelClass}
      >
        {!listed && <DockArrowIcon />}
        {t(PART_NAMES[id])}
      </button>
      {description && (
        <span id={descriptionId} className="sr-only">
          {description}
        </span>
      )}
    </li>
  );
}

/** 라벨에서 부품까지의 선. 두 끝은 장면이 쓴다. */
function Leader({ id }: { id: PartId }) {
  const element = useRef<SVGLineElement>(null);
  useLayoutEffect(
    () =>
      element.current
        ? registerLabel(`part-${id}-leader`, element.current)
        : undefined,
    [id],
  );
  return (
    <line
      ref={element}
      style={{ visibility: "hidden" }}
      strokeWidth={1}
      className="stroke-scene-edge forced-colors:stroke-[CanvasText]"
    />
  );
}

function Parts({
  selected,
  listed,
}: {
  selected: PartId | null;
  listed: boolean;
}) {
  const [hovered, setHovered] = useState<PartId | null>(null);
  useEffect(() => onHoverPart(setHovered), []);
  // 다른 축척으로 가면 가리키던 것이 남지 않는다.
  useEffect(
    () => () => {
      setHoverPart(null);
      setFocusPart(null);
    },
    [],
  );
  return (
    <>
      {!listed && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full"
        >
          {PART_IDS.map((id) => (
            <Leader key={id} id={id} />
          ))}
        </svg>
      )}
      {/* 장면 위에서는 목록 자신이 자리를 갖지 않는다. 버튼의 자리는 장면 상자가 기준이다. */}
      <ul
        aria-label={t("part.list_aria")}
        className={
          listed
            ? "m-0 grid list-none grid-cols-2 gap-2 p-0"
            : "m-0 list-none p-0"
        }
      >
        {PART_IDS.map((id) => (
          <PartLabel
            key={id}
            id={id}
            selected={selected === id}
            hovered={hovered === id}
            listed={listed}
          />
        ))}
      </ul>
    </>
  );
}

/** 장비 단계에만 있다. */
export function PartList({ listed = false }: { listed?: boolean }) {
  const at = useSimStore((s) => s.view.at);
  if (levelOf(at) !== "machine") return null;
  return <Parts selected={partOfStation(at)} listed={listed} />;
}
