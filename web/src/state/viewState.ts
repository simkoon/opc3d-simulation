// 무엇을 어떻게 보는가: 화면, 보는 곳, 표시, 단면의 허용 값과 단계·축척의 대응(D-29,
// 02.1-UI-SPEC "Scale Ladder"). 계산에 들어가지 않는다. 장면, 단계 띠, URL이 함께 쓰므로 three를
// 가져오지 않는 여기에 둔다.

import type { StepId } from "../ui/processSteps";

export const SCREENS = ["3d", "2d"] as const;
/** 카메라가 서는 곳. 순서는 02.1-UI-SPEC의 URL 표다. */
export const STATIONS = [
  "overview",
  "laser",
  "source",
  "reticle",
  "lens",
  "hood",
  "stage",
  "mask",
  "wafer",
  "field",
  "pattern",
] as const;
/** 축척 단계. 순서는 사다리의 순서(빛의 순서)다. */
export const LEVELS = [
  "machine",
  "mask",
  "wafer",
  "field",
  "pattern",
] as const;
/** 인쇄 패턴에 무엇을 보이는가 */
export const SHOWS = ["light", "resist"] as const;

export type Screen = (typeof SCREENS)[number];
export type Station = (typeof STATIONS)[number];
export type Level = (typeof LEVELS)[number];
export type Show = (typeof SHOWS)[number];

export interface ViewState {
  screen: Screen;
  at: Station;
  show: Show;
  section: boolean;
}

export const DEFAULT_VIEW: Readonly<ViewState> = Object.freeze({
  screen: "3d",
  at: "overview",
  show: "light",
  section: false,
});

/** 장비 밖의 정거장은 축척 단계와 이름이 같다. */
export function levelOf(at: Station): Level {
  switch (at) {
    case "mask":
    case "wafer":
    case "field":
    case "pattern":
      return at;
    default:
      return "machine";
  }
}

export function stationOfLevel(level: Level): Station {
  return level === "machine" ? "overview" : level;
}

/** 3D의 지금 단계. 장비 전체를 볼 때는 없다. */
export function stepOfStation(at: Station, show: Show): StepId | null {
  switch (at) {
    case "overview":
      return null;
    case "laser":
    case "source":
      return "source";
    case "reticle":
    case "mask":
      return "mask";
    case "lens":
    case "hood":
      return "pupil";
    case "pattern":
      return show === "light" ? "aerial" : "wafer";
    case "stage":
    case "wafer":
    case "field":
      return "wafer";
  }
}

const STEP_STATIONS: Record<StepId, { at: Station; show?: Show }> = {
  source: { at: "source" },
  mask: { at: "reticle" },
  pupil: { at: "lens" },
  aerial: { at: "pattern", show: "light" },
  wafer: { at: "wafer", show: "resist" },
};

/** 3D에서 단계를 누르면 가는 곳. show가 없으면 지금 표시를 둔다. */
export function stationOfStep(step: StepId): { at: Station; show?: Show } {
  return STEP_STATIONS[step];
}

export interface NextStation {
  at: Station;
  /** 버튼의 문구 키 */
  key: `next.${"mask" | "wafer" | "field" | "pattern"}`;
}

/** 다음 축척 버튼. 없는 정거장에서는 null이다. */
export function nextStation(at: Station): NextStation | null {
  switch (at) {
    case "reticle":
      return { at: "mask", key: "next.mask" };
    case "stage":
      return { at: "wafer", key: "next.wafer" };
    case "wafer":
      return { at: "field", key: "next.field" };
    case "field":
      return { at: "pattern", key: "next.pattern" };
    default:
      return null;
  }
}
