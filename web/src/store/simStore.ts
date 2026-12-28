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
  DimField,
  Meta,
  OpticsField,
  OpticsInfo,
  PresetId,
  PresetInfo,
  Scenario,
  Stats,
  Violation,
} from "../compute/types";
import { type Cursor, cursorInView } from "../render/sample";
import { computeView, type View, type ViewMode } from "../render/view";

export type SimStatus =
  | "engine-loading"
  | "computing-first"
  | "ready"
  | "recomputing"
  | "not-computed"
  | "engine-failed"
  | "engine-crashed";

// 큰 배열은 React/zustand 상태에 넣지 않는다. 모듈 변수에 두고 resultVersion으로 갱신을 알린다.
let aerialData: Float32Array | null = null;
let maskData: Float32Array | null = null;

export const getAerial = (): Float32Array | null => aerialData;
export const getMask = (): Float32Array | null => maskData;

/** 응답이 이 시간 안에 오면 "계산 중" 표시를 깜빡이지 않는다(UI-SPEC). */
export const COMPUTING_INDICATOR_DELAY_MS = 150;

interface SimState {
  status: SimStatus;
  // 코어의 preset_catalog(). 슬라이더 범위와 기본값의 출처다(D-07). 엔진이 준비되기 전에는 null.
  catalog: PresetInfo[] | null;
  // 코어의 optics_catalog(). catalog와 함께 온다.
  opticsInfo: OpticsInfo | null;
  // 치수와 광학은 사용자가 바꾼 것만 들어간다. 없는 값의 기본값은 코어가 정한다(D-07).
  scenario: Scenario;
  // 마지막 요청이나 중간 결과 뒤 150ms가 지나도 응답이 없을 때만 true. 이전 결과는 흐리게 하지 않는다.
  showComputing: boolean;
  meta: Meta | null;
  stats: Stats | null;
  violations: Violation[];
  fatalMessage: string | null;
  resultVersion: number;
  // 표시 영역(관심 영역/전체). 프리셋과 치수가 바뀌어도 유지하고, 반폭과 중심만 새 meta로 다시 계산한다.
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  // 읽기 커서(웨이퍼 nm 좌표 한 점). 숫자 두 개뿐이고 배열은 들어 있지 않다. 두 패널이 같은 커서를 그린다.
  cursor: Cursor | null;
  setCursor: (cursor: Cursor | null) => void;
  // 워커가 커서 위치에서 읽은 강도(대역 제한 보간). 답이 오기 전에는 직전 값이 남는다.
  aerialSample: AerialSample | null;
  // 키보드 포커스가 있는 플롯. 그 패널의 읽기값 줄만 스크린 리더에 알린다.
  focusedPlot: "mask" | "aerial" | null;
  setFocusedPlot: (panel: "mask" | "aerial" | null) => void;
  setScenario: (scenario: Scenario) => void;
  /** 프리셋을 바꾸고 바로 계산한다. 치수는 새 프리셋의 기본값이고 광학은 유지한다(UI-SPEC). */
  setPreset: (preset: PresetId) => void;
  /** 값을 그대로 시나리오에 넣어 요청한다. NaN과 범위 밖 값도 걸러지지 않는다(D-07). */
  setDim: (field: DimField, value: number) => void;
  /** setDim과 같은 규칙으로 광학 값을 넣는다. */
  setOptic: (field: OpticsField, value: number) => void;
  /** 시나리오에서 치수를 지워 코어의 기본값으로 돌아간다. 광학은 남는다. */
  resetDims: () => void;
  /** 시나리오에서 광학을 지워 코어의 기본값으로 돌아간다. 치수는 남는다. */
  resetOptics: () => void;
}

const initialState = {
  status: "engine-loading" as SimStatus,
  catalog: null as PresetInfo[] | null,
  opticsInfo: null as OpticsInfo | null,
  showComputing: false,
  scenario: { preset: "dense_ls" } as Scenario,
  meta: null,
  stats: null,
  violations: [] as Violation[],
  fatalMessage: null,
  resultVersion: 0,
  viewMode: "roi" as ViewMode,
  cursor: null as Cursor | null,
  aerialSample: null as AerialSample | null,
  focusedPlot: null as "mask" | "aerial" | null,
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

/** 프리셋을 바꾸거나 치수를 되돌릴 때 남기는 것: 프리셋과, 바꾼 적이 있으면 광학. */
function withoutDims(scenario: Scenario, preset: PresetId): Scenario {
  return scenario.optics ? { preset, optics: scenario.optics } : { preset };
}

function controlSpecs(
  catalog: PresetInfo[] | null,
  opticsInfo: OpticsInfo | null,
  preset: PresetId,
): ControlSpec[] {
  const dims = catalog?.find((p) => p.id === preset)?.controls ?? [];
  return [...dims, ...(opticsInfo?.controls ?? [])];
}

/** 지금 화면에 있는 컨트롤: 지금 프리셋의 치수 뒤에 광학. 위반 문장이 단위와 자릿수를 찾는다. */
export function selectControlSpecs(
  state: Pick<SimState, "catalog" | "opticsInfo" | "scenario">,
): ControlSpec[] {
  return controlSpecs(state.catalog, state.opticsInfo, state.scenario.preset);
}

export const useSimStore = create<SimState>()((set) => ({
  ...initialState,
  // 표시 영역이 바뀌면 커서가 새 영역 밖에 놓일 수 있어 지운다.
  setViewMode: (viewMode) =>
    set({ viewMode, cursor: null, aerialSample: null }),
  setCursor: (cursor) =>
    set(cursor ? { cursor } : { cursor, aerialSample: null }),
  setFocusedPlot: (focusedPlot) => set({ focusedPlot }),
  setScenario: (scenario) => {
    set((s) => ({ scenario, status: statusAfterRequest(s.status) }));
    armComputingTimer();
  },
  setPreset: (preset) => {
    set((s) => ({
      scenario: withoutDims(s.scenario, preset),
      cursor: null,
      aerialSample: null,
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  setDim: (field, value) => {
    set((s) => ({
      scenario: { ...s.scenario, [dimKey(field)]: value },
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  setOptic: (field, value) => {
    set((s) => ({
      scenario: {
        ...s.scenario,
        optics: { ...s.scenario.optics, [field]: value },
      },
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  resetDims: () => {
    set((s) => ({
      scenario: withoutDims(s.scenario, s.scenario.preset),
      status: statusAfterRequest(s.status),
    }));
    armComputingTimer();
  },
  resetOptics: () => {
    set((s) => {
      const { optics: _, ...rest } = s.scenario;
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

/** `selectControlSpecs`의 React 훅. 배열을 새로 만들므로 재료가 바뀔 때만 다시 계산한다. */
export function useControlSpecs(): ControlSpec[] {
  const catalog = useSimStore((s) => s.catalog);
  const opticsInfo = useSimStore((s) => s.opticsInfo);
  const preset = useSimStore((s) => s.scenario.preset);
  return useMemo(
    () => controlSpecs(catalog, opticsInfo, preset),
    [catalog, opticsInfo, preset],
  );
}

/** `selectView`의 React 훅. 객체를 새로 만들므로 meta와 viewMode가 바뀔 때만 다시 계산한다. */
export function useView(): View | null {
  const meta = useSimStore((s) => s.meta);
  const viewMode = useSimStore((s) => s.viewMode);
  return useMemo(() => selectView({ meta, viewMode }), [meta, viewMode]);
}

function onClientEvent(e: ClientEvent): void {
  switch (e.type) {
    case "ready":
      useSimStore.setState((s) => ({
        catalog: e.catalog,
        opticsInfo: e.optics,
        ...(s.status === "engine-loading"
          ? { status: "computing-first" as const }
          : {}),
      }));
      return;
    case "result": {
      clearComputingTimer();
      const r = e.result;
      if (r.ok) {
        aerialData = r.aerial;
        maskData = r.mask ?? null;
        // 끄는 동안의 중간 결과도 그린다. 더 새 요청이 남았으면 아직 계산 중이다.
        useSimStore.setState((s) => ({
          status: e.latest ? "ready" : "recomputing",
          showComputing: false,
          stats: r.stats,
          meta: r.meta,
          violations: [],
          resultVersion: s.resultVersion + 1,
        }));
        if (!e.latest) armComputingTimer();
      } else {
        // 직전의 유효한 배열과 stats는 지우지 않는다.
        useSimStore.setState({
          status: "not-computed",
          showComputing: false,
          violations: r.violations,
        });
      }
      return;
    }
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

let client: ComputeClient | null = null;
let unsubscribeStore: (() => void) | null = null;

/** 클라이언트를 만들고 현재 시나리오를 요청한다. 시나리오가 바뀌면 다시 요청한다. */
export function startEngine(factory?: WorkerFactory): ComputeClient {
  if (client) return client;
  const c = new ComputeClient(factory);
  client = c;
  c.subscribe(onClientEvent);
  unsubscribeStore = useSimStore.subscribe((s, prev) => {
    if (s.scenario !== prev.scenario) c.request(s.scenario);
    // 커서가 움직였거나 새 결과가 왔으면 그 점을 다시 읽는다.
    if (
      s.cursor &&
      (s.cursor !== prev.cursor || s.resultVersion !== prev.resultVersion)
    ) {
      c.sample(s.cursor.xNm, s.cursor.yNm);
    }
  });
  c.request(useSimStore.getState().scenario);
  return c;
}

/** 엔진 오류 화면(engine-failed, engine-crashed)의 "다시 불러오기". */
export function retryEngine(): void {
  if (!client) return;
  useSimStore.setState({ status: "engine-loading", fatalMessage: null });
  client.retry();
}

export function stopEngine(): void {
  clearComputingTimer();
  unsubscribeStore?.();
  unsubscribeStore = null;
  client?.dispose();
  client = null;
}

export function resetSimStore(): void {
  clearComputingTimer();
  aerialData = null;
  maskData = null;
  useSimStore.setState({ ...initialState });
}
