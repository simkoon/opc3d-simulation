import { create } from "zustand";
import {
  type ClientEvent,
  ComputeClient,
  type WorkerFactory,
} from "../compute/client";
import type { Meta, Scenario, Stats, Violation } from "../compute/types";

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

interface SimState {
  status: SimStatus;
  // 치수는 넣지 않는다. 기본값은 코어가 정한다(D-07).
  scenario: Scenario;
  meta: Meta | null;
  stats: Stats | null;
  violations: Violation[];
  fatalMessage: string | null;
  resultVersion: number;
  setScenario: (scenario: Scenario) => void;
}

const initialState = {
  status: "engine-loading" as SimStatus,
  scenario: { preset: "dense_ls" } as Scenario,
  meta: null,
  stats: null,
  violations: [] as Violation[],
  fatalMessage: null,
  resultVersion: 0,
};

export const useSimStore = create<SimState>()((set) => ({
  ...initialState,
  setScenario: (scenario) =>
    set((s) => ({
      scenario,
      // 엔진을 아직 못 불러왔거나 첫 결과 전이면 그 상태를 유지한다.
      status:
        s.status === "engine-loading" ||
        s.status === "computing-first" ||
        s.status === "engine-failed"
          ? s.status
          : "recomputing",
    })),
}));

function onClientEvent(e: ClientEvent): void {
  switch (e.type) {
    case "ready":
      useSimStore.setState((s) =>
        s.status === "engine-loading" ? { status: "computing-first" } : {},
      );
      return;
    case "result": {
      const r = e.result;
      if (r.ok) {
        aerialData = r.aerial;
        maskData = r.mask ?? null;
        useSimStore.setState((s) => ({
          status: "ready",
          stats: r.stats,
          meta: r.meta,
          violations: [],
          resultVersion: s.resultVersion + 1,
        }));
      } else {
        // 직전의 유효한 배열과 stats는 지우지 않는다.
        useSimStore.setState({
          status: "not-computed",
          violations: r.violations,
        });
      }
      return;
    }
    case "engine-failed":
      useSimStore.setState({
        status: "engine-failed",
        fatalMessage: e.message,
      });
      return;
    case "engine-crashed":
      useSimStore.setState({
        status: "engine-crashed",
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
  });
  c.request(useSimStore.getState().scenario);
  return c;
}

/** engine-failed 화면의 "다시 불러오기". */
export function retryEngine(): void {
  if (!client) return;
  useSimStore.setState({ status: "engine-loading", fatalMessage: null });
  client.retry();
}

export function stopEngine(): void {
  unsubscribeStore?.();
  unsubscribeStore = null;
  client?.dispose();
  client = null;
}

export function resetSimStore(): void {
  aerialData = null;
  maskData = null;
  useSimStore.setState({ ...initialState });
}
