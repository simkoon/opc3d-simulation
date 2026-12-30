import { afterEach, describe, expect, it } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  CutData,
  CutPosition,
  Meta,
  OpticsInfo,
  PresetInfo,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  getCut,
  resetSimStore,
  startEngine,
  stopEngine,
  useSimStore,
} from "./simStore";

// 컷라인의 자리는 스토어가 유일한 기준이다. 워커의 답은 표본만 바꾼다.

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

const at = (position_nm: number): CutPosition => ({
  orientation: "horizontal",
  position_nm,
});

const catalog = [
  { id: "dense_ls", controls: [], cut: at(0) },
  {
    id: "l_shape",
    controls: [],
    cut: at(250),
  },
] as unknown as PresetInfo[];

/** 밀집 L/S의 모양. 관심 영역의 반폭은 600, 전체 보기는 960이다. */
function metaFor(pitch: number, tile = 1920): Meta {
  return {
    preset: "dense_ls",
    quality: "final",
    tile_nm: [tile, tile],
    display_grid: [864, 864],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: pitch, cd_nm: 60, gap_nm: null },
  } as unknown as Meta;
}

function cutData(cut: CutPosition, half = 600): CutData {
  return {
    orientation: cut.orientation,
    positionNm: cut.position_nm,
    fromNm: -half,
    toNm: half,
    values: new Float32Array(2),
    blurred: new Float32Array(2),
    intervals: new Float32Array(0),
  };
}

function ok(cut: CutData, meta = metaFor(120)): ComputeResult {
  return {
    ok: true,
    aerial: new Float32Array(1),
    stats: { min: 0, max: 1, center: 0.5 },
    meta,
    cut,
  };
}

const resist = { controls: [], thickness_nm: 100 };
const optics: OpticsInfo = {
  default_shape: "annular",
  shapes: [{ id: "annular", group: "annular", controls: [] }],
};

const state = () => useSimStore.getState();

afterEach(() => {
  stopEngine();
  resetSimStore();
});

/** 첫 결과(컷 y = 0)까지 받은 스토어. */
function boot() {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const w = workers[0];
  w.emit({ type: "ready", version: "t", catalog, optics, resist });
  const [{ seq }] = computes(w);
  w.emit({ type: "result", seq, result: ok(cutData(at(0))) });
  const sent = () => w.posted.slice(1);
  return { w, sent };
}

const computes = (w: FakeWorker): ComputeRequest[] =>
  w.posted.filter((m) => m.type === "compute");

describe("simStore 컷라인", () => {
  it("첫 화면은 계산 하나만 보낸다", () => {
    const { w, sent } = boot();
    expect(w.posted).toHaveLength(1);
    expect(sent()).toEqual([]);
    expect(state().cutline).toEqual(at(0));
  });

  it("엔진이 준비되기 전에 바꾼 표시 영역은 첫 계산에 실린다", () => {
    const workers: FakeWorker[] = [];
    startEngine(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    state().setViewMode("full");
    workers[0].emit({ type: "ready", version: "t", catalog, optics, resist });
    expect(workers[0].posted).toEqual([
      {
        type: "compute",
        seq: 1,
        scenario: { preset: "dense_ls" },
        quality: "final",
        cut: at(0),
        viewMode: "full",
      },
    ]);
  });

  it("옮기면 계산하지 않고 cutline 요청을 보낸다", () => {
    const { w, sent } = boot();
    state().moveCutline(40);
    expect(state().cutline).toEqual(at(40));
    expect(sent()).toEqual([
      { type: "cutline", seq: 1, cut: at(40), viewMode: "roi" },
    ]);
    expect(state().status).toBe("ready");
    expect(computes(w)).toHaveLength(1);
  });

  it("cutline 답은 표본만 바꾸고 cutVersion을 올린다", () => {
    const { w } = boot();
    state().moveCutline(40);
    state().moveCutline(41);
    const { resultVersion, cutVersion } = state();
    const data = cutData(at(40));
    w.emit({ type: "cutline", seq: 1, cut: data });
    expect(getCut()).toBe(data);
    expect(state().cutVersion).toBe(cutVersion + 1);
    expect(state().resultVersion).toBe(resultVersion);
    // 실려 온 옛 위치로 스토어를 덮어쓰지 않는다.
    expect(state().cutline).toEqual(at(41));
    w.emit({ type: "cutline", seq: 1, cut: null });
    expect(getCut()).toBe(data);
    expect(state().cutVersion).toBe(cutVersion + 1);
  });

  it("늦은 결과가 옮긴 컷라인을 되돌리지 않는다", () => {
    const { w, sent } = boot();
    state().setDim("cd", 61);
    state().moveCutline(40);
    w.emit({ type: "result", seq: 2, result: ok(cutData(at(0))) });
    expect(state().cutline).toEqual(at(40));
    expect(sent().filter((m) => m.type === "cutline")).toEqual([
      { type: "cutline", seq: 2, cut: at(40), viewMode: "roi" },
    ]);
  });

  it("결과에 실려 온 컷이 스토어와 같으면 cutline 요청이 나가지 않는다", () => {
    const { w, sent } = boot();
    state().moveCutline(40);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(40)) });
    state().setDim("cd", 61);
    w.emit({ type: "result", seq: 2, result: ok(cutData(at(40))) });
    expect(sent().map((m) => m.type)).toEqual(["cutline", "compute"]);
  });

  it("치수를 바꿔 컷라인이 새 표시 영역의 끝으로 당겨져도 cutline 요청이 나가지 않는다", () => {
    const { w, sent } = boot();
    state().moveCutline(600);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(600)) });
    state().setDim("pitch", 100);
    // 타일이 1000 nm로 줄어 영역이 ±500이다. 코어 쪽(워커)도 같은 함수로 당겨 읽는다.
    w.emit({
      type: "result",
      seq: 2,
      result: ok(cutData(at(500), 500), metaFor(100, 1000)),
    });
    expect(state().cutline).toEqual(at(500));
    expect(sent().map((m) => m.type)).toEqual(["cutline", "compute"]);
  });

  it("중간 결과(latest=false)는 컷라인을 당기지 않는다", () => {
    const { w } = boot();
    state().moveCutline(600);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(600)) });
    state().setDim("pitch", 100);
    state().setDim("pitch", 101);
    w.emit({
      type: "result",
      seq: 2,
      result: ok(cutData(at(500), 500), metaFor(100, 1000)),
    });
    expect(state().cutline).toEqual(at(600));
  });

  it("moveCutline은 표시 영역 안으로 당기고 NaN은 무시한다", () => {
    const { sent } = boot();
    state().moveCutline(9999);
    expect(state().cutline).toEqual(at(600));
    state().moveCutline(Number.NaN);
    expect(state().cutline).toEqual(at(600));
    state().moveCutline(-9999);
    expect(state().cutline).toEqual(at(-600));
    state().moveCutline(-600);
    expect(sent()).toHaveLength(1);
  });

  it("setCutOrientation은 위치를 0으로 두고, 같은 방향을 다시 고르면 아무 일이 없다", () => {
    const { w, sent } = boot();
    state().moveCutline(40);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(40)) });
    state().setCutOrientation("horizontal");
    expect(state().cutline).toEqual(at(40));
    expect(sent()).toHaveLength(1);
    state().setCutOrientation("vertical");
    const vertical = { orientation: "vertical", position_nm: 0 };
    expect(state().cutline).toEqual(vertical);
    expect(sent().at(-1)).toEqual({
      type: "cutline",
      seq: 1,
      cut: vertical,
      viewMode: "roi",
    });
  });

  it("계산되지 않은 상태에서는 컷라인을 옮겨도 상태가 바뀌지 않는다", () => {
    const { w, sent } = boot();
    state().setDim("cd", 500);
    w.emit({ type: "result", seq: 2, result: { ok: false, violations: [] } });
    // 위반 문장이 있는 상태
    useSimStore.setState({
      violations: [
        { field: "cd", error: { code: "overlapping_features" } },
      ] as never,
    });
    const before = state();
    state().moveCutline(40);
    state().setCutOrientation("vertical");
    expect(state()).toBe(before);
    expect(sent().map((m) => m.type)).toEqual(["compute"]);
  });

  it("표시 영역을 줄이면 컷라인을 새 영역 안으로 당긴다", () => {
    const { w, sent } = boot();
    state().setViewMode("full");
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(0), 960) });
    state().moveCutline(900);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(900), 960) });
    state().setViewMode("roi");
    expect(state().cutline).toEqual(at(600));
    expect(sent().at(-1)).toEqual({
      type: "cutline",
      seq: 1,
      cut: at(600),
      viewMode: "roi",
    });
  });

  it("커서가 있으면 컷라인을 옮길 때 새 자리로 다시 읽는다", () => {
    const { w, sent } = boot();
    state().setCursor({ xNm: 5, yNm: 6 });
    w.emit({
      type: "sample",
      seq: 1,
      sample: { xNm: 5, yNm: 6, value: 0.5, cutValue: 0.25 },
    });
    state().moveCutline(40);
    w.emit({ type: "cutline", seq: 1, cut: cutData(at(40)) });
    expect(sent()).toEqual([
      { type: "sample", seq: 1, xNm: 5, yNm: 6, cut: at(0) },
      { type: "cutline", seq: 1, cut: at(40), viewMode: "roi" },
      { type: "sample", seq: 1, xNm: 5, yNm: 6, cut: at(40) },
    ]);
  });
});

describe("simStore 확산 뒤 표본", () => {
  it("워커가 읽은 구간과 확산 뒤 값을 받은 그대로 둔다", () => {
    const { w } = boot();
    const intervals = new Float32Array([-90, -30, 30, 90]);
    const read = { ...cutData(at(20)), intervals };
    state().moveCutline(20);
    const [{ seq }] = computes(w);
    w.emit({ type: "cutline", seq, cut: read });
    // 구간은 `from, to` 쌍을 이어 붙인 납작한 배열이고 수는 length / 2다.
    expect(getCut()?.intervals).toBe(intervals);
    state().setCursor({ xNm: 0, yNm: 20 });
    const sample = {
      xNm: 0,
      yNm: 20,
      value: 0.2,
      cutValue: 0.2,
      cutBlurred: 0.4,
    };
    w.emit({ type: "sample", seq, sample });
    expect(state().aerialSample).toEqual(sample);
  });
});
