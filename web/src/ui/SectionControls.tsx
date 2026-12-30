// 단면의 토글, 컷라인 방향과 위치(SCN-04, D-27). 인쇄 패턴의 레지스트 표시에만 있고 표시 토글 옆에 겹친다.
// 좁거나 낮은 화면에서는 방향과 위치가 범례처럼 장면 상자 아래로 간다(02.1-UI-SPEC "다른 폭"). 거기에서
// 겹치면 세 줄이 되어 입체를 덮는다. 방향과 위치는 2D의 컷라인 그 자체다(`setCutOrientation`, `moveCutline`). 구간의 수만 화면에 보이지 않는
// 문장으로 말하고 폭은 어디에도 적지 않는다(CD는 Phase 3). `scene/`을 가져오지 않는다.

import { Toggle, ToggleGroup } from "radix-ui";
import type { CutOrientation } from "../compute/types";
import { formatDim } from "../i18n/format";
import { t } from "../i18n/t";
import { cutRange } from "../render/cutline";
import { computeView } from "../render/view";
import { levelOf } from "../state/viewState";
import { getCut, roiCut, selectCutLive, useSimStore } from "../store/simStore";
import { STEP_NM } from "./CutlineGraph";
import { NumberField } from "./NumberField.tsx";
import { useRoomy } from "./SceneStatus";
import { toggleItemClass } from "./ViewToolbar";

const ORIENTATIONS = ["horizontal", "vertical"] as const;
const LABELS = {
  horizontal: "cutline.horizontal",
  vertical: "cutline.vertical",
} as const;
const TEST_IDS = {
  horizontal: "section-horizontal",
  vertical: "section-vertical",
} as const;

/** 문장의 id. 방향과 위치가 장면 상자 밖에 있어도 같은 문장을 가리킨다. */
const SENTENCE_ID = "section-sentence";

/**
 * 단면의 문장: 어느 선의 단면이고 레지스트가 남는 구간이 몇 곳인가. 워커의 답이 올 때 다시 읽는다.
 * 계산되지 않음에서는 단면을 그리지 않으므로 문장도 없다. 지난 표본의 구간 수를 읽지 않는다.
 */
function useSentence(): string | null {
  useSimStore((s) => s.cutVersion);
  useSimStore((s) => s.resultVersion);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  const cut = getCut();
  if (!cut || notComputed) return null;
  // `intervals`는 `from, to` 쌍을 이어 붙인 배열이라 구간의 수는 길이의 절반이다.
  return t("section.sr", {
    axis: cut.orientation === "horizontal" ? "y" : "x",
    v: formatDim(cut.positionNm),
    n: String(cut.intervals.length / 2),
  });
}

/**
 * 방향 토글과 위치 입력. 단면이 켜졌을 때만 있다. 보이는 값은 단면의 평면과 같은 `roiCut`이다: 2D의 "계산
 * 타일 전체"에서 창 밖에 둔 선은 창의 끝을 말하고(스토어의 값은 그대로다), 새 패턴의 결과를 기다리는
 * 동안에는 그려 둔 표본의 선을 말한다. 그 선은 지금 패턴의 것이 아니라서 그동안에는 고치지 못한다.
 */
function CutControls() {
  const meta = useSimStore((s) => s.meta);
  const cutline = useSimStore((s) => s.cutline);
  const live = useSimStore(selectCutLive);
  // 표본 배열은 React 상태가 아니다. 두 번호가 새 표본을 알린다.
  useSimStore((s) => s.resultVersion);
  useSimStore((s) => s.cutVersion);
  const cut = roiCut(cutline, live, getCut(), meta);
  const moveCutline = useSimStore((s) => s.moveCutline);
  const setCutOrientation = useSimStore((s) => s.setCutOrientation);
  if (!meta || !cut) return null;
  const horizontal = cut.orientation === "horizontal";
  // 위치가 움직이는 축은 선의 방향과 수직이다. 3D의 창은 늘 관심 영역이다.
  const [min, max] = cutRange(
    { ...cut, orientation: horizontal ? "vertical" : "horizontal" },
    computeView("roi", meta),
  );
  const label = t("cutline.position", { axis: horizontal ? "y" : "x" });
  return (
    <div
      data-lift-labels
      className="pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <ToggleGroup.Root
        type="single"
        value={cut.orientation}
        // 고른 칸을 다시 눌러 빈 값이 오면 무시한다(선택 해제 불가).
        onValueChange={(value) => {
          const next = ORIENTATIONS.find(
            (o): o is CutOrientation => o === value,
          );
          if (next && live) setCutOrientation(next);
        }}
        aria-label={t("cutline.group")}
        className="flex rounded-sm bg-overlay-chip"
      >
        {ORIENTATIONS.map((o) => (
          <ToggleGroup.Item
            key={o}
            value={o}
            data-testid={TEST_IDS[o]}
            aria-disabled={live ? undefined : "true"}
            className={toggleItemClass}
          >
            {t(LABELS[o])}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
      <div className="flex items-center gap-2 rounded-sm bg-overlay-chip px-2">
        <label htmlFor="section-position" className="text-label font-semibold">
          {label}
        </label>
        <NumberField
          id="section-position"
          testId="section-position-input"
          ariaLabel={label}
          describedBy={SENTENCE_ID}
          value={cut.position_nm}
          step={STEP_NM}
          digits={null}
          signed
          limits={{ min, max }}
          disabled={!live}
          onCommit={moveCutline}
        />
        <span className="text-label text-ink-secondary">
          {t("control.unit")}
        </span>
      </div>
    </div>
  );
}

/** 단면이 있는 곳: 인쇄 패턴의 레지스트 표시 */
const useSectionShown = () =>
  useSimStore(
    (s) => levelOf(s.view.at) === "pattern" && s.view.show === "resist",
  );

/** 좁거나 낮은 화면에서 장면 상자 아래에 두는 방향과 위치 */
export function SectionBelow() {
  const shown = useSectionShown();
  const section = useSimStore((s) => s.view.section);
  const roomy = useRoomy();
  return shown && section && !roomy ? <CutControls /> : null;
}

export function SectionControls() {
  const shown = useSectionShown();
  const roomy = useRoomy();
  const section = useSimStore((s) => s.view.section);
  const setSection = useSimStore((s) => s.setSection);
  const sentence = useSentence();
  if (!shown) return null;
  return (
    <>
      <div
        data-lift-labels
        className="pointer-events-auto w-fit rounded-sm bg-overlay-chip"
      >
        <Toggle.Root
          data-testid="section-toggle"
          pressed={section}
          onPressedChange={setSection}
          aria-describedby={SENTENCE_ID}
          className={toggleItemClass}
        >
          {t("section.toggle")}
        </Toggle.Root>
      </div>
      {section && roomy && <CutControls />}
      <p id={SENTENCE_ID} className="sr-only">
        {section ? sentence : null}
      </p>
    </>
  );
}
