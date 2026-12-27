import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  Meta,
  PresetInfo,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  COMPUTING_INDICATOR_DELAY_MS,
  getMask,
  resetSimStore,
  startEngine,
  stopEngine,
  useSimStore,
} from "./simStore";

/** 기록된 메시지가 compute 요청인지 확인하고 돌려준다. */
function computeOf(m: WorkerRequest | undefined): ComputeRequest {
  if (m?.type !== "compute") throw new Error("compute 요청이 아니다");
  return m;
}

class FakeWorker implements WorkerLike {
  posted: WorkerRequest[] = [];
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  postMessage(msg: WorkerRequest): void {
    this.posted.push(msg);
  }
  terminate(): void {}
  emit(data: WorkerResponse): void {
    this.onmessage?.({ data });
  }
}

const catalog: PresetInfo[] = [
  {
    id: "dense_ls",
    tone: "bright_field",
    boundary: "periodic",
    anchor_nm: [0, 0],
    controls: [
      { field: "pitch", default: 100, min: 50, max: 900 },
      { field: "cd", default: 40, min: 5, max: 700 },
    ],
    fixed: {},
  },
];

const ok = (center: number): ComputeResult => ({
  ok: true,
  aerial: new Float32Array([center]),
  stats: { min: 0, max: center, center },
  meta: { preset: "dense_ls" } as unknown as Meta,
});

function boot() {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const w = workers[0];
  w.emit({ type: "ready", version: "t", catalog });
  w.emit({ type: "result", seq: 1, result: ok(0.1) });
  return w;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stopEngine();
  resetSimStore();
  vi.useRealTimers();
});

describe("simStore 치수 상태", () => {
  it("ready가 코어의 카탈로그를 스토어에 싣는다", () => {
    boot();
    expect(useSimStore.getState().catalog).toEqual(catalog);
  });

  it("setDim은 NaN과 범위 밖 값도 그대로 시나리오에 넣어 요청한다", () => {
    const w = boot();
    const { setDim } = useSimStore.getState();
    setDim("cd", Number.NaN);
    expect(computeOf(w.posted.at(-1)).scenario.cd_nm).toBeNaN();
    setDim("cd", 5000);
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({
      preset: "dense_ls",
      cd_nm: 5000,
    });
    setDim("pitch", -3);
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({
      preset: "dense_ls",
      cd_nm: 5000,
      pitch_nm: -3,
    });
  });

  it("resetDims는 치수를 시나리오에서 지워 코어의 기본값에 맡긴다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 70);
    useSimStore.getState().resetDims();
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({ preset: "dense_ls" });
  });

  it("150ms 안에 응답이 오면 showComputing은 켜지지 않는다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 61);
    expect(useSimStore.getState().status).toBe("recomputing");
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS - 1);
    expect(useSimStore.getState().showComputing).toBe(false);
    w.emit({ type: "result", seq: 2, result: ok(0.2) });
    vi.advanceTimersByTime(1000);
    expect(useSimStore.getState().showComputing).toBe(false);
    expect(useSimStore.getState().status).toBe("ready");
  });

  it("150ms가 지나도 응답이 없을 때만 켜지고 응답이 오면 꺼진다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 61);
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS);
    expect(useSimStore.getState().showComputing).toBe(true);
    w.emit({ type: "result", seq: 2, result: ok(0.2) });
    expect(useSimStore.getState().showComputing).toBe(false);
  });

  it("위반 응답도 계산 중 표시를 끄고 위반은 다음 응답까지 남는다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 500);
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS);
    expect(useSimStore.getState().showComputing).toBe(true);
    const violation = {
      field: "cd" as const,
      error: {
        code: "cd_not_less_than_pitch" as const,
        params: { cd_nm: 500, pitch_nm: 100 },
      },
    };
    w.emit({
      type: "result",
      seq: 2,
      result: { ok: false, violations: [violation] },
    });
    expect(useSimStore.getState().showComputing).toBe(false);
    expect(useSimStore.getState().violations).toEqual([violation]);

    // 다시 요청해도 직전 응답의 위반은 새 응답이 올 때까지 지워지지 않는다.
    useSimStore.getState().setDim("cd", 40);
    expect(useSimStore.getState().violations).toEqual([violation]);
    w.emit({ type: "result", seq: 3, result: ok(0.3) });
    expect(useSimStore.getState().violations).toEqual([]);
  });

  it("setPreset은 치수를 지우고 새 프리셋의 기본값으로 바로 요청한다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 70);
    useSimStore.getState().setDim("pitch", 90);
    useSimStore.getState().setPreset("l_shape");
    expect(useSimStore.getState().scenario).toEqual({ preset: "l_shape" });
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({ preset: "l_shape" });
    expect(useSimStore.getState().status).toBe("recomputing");
  });

  it("결과의 mask 배열을 getMask로 읽고, mask가 없는 결과는 null이다", () => {
    const w = boot();
    expect(getMask()).toBeNull();
    useSimStore.getState().setDim("cd", 61);
    const mask = new Float32Array([0, 1]);
    w.emit({
      type: "result",
      seq: 2,
      result: { ...(ok(0.2) as Extract<ComputeResult, { ok: true }>), mask },
    });
    expect(getMask()).toBe(mask);
  });
});
