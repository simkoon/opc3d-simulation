import { useMemo } from "react";
import { create } from "zustand";
import {
  type ClientEvent,
  ComputeClient,
  type WorkerFactory,
} from "../compute/client";
import type {
  AerialSample,
  ControlSpec,
  CutData,
  CutOrientation,
  CutPosition,
  DimField,
  Meta,
  OpticsField,
  OpticsInfo,
  ParamField,
  PresetId,
  PresetInfo,
  PupilData,
  Quality,
  ResistInfo,
  ResistResult,
  Scenario,
  ShapeGroup,
  SourceShape,
  Stats,
  Violation,
} from "../compute/types";
import { clampCut, cutRange } from "../render/cutline";
import { type Cursor, cursorInView } from "../render/sample";
import { computeView, type View, type ViewMode } from "../render/view";
import { type LinkRead, readScreen, readStation, readUrl } from "../state/url";
import {
  DEFAULT_VIEW,
  type Screen,
  type Show,
  type Station,
  type ViewState,
} from "../state/viewState";
import { detectWebGL2 } from "../state/webgl";

export type SimStatus =
  | "engine-loading"
  | "computing-first"
  | "ready"
  | "recomputing"
  | "not-computed"
  | "engine-failed"
  | "engine-crashed";

/** 값을 바꾸는 방식. 슬라이더를 끌거나 방향키로 옮기면 live, 그 밖은 final이다. */
export type ValueMode = "live" | "final";

// 큰 배열은 React/zustand 상태에 넣지 않는다. 모듈 변수에 두고 resultVersion으로 갱신을 알린다.
let aerialData: Float32Array | null = null;
let maskData: Float32Array | null = null;

let cutData: CutData | null = null;
let pupilData: PupilData | null = null;
let resistData: ResistResult | null = null;

export const getAerial = (): Float32Array | null => aerialData;
export const getMask = (): Float32Array | null => maskData;
/** 마지막 유효 결과의 컷라인 표본. resultVersion이나 cutVersion과 함께 바뀐다. */
export const getCut = (): CutData | null => cutData;
/** 마지막 유효 결과의 퓨필 데이터. resultVersion과 함께 바뀐다. */
export const getPupil = (): PupilData | null => pupilData;
/** 지금 영상의 컨투어와 타깃 윤곽. 계산되지 않음이면 없다. resistVersion과 함께 바뀐다. */
export const getResist = (): ResistResult | null => resistData;

/** 응답이 이 시간 안에 오면 "계산 중" 표시를 깜빡이지 않는다(UI-SPEC). */
export const COMPUTING_INDICATOR_DELAY_MS = 150;

/** 키보드로 옮긴 값은 마지막 변경 뒤 이만큼 지나면 최종을 청한다(02-UI-SPEC "미리보기와 최종"). */
export const FINAL_AFTER_KEY_MS = 200;

type FocusedPlot = "mask" | "aerial" | "cutline" | null;

/**
 * 링크로 열 때의 알림. invalid는 링크로 연 첫 결과가 위반이다. 주소의 글자는 상태에 넣지 않는다.
 */
export type LinkNoticeKind = "unreadable" | "newer" | "invalid" | "ignored";

interface SimState {
  status: SimStatus;
  // 코어의 preset_catalog(). 슬라이더 범위와 기본값의 출처다(D-07). 엔진이 준비되기 전에는 null.
  catalog: PresetInfo[] | null;
  // 코어의 optics_catalog(). catalog와 함께 온다.
  opticsInfo: OpticsInfo | null;
  // 코어의 resist_catalog(). catalog와 함께 온다.
  resistInfo: ResistInfo | null;
  // 치수, 광학, 확산 길이는 사용자가 바꾼 것만 들어간다. 없는 값의 기본값은 코어가 정한다(D-07).
  scenario: Scenario;
  // 묶음마다 마지막으로 고른 형태. 다른 묶음에 갔다 와도 고른 방향이 남는다.
  shapeMemory: Partial<Record<ShapeGroup, SourceShape>>;
  // 마지막으로 바꾼 치수나 광학 값. 두 시그마의 관계 오류를 방금 만진 컨트롤 아래에 붙인다.
  lastEditedField: ParamField | null;
  // 마지막 요청이나 중간 결과 뒤 150ms가 지나도 응답이 없을 때만 true. 이전 결과는 흐리게 하지 않는다.
  showComputing: boolean;
  // 다음 요청(이미 보냈으면 마지막 요청)에 담는 등급.
  quality: Quality;
  // 슬라이더를 포인터로 잡고 있다.
  sliding: boolean;
  // 링크의 알림. 닫을 때까지 남는다.
  linkNotice: LinkNoticeKind | null;
  // 읽을 수 없었던 링크라 사용자가 값, 컷라인, 표시 영역을 바꾸기 전까지 주소를 다시 쓰지 않는다.
  linkHeld: boolean;
  closeLinkNotice: () => void;
  /** 모두 코어의 기본값으로 되돌려 계산하고 알림을 닫는다. */
  openDefault: () => void;
  // 지금 그려진 결과의 등급(코어의 meta.quality). 결과가 아직 없으면 null.
  resultQuality: Quality | null;
  // 지금 그려진 영상의 열쇠(imageKey). 중간 결과의 것도 적는다. 그 뒤에 도즈만 바꿨으면 영상은 같다.
  drawnImage: string | null;
  meta: Meta | null;
  stats: Stats | null;
  violations: Violation[];
  fatalMessage: string | null;
  resultVersion: number;
  // 무엇을 어떻게 보는가(화면, 보는 곳, 표시, 단면). 계산을 청하지 않는다.
  view: ViewState;
  setScreen: (screen: Screen) => void;
  /** 보는 곳을 옮긴다. show를 주지 않으면 지금 표시를 둔다. */
  goTo: (at: Station, show?: Show) => void;
  setShow: (show: Show) => void;
  setSection: (on: boolean) => void;
  // 표시 영역(관심 영역/전체). 프리셋과 치수가 바뀌어도 유지하고, 반폭과 중심만 새 meta로 다시 계산한다.
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  // 컷라인의 자리. 처음 자리는 코어의 카탈로그가 정하므로 카탈로그가 오기 전에는 null이다.
  // 프리셋을 바꾸면 그 프리셋의 처음 자리로 돌아가고, 치수와 광학은 옮기지 않는다(표시 영역 밖에
  // 놓이면 끝으로 당긴다). 이 값이 위치의 유일한 기준이고 워커의 답은 덮어쓰지 않는다.
  cutline: CutPosition | null;
  // 컷라인만 다시 읽은 표본이 오면 오른다. 히트맵은 다시 그리지 않는다.
  cutVersion: number;
  /** 컨투어가 바뀔 때마다 오른다. 배열은 [`getResist`]로 읽는다. */
  resistVersion: number;
  /** 표시 영역 안으로 당겨 옮긴다. NaN과 계산되지 않은 상태에서는 아무 일이 없다. */
  moveCutline: (positionNm: number) => void;
  /** 방향을 바꾸고 위치를 0으로 둔다(표시 영역 안으로 당긴다). */
  setCutOrientation: (orientation: CutOrientation) => void;
  // 읽기 커서(웨이퍼 nm 좌표 한 점). 숫자 두 개뿐이고 배열은 들어 있지 않다. 두 패널이 같은 커서를 그린다.
  cursor: Cursor | null;
  setCursor: (cursor: Cursor | null) => void;
  // 워커가 커서 위치에서 읽은 강도(대역 제한 보간). 답이 오기 전에는 직전 값이 남는다.
  aerialSample: AerialSample | null;
  // 키보드 포커스가 있는 플롯이나 그래프. 그 줄의 읽기값만 스크린 리더에 알린다.
  focusedPlot: FocusedPlot;
  setFocusedPlot: (panel: FocusedPlot) => void;
  // 히트맵의 포인터가 컷라인을 잡을 수 있는 띠 안에 있거나(hover) 끄는 중(drag)이다.
  cutGrip: "hover" | "drag" | null;
  setCutGrip: (grip: "hover" | "drag" | null) => void;
  setScenario: (scenario: Scenario) => void;
  /** 프리셋을 바꾸고 바로 계산한다. 치수는 새 프리셋의 기본값이고 광학은 유지한다(UI-SPEC). */
  setPreset: (preset: PresetId) => void;
  /** 값을 그대로 시나리오에 넣어 요청한다. NaN과 범위 밖 값도 걸러지지 않는다(D-07). */
  setDim: (field: DimField, value: number, mode?: ValueMode) => void;
  /** setDim과 같은 규칙으로 광학 값을 넣는다. */
  setOptic: (field: OpticsField, value: number, mode?: ValueMode) => void;
  /** 슬라이더를 포인터로 잡았다. 놓기 전에는 최종을 청하지 않는다. */
  beginSlide: () => void;
  /** 포인터를 놓았거나 취소됐다. 마지막 요청이 미리보기였으면 최종을 청한다. 여러 번 불러도 된다. */
  settle: () => void;
  /** 조명 형태만 바꾼다. 시그마와 열림각은 남는다. */
  setShape: (shape: SourceShape) => void;
  /** 시나리오에서 치수를 지워 코어의 기본값으로 돌아간다. 광학은 남는다. */
  resetDims: () => void;
  /** 시나리오에서 광학(조명 형태 포함)을 지워 코어의 기본값으로 돌아간다. 치수는 남는다. */
  resetOptics: () => void;
  /** 확산 길이를 넣는다. 영상을 바꾸지 않아 등급과 기다리는 최종은 그대로다(D-35, 도즈와 같다). */
  setDiffusion: (value: number, mode?: ValueMode) => void;
  /** 시나리오에서 확산 길이만 지워 코어의 기본값으로 돌아간다. */
  resetResist: () => void;
}

const initialState = {
  status: "engine-loading" as SimStatus,
  catalog: null as PresetInfo[] | null,
  opticsInfo: null as OpticsInfo | null,
  resistInfo: null as ResistInfo | null,
  showComputing: false,
  quality: "final" as Quality,
  sliding: false,
  linkNotice: null as LinkNoticeKind | null,
  linkHeld: false,
  resultQuality: null as Quality | null,
  drawnImage: null as string | null,
  scenario: { preset: "dense_ls" } as Scenario,
  shapeMemory: {} as Partial<Record<ShapeGroup, SourceShape>>,
  lastEditedField: null as ParamField | null,
  meta: null,
  stats: null,
  violations: [] as Violation[],
  fatalMessage: null,
  resultVersion: 0,
  viewMode: "roi" as ViewMode,
  view: DEFAULT_VIEW as ViewState,
  cutline: null as CutPosition | null,
  cutVersion: 0,
  resistVersion: 0,
  cursor: null as Cursor | null,
  aerialSample: null as AerialSample | null,
  focusedPlot: null as FocusedPlot,
  cutGrip: null as "hover" | "drag" | null,
};

let computingTimer: ReturnType<typeof setTimeout> | null = null;

function clearComputingTimer(): void {
  if (computingTimer !== null) clearTimeout(computingTimer);
  computingTimer = null;
}

// 요청할 때와 중간 결과가 올 때마다 타이머를 다시 건다. 150ms 안에 응답이 오면 showComputing은
// 켜지지 않는다.
function armComputingTimer(): void {
  clearComputingTimer();
  computingTimer = setTimeout(() => {
    computingTimer = null;
    useSimStore.setState((s) =>
      s.status === "recomputing" ? { showComputing: true } : {},
    );
  }, COMPUTING_INDICATOR_DELAY_MS);
}

// 엔진을 아직 못 불러왔거나 첫 결과 전이면 그 상태를 유지한다.
function statusAfterRequest(status: SimStatus): SimStatus {
  return status === "engine-loading" ||
    status === "computing-first" ||
    status === "engine-failed"
    ? status
    : "recomputing";
}

// 미리보기에서 최종으로 가는 규칙. 지켜야 할 것은 하나다: 기다리는 요청도 타이머도 눌린 포인터도
// 없는데 화면이 미리보기인 상태를 남기지 않는다.
let finalTimer: ReturnType<typeof setTimeout> | null = null;

function clearFinalTimer(): void {
  if (finalTimer !== null) clearTimeout(finalTimer);
  finalTimer = null;
}

/** 값을 바꾸는 액션의 등급. live인데 포인터가 눌려 있지 않으면(키보드) 최종의 시간을 다시 잰다. */
function qualityFor(mode: ValueMode): Quality {
  clearFinalTimer();
  if (mode === "final") return "final";
  if (!useSimStore.getState().sliding) {
    finalTimer = setTimeout(() => {
      finalTimer = null;
      requestFinal();
    }, FINAL_AFTER_KEY_MS);
  }
  return "preview";
}

/** 화면의 그림이 마지막 값의 최종인가. 밀집 L/S처럼 미리보기가 최종과 같은 패턴에서 생긴다. */
function finalIsDrawn(
  state: Pick<SimState, "status" | "resultQuality">,
): boolean {
  return state.status === "ready" && state.resultQuality === "final";
}

/** 마지막 요청이 미리보기였으면 최종으로 올린다. 요청은 startEngine의 구독이 보낸다. */
function requestFinal(): void {
  clearFinalTimer();
  const s = useSimStore.getState();
  if (s.quality !== "preview") return;
  // 멈춘 엔진의 오류 화면은 놓는 것으로 걷지 않는다. 다시 불러온 엔진의 결과를 받을 때 올린다.
  if (s.status === "engine-failed" || s.status === "engine-crashed") return;
  if (finalIsDrawn(s)) {
    useSimStore.setState({ quality: "final" });
    return;
  }
  useSimStore.setState({
    quality: "final",
    status: statusAfterRequest(s.status),
  });
  armComputingTimer();
}

function dimKey(field: DimField): "pitch_nm" | "cd_nm" | "gap_nm" {
  return `${field}_nm`;
}

/** 시나리오에 담긴 치수. 사용자가 아직 바꾸지 않았으면 undefined(코어의 기본값이 쓰인다). */
export function scenarioDim(
  scenario: Scenario,
  field: DimField,
): number | undefined {
  return scenario[dimKey(field)];
}

/** 시나리오에 담긴 광학 값. 사용자가 아직 바꾸지 않았으면 undefined다. */
export function scenarioOptic(
  scenario: Scenario,
  field: OpticsField,
): number | undefined {
  return scenario.optics?.[field];
}

/** 시나리오에 담긴 확산 길이. 사용자가 아직 바꾸지 않았으면 undefined다. */
export function scenarioDiffusion(scenario: Scenario): number | undefined {
  return scenario.diffusion_nm;
}

/** 영상을 정하는 값만 담은 열쇠. 도즈와 확산 길이는 결상에 들어가지 않는다(C-14, D-35). */
function imageKey(scenario: Scenario): string {
  const { preset, pitch_nm, cd_nm, gap_nm, optics } = scenario;
  const { dose: _, ...imaging } = optics ?? {};
  return JSON.stringify([
    preset,
    pitch_nm,
    cd_nm,
    gap_nm,
    Object.entries(imaging).sort(),
  ]);
}

/**
 * 화면의 영상이 지금 값의 최종인가. 스크린 리더의 완료 문장이 이 값을 따른다. 도즈만 바꾸는 동안에도
 * 참이라 live 영역의 글자가 지워졌다 다시 쓰이지 않고, 걸음마다 다시 읽히지 않는다.
 */
export function selectDoneAnnounced(
  state: Pick<SimState, "status" | "resultQuality" | "drawnImage" | "scenario">,
): boolean {
  return (
    (state.status === "ready" || state.status === "recomputing") &&
    state.resultQuality === "final" &&
    state.drawnImage === imageKey(state.scenario)
  );
}

/** 마지막 요청의 답을 받았는가. 그 전에는 위반이 앞 값의 것이다. 멈춘 엔진은 답이 오지 않는다. */
export function selectAnswered({ status }: Pick<SimState, "status">): boolean {
  return !(
    status === "engine-loading" ||
    status === "computing-first" ||
    status === "recomputing"
  );
}

/** 마지막 요청의 답을 기다린다. 기다리는 것이 없으면 바로 끝난다. */
export function whenAnswered(): Promise<void> {
  if (selectAnswered(useSimStore.getState())) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useSimStore.subscribe((s) => {
      if (!selectAnswered(s)) return;
      stop();
      resolve();
    });
  });
}

/** 프리셋을 바꾸거나 치수를 되돌릴 때 남기는 것: 프리셋과, 바꾼 적이 있으면 광학과 확산 길이. */
function withoutDims(scenario: Scenario, preset: PresetId): Scenario {
  const { optics, diffusion_nm } = scenario;
  return {
    preset,
    ...(optics && { optics }),
    ...(diffusion_nm !== undefined && { diffusion_nm }),
  };
}

/** 지금 조명 형태. 고른 적이 없으면 카탈로그의 기본 형태이고, 카탈로그 전에는 없다. */
export function selectShape(
  state: Pick<SimState, "opticsInfo" | "scenario">,
): SourceShape | undefined {
  return state.scenario.optics?.shape ?? state.opticsInfo?.default_shape;
}

function controlSpecs(
  catalog: PresetInfo[] | null,
  opticsInfo: OpticsInfo | null,
  resistInfo: ResistInfo | null,
  preset: PresetId,
  shape: SourceShape | undefined,
): ControlSpec[] {
  const dims = catalog?.find((p) => p.id === preset)?.controls ?? [];
  const optics = opticsInfo?.shapes.find((s) => s.id === shape)?.controls ?? [];
  return [...dims, ...optics, ...(resistInfo?.controls ?? [])];
}

/** 지금 화면에 있는 컨트롤: 지금 프리셋의 치수, 지금 형태의 광학, 레지스트의 순서다. */
export function selectControlSpecs(
  state: Pick<SimState, "catalog" | "opticsInfo" | "resistInfo" | "scenario">,
): ControlSpec[] {
  return controlSpecs(
    state.catalog,
    state.opticsInfo,
    state.resistInfo,
    state.scenario.preset,
    selectShape(state),
  );
}

/**
 * 마스크 패널에 그려진 패턴. 새 패턴의 결과를 기다리거나 계산되지 않은 동안에는 고른 패턴이 아니라
 * 그림에 남은 패턴이다. 그려진 것이 없으면 고른 패턴이다.
 */
export function selectMaskPreset(
  state: Pick<SimState, "catalog" | "meta" | "scenario">,
): PresetInfo | undefined {
  const id = state.meta?.preset ?? state.scenario.preset;
  return state.catalog?.find((p) => p.id === id);
}

/** 컷라인을 옮길 수 있는 상태인가. 마지막 곡선이 다른 위치의 것으로 보이지 않게 한다. */
export function selectCutMovable(
  state: Pick<SimState, "meta" | "violations">,
): boolean {
  return state.meta !== null && state.violations.length === 0;
}

/**
 * 화면의 컷라인이 스토어의 컷라인인가. 새 패턴의 결과를 기다리는 동안에는 화면에 앞 패턴의 선이 남아
 * 있어, 그 선을 잡아 옮기면 새 패턴의 컷라인이 엉뚱한 자리로 간다.
 */
export function selectCutLive(
  state: Pick<SimState, "meta" | "violations" | "scenario">,
): boolean {
  return (
    selectCutMovable(state) && state.meta?.preset === state.scenario.preset
  );
}

/**
 * 그려 둔 결과(`resultVersion`이 `version`인 것)가 지금 입력의 것인가. 새 패턴의 결과를 기다리거나
 * 계산되지 않은 동안(`selectCutLive`)과, 3D가 앞의 입체를 두어 번호가 뒤처진 동안은 아니다.
 */
export function selectDrawnLive(
  state: Pick<SimState, "meta" | "violations" | "scenario" | "resultVersion">,
  version: number | undefined,
): boolean {
  return selectCutLive(state) && state.resultVersion === version;
}

/**
 * 컷라인이 설 자리의 규칙. 그려진 것이 지금 것이면 옮기는 즉시 따라가게 스토어의 값이고, 아니면 그려진
 * 것의 표본이 읽은 자리다. 2D(`useDrawnCut`)와 3D(`roiCut`)가 함께 쓴다.
 */
export function drawnCutOf(
  cutline: CutPosition | null,
  live: boolean,
  data: Pick<CutData, "orientation" | "positionNm"> | null,
): CutPosition | null {
  return !live && data
    ? { orientation: data.orientation, position_nm: data.positionNm }
    : cutline;
}

/** 3D의 단면이 자르는 자리: 같은 규칙이고 창은 늘 관심 영역이다(워커가 3D에 읽어 주는 창). */
export function roiCut(
  cutline: CutPosition | null,
  live: boolean,
  data: Pick<CutData, "orientation" | "positionNm"> | null,
  meta: Meta | null,
): CutPosition | null {
  const cut = drawnCutOf(cutline, live, data);
  return cut && meta ? clampCut(cut, computeView("roi", meta)) : null;
}

/** 자리가 같으면 객체를 그대로 돌려준다. 바뀌지 않은 값이 요청을 만들지 않게 한다. */
function keepCut(
  from: CutPosition | null,
  to: CutPosition | null,
): CutPosition | null {
  return from?.orientation === to?.orientation &&
    from?.position_nm === to?.position_nm
    ? from
    : to;
}

/**
 * 요청과 컷라인에 쓰는 표시 영역. 3D 장면의 무늬 창은 늘 관심 영역이라 검증 범위를 넘지 않는다
 * (D-40, C-10). 2D의 선택(`viewMode`)은 바꾸지 않는다. 장면을 그릴 수 없으면 3D 화면에도 2D의
 * 선택이 그대로다.
 */
export function requestView({
  screen,
  sceneAvailable,
  viewMode,
}: {
  screen: Screen;
  sceneAvailable: boolean;
  viewMode: ViewMode;
}): ViewMode {
  return screen === "3d" && sceneAvailable ? "roi" : viewMode;
}

const requestMode = ({
  view,
  viewMode,
}: {
  view: ViewState;
  viewMode: ViewMode;
}): ViewMode =>
  requestView({
    screen: view.screen,
    sceneAvailable: detectWebGL2(),
    viewMode,
  });

/** 표시 영역 안으로 당긴 컷라인 */
function cutInView(
  cut: CutPosition | null,
  meta: Meta | null,
  viewMode: ViewMode,
): CutPosition | null {
  if (!cut || !meta) return cut;
  return keepCut(cut, clampCut(cut, computeView(viewMode, meta)));
}

/** 바뀌는 것이 없으면 같은 객체다. */
function viewWith(view: ViewState, next: Partial<ViewState>): ViewState {
  const merged = { ...view, ...next };
  return merged.screen === view.screen &&
    merged.at === view.at &&
    merged.show === view.show &&
    merged.section === view.section
    ? view
    : merged;
}

/** 가진 표본이 지금의 방향, 위치, 표시 영역의 것인가 */
function cutIsDrawn(state: SimState): boolean {
  const { cutline, meta } = state;
  if (!cutData || !cutline || !meta) return false;
  const [from, to] = cutRange(cutline, computeView(requestMode(state), meta));
  return (
    cutData.orientation === cutline.orientation &&
    cutData.positionNm === cutline.position_nm &&
    cutData.fromNm === from &&
    cutData.toNm === to
  );
}

/** 그 프리셋의 컷라인 처음 자리 */
function firstCut(
  catalog: PresetInfo[] | null,
  preset: PresetId,
): CutPosition | null {
  return catalog?.find((p) => p.id === preset)?.cut ?? null;
}

export const useSimStore = create<SimState>()((set, get) => ({
  ...initialState,
  setScreen: (screen) => set((s) => ({ view: viewWith(s.view, { screen }) })),
  goTo: (at, show) =>
    set((s) => ({ view: viewWith(s.view, { at, show: show ?? s.view.show }) })),
  setShow: (show) => set((s) => ({ view: viewWith(s.view, { show }) })),
  setSection: (section) =>
    set((s) => ({ view: viewWith(s.view, { section }) })),
  // 표시 영역이 바뀌면 커서가 새 영역 밖에 놓일 수 있어 지운다. 컷라인은 끝으로 당긴다.
  setViewMode: (viewMode) =>
    set((s) => ({
      viewMode,
      cutline: cutInView(
        s.cutline,
        s.meta,
        requestMode({ view: s.view, viewMode }),
      ),
      cursor: null,
      aerialSample: null,
    })),
  moveCutline: (positionNm) => {
    const s = get();
    if (!s.cutline || !selectCutMovable(s) || Number.isNaN(positionNm)) return;
    const cutline = cutInView(
      { orientation: s.cutline.orientation, position_nm: positionNm },
      s.meta,
      requestMode(s),
    );
    if (keepCut(s.cutline, cutline) !== s.cutline) set({ cutline });
  },
  setCutOrientation: (orientation) => {
    const s = get();
    if (!selectCutMovable(s) || s.cutline?.orientation === orientation) return;
    // 직전의 한 점 값은 다른 방향의 컷라인에서 읽은 것이다.
    set({
      cutline: cutInView(
        { orientation, position_nm: 0 },
        s.meta,
        requestMode(s),
      ),
      aerialSample: null,
    });
  },
  closeLinkNotice: () => set({ linkNotice: null }),
  openDefault: () => {
    const quality = qualityFor("final");
    set((s) => {
      const preset = s.catalog?.[0]?.id ?? initialState.scenario.preset;
      return {
        scenario: { preset },
        cutline: firstCut(s.catalog, preset),
        viewMode: "roi" as const,
        shapeMemory: {},
        lastEditedField: null,
        cursor: null,
        aerialSample: null,
        linkNotice: null,
        quality,
        status: statusAfterRequest(s.status),
      };
    });
    armComputingTimer();
  },
  setCursor: (cursor) =>
    set(cursor ? { cursor } : { cursor, aerialSample: null }),
  setFocusedPlot: (focusedPlot) => set({ focusedPlot }),
  setCutGrip: (cutGrip) => set({ cutGrip }),
  setScenario: (scenario) => {
    const quality = qualityFor("final");
    set((s) => ({
      scenario,
      quality,
      cutline:
        scenario.preset === s.scenario.preset
          ? s.cutline
          : firstCut(s.catalog, scenario.preset),
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  setPreset: (preset) => {
    const quality = qualityFor("final");
    set((s) => ({
      scenario: withoutDims(s.scenario, preset),
      quality,
      cutline: firstCut(s.catalog, preset),
      cursor: null,
      aerialSample: null,
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  setDim: (field, value, mode = "final") => {
    const quality = qualityFor(mode);
    set((s) => ({
      scenario: { ...s.scenario, [dimKey(field)]: value },
      quality,
      lastEditedField: field,
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  setOptic: (field, value, mode = "final") => {
    // 도즈는 영상을 바꾸지 않는다(C-14). 등급과 기다리는 최종을 그대로 두어, 도즈를 끄는 동안
    // 상태 칩이 움직이지 않고 최종 영상이 미리보기로 바뀌지 않는다.
    const quality = field === "dose" ? get().quality : qualityFor(mode);
    set((s) => ({
      scenario: {
        ...s.scenario,
        optics: { ...s.scenario.optics, [field]: value },
      },
      quality,
      lastEditedField: field,
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  beginSlide: () => {
    clearFinalTimer();
    set({ sliding: true });
  },
  settle: () => {
    // lostpointercapture와 pointercancel이 이어 와도 한 번만 한다.
    if (!get().sliding) return;
    set({ sliding: false });
    requestFinal();
  },
  setShape: (shape) => {
    const quality = qualityFor("final");
    set((s) => {
      // 떠나는 형태도 적는다. 링크처럼 setScenario로 들어온 형태는 고른 기록이 없다.
      const shapeMemory = { ...s.shapeMemory };
      for (const id of [selectShape(s), shape]) {
        const group = s.opticsInfo?.shapes.find((x) => x.id === id)?.group;
        if (id && group) shapeMemory[group] = id;
      }
      return {
        scenario: {
          ...s.scenario,
          optics: { ...s.scenario.optics, shape },
        },
        shapeMemory,
        quality,
        status: statusAfterRequest(s.status),
      };
    });
    armComputingTimer();
  },
  resetDims: () => {
    const quality = qualityFor("final");
    set((s) => ({
      scenario: withoutDims(s.scenario, s.scenario.preset),
      quality,
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  resetOptics: () => {
    const quality = qualityFor("final");
    set((s) => {
      const { optics: _, ...rest } = s.scenario;
      return {
        scenario: rest,
        shapeMemory: {},
        lastEditedField: null,
        quality,
        status: statusAfterRequest(s.status),
      };
    });
    armComputingTimer();
  },
  // lastEditedField는 바꾸지 않는다. 두 시그마의 관계 오류는 방금 만진 시그마 아래에 남는다.
  setDiffusion: (value) => {
    set((s) => ({
      scenario: { ...s.scenario, diffusion_nm: value },
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  resetResist: () => {
    set((s) => {
      const { diffusion_nm: _, ...rest } = s.scenario;
      return { scenario: rest, status: statusAfterRequest(s.status) };
    });
    armComputingTimer();
  },
}));

/** 두 패널이 공유하는 표시 영역. 결과(meta)가 아직 없으면 null이다. */
export function selectView(
  state: Pick<SimState, "meta" | "viewMode">,
): View | null {
  return state.meta ? computeView(state.viewMode, state.meta) : null;
}

/**
 * 읽기 커서. 표시 영역 밖에 놓였으면(치수를 바꿔 영역이 줄어든 경우) 없는 것으로 본다.
 * 십자선과 읽기값이 같은 규칙을 쓴다.
 */
export function useReadCursor(): Cursor | null {
  const cursor = useSimStore((s) => s.cursor);
  const view = useView();
  return cursor && view && cursorInView(cursor, view) ? cursor : null;
}

/**
 * 화면에 그릴 컷라인의 자리. 옮기는 즉시 따라가게 스토어의 값을 쓴다. 계산되지 않음이거나 새 패턴의
 * 결과를 기다리는 동안에는 화면의 영상과 곡선이 옛 것이라 마지막 표본이 읽은 자리를 쓴다. 표시
 * 영역 밖이면 끝으로 당겨 플롯 안에 둔다.
 */
export function useDrawnCut(): CutPosition | null {
  const view = useView();
  const cutline = useSimStore((s) => s.cutline);
  const live = useSimStore(selectCutLive);
  // 표본 배열은 React 상태가 아니다. resultVersion이 새 결과를, cutVersion이 새 표본을 알린다.
  useSimStore((s) => s.resultVersion);
  useSimStore((s) => s.cutVersion);
  const cut = drawnCutOf(cutline, live, getCut());
  return cut && view ? clampCut(cut, view) : null;
}

/** `selectControlSpecs`의 React 훅. 배열을 새로 만들므로 재료가 바뀔 때만 다시 계산한다. */
export function useControlSpecs(): ControlSpec[] {
  const catalog = useSimStore((s) => s.catalog);
  const opticsInfo = useSimStore((s) => s.opticsInfo);
  const resistInfo = useSimStore((s) => s.resistInfo);
  const preset = useSimStore((s) => s.scenario.preset);
  const shape = useSimStore(selectShape);
  return useMemo(
    () => controlSpecs(catalog, opticsInfo, resistInfo, preset, shape),
    [catalog, opticsInfo, resistInfo, preset, shape],
  );
}

/** `selectView`의 React 훅. 객체를 새로 만들므로 meta와 viewMode가 바뀔 때만 다시 계산한다. */
export function useView(): View | null {
  const meta = useSimStore((s) => s.meta);
  const viewMode = useSimStore((s) => s.viewMode);
  return useMemo(() => selectView({ meta, viewMode }), [meta, viewMode]);
}

let client: ComputeClient | null = null;
let unsubscribeStore: (() => void) | null = null;

// 첫 계산을 청했는가. 그 전에는 스토어에서 아무 요청도 나가지 않는다.
let started = false;
// startEngine이 받은 주소의 쿼리. 첫 ready에서 한 번만 읽는다.
let linkSearch = "";
// startEngine이 주소에서 먼저 읽어 적용한 at. 읽을 수 없는 링크면 첫 ready에서 되돌린다.
let linkStation: Station | null = null;
// 주소에 아는 키와 함께 온 모르는 키와 값(LinkRead.extra). 주소를 다시 쓸 때만 쓰고 화면에는 넘기지
// 않는다(T-02-18).
let linkExtra: [string, string][] = [];
// 링크의 값으로 청한 계산의 결과를 기다린다. 그 사이에 사용자가 값을 바꾸면 거짓이 된다.
let linkPending = false;

export const getLinkExtra = (): [string, string][] => linkExtra;

/** 주소에서 읽은 상태를 화면에 둘 것인가 */
const isRestored = ({ status }: LinkRead): boolean =>
  status === "ok" || status === "ignored";

/**
 * 첫 ready: 카탈로그를 받고, 주소를 읽어 시나리오, 컷라인, 표시 영역을 채운 뒤 최종 계산을 한 번
 * 청한다. 스토어가 스스로 청하는 것은 이때뿐이다.
 */
function start(
  catalog: PresetInfo[],
  opticsInfo: OpticsInfo,
  resistInfo: ResistInfo,
): void {
  const link = readUrl(linkSearch, {
    presets: catalog,
    optics: opticsInfo,
    resist: resistInfo.controls,
  });
  const restored = isRestored(link);
  linkExtra = link.extra;
  linkPending = restored;
  const before = useSimStore.getState();
  const scenario = restored ? link.state.scenario : before.scenario;
  // 사다리, 단계 띠, 표시 전환은 엔진을 기다리지 않고 누를 수 있다. 엔진 시작 때의 값에서 바뀐 항목은
  // 사용자의 것이라 링크가 되돌리지 않는다.
  const viewMode =
    restored && before.viewMode === initialState.viewMode
      ? link.state.viewMode
      : before.viewMode;
  // screen은 startEngine이 주소에서 이미 읽었고, 그 뒤에는 사용자만 바꾼다. 그래서 링크가 되돌리지
  // 않는다. 읽을 수 없었던 링크에서 나머지 보기 상태는 지금 것이 남는다.
  let view = before.view;
  if (restored) {
    // at만은 startEngine이 주소에서 먼저 읽어 두었다.
    const initial = { ...DEFAULT_VIEW, at: linkStation ?? DEFAULT_VIEW.at };
    const keep = <K extends keyof ViewState>(key: K): ViewState[K] =>
      before.view[key] !== initial[key]
        ? before.view[key]
        : link.state.view[key];
    view = {
      screen: before.view.screen,
      at: keep("at"),
      show: keep("show"),
      section: keep("section"),
    };
  } else if (link.status !== "none" && view.at === linkStation) {
    // 미리 읽은 at이 읽을 수 없는 링크의 것이었다. 사용자가 옮기지 않았으면 기본값으로 둔다.
    view = { ...view, at: DEFAULT_VIEW.at };
  }
  // 사용자나 링크가 정한 컷라인
  const chosen = restored ? link.state.cutline : before.cutline;
  const cutline = chosen ?? firstCut(catalog, scenario.preset);
  useSimStore.setState({
    catalog,
    opticsInfo,
    resistInfo,
    scenario,
    viewMode,
    view,
    cutline,
    linkNotice:
      link.status === "ok" || link.status === "none" ? null : link.status,
    linkHeld: link.status === "unreadable" || link.status === "newer",
    status: "computing-first",
  });
  const mode = requestMode({ view, viewMode });
  client?.request({
    scenario,
    // 정한 자리가 없고 관심 영역이면 비워 보낸다. 워커가 같은 처음 자리를 쓴다.
    cut: chosen ?? (mode === "roi" ? null : cutline),
    viewMode: mode,
  });
  started = true;
}

function onClientEvent(e: ClientEvent): void {
  switch (e.type) {
    case "ready":
      if (!started) {
        start(e.catalog, e.optics, e.resist);
        return;
      }
      // 다시 만든 워커. 마지막 계산은 ComputeClient가 다시 보낸다.
      useSimStore.setState((s) => ({
        catalog: e.catalog,
        opticsInfo: e.optics,
        resistInfo: e.resist,
        ...(s.status === "engine-loading"
          ? { status: "computing-first" as const }
          : {}),
      }));
      return;
    case "result": {
      clearComputingTimer();
      const r = e.result;
      const fromLink = linkPending;
      linkPending = false;
      if (r.ok) {
        aerialData = r.aerial;
        maskData = r.mask ?? null;
        cutData = r.cut ?? null;
        pupilData = r.pupil ?? null;
        resistData = r.resist ?? null;
        // 끄는 동안의 중간 결과도 그린다. 더 새 요청이 남았으면 아직 계산 중이다.
        useSimStore.setState((s) => ({
          status: e.latest ? "ready" : "recomputing",
          showComputing: false,
          stats: r.stats,
          meta: r.meta,
          resultQuality: r.meta.quality,
          drawnImage: imageKey(e.scenario),
          // 치수가 바뀌어 표시 영역이 줄었으면 끝으로 당긴다. 워커도 같은 함수로 당겨 읽었다.
          cutline: e.latest
            ? cutInView(s.cutline, r.meta, requestMode(s))
            : s.cutline,
          violations: [],
          resultVersion: s.resultVersion + 1,
          resistVersion: s.resistVersion + 1,
        }));
        if (!e.latest) armComputingTimer();
        // 마지막 요청이 미리보기인데 눌린 포인터도 키 타이머도 없으면 여기서 최종을 청한다. 끄는
        // 중에 죽은 엔진을 다시 불러온 경우가 그렇다. 답의 등급이 아니라 청한 등급을 본다. 밀집
        // L/S처럼 답이 이미 최종이어도 quality를 되돌려야 주소가 다시 상태를 따라간다.
        else if (
          useSimStore.getState().quality === "preview" &&
          !useSimStore.getState().sliding &&
          finalTimer === null
        ) {
          requestFinal();
        }
      } else {
        // 직전의 유효한 배열과 stats는 지우지 않는다. 컨투어는 지운다. 흐려진 옛 영상 위의
        // 또렷한 선은 지금 결과처럼 읽힌다.
        resistData = null;
        useSimStore.setState((s) => ({
          resistVersion: s.resistVersion + 1,
          status: "not-computed",
          showComputing: false,
          violations: r.violations,
          ...(fromLink ? { linkNotice: "invalid" as const } : {}),
        }));
      }
      return;
    }
    case "cutline":
      if (e.resist) {
        resistData = e.resist;
        useSimStore.setState((s) => ({ resistVersion: s.resistVersion + 1 }));
      }
      if (!e.cut) return;
      cutData = e.cut;
      useSimStore.setState((s) => ({ cutVersion: s.cutVersion + 1 }));
      return;
    case "sample":
      // 답이 오기 전에 커서가 지워졌으면 버린다.
      useSimStore.setState((s) => (s.cursor ? { aerialSample: e.sample } : {}));
      return;
    case "engine-failed":
      clearComputingTimer();
      useSimStore.setState({
        status: "engine-failed",
        showComputing: false,
        fatalMessage: e.message,
      });
      return;
    case "engine-crashed":
      clearComputingTimer();
      useSimStore.setState({
        status: "engine-crashed",
        showComputing: false,
        fatalMessage: e.message,
      });
      return;
  }
}

/**
 * 클라이언트를 만든다. 첫 계산은 엔진이 준비되면 `search`(주소의 쿼리)를 읽어 청하고, 그 뒤에는
 * 시나리오가 바뀌면 다시 청한다.
 */
export function startEngine(
  factory?: WorkerFactory,
  search = "",
): ComputeClient {
  if (client) return client;
  linkSearch = search;
  // 화면은 카탈로그를 기다리지 않는다. 2D 링크가 3D 코드를 받지 않게 지금 정한다.
  const screen = readScreen(search);
  if (screen) useSimStore.getState().setScreen(screen);
  // 보는 곳도 미리 정한다. 3D 장면은 카탈로그보다 먼저 그려질 수 있다.
  linkStation = readStation(search);
  if (linkStation) useSimStore.getState().goTo(linkStation);
  const c = new ComputeClient(factory);
  client = c;
  c.subscribe(onClientEvent);
  unsubscribeStore = useSimStore.subscribe((s, prev) => {
    if (!started) return;
    // 값을 바꾸면 그 뒤의 위반은 링크의 것이 아니다.
    if (s.scenario !== prev.scenario) linkPending = false;
    // 결과를 받으며 당긴 컷라인은 사용자가 바꾼 것이 아니다.
    if (
      prev.linkHeld &&
      s.linkHeld &&
      (s.scenario !== prev.scenario ||
        s.viewMode !== prev.viewMode ||
        (s.cutline !== prev.cutline && s.resultVersion === prev.resultVersion))
    ) {
      useSimStore.setState({ linkHeld: false });
    }
    // 값이 바뀌면 다시 요청한다. 값은 같고 미리보기에서 최종으로 올릴 때도 요청한다.
    const upgraded =
      s.quality === "final" && prev.quality === "preview" && !finalIsDrawn(s);
    // 컨투어는 표시 영역의 창으로 읽는다. 컷라인이 없으면 줄만 읽는 요청을 보낼 수 없어 계산을
    // 청한다. 코어는 같은 조건의 영상을 다시 풀지 않는다(C-14).
    const mode = requestMode(s);
    // 표시 영역의 선택이 바뀌었거나 화면이 바뀌어 요청의 창이 달라졌다.
    const windowChanged = mode !== requestMode(prev);
    const viewOnly = !s.cutline && windowChanged;
    if (s.scenario !== prev.scenario || upgraded || viewOnly) {
      c.request({
        scenario: s.scenario,
        quality: s.quality,
        cut: s.cutline,
        viewMode: mode,
      });
    } else if (
      s.cutline &&
      (s.cutline !== prev.cutline || windowChanged) &&
      // 결과를 받으며 당긴 자리가 그 결과에 실려 온 표본의 것이면 다시 읽지 않는다.
      !(s.resultVersion !== prev.resultVersion && cutIsDrawn(s))
    ) {
      // 컷라인이나 표시 영역만 바뀌었다. 영상은 그대로라 그 줄만 읽는다.
      c.cutline(s.cutline, mode);
    }
    // 커서나 컷라인이 움직였거나 새 결과가 왔으면 그 점을 다시 읽는다.
    if (
      s.cursor &&
      (s.cursor !== prev.cursor ||
        s.cutline !== prev.cutline ||
        s.resultVersion !== prev.resultVersion)
    ) {
      c.sample(s.cursor.xNm, s.cursor.yNm, s.cutline);
    }
  });
  return c;
}

/** 엔진 오류 화면(engine-failed, engine-crashed)의 "다시 불러오기". */
export function retryEngine(): void {
  if (!client) return;
  useSimStore.setState({ status: "engine-loading", fatalMessage: null });
  client.retry();
}

function forgetStart(): void {
  started = false;
  linkPending = false;
  linkSearch = "";
  linkExtra = [];
}

export function stopEngine(): void {
  clearComputingTimer();
  clearFinalTimer();
  unsubscribeStore?.();
  unsubscribeStore = null;
  client?.dispose();
  client = null;
  forgetStart();
  useSimStore.setState({ sliding: false });
}

export function resetSimStore(): void {
  clearComputingTimer();
  clearFinalTimer();
  forgetStart();
  aerialData = null;
  maskData = null;
  cutData = null;
  pupilData = null;
  resistData = null;
  useSimStore.setState({ ...initialState });
}
