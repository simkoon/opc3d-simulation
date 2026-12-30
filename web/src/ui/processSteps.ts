// 공정 단계의 목록과, 포커스가 들어간 영역의 단계를 고르는 순수 함수(02-UI-SPEC "Process Rail",
// D-25). 띠(ProcessRail)는 이 배열을 그릴 뿐이다. 이후 phase는 여기에 단계를 켜거나 더한다.

import type { Meta, ParamField, ResistResult, Stats } from "../compute/types";
import { formatDim, formatField, formatIntensity } from "../i18n/format";
import { presetName } from "../i18n/presets";
import { type Key, t } from "../i18n/t";

export type StepId = "source" | "mask" | "pupil" | "aerial" | "wafer";

/**
 * 화면에서 `data-region`을 가진 영역. 컨트롤 한 줄은 그 값의 이름이고 나머지는 묶음이나 패널의
 * 이름이다.
 */
export type Region =
  | ParamField
  | "preset"
  | "illumination"
  | "mask"
  | "view"
  | "aerial"
  | "cutline"
  | "pupil"
  | "resist"
  | "contour";

/** 값은 입력이 아니라 마지막으로 그려진 결과에서 읽는다(T-02-17). */
export interface StepContext {
  meta: Meta | null;
  stats: Stats | null;
  notComputed: boolean;
  /** 지금 영상의 레지스트. 계산되지 않음이거나 결과 전이면 null이다. */
  resist: Pick<ResistResult, "state"> | null;
}

/** 단계를 눌렀을 때 가는 곳. 모두 CSS 선택자다. */
export interface StepTarget {
  /** 보이게 스크롤할 영역 */
  scroll: string;
  /** 포커스를 옮길 요소 */
  focus: string;
  /** 테두리를 잠깐 켤 영역 */
  highlight: string[];
}

export interface ProcessStep {
  id: StepId;
  name: Key;
  value: (context: StepContext) => string;
  target: StepTarget;
  /** 계산 결과가 있어야 빛이 닿는 단계다. 띠의 광축이 여기까지 켜질지를 정한다. */
  result?: true;
}

const none = () => t("compute.none");

function sourceValue({ meta }: StepContext): string {
  if (!meta) return none();
  const { shape, sigma_in, sigma_out } = meta.optics;
  const out = formatField(sigma_out, 2);
  return sigma_in === null
    ? t("rail.source.disk", { out })
    : t("rail.source.ring", {
        shape: t(`shape.${shape}`),
        in: formatField(sigma_in, 2),
        out,
      });
}

function maskValue({ meta }: StepContext): string {
  if (!meta) return none();
  const { pitch_nm, cd_nm, gap_nm } = meta.dims;
  const cd = formatDim(cd_nm ?? Number.NaN);
  let dims = t("rail.mask.cd", { cd });
  if (gap_nm !== null) {
    dims = t("rail.mask.cd_gap", { cd, gap: formatDim(gap_nm) });
  } else if (pitch_nm !== null) {
    dims = t("rail.mask.pitch_cd", { pitch: formatDim(pitch_nm), cd });
  }
  return t("rail.mask.value", { preset: presetName(meta.preset), dims });
}

function pupilValue({ meta }: StepContext): string {
  if (!meta) return none();
  return t("rail.pupil.value", {
    na: formatField(meta.optics.na, 2),
    f: formatDim(meta.optics.defocus_nm),
  });
}

function aerialValue({ stats, notComputed }: StepContext): string {
  if (notComputed) return t("status.not_computed");
  if (!stats) return none();
  return t("rail.aerial.value", {
    min: formatIntensity(stats.min),
    max: formatIntensity(stats.max),
  });
}

function waferValue({ meta, notComputed, resist }: StepContext): string {
  if (notComputed) return t("status.not_computed");
  if (!meta || !resist) return none();
  if (resist.state === "all_resist") return t("rail.wafer.all_resist");
  if (resist.state === "all_removed") return t("rail.wafer.all_removed");
  return t("rail.wafer.value", {
    s: formatDim(meta.diffusion_nm),
    d: formatField(meta.optics.dose, 2),
  });
}

/** 빛이 지나는 순서다(D-25). */
export const PROCESS_STEPS: ProcessStep[] = [
  {
    id: "source",
    name: "rail.source",
    value: sourceValue,
    target: {
      scroll: "#optics-group",
      focus: '#illumination-group [data-testid^="illum-"][aria-checked="true"]',
      highlight: ["#illumination-group", "#pupil-panel"],
    },
  },
  {
    id: "mask",
    name: "rail.mask",
    value: maskValue,
    target: {
      scroll: "#mask-panel",
      focus: "#mask-title",
      highlight: ["#mask-panel", "#preset-group"],
    },
  },
  {
    id: "pupil",
    name: "rail.pupil",
    value: pupilValue,
    target: {
      scroll: "#pupil-panel",
      focus: "#pupil-title",
      highlight: ["#pupil-panel"],
    },
  },
  {
    id: "aerial",
    name: "rail.aerial",
    value: aerialValue,
    result: true,
    target: {
      scroll: "#aerial-panel",
      focus: "#aerial-title",
      highlight: ["#aerial-panel"],
    },
  },
  {
    id: "wafer",
    name: "rail.wafer",
    value: waferValue,
    result: true,
    // 2D에는 웨이퍼 패널이 없다. 인쇄 컨투어를 말하는 범례 줄이 웨이퍼 정거장이다(D-31).
    target: {
      scroll: "#aerial-panel",
      focus: "#contour-key",
      highlight: ["#aerial-panel", "#cutline-panel", "#resist-group"],
    },
  },
];

const REGION_STEP: Record<Region, StepId> = {
  illumination: "source",
  sigma_out: "source",
  sigma_in: "source",
  pole_angle: "source",
  na: "pupil",
  defocus: "pupil",
  pupil: "pupil",
  preset: "mask",
  pitch: "mask",
  cd: "mask",
  gap: "mask",
  mask: "mask",
  dose: "aerial",
  diffusion: "wafer",
  resist: "wafer",
  contour: "wafer",
  view: "aerial",
  aerial: "aerial",
  cutline: "aerial",
};

/** 그 영역에 포커스가 들어갔을 때의 단계. 표에 없으면 null이고 지금 단계를 바꾸지 않는다. */
export function stepOfRegion(region: string | null | undefined): StepId | null {
  return region && Object.hasOwn(REGION_STEP, region)
    ? REGION_STEP[region as Region]
    : null;
}
