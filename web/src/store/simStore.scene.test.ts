import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  CutlineRequest,
  Meta,
  OpticsInfo,
  PresetInfo,
  ResistInfo,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  requestView,
  resetSimStore,
  startEngine,
  stopEngine,
  useSimStore,
} from "./simStore";

// 3D의 무늬 창은 늘 관심 영역이다(D-40, C-10). 2D의 "계산 타일 전체" 선택은 남는다.

const webgl = vi.hoisted(() => ({ available: true }));
vi.mock("../state/webgl", () => ({
  detectWebGL2: () => webgl.available,
}));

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

const resist: ResistInfo = { thickness_nm: 100, controls: [] };
const optics: OpticsInfo = {
  default_shape: "annular",
  shapes: [{ id: "annular", group: "annular", controls: [] }],
};

const ok: ComputeResult = {
  ok: true,
  aerial: new Float32Array(1),
  stats: { min: 0, max: 1, center: 0.5 },
  meta,
};

const state = () => useSimStore.getState();
const computes = (w: FakeWorker): ComputeRequest[] =>
  w.posted.filter((m) => m.type === "compute");
const cutlines = (w: FakeWorker): CutlineRequest[] =>
  w.posted.filter((m) => m.type === "cutline");

afterEach(() => {
  stopEngine();
  resetSimStore();
  webgl.available = true;
});

/** 첫 결과까지 받은 스토어 */
function boot(search = "") {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  }, search);
  const w = workers[0];
  const catalog = [
    {
      id: "dense_ls",
      controls: [],
      cut: { orientation: "horizontal", position_nm: 0 },
    },
  ] as unknown as PresetInfo[];
  w.emit({ type: "ready", version: "t", catalog, optics, resist });
  w.emit({ type: "result", seq: computes(w)[0].seq, result: ok });
  return w;
}

/** 마지막 cutline 요청에 답해 다음 요청이 나갈 수 있게 한다. */
function answerCutline(w: FakeWorker) {
  const last = cutlines(w).at(-1);
  if (last) w.emit({ type: "cutline", seq: last.seq, cut: null });
}

describe("requestView", () => {
  it("3D 장면을 그릴 수 있는 3D 화면의 요청은 관심 영역이다", () => {
    const full = { viewMode: "full" } as const;
    expect(requestView({ ...full, screen: "3d", sceneAvailable: true })).toBe(
      "roi",
    );
    expect(requestView({ ...full, screen: "2d", sceneAvailable: true })).toBe(
      "full",
    );
    expect(requestView({ ...full, screen: "3d", sceneAvailable: false })).toBe(
      "full",
    );
    expect(
      requestView({ viewMode: "roi", screen: "2d", sceneAvailable: true }),
    ).toBe("roi");
  });
});

describe("simStore 3D의 표시 영역", () => {
  it("3D에서는 viewMode가 full이어도 요청은 roi이고 상태는 full로 남는다", () => {
    const w = boot();
    state().setViewMode("full");
    // 3D의 창은 바뀌지 않아 줄을 다시 읽지 않는다.
    expect(cutlines(w)).toHaveLength(0);
    state().setDim("cd", 70);
    expect(computes(w).at(-1)?.viewMode).toBe("roi");
    w.emit({ type: "result", seq: computes(w).at(-1)?.seq ?? 0, result: ok });
    state().moveCutline(100);
    expect(cutlines(w).at(-1)?.viewMode).toBe("roi");
    expect(state().viewMode).toBe("full");
  });

  it("full인 채 화면을 바꾸면 그 창의 cutline 요청이 하나 나가고 영상은 다시 풀지 않는다", () => {
    const w = boot();
    state().setViewMode("full");
    state().setScreen("2d");
    expect(cutlines(w)).toHaveLength(1);
    expect(cutlines(w)[0].viewMode).toBe("full");
    answerCutline(w);
    state().setScreen("3d");
    expect(cutlines(w)).toHaveLength(2);
    expect(cutlines(w)[1].viewMode).toBe("roi");
    expect(computes(w)).toHaveLength(1);
  });

  it("roi면 화면을 바꿔도 요청이 나가지 않는다", () => {
    const w = boot();
    const sent = w.posted.length;
    state().setScreen("2d");
    state().setScreen("3d");
    expect(w.posted).toHaveLength(sent);
  });

  it("3D를 그릴 수 없으면 3D 화면에서도 full로 청한다", () => {
    webgl.available = false;
    const w = boot();
    state().setViewMode("full");
    expect(cutlines(w).at(-1)?.viewMode).toBe("full");
  });
});
