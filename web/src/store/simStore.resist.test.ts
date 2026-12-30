import { afterEach, describe, expect, it } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  Meta,
  OpticsInfo,
  PresetInfo,
  ResistResult,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  getResist,
  resetSimStore,
  startEngine,
  stopEngine,
  useSimStore,
} from "./simStore";

// 컨투어의 큰 배열은 React 상태 밖에 있고 resistVersion이 바뀜을 알린다.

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

const meta = {
  preset: "dense_ls",
  quality: "final",
  tile_nm: [1920, 1920],
  display_grid: [864, 864],
  anchor_nm: [0, 0],
  boundary: "periodic",
  dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
} as unknown as Meta;

const optics: OpticsInfo = {
  default_shape: "annular",
  shapes: [{ id: "annular", group: "annular", controls: [] }],
};

const resistOf = (level: number) => ({ level }) as unknown as ResistResult;

const ok = (resist: ResistResult): ComputeResult => ({
  ok: true,
  aerial: new Float32Array(1),
  stats: { min: 0, max: 1, center: 0.5 },
  meta,
  resist,
});

const state = () => useSimStore.getState();

const computes = (w: FakeWorker): ComputeRequest[] =>
  w.posted.filter((m) => m.type === "compute");

afterEach(() => {
  stopEngine();
  resetSimStore();
});

/** 첫 결과까지 받은 스토어. `cut`이 false면 컷라인이 없는 카탈로그다. */
function boot(cut = true) {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const w = workers[0];
  const catalog = [
    {
      id: "dense_ls",
      controls: [],
      ...(cut && { cut: { orientation: "horizontal", position_nm: 0 } }),
    },
  ] as unknown as PresetInfo[];
  w.emit({ type: "ready", version: "t", catalog, optics });
  const first = resistOf(1);
  w.emit({ type: "result", seq: computes(w)[0].seq, result: ok(first) });
  return { w, first };
}

describe("simStore 컨투어", () => {
  it("result가 오면 getResist()가 새 값을 주고 resistVersion이 오른다", () => {
    expect(getResist()).toBeNull();
    const before = state().resistVersion;
    const { w, first } = boot();
    expect(getResist()).toBe(first);
    expect(state().resistVersion).toBe(before + 1);

    state().setOptic("dose", 1.1);
    const second = resistOf(2);
    w.emit({ type: "result", seq: computes(w)[1].seq, result: ok(second) });
    expect(getResist()).toBe(second);
    expect(state().resistVersion).toBe(before + 2);
  });

  it("cutline 답에 실린 컨투어로 바꾸고, 없으면 그대로 둔다", () => {
    const { w, first } = boot();
    state().setViewMode("full");
    const sent = w.posted.at(-1);
    if (sent?.type !== "cutline") throw new Error("cutline 요청이 아니다");
    expect(sent.viewMode).toBe("full");
    const version = state().resistVersion;
    w.emit({ type: "cutline", seq: sent.seq, cut: null });
    expect(getResist()).toBe(first);
    expect(state().resistVersion).toBe(version);

    state().setViewMode("roi");
    const again = w.posted.at(-1);
    if (again?.type !== "cutline") throw new Error("cutline 요청이 아니다");
    const next = resistOf(3);
    w.emit({ type: "cutline", seq: again.seq, cut: null, resist: next });
    expect(getResist()).toBe(next);
    expect(state().resistVersion).toBe(version + 1);
  });

  it("컷라인이 없어도 표시 영역을 바꾸면 컨투어를 다시 읽는 요청이 나간다", () => {
    const { w } = boot(false);
    expect(state().cutline).toBeNull();
    const before = w.posted.length;
    state().setViewMode("full");
    expect(w.posted).toHaveLength(before + 1);
    expect(w.posted.at(-1)).toMatchObject({
      type: "compute",
      viewMode: "full",
    });
  });

  it("계산되지 않음과 resetSimStore 뒤에는 컨투어가 없다", () => {
    const { w } = boot();
    state().setOptic("na", 2);
    const version = state().resistVersion;
    w.emit({
      type: "result",
      seq: computes(w)[1].seq,
      result: { ok: false, violations: [] },
    });
    expect(getResist()).toBeNull();
    expect(state().resistVersion).toBe(version + 1);

    stopEngine();
    resetSimStore();
    boot();
    expect(getResist()).not.toBeNull();
    stopEngine();
    resetSimStore();
    expect(getResist()).toBeNull();
    expect(state().resistVersion).toBe(0);
  });
});
