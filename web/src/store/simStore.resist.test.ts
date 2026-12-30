import { afterEach, describe, expect, it } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  Meta,
  OpticsInfo,
  PresetInfo,
  ResistInfo,
  ResistResult,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  getResist,
  resetSimStore,
  scenarioDiffusion,
  selectControlSpecs,
  selectDoneAnnounced,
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

const resist: ResistInfo = {
  thickness_nm: 100,
  controls: [
    {
      field: "diffusion",
      default: 5,
      min: 0,
      max: 50,
      step: 1,
      unit: "nm",
      digits: null,
    },
  ],
};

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
  w.emit({ type: "ready", version: "t", catalog, optics, resist });
  const first = resistOf(1);
  w.emit({ type: "result", seq: computes(w)[0].seq, result: ok(first) });
  return { w, first };
}

describe("simStore 확산 길이", () => {
  it("첫 ready가 레지스트 카탈로그를 채우고 reset이 비운다", () => {
    expect(state().resistInfo).toBeNull();
    boot();
    expect(state().resistInfo).toEqual(resist);
    stopEngine();
    resetSimStore();
    expect(state().resistInfo).toBeNull();
  });

  it("setDiffusion은 값을 넣고 등급을 그대로 둔 채 다시 청한다", () => {
    const { w } = boot();
    state().setDiffusion(6, "live");
    expect(state().scenario.diffusion_nm).toBe(6);
    expect(scenarioDiffusion(state().scenario)).toBe(6);
    expect(state().quality).toBe("final");
    expect(state().status).toBe("recomputing");
    // 영상의 열쇠에 들어가지 않아 완료를 다시 알리지 않는다.
    expect(selectDoneAnnounced(state())).toBe(true);
    expect(computes(w).at(-1)).toMatchObject({
      quality: "final",
      scenario: { diffusion_nm: 6 },
    });
  });

  it("확산 길이는 프리셋, 치수와 광학의 되돌리기와 조명 형태에 남는다", () => {
    boot();
    state().setDiffusion(20);
    state().setPreset("iso_line");
    expect(state().scenario.diffusion_nm).toBe(20);
    state().setDim("cd", 70);
    state().resetDims();
    expect(state().scenario).toEqual({
      preset: "iso_line",
      diffusion_nm: 20,
    });
    state().setOptic("na", 1.1);
    state().setShape("quasar");
    expect(state().scenario.diffusion_nm).toBe(20);
    state().resetOptics();
    expect(state().scenario).toEqual({
      preset: "iso_line",
      diffusion_nm: 20,
    });
  });

  it("resetResist는 확산 길이만 지운다", () => {
    const { w } = boot();
    state().setOptic("na", 1.1);
    state().setDiffusion(20);
    state().resetResist();
    expect(state().scenario).toEqual({
      preset: "dense_ls",
      optics: { na: 1.1 },
    });
    expect(computes(w)[0].scenario).not.toHaveProperty("diffusion_nm");
  });

  it("지금 화면의 컨트롤 끝에 확산 길이가 있다", () => {
    boot();
    expect(selectControlSpecs(state()).map((c) => c.field)).toEqual([
      "diffusion",
    ]);
  });
});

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
