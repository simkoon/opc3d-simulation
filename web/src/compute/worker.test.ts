import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerRequest, WorkerResponse } from "./types";

// 실제 worker.ts를 불러 초기화의 실패 경로를 검사한다. WASM 패키지만 가짜로 바꾸고,
// 전역 self는 보낸 메시지를 기록하는 가짜 워커 스코프로 바꾼다.
const wasm = vi.hoisted(() => ({
  init: vi.fn<() => Promise<void>>(),
  compute: vi.fn(),
  engine_version: vi.fn<() => string>(),
  preset_catalog: vi.fn<() => unknown>(),
  optics_catalog: vi.fn<() => unknown>(),
  sample_aerial: vi.fn<(x: number, y: number) => number | undefined>(),
}));

vi.mock("../wasm-pkg/litho_wasm.js", () => ({
  default: wasm.init,
  compute: wasm.compute,
  engine_version: wasm.engine_version,
  preset_catalog: wasm.preset_catalog,
  optics_catalog: wasm.optics_catalog,
  sample_aerial: wasm.sample_aerial,
}));

const catalog = [{ id: "dense_ls" }];
const optics = { shapes: [{ id: "annular" }], default_shape: "annular" };

interface FakeScope {
  posted: WorkerResponse[];
  postMessage(msg: WorkerResponse): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => unknown) | null;
}

/** 모듈 캐시를 비우고 worker.ts를 새로 불러온 뒤, 초기화가 끝날 때까지 한 차례 기다린다. */
async function loadWorker(): Promise<FakeScope> {
  const scope: FakeScope = {
    posted: [],
    postMessage(msg) {
      this.posted.push(msg);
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
  wasm.sample_aerial.mockReset();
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

  it("정상이면 버전과 두 카탈로그가 든 ready 하나를 보낸다", async () => {
    const scope = await loadWorker();
    expect(scope.posted).toEqual([
      { type: "ready", version: "9.9.9", catalog, optics },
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
        data: { type: "compute", seq: 1, scenario, quality },
      } as MessageEvent<WorkerRequest>);
      expect(wasm.compute.mock.calls).toEqual([[scenario, { quality }]]);
    },
  );
});
