import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeResult,
  Meta,
  OpticsInfo,
  PresetInfo,
  Quality,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  FINAL_AFTER_KEY_MS,
  resetSimStore,
  retryEngine,
  startEngine,
  stopEngine,
  useSimStore,
} from "../store/simStore";
import {
  createUrlWriter,
  startUrlSync,
  URL_WRITE_INTERVAL_MS,
} from "./urlSync";

// 주소창 동기화. 최종 결과만 쓰고, 500 ms에 한 번만 쓰며, 마지막 상태는 반드시 쓴다(T-02-21).

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stopEngine();
  resetSimStore();
  vi.useRealTimers();
});

const now = () => Date.now();

describe("createUrlWriter", () => {
  function writer(fail: () => boolean = () => false) {
    const written: [number, string][] = [];
    const start = Date.now();
    const replace = vi.fn((query: string) => {
      if (fail()) throw new Error("SecurityError");
      written.push([Date.now() - start, query]);
    });
    return { written, replace, ...createUrlWriter(replace, now) };
  }

  it("첫 쓰기는 바로 하고, 이어지는 쓰기는 간격에 한 번 마지막 것을 쓴다", () => {
    expect(URL_WRITE_INTERVAL_MS).toBe(500);
    const w = writer();
    w.write("?a");
    for (const q of ["?b", "?c", "?d"]) {
      vi.advanceTimersByTime(100);
      w.write(q);
    }
    expect(w.written).toEqual([[0, "?a"]]);
    vi.runAllTimers();
    expect(w.written).toEqual([
      [0, "?a"],
      [500, "?d"],
    ]);
    vi.advanceTimersByTime(URL_WRITE_INTERVAL_MS);
    w.write("?e");
    expect(w.written.at(-1)).toEqual([1000, "?e"]);
  });

  it("어떤 두 쓰기도 간격보다 가깝지 않고 마지막 것이 남는다", () => {
    const w = writer();
    for (let i = 0; i < 100; i += 1) {
      w.write(`?${i}`);
      vi.advanceTimersByTime(30);
    }
    vi.runAllTimers();
    const times = w.written.map(([t]) => t);
    for (let i = 1; i < times.length; i += 1) {
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(500);
    }
    expect(w.written.at(-1)?.[1]).toBe("?99");
  });

  it("이미 쓴 것은 다시 쓰지 않고, 되돌아오면 기다리던 것을 버린다", () => {
    const w = writer();
    w.write("?a");
    w.write("?a");
    w.write("?b");
    w.write("?a");
    vi.runAllTimers();
    expect(w.replace).toHaveBeenCalledTimes(1);
  });

  it("쓰기가 예외를 던져도 삼키고 다음 쓰기에서 다시 시도한다", () => {
    let broken = true;
    const w = writer(() => broken);
    expect(() => w.write("?a")).not.toThrow();
    broken = false;
    vi.advanceTimersByTime(URL_WRITE_INTERVAL_MS);
    w.write("?a");
    vi.runAllTimers();
    expect(w.written.map(([, q]) => q)).toEqual(["?a"]);
  });

  it("flush는 기다리던 것을 바로 쓰고, 기다리는 것이 없으면 쓰지 않는다", () => {
    const w = writer();
    w.flush();
    expect(w.replace).not.toHaveBeenCalled();
    w.write("?a");
    w.write("?b");
    w.flush();
    expect(w.written).toEqual([
      [0, "?a"],
      [0, "?b"],
    ]);
    vi.runAllTimers();
    expect(w.replace).toHaveBeenCalledTimes(2);
  });

  it("stop은 기다리던 쓰기를 버린다", () => {
    const w = writer();
    w.write("?a");
    w.write("?b");
    w.stop();
    vi.runAllTimers();
    expect(w.replace).toHaveBeenCalledTimes(1);
  });
});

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

const catalog = [
  {
    id: "dense_ls",
    controls: [{ field: "cd", default: 40 }],
    cut: { orientation: "horizontal", position_nm: 0 },
  },
] as unknown as PresetInfo[];

const resist = { controls: [], thickness_nm: 100 };
const optics = {
  default_shape: "annular",
  shapes: [
    {
      id: "annular",
      group: "annular",
      controls: [
        { field: "na", default: 1.2 },
        { field: "dose", default: 1 },
      ],
    },
  ],
} as unknown as OpticsInfo;

const ok = (quality: Quality = "final"): ComputeResult => ({
  ok: true,
  aerial: new Float32Array(1),
  stats: { min: 0, max: 1, center: 0.5 },
  meta: {
    preset: "dense_ls",
    quality,
    tile_nm: [1920, 1920],
    display_grid: [864, 864],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  } as unknown as Meta,
});

const violation: ComputeResult = {
  ok: false,
  violations: [{ field: "cd", error: { code: "overlapping_features" } }],
} as unknown as ComputeResult;

const state = () => useSimStore.getState();

/** 링크를 주고 시작해 주소 쓰기를 붙인다. 컷라인 요청에도 답한다. */
function boot(search = "") {
  const written: string[] = [];
  const worker = new FakeWorker();
  let answered = 0;
  startEngine(() => worker, search);
  const { stop } = startUrlSync((q) => written.push(q), now);
  const answer = (result: ComputeResult = ok()) => {
    while (answered < worker.posted.length) {
      const req = worker.posted[answered];
      answered += 1;
      if (req.type === "compute") {
        worker.emit({ type: "result", seq: req.seq, result });
      } else if (req.type === "cutline") {
        worker.emit({ type: "cutline", seq: req.seq, cut: null });
      }
    }
  };
  worker.emit({ type: "ready", version: "t", catalog, optics, resist });
  const params = () => new URLSearchParams(written.at(-1));
  /** 간격을 다 보내 기다리는 쓰기를 끝낸다. */
  const flush = () => vi.advanceTimersByTime(URL_WRITE_INTERVAL_MS * 2);
  return { written, worker, answer, params, flush, stop };
}

/** 첫 결과까지 마치고 기록을 비운다. */
function drawn(search = "") {
  const ctx = boot(search);
  ctx.answer();
  ctx.flush();
  ctx.written.length = 0;
  return ctx;
}

describe("startUrlSync", () => {
  it("첫 최종 결과 전에는 쓰지 않고, 결과가 오면 지금 상태를 쓴다", () => {
    const ctx = boot("?cd=70&foo=1");
    ctx.flush();
    expect(ctx.written).toEqual([]);
    ctx.answer();
    expect(ctx.written).toEqual([
      "?v=1&p=dense_ls&cd=70&src=annular&na=1.2&dose=1&cut=h:0&view=roi&foo=1",
    ]);
  });

  it("값을 바꾸면 그 값의 결과가 온 뒤에 쓴다", () => {
    const ctx = drawn();
    state().setDim("cd", 80);
    ctx.flush();
    expect(ctx.written).toEqual([]);
    ctx.answer();
    ctx.flush();
    expect(ctx.params().get("cd")).toBe("80");
  });

  it("끄는 동안에는 결과가 최종이어도 쓰지 않고 놓으면 쓴다", () => {
    const ctx = drawn();
    state().beginSlide();
    for (const na of [1.1, 1.0]) {
      state().setOptic("na", na, "live");
      // 밀집 L/S는 미리보기를 청해도 최종 영상이 온다.
      ctx.answer(ok("final"));
      ctx.flush();
    }
    expect(ctx.written).toEqual([]);
    state().settle();
    ctx.answer();
    ctx.flush();
    expect(ctx.written).toHaveLength(1);
    expect(ctx.params().get("na")).toBe("1");
  });

  it("도즈를 끄는 동안에도 쓰지 않는다", () => {
    const ctx = drawn();
    state().beginSlide();
    state().setOptic("dose", 1.2, "live");
    ctx.answer();
    ctx.flush();
    expect(ctx.written).toEqual([]);
    state().settle();
    ctx.flush();
    expect(ctx.params().get("dose")).toBe("1.2");
  });

  it("미리보기 결과에서는 쓰지 않고 뒤따르는 최종에서 쓴다", () => {
    const ctx = drawn();
    state().setOptic("na", 1.1, "live");
    ctx.answer(ok("preview"));
    expect(ctx.written).toEqual([]);
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS);
    ctx.answer();
    ctx.flush();
    expect(ctx.written).toHaveLength(1);
    expect(ctx.params().get("na")).toBe("1.1");
  });

  it("끄는 중에 엔진이 죽었다 돌아와도 주소가 다시 상태를 따라간다", () => {
    const ctx = drawn();
    const ready = () =>
      ctx.worker.emit({ type: "ready", version: "t", catalog, optics, resist });
    state().beginSlide();
    state().setOptic("na", 1.1, "live");
    for (let i = 0; i < 2; i += 1) {
      ctx.worker.emit({ type: "fatal", seq: 0, message: "trap" });
      ready();
    }
    expect(state().status).toBe("engine-crashed");
    state().settle();
    retryEngine();
    ready();
    // 밀집 L/S는 미리보기를 청해도 최종 영상이 온다.
    ctx.answer(ok("final"));
    ctx.flush();
    expect(ctx.params().get("na")).toBe("1.1");
    state().setOptic("dose", 1.1);
    ctx.answer();
    ctx.flush();
    expect(ctx.params().get("dose")).toBe("1.1");
  });

  it("컷라인을 끄는 동안에는 쓰지 않고 놓으면 쓴다", () => {
    const ctx = drawn();
    state().setCutGrip("drag");
    state().moveCutline(40);
    ctx.answer();
    ctx.flush();
    expect(ctx.written).toEqual([]);
    state().setCutGrip("hover");
    ctx.flush();
    expect(ctx.params().get("cut")).toBe("h:40");
  });

  it("최종 화면에서 컷라인과 표시 영역을 바꾸면 쓴다", () => {
    const ctx = drawn();
    state().setViewMode("full");
    ctx.answer();
    ctx.flush();
    expect(ctx.params().get("view")).toBe("full");
    state().moveCutline(-25);
    ctx.answer();
    ctx.flush();
    expect(ctx.params().get("cut")).toBe("h:-25");
  });

  it("위반이 있는 동안에는 쓰지 않는다", () => {
    const ctx = drawn();
    state().setDim("cd", 5000);
    ctx.answer(violation);
    ctx.flush();
    state().setViewMode("full");
    ctx.answer(violation);
    ctx.flush();
    expect(ctx.written).toEqual([]);
  });

  it.each(["?p=nope", "?v=99"])(
    "%s: 사용자가 값을 바꾸기 전까지 주소를 다시 쓰지 않는다",
    (search) => {
      const ctx = boot(search);
      ctx.answer();
      ctx.flush();
      expect(ctx.written).toEqual([]);
      state().setDim("cd", 80);
      ctx.answer();
      ctx.flush();
      expect(ctx.written).toHaveLength(1);
      expect(ctx.params().get("v")).toBe("1");
    },
  );

  it("쓰기가 예외를 던져도 스토어는 계속 돈다", () => {
    const worker = new FakeWorker();
    startEngine(() => worker);
    startUrlSync(() => {
      throw new Error("SecurityError");
    }, now);
    worker.emit({ type: "ready", version: "t", catalog, optics, resist });
    expect(() =>
      worker.emit({ type: "result", seq: 1, result: ok() }),
    ).not.toThrow();
    expect(state().status).toBe("ready");
  });

  it("멈추면 더 쓰지 않는다", () => {
    const ctx = drawn();
    ctx.stop();
    state().setDim("cd", 80);
    ctx.answer();
    ctx.flush();
    expect(ctx.written).toEqual([]);
  });
});

describe("보기 상태의 쓰기", () => {
  it("간격을 기다리지 않고 바로 쓰고, 기본값이면 키를 뺀다", () => {
    const ctx = drawn();
    state().setDim("cd", 80);
    ctx.answer();
    ctx.flush();
    ctx.written.length = 0;
    // 방금 쓴 직후라 간격 안이다.
    state().setDim("cd", 90);
    ctx.answer();
    ctx.flush();
    ctx.written.length = 0;
    state().setScreen("2d");
    expect(ctx.written).toHaveLength(1);
    expect(ctx.params().get("screen")).toBe("2d");
    state().goTo("pattern", "resist");
    state().setSection(true);
    expect(ctx.written).toHaveLength(3);
    expect(ctx.written.at(-1)).toContain(
      "&screen=2d&at=pattern&show=resist&sec=1",
    );
    state().setScreen("3d");
    state().goTo("overview");
    state().setShow("light");
    state().setSection(false);
    const params = ctx.params();
    for (const key of ["screen", "at", "show", "sec"]) {
      expect(params.has(key), key).toBe(false);
    }
  });

  it("screen=2d로 연 화면이 다시 쓴 주소에도 screen=2d가 있다", () => {
    const ctx = boot("?screen=2d");
    ctx.answer();
    expect(ctx.params().get("screen")).toBe("2d");
  });

  it("읽을 수 없었던 링크는 화면을 바꿔도 두어 둔다", () => {
    const ctx = drawn("?p=nope&screen=2d");
    state().setScreen("3d");
    ctx.flush();
    expect(ctx.written).toEqual([]);
    expect(state().linkHeld).toBe(true);
  });

  it("계산이 끝나지 않은 동안에는 쓰지 않는다", () => {
    const ctx = drawn();
    state().setDim("cd", 80);
    state().setScreen("2d");
    expect(ctx.written).toEqual([]);
    ctx.answer();
    ctx.flush();
    expect(ctx.params().get("screen")).toBe("2d");
    expect(ctx.params().get("cd")).toBe("80");
  });
});
