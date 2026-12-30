import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CutPosition, WorkerRequest, WorkerResponse } from "./types";

// 실제 worker.ts를 불러 초기화의 실패 경로를 검사한다. WASM 패키지만 가짜로 바꾸고,
// 전역 self는 보낸 메시지를 기록하는 가짜 워커 스코프로 바꾼다.
const wasm = vi.hoisted(() => ({
  init: vi.fn<() => Promise<void>>(),
  compute: vi.fn(),
  engine_version: vi.fn<() => string>(),
  preset_catalog: vi.fn<() => unknown>(),
  optics_catalog: vi.fn<() => unknown>(),
  resist_catalog: vi.fn<() => unknown>(),
  sample_aerial: vi.fn<(x: number, y: number) => number | undefined>(),
  cutline: vi.fn<(...args: unknown[]) => Float32Array | undefined>(),
  sample_resist: vi.fn<(x: number, y: number) => number | undefined>(),
  resist_cutline: vi.fn<(...args: unknown[]) => unknown>(),
  resist: vi.fn<(...args: number[]) => unknown>(),
}));

vi.mock("../wasm-pkg/litho_wasm.js", () => ({
  default: wasm.init,
  compute: wasm.compute,
  engine_version: wasm.engine_version,
  preset_catalog: wasm.preset_catalog,
  optics_catalog: wasm.optics_catalog,
  resist_catalog: wasm.resist_catalog,
  sample_aerial: wasm.sample_aerial,
  cutline: wasm.cutline,
  sample_resist: wasm.sample_resist,
  resist_cutline: wasm.resist_cutline,
  resist: wasm.resist,
}));

const catalog = [
  { id: "dense_ls", cut: { orientation: "horizontal", position_nm: 0 } },
];
const optics = { shapes: [{ id: "annular" }], default_shape: "annular" };
const resist = { controls: [{ field: "diffusion" }], thickness_nm: 100 };
// 워커가 배열을 옮기지 않고 그대로 넘기므로 시험마다 같은 객체를 써도 된다.
const resistLine = {
  blurred: new Float32Array(513).fill(0.25),
  intervals: new Float32Array([-90, -30, 30, 90]),
};

interface FakeScope {
  posted: WorkerResponse[];
  transfers: Transferable[][];
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => unknown) | null;
}

/** 모듈 캐시를 비우고 worker.ts를 새로 불러온 뒤, 초기화가 끝날 때까지 한 차례 기다린다. */
async function loadWorker(): Promise<FakeScope> {
  const scope: FakeScope = {
    posted: [],
    transfers: [],
    postMessage(msg, transfer) {
      this.posted.push(msg);
      this.transfers.push(transfer ?? []);
    },
    onmessage: null,
  };
  vi.resetModules();
  vi.stubGlobal("self", scope);
  await import("./worker");
  await new Promise((resolve) => setTimeout(resolve, 0));
  return scope;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  wasm.init.mockReset().mockResolvedValue(undefined);
  wasm.compute.mockReset();
  wasm.engine_version.mockReset().mockReturnValue("9.9.9");
  wasm.preset_catalog.mockReset().mockReturnValue(catalog);
  wasm.optics_catalog.mockReset().mockReturnValue(optics);
  wasm.resist_catalog.mockReset().mockReturnValue(resist);
  wasm.sample_aerial.mockReset();
  wasm.cutline.mockReset();
  wasm.sample_resist.mockReset();
  wasm.resist_cutline.mockReset().mockReturnValue(resistLine);
  wasm.resist.mockReset().mockReturnValue(null);
});

describe("worker 초기화", () => {
  it("engine_version이 던지면 init-failed 하나를 보내고 ready는 보내지 않는다", async () => {
    wasm.engine_version.mockImplementation(() => {
      throw new Error("version boom");
    });
    const scope = await loadWorker();
    expect(scope.posted).toEqual([
      { type: "init-failed", message: "Error: version boom" },
    ]);
  });

  it("preset_catalog가 던지면 init-failed 하나를 보내고 ready는 보내지 않는다", async () => {
    wasm.preset_catalog.mockImplementation(() => {
      throw new Error("catalog boom");
    });
    const scope = await loadWorker();
    expect(scope.posted).toEqual([
      { type: "init-failed", message: "Error: catalog boom" },
    ]);
  });

  it("init이 거부되면 init-failed 하나를 보낸다", async () => {
    wasm.init.mockRejectedValue(new Error("wasm 404"));
    const scope = await loadWorker();
    expect(scope.posted).toEqual([
      { type: "init-failed", message: "Error: wasm 404" },
    ]);
  });

  it("정상이면 버전과 세 카탈로그가 든 ready 하나를 보낸다", async () => {
    const scope = await loadWorker();
    expect(scope.posted).toEqual([
      { type: "ready", version: "9.9.9", catalog, optics, resist },
    ]);
  });

  it("초기화에 실패한 뒤의 compute 요청에는 아무것도 보내지 않고 거부 없이 끝난다", async () => {
    wasm.engine_version.mockImplementation(() => {
      throw new Error("version boom");
    });
    const scope = await loadWorker();
    const before = scope.posted.length;
    await expect(
      Promise.resolve(
        scope.onmessage?.({
          data: {
            type: "compute",
            seq: 1,
            scenario: { preset: "dense_ls" },
            quality: "final",
            cut: null,
            viewMode: "roi",
          },
        } as MessageEvent<WorkerRequest>),
      ),
    ).resolves.toBeUndefined();
    expect(scope.posted).toHaveLength(before);
    expect(wasm.compute).not.toHaveBeenCalled();
  });
});

describe("worker의 한 점 읽기", () => {
  const send = (scope: FakeScope, data: WorkerRequest) =>
    scope.onmessage?.({ data } as MessageEvent<WorkerRequest>);

  it("보관한 영상의 번호가 같으면 값을, 다르거나 타일 밖이면 null을 보낸다", async () => {
    const scope = await loadWorker();
    wasm.compute.mockReturnValue({ ok: false, violations: [] });
    await send(scope, {
      type: "compute",
      seq: 3,
      scenario: { preset: "dense_ls" },
      quality: "final",
      cut: null,
      viewMode: "roi",
    });
    wasm.sample_aerial.mockReturnValueOnce(0.25).mockReturnValueOnce(undefined);
    await send(scope, { type: "sample", seq: 3, xNm: 1, yNm: -2 });
    await send(scope, { type: "sample", seq: 3, xNm: 9999, yNm: 0 });
    await send(scope, { type: "sample", seq: 2, xNm: 1, yNm: -2 });
    expect(wasm.sample_aerial.mock.calls).toEqual([
      [1, -2],
      [9999, 0],
    ]);
    expect(scope.posted.slice(-3)).toEqual([
      { type: "sample", seq: 3, sample: { xNm: 1, yNm: -2, value: 0.25 } },
      { type: "sample", seq: 3, sample: { xNm: 9999, yNm: 0, value: null } },
      { type: "sample", seq: 2, sample: { xNm: 1, yNm: -2, value: null } },
    ]);
  });
});

describe("worker의 계산 등급", () => {
  it.each(["preview", "final"] as const)(
    "compute 요청의 등급(%s)을 그대로 넘긴다",
    async (quality) => {
      const scope = await loadWorker();
      wasm.compute.mockReturnValue({ ok: false, violations: [] });
      const scenario = { preset: "l_shape" as const };
      await scope.onmessage?.({
        data: {
          type: "compute",
          seq: 1,
          scenario,
          quality,
          cut: null,
          viewMode: "roi",
        },
      } as MessageEvent<WorkerRequest>);
      expect(wasm.compute.mock.calls).toEqual([[scenario, { quality }]]);
    },
  );
});

describe("worker의 컷라인", () => {
  // 밀집 L/S 기본값의 모양. 관심 영역은 반폭 600, 전체 보기는 960이다.
  const meta = {
    tile_nm: [1920, 1920],
    display_grid: [864, 864],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  };
  const ok = () => ({ ok: true, aerial: new Float32Array(4), meta });
  const values = () => new Float32Array(513).fill(0.25);

  async function computed(
    cut: CutPosition | null,
    viewMode: "roi" | "full" = "roi",
  ) {
    const scope = await loadWorker();
    await scope.onmessage?.({
      data: {
        type: "compute",
        seq: 1,
        scenario: { preset: "dense_ls" },
        quality: "final",
        cut,
        viewMode,
      },
    } as MessageEvent<WorkerRequest>);
    const last = scope.posted.at(-1);
    if (last?.type !== "result" || !last.result.ok) {
      throw new Error("성공 결과가 아니다");
    }
    return { scope, result: last.result };
  }

  it("표시 영역의 양 끝 사이를 읽어 결과에 싣고 버퍼를 넘긴다", async () => {
    wasm.compute.mockReturnValue(ok());
    const read = values();
    wasm.cutline.mockReturnValue(read);
    const { scope, result } = await computed({
      orientation: "vertical",
      position_nm: 30,
    });
    expect(wasm.cutline.mock.calls).toEqual([["vertical", 30, -600, 600]]);
    expect(result.cut).toEqual({
      orientation: "vertical",
      positionNm: 30,
      fromNm: -600,
      toNm: 600,
      values: read,
      blurred: resistLine.blurred,
      intervals: resistLine.intervals,
    });
    // 확산 뒤 표본과 구간은 aerial 표본과 같은 줄에서 읽는다.
    expect(wasm.resist_cutline.mock.calls).toEqual(wasm.cutline.mock.calls);
    for (const array of [read, resistLine.blurred, resistLine.intervals]) {
      expect(scope.transfers.at(-1)).toContain(array.buffer);
    }
    expect(scope.posted).toHaveLength(2);
  });

  it.each([
    ["orders", { kind: "orders", spacing: 1, orders: new Float32Array(6) }],
    [
      "continuous",
      {
        kind: "continuous",
        nx: 1,
        ny: 1,
        step: 1,
        background: true,
        magnitude: new Float32Array(1),
      },
    ],
  ])("퓨필 데이터(%s)의 배열 버퍼도 넘긴다", async (_, content) => {
    const scope = await loadWorker();
    const pupil = { na: 1.35, source: [], content };
    wasm.compute.mockReturnValue({ ...ok(), pupil });
    wasm.cutline.mockReturnValue(values());
    await scope.onmessage?.({
      data: {
        type: "compute",
        seq: 1,
        scenario: { preset: "dense_ls" },
        quality: "final",
        cut: null,
        viewMode: "roi",
      },
    } as MessageEvent<WorkerRequest>);
    const array = "orders" in content ? content.orders : content.magnitude;
    expect(scope.transfers.at(-1)).toContain(array.buffer);
    // 메시지 종류는 늘지 않는다: ready와 result뿐이다.
    expect(scope.posted.map((m) => m.type)).toEqual(["ready", "result"]);
  });

  it("전체 보기면 타일 전체를 읽는다", async () => {
    wasm.compute.mockReturnValue(ok());
    wasm.cutline.mockReturnValue(values());
    const { result } = await computed(
      { orientation: "horizontal", position_nm: 0 },
      "full",
    );
    expect([result.cut?.fromNm, result.cut?.toNm]).toEqual([-960, 960]);
  });

  it("컷라인이 없으면 프리셋의 처음 자리를 읽는다", async () => {
    wasm.compute.mockReturnValue(ok());
    wasm.cutline.mockReturnValue(values());
    const { result } = await computed(null);
    expect(result.cut).toMatchObject({
      orientation: "horizontal",
      positionNm: 0,
    });
  });

  it("영역 밖의 자리는 끝으로 당겨 읽고 당긴 값을 돌려준다", async () => {
    wasm.compute.mockReturnValue(ok());
    wasm.cutline.mockReturnValue(values());
    const { result } = await computed({
      orientation: "horizontal",
      position_nm: 700,
    });
    expect(wasm.cutline.mock.calls[0]).toEqual(["horizontal", 600, -600, 600]);
    expect(result.cut?.positionNm).toBe(600);
  });

  it("위반 결과에는 컷이 없다", async () => {
    wasm.compute.mockReturnValue({ ok: false, violations: [] });
    const scope = await loadWorker();
    await scope.onmessage?.({
      data: {
        type: "compute",
        seq: 1,
        scenario: { preset: "dense_ls" },
        quality: "final",
        cut: null,
        viewMode: "roi",
      },
    } as MessageEvent<WorkerRequest>);
    expect(wasm.cutline).not.toHaveBeenCalled();
    expect(scope.posted.at(-1)).toEqual({
      type: "result",
      seq: 1,
      result: { ok: false, violations: [] },
    });
  });
});

describe("worker의 컷라인 요청", () => {
  const meta = {
    tile_nm: [1920, 1920],
    display_grid: [864, 864],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  };
  const send = (scope: FakeScope, data: WorkerRequest) =>
    scope.onmessage?.({ data } as MessageEvent<WorkerRequest>);
  const compute = (seq: number): WorkerRequest => ({
    type: "compute",
    seq,
    scenario: { preset: "dense_ls" },
    quality: "final",
    cut: null,
    viewMode: "roi",
  });
  const request = (seq: number, position_nm: number): WorkerRequest => ({
    type: "cutline",
    seq,
    cut: { orientation: "vertical", position_nm },
    viewMode: "full",
  });

  async function booted() {
    const scope = await loadWorker();
    wasm.compute.mockReturnValue({
      ok: true,
      aerial: new Float32Array(4),
      meta,
    });
    wasm.cutline.mockReturnValue(new Float32Array(513));
    await send(scope, compute(3));
    wasm.cutline.mockClear();
    return scope;
  }

  it("영상 번호가 같으면 마지막 결과의 범위로 당겨 읽고 버퍼를 넘긴다", async () => {
    const scope = await booted();
    const values = new Float32Array(513).fill(0.5);
    wasm.cutline.mockReturnValue(values);
    await send(scope, request(3, 5000));
    expect(wasm.cutline.mock.calls).toEqual([["vertical", 960, -960, 960]]);
    expect(scope.posted.at(-1)).toEqual({
      type: "cutline",
      seq: 3,
      cut: {
        orientation: "vertical",
        positionNm: 960,
        fromNm: -960,
        toNm: 960,
        values,
        blurred: resistLine.blurred,
        intervals: resistLine.intervals,
      },
    });
    expect(wasm.resist_cutline).toHaveBeenLastCalledWith(
      "vertical",
      960,
      -960,
      960,
    );
    for (const array of [values, resistLine.blurred, resistLine.intervals]) {
      expect(scope.transfers.at(-1)).toContain(array.buffer);
    }
    expect(wasm.compute).toHaveBeenCalledTimes(1);
  });

  it("번호가 다르거나 마지막 결과가 위반이면 읽지 않고 null을 보낸다", async () => {
    const scope = await booted();
    await send(scope, request(2, 0));
    expect(scope.posted.at(-1)).toEqual({ type: "cutline", seq: 2, cut: null });
    wasm.compute.mockReturnValue({ ok: false, violations: [] });
    await send(scope, compute(4));
    await send(scope, request(4, 0));
    expect(scope.posted.at(-1)).toEqual({ type: "cutline", seq: 4, cut: null });
    expect(wasm.cutline).not.toHaveBeenCalled();
  });

  it("한 점 읽기는 커서 위치의 값과, 커서를 컷라인 위로 옮긴 점의 값을 함께 준다", async () => {
    const scope = await booted();
    wasm.sample_aerial.mockImplementation((x, y) => x + y / 1000);
    wasm.sample_resist.mockImplementation((x, y) => 100 + x + y / 1000);
    await send(scope, {
      type: "sample",
      seq: 3,
      xNm: 10,
      yNm: 20,
      cut: { orientation: "horizontal", position_nm: 7 },
    });
    await send(scope, {
      type: "sample",
      seq: 3,
      xNm: 10,
      yNm: 20,
      cut: { orientation: "vertical", position_nm: 7 },
    });
    await send(scope, {
      type: "sample",
      seq: 2,
      xNm: 10,
      yNm: 20,
      cut: { orientation: "vertical", position_nm: 7 },
    });
    expect(wasm.sample_aerial.mock.calls).toEqual([
      [10, 20],
      [10, 7],
      [10, 20],
      [7, 20],
    ]);
    // 확산 뒤의 값은 컷라인 위의 점에서만 읽고, 번호가 다르면 읽지 않는다.
    expect(wasm.sample_resist.mock.calls).toEqual([
      [10, 7],
      [7, 20],
    ]);
    expect(
      scope.posted
        .slice(-3)
        .map((m) => (m.type === "sample" ? m.sample : null)),
    ).toEqual([
      {
        xNm: 10,
        yNm: 20,
        value: 10.02,
        cutValue: 10.007,
        cutBlurred: 110.007,
      },
      {
        xNm: 10,
        yNm: 20,
        value: 10.02,
        cutValue: 7.02,
        cutBlurred: 107.02,
      },
      { xNm: 10, yNm: 20, value: null, cutValue: null, cutBlurred: null },
    ]);
  });
});

describe("worker의 컨투어", () => {
  // 밀집 L/S의 모양. 관심 영역은 반폭 600, 전체 보기는 960이다.
  const meta = {
    tile_nm: [1920, 1920],
    display_grid: [864, 864],
    display_pixel_nm: 8.5,
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  };
  const raw = () => ({
    state: "patterned",
    window_nm: [-600, 600, -600, 600],
    step_nm: 4,
    level: 0.3131,
    diffusion_nm: 5,
    opens_at: 0.4,
    remains_at: Number.POSITIVE_INFINITY,
    line_points: new Float32Array(4),
    line_offsets: new Uint32Array([0, 2]),
    polygon_points: new Float32Array(8),
    ring_offsets: new Uint32Array([0, 4]),
    polygon_rings: new Uint32Array([0, 1]),
    target_points: new Float32Array(10),
    target_offsets: new Uint32Array([0, 5]),
  });
  const send = (scope: FakeScope, data: WorkerRequest) =>
    scope.onmessage?.({ data } as MessageEvent<WorkerRequest>);
  const computeAt = (seq: number): WorkerRequest => ({
    type: "compute",
    seq,
    scenario: { preset: "dense_ls" },
    quality: "final",
    cut: null,
    viewMode: "roi",
  });
  const cutlineAt = (
    seq: number,
    position_nm: number,
    viewMode: "roi" | "full" = "roi",
  ): WorkerRequest => ({
    type: "cutline",
    seq,
    cut: { orientation: "horizontal", position_nm },
    viewMode,
  });

  async function booted() {
    const scope = await loadWorker();
    wasm.compute.mockReturnValue({
      ok: true,
      aerial: new Float32Array(4),
      meta,
    });
    wasm.cutline.mockReturnValue(new Float32Array(513));
    const read = raw();
    wasm.resist.mockReturnValue(read);
    await send(scope, computeAt(1));
    return { scope, read };
  }

  it("결과에 표시 영역의 창으로 읽은 컨투어를 싣고 배열 버퍼를 넘긴다", async () => {
    const { scope, read } = await booted();
    expect(wasm.resist.mock.calls).toEqual([[-600, 600, -600, 600, 8.5]]);
    const last = scope.posted.at(-1);
    if (last?.type !== "result" || !last.result.ok) {
      throw new Error("성공 결과가 아니다");
    }
    expect(last.result.resist).toEqual({
      state: "patterned",
      windowNm: [-600, 600, -600, 600],
      stepNm: 4,
      level: 0.3131,
      diffusionNm: 5,
      opensAt: 0.4,
      remainsAt: Number.POSITIVE_INFINITY,
      linePoints: read.line_points,
      lineOffsets: read.line_offsets,
      polygonPoints: read.polygon_points,
      ringOffsets: read.ring_offsets,
      polygonRings: read.polygon_rings,
      targetPoints: read.target_points,
      targetOffsets: read.target_offsets,
    });
    const transfer = scope.transfers.at(-1);
    for (const array of [
      read.line_points,
      read.line_offsets,
      read.polygon_points,
      read.ring_offsets,
      read.polygon_rings,
      read.target_points,
      read.target_offsets,
    ]) {
      expect(transfer).toContain(array.buffer);
    }
    expect(scope.posted.map((m) => m.type)).toEqual(["ready", "result"]);
  });

  it("컷라인 위치만 바뀌면 다시 읽지 않고, 표시 영역이 바뀌면 새 창을 읽어 답에 싣는다", async () => {
    const { scope } = await booted();
    wasm.resist.mockClear();
    await send(scope, cutlineAt(1, 30));
    expect(wasm.resist).not.toHaveBeenCalled();
    expect(scope.posted.at(-1)).not.toHaveProperty("resist");

    const full = raw();
    wasm.resist.mockReturnValue(full);
    await send(scope, cutlineAt(1, 30, "full"));
    expect(wasm.resist.mock.calls).toEqual([[-960, 960, -960, 960, 8.5]]);
    expect(scope.posted.at(-1)).toMatchObject({
      type: "cutline",
      resist: { linePoints: full.line_points },
    });
    expect(scope.transfers.at(-1)).toContain(full.line_points.buffer);

    wasm.resist.mockClear();
    await send(scope, cutlineAt(1, 60, "full"));
    expect(wasm.resist).not.toHaveBeenCalled();
  });

  it("다른 영상의 번호와 위반 뒤에는 읽지 않는다", async () => {
    const { scope } = await booted();
    wasm.resist.mockClear();
    await send(scope, cutlineAt(9, 0, "full"));
    wasm.compute.mockReturnValue({ ok: false, violations: [] });
    await send(scope, computeAt(2));
    await send(scope, cutlineAt(2, 0, "full"));
    expect(wasm.resist).not.toHaveBeenCalled();
  });
});
