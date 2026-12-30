import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  getAerial,
  getPupil,
  resetSimStore,
  retryEngine,
  startEngine,
  stopEngine,
  useSimStore,
} from "../store/simStore";
import { type ClientEvent, ComputeClient, type WorkerLike } from "./client";
import type {
  ComputeRequest,
  ComputeResult,
  CutData,
  CutPosition,
  Meta,
  ResistResult,
  Violation,
  WorkerRequest,
  WorkerResponse,
} from "./types";

/** 기록된 메시지가 compute 요청인지 확인하고 돌려준다. */
function computeOf(m: WorkerRequest | undefined): ComputeRequest {
  if (m?.type !== "compute") throw new Error("compute 요청이 아니다");
  return m;
}

// 가짜 워커: 보낸 요청을 기록하고, 테스트가 원하는 순서로 응답을 흘려 넣는다.
class FakeWorker implements WorkerLike {
  posted: WorkerRequest[] = [];
  terminated = false;
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;

  postMessage(msg: WorkerRequest): void {
    this.posted.push(msg);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(data: WorkerResponse): void {
    this.onmessage?.({ data });
  }
  emitError(message = "boom"): void {
    this.onerror?.({ message });
  }
}

function makeFactory() {
  const workers: FakeWorker[] = [];
  const factory = (): WorkerLike => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  };
  return { workers, factory };
}

const meta = { preset: "dense_ls" } as unknown as Meta;

function okResult(center: number, aerial = new Float32Array([center])) {
  return {
    ok: true,
    aerial,
    stats: { min: 0, max: center, center },
    meta,
  } satisfies ComputeResult;
}

const optics = { shapes: [], default_shape: "annular" as const };
const resist = { controls: [], thickness_nm: 100 };

const violation: Violation = {
  field: "cd",
  error: {
    code: "cd_not_less_than_pitch",
    params: { cd_nm: 200, pitch_nm: 120 },
  },
};

afterEach(() => {
  stopEngine();
  resetSimStore();
});

/** ready까지 끝난 첫 워커의 클라이언트와, 받은 이벤트의 기록. */
function boot() {
  const { workers, factory } = makeFactory();
  const client = new ComputeClient(factory);
  const events: ClientEvent[] = [];
  client.subscribe((e) => events.push(e));
  workers[0].emit({ type: "ready", version: "t", catalog: [], optics, resist });
  const results = () => events.filter((e) => e.type === "result");
  return { workers, client, events, results };
}

/** 프리셋만 다른 성공 결과. */
function okFor(preset: Meta["preset"], center: number): ComputeResult {
  return { ...okResult(center), meta: { preset } as unknown as Meta };
}

describe("ComputeClient: 한 번에 하나", () => {
  it("요청 셋을 연달아 보내면 첫째만 나가고, 첫 응답 뒤에 셋째가 나간다", () => {
    const { workers, client } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "dense_ls" } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 140 } });
    expect(w.posted.map((m) => m.seq)).toEqual([1]);

    w.emit({ type: "result", seq: 1, result: okResult(0.1) });
    expect(w.posted.map((m) => m.seq)).toEqual([1, 3]);
  });

  it("T-01-34: 요청을 1,000번 보내도 응답을 기다리는 메시지는 하나 이하이고 마지막 요청은 계산된다", () => {
    const { workers, client, results } = boot();
    const w = workers[0];
    let answered = 0;
    let worst = 0;
    const answer = () => {
      const msg = computeOf(w.posted[answered]);
      answered += 1;
      w.emit({ type: "result", seq: msg.seq, result: okResult(0.1) });
    };
    for (let i = 1; i <= 1000; i += 1) {
      client.request({ scenario: { preset: "dense_ls", pitch_nm: 100 + i } });
      worst = Math.max(worst, w.posted.length - answered);
      // 요청 일곱 번에 한 번꼴로만 워커가 답한다.
      if (i % 7 === 0) answer();
      worst = Math.max(worst, w.posted.length - answered);
    }
    while (answered < w.posted.length) answer();

    expect(worst).toBe(1);
    expect(computeOf(w.posted.at(-1)).scenario.pitch_nm).toBe(1100);
    expect(w.posted.length).toBeLessThan(200);
    expect(results().at(-1)).toMatchObject({ latest: true });
  });

  it("더 새 요청이 있어도 성공 결과는 latest가 false로 나가고 마지막 것은 true다", () => {
    const { workers, client, results } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "dense_ls" } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    w.emit({ type: "result", seq: 1, result: okResult(0.1) });
    w.emit({ type: "result", seq: 2, result: okResult(0.2) });

    expect(results()).toMatchObject([
      { latest: false, result: { stats: { center: 0.1 } } },
      { latest: true, result: { stats: { center: 0.2 } } },
    ]);
  });

  it("결과의 프리셋이 마지막 요청의 프리셋과 다르면 이벤트를 내지 않는다", () => {
    const { workers, client, results } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "dense_ls" } });
    client.request({ scenario: { preset: "iso_line" } });
    w.emit({ type: "result", seq: 1, result: okFor("dense_ls", 0.1) });
    expect(results()).toEqual([]);

    expect(computeOf(w.posted.at(-1)).scenario).toEqual({ preset: "iso_line" });
    w.emit({ type: "result", seq: 2, result: okFor("iso_line", 0.2) });
    expect(results()).toMatchObject([{ latest: true }]);
  });

  it("위반 응답은 마지막 요청의 것일 때만 이벤트를 낸다", () => {
    const { workers, client, results } = boot();
    const w = workers[0];
    const rejected: ComputeResult = { ok: false, violations: [violation] };
    client.request({ scenario: { preset: "dense_ls", cd_nm: 200 } });
    client.request({ scenario: { preset: "dense_ls", cd_nm: 210 } });
    w.emit({ type: "result", seq: 1, result: rejected });
    expect(results()).toEqual([]);

    w.emit({ type: "result", seq: 2, result: rejected });
    expect(results()).toMatchObject([{ latest: true, result: { ok: false } }]);
  });

  it("계산과 한 점 읽기가 함께 기다리면 계산이 먼저 나간다", () => {
    const { workers, client } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "dense_ls" } });
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });
    client.sample(1, 0); // 나가 있다
    client.sample(2, 0);
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    expect(w.posted).toHaveLength(2);

    w.emit({
      type: "sample",
      seq: 1,
      sample: { xNm: 1, yNm: 0, value: 0.5 },
    });
    expect(w.posted.at(-1)).toMatchObject({ type: "compute", seq: 2 });
    w.emit({ type: "result", seq: 2, result: okResult(0.3) });
    expect(w.posted.at(-1)).toEqual({ type: "sample", seq: 2, xNm: 2, yNm: 0 });
  });
});

describe("ComputeClient: 계산 등급", () => {
  it("request()의 등급이 워커 메시지에 있고, 주지 않으면 final이다", () => {
    const { workers, client } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "l_shape" }, quality: "preview" });
    expect(computeOf(w.posted.at(-1)).quality).toBe("preview");
    w.emit({ type: "result", seq: 1, result: okFor("l_shape", 0.1) });
    client.request({ scenario: { preset: "l_shape" } });
    expect(computeOf(w.posted.at(-1)).quality).toBe("final");
  });

  it("기다리는 동안 덮어쓴 요청은 마지막의 등급으로 나간다", () => {
    const { workers, client } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "l_shape" }, quality: "preview" });
    client.request({
      scenario: { preset: "l_shape", cd_nm: 70 },
      quality: "preview",
    });
    client.request({
      scenario: { preset: "l_shape", cd_nm: 70 },
      quality: "final",
    });
    w.emit({ type: "result", seq: 1, result: okFor("l_shape", 0.1) });
    expect(w.posted.map((m) => computeOf(m).quality)).toEqual([
      "preview",
      "final",
    ]);
  });

  it.each(["preview", "final"] as const)(
    "다시 만든 워커와 retry()는 마지막 요청의 등급(%s)으로 계산한다",
    (quality) => {
      const { workers, client } = boot();
      client.request({ scenario: { preset: "l_shape" }, quality });
      workers[0].emit({ type: "fatal", seq: 1, message: "trap" });
      workers[1].emit({
        type: "ready",
        version: "t",
        catalog: [],
        optics,
        resist,
      });
      expect(computeOf(workers[1].posted[0]).quality).toBe(quality);

      workers[1].emit({ type: "fatal", seq: 1, message: "trap again" });
      client.retry();
      workers[2].emit({
        type: "ready",
        version: "t",
        catalog: [],
        optics,
        resist,
      });
      expect(computeOf(workers[2].posted[0]).quality).toBe(quality);
    },
  );
});

describe("ComputeClient: 컷라인과 표시 영역", () => {
  const cut = { orientation: "vertical" as const, position_nm: 40 };

  it("request()가 준 컷라인과 표시 영역이 워커 메시지에 있고, 주지 않으면 null과 roi다", () => {
    const { workers, client } = boot();
    const w = workers[0];
    client.request({ scenario: { preset: "dense_ls" } });
    expect(computeOf(w.posted.at(-1))).toMatchObject({
      cut: null,
      viewMode: "roi",
    });
    w.emit({ type: "result", seq: 1, result: okResult(0.1) });
    client.request({
      scenario: { preset: "dense_ls" },
      cut,
      viewMode: "full",
    });
    expect(computeOf(w.posted.at(-1))).toMatchObject({
      cut,
      viewMode: "full",
    });
  });

  it("다시 만든 워커도 마지막 요청의 컷라인과 표시 영역으로 계산한다", () => {
    const { workers, client } = boot();
    client.request({
      scenario: { preset: "dense_ls" },
      cut,
      viewMode: "full",
    });
    workers[0].emit({ type: "fatal", seq: 1, message: "trap" });
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(computeOf(workers[1].posted[0])).toMatchObject({
      cut,
      viewMode: "full",
    });
  });
});

describe("ComputeClient: ready", () => {
  it("ready 이벤트가 광학과 레지스트 카탈로그를 넘긴다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    const info = { shapes: [], default_shape: "annular" as const };
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics: info,
      resist,
    });
    expect(events).toEqual([
      { type: "ready", version: "t", catalog: [], optics: info, resist },
    ]);
  });
});

describe("ComputeClient: ready 전 요청", () => {
  it("ready 전에 온 요청은 ready 뒤에 가장 최근 것 하나만 보낸다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const w = workers[0];

    client.request({ scenario: { preset: "dense_ls" } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 140 } });
    expect(w.posted).toHaveLength(0);

    w.emit({ type: "ready", version: "t", catalog: [], optics, resist });
    expect(w.posted).toHaveLength(1);
    expect(w.posted[0]).toMatchObject({
      seq: 3,
      scenario: { pitch_nm: 140 },
    });
  });
});

describe("ComputeClient: ready 이벤트 안의 요청", () => {
  function onReady(act: (client: ComputeClient) => void) {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    client.subscribe((e) => {
      if (e.type === "ready") act(client);
    });
    return { workers, client };
  }
  const ready = (w: FakeWorker) =>
    w.emit({ type: "ready", version: "t", catalog: [], optics, resist });

  it("구독자가 request()를 부르면 그 요청 하나만 나간다", () => {
    const { workers, client } = onReady((c) =>
      c.request({ scenario: { preset: "dense_ls", pitch_nm: 150 } }),
    );
    client.request({ scenario: { preset: "dense_ls" } });
    ready(workers[0]);
    expect(workers[0].posted).toEqual([
      {
        type: "compute",
        seq: 2,
        scenario: { preset: "dense_ls", pitch_nm: 150 },
        quality: "final",
        cut: null,
        viewMode: "roi",
      },
    ]);
  });

  it("구독자가 아무것도 부르지 않으면 보관한 마지막 요청 하나가 나간다", () => {
    const { workers, client } = onReady(() => {});
    client.request({ scenario: { preset: "dense_ls" } });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    ready(workers[0]);
    expect(workers[0].posted.map((m) => m.seq)).toEqual([2]);
  });

  it("보관한 요청이 없으면 아무것도 나가지 않는다", () => {
    const { workers } = onReady(() => {});
    ready(workers[0]);
    expect(workers[0].posted).toEqual([]);
  });
});

describe("ComputeClient: 워커 재생성", () => {
  it("fatal이면 워커를 종료하고 새로 만들어 마지막 요청을 한 번 다시 보낸다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });

    workers[0].emit({ type: "fatal", seq: 1, message: "unreachable" });
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(events.some((e) => e.type === "engine-crashed")).toBe(false);

    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[1].posted).toHaveLength(1);
    expect(computeOf(workers[1].posted[0]).scenario).toEqual({
      preset: "dense_ls",
    });

    // 다시 fatal이면 더 시도하지 않고 engine-crashed로 끝낸다.
    workers[1].emit({ type: "fatal", seq: 1, message: "unreachable again" });
    expect(workers[1].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(events.at(-1)).toEqual({
      type: "engine-crashed",
      message: "unreachable again",
    });
  });

  it("워커의 error 이벤트도 같은 방식으로 처리한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });

    workers[0].emitError("script error");
    expect(workers).toHaveLength(2);
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[1].emitError("script error 2");
    expect(events.at(-1)).toMatchObject({ type: "engine-crashed" });
  });

  it("계산이 성공하면 계산 크래시 횟수를 되돌려 다음 계산 fatal에도 한 번 재시도한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[1].emit({ type: "result", seq: 1, result: okResult(0.2) });

    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    workers[1].emit({ type: "fatal", seq: 2, message: "y" });
    expect(workers).toHaveLength(3);
    expect(events.some((e) => e.type === "engine-crashed")).toBe(false);
  });

  it("종료된 워커가 보내는 늦은 메시지는 무시한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.9) });
    expect(events.filter((e) => e.type === "result")).toHaveLength(0);
  });

  it("engine-crashed 뒤 새 요청이 오면 워커를 새로 만들어 다시 시도한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[1].emit({ type: "fatal", seq: 1, message: "y" });
    expect(workers).toHaveLength(2);

    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    expect(workers).toHaveLength(3);
    workers[2].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[2].posted).toHaveLength(1);
  });
});

describe("ComputeClient: init-failed", () => {
  it("init-failed를 받으면 engine-failed 이벤트와 메시지를 낸다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "init-failed", message: "wasm 404" });
    expect(events.at(-1)).toEqual({
      type: "engine-failed",
      message: "wasm 404",
    });
  });

  it("retry()는 워커를 새로 만들고 마지막 요청을 ready 뒤에 보낸다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "init-failed", message: "wasm 404" });

    client.retry();
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[1].posted).toHaveLength(1);
  });
});

describe("ComputeClient: ready 전의 워커 오류", () => {
  function failTwice() {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emitError("load failed");
    workers[1].emitError("load failed 2");
    return { workers, client, events };
  }

  it("한 번 다시 만든 워커도 ready 전에 error를 내면 engine-failed 하나로 끝낸다", () => {
    const { workers, events } = failTwice();
    expect(events).toEqual([
      { type: "engine-failed", message: "load failed 2" },
    ]);
    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    expect(workers[1].terminated).toBe(true);
  });

  it("ready 전의 error 한 번 뒤 새 워커가 ready면 실패 이벤트 없이 보류된 요청을 한 번 보낸다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    client.request({ scenario: { preset: "dense_ls" } });

    workers[0].emitError("load failed");
    expect(workers).toHaveLength(2);
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });

    expect(events.map((e) => e.type)).toEqual(["ready"]);
    expect(workers[1].posted).toHaveLength(1);
    expect(computeOf(workers[1].posted[0]).scenario).toEqual({
      preset: "dense_ls",
    });
  });

  it("로드 실패 뒤 retry()는 워커를 새로 만들고 마지막 요청을 ready 뒤에 보낸다", () => {
    const { workers, client } = failTwice();
    client.retry();
    expect(workers).toHaveLength(3);
    expect(workers[2].posted).toHaveLength(0);
    workers[2].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[2].posted).toHaveLength(1);
    expect(workers[2].posted[0]).toMatchObject({
      seq: 1,
      scenario: { preset: "dense_ls" },
    });
  });
});

describe("ComputeClient: 응답을 다 받은 뒤의 retry()", () => {
  // 결과를 받아 보낼 것이 없는 상태의 클라이언트.
  function idle() {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    return { workers, client, events };
  }

  const resent = {
    type: "compute",
    seq: 1,
    scenario: { preset: "dense_ls", pitch_nm: 130 },
    quality: "final",
    cut: null,
    viewMode: "roi",
  };

  // 유휴 상태에서 두 번 죽어 engine-crashed가 된 뒤 retry()까지.
  function retriedAfterIdleCrash() {
    const ctx = idle();
    ctx.workers[0].emitError("crash 1");
    ctx.workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    ctx.workers[1].emitError("crash 2");
    expect(ctx.events.at(-1)).toMatchObject({ type: "engine-crashed" });
    ctx.client.retry();
    expect(ctx.workers).toHaveLength(3);
    return ctx;
  }

  it("engine-crashed에서 마지막 요청을 ready 뒤에 정확히 한 번 다시 보낸다", () => {
    const { workers, events } = retriedAfterIdleCrash();
    expect(workers[2].posted).toHaveLength(0);
    workers[2].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[2].posted).toEqual([resent]);

    workers[2].emit({ type: "result", seq: 1, result: okResult(0.3) });
    expect(events.at(-1)).toMatchObject({
      type: "result",
      result: { stats: { center: 0.3 } },
    });
  });

  it("다시 보낸 계산 중에 죽으면 다음 워커에 한 번 더 보낸다", () => {
    const { workers } = retriedAfterIdleCrash();
    workers[2].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[2].emit({ type: "fatal", seq: 1, message: "crash on resend" });
    expect(workers).toHaveLength(4);
    workers[3].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[3].posted).toEqual([resent]);
  });

  it.each([
    ["error", (w: FakeWorker) => w.emitError("load failed")],
    [
      "init-failed",
      (w: FakeWorker) => w.emit({ type: "init-failed", message: "boom" }),
    ],
  ])(
    "새 워커의 로드 실패(%s)로 engine-failed가 된 뒤에도 다시 보낸다",
    (_, fail) => {
      const { workers, client, events } = idle();
      workers[0].emitError("crash 1");
      fail(workers[1]);
      expect(events.at(-1)).toMatchObject({ type: "engine-failed" });

      client.retry();
      expect(workers).toHaveLength(3);
      workers[2].emit({
        type: "ready",
        version: "t",
        catalog: [],
        optics,
        resist,
      });
      expect(workers[2].posted).toEqual([resent]);
    },
  );

  it("요청한 적이 없으면 retry() 뒤에도 아무것도 보내지 않는다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    workers[0].emit({ type: "init-failed", message: "boom" });
    client.retry();
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[1].posted).toHaveLength(0);
  });
});

describe("simStore", () => {
  it("ready와 첫 결과로 loading -> computing-first -> ready로 간다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    expect(useSimStore.getState().status).toBe("engine-loading");

    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(useSimStore.getState().status).toBe("computing-first");

    const aerial = new Float32Array([0.1, 0.2]);
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2, aerial) });
    const s = useSimStore.getState();
    expect(s.status).toBe("ready");
    expect(s.stats?.center).toBe(0.2);
    expect(s.resultVersion).toBe(1);
    expect(getAerial()).toBe(aerial);
  });

  it("zustand 상태에 Float32Array가 들어 있지 않다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    const holdsTyped = Object.values(useSimStore.getState()).some(
      (v) => v instanceof Float32Array,
    );
    expect(holdsTyped).toBe(false);
  });

  it("퓨필 데이터는 상태 밖에 두고, 위반은 직전의 것을 지우지 않는다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(getPupil()).toBeNull();
    const pupil = {
      na: 1.35,
      source: [],
      content: {
        kind: "orders" as const,
        spacing: 1,
        orders: new Float32Array(6),
      },
    };
    workers[0].emit({
      type: "result",
      seq: 1,
      result: { ...okResult(0.2), pupil },
    });
    expect(getPupil()).toBe(pupil);
    expect(Object.values(useSimStore.getState())).not.toContain(pupil);

    useSimStore.getState().setDim("cd", 200);
    workers[0].emit({
      type: "result",
      seq: 2,
      result: { ok: false, violations: [violation] },
    });
    expect(getPupil()).toBe(pupil);
    resetSimStore();
    expect(getPupil()).toBeNull();
  });

  it("시나리오가 바뀌면 다시 요청하고 recomputing이 된다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });

    useSimStore.getState().setScenario({ preset: "dense_ls", pitch_nm: 130 });
    expect(useSimStore.getState().status).toBe("recomputing");
    expect(workers[0].posted.at(-1)?.seq).toBe(2);
  });

  it("ok가 false인 결과는 not-computed가 되고 직전의 배열과 stats를 지우지 않는다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    const aerial = new Float32Array([0.1, 0.2]);
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2, aerial) });

    useSimStore.getState().setScenario({ preset: "dense_ls", cd_nm: 200 });
    workers[0].emit({
      type: "result",
      seq: 2,
      result: { ok: false, violations: [violation] },
    });

    const s = useSimStore.getState();
    expect(s.status).toBe("not-computed");
    expect(s.violations).toEqual([violation]);
    expect(s.stats?.center).toBe(0.2);
    expect(getAerial()).toBe(aerial);
    expect(s.resultVersion).toBe(1);
  });

  it("init-failed는 engine-failed와 메시지를 보관한다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({ type: "init-failed", message: "wasm 404" });
    const s = useSimStore.getState();
    expect(s.status).toBe("engine-failed");
    expect(s.fatalMessage).toBe("wasm 404");
  });

  it("두 번 연속 fatal이면 engine-crashed가 된다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[0].emit({ type: "fatal", seq: 1, message: "a" });
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[1].emit({ type: "fatal", seq: 1, message: "b" });
    const s = useSimStore.getState();
    expect(s.status).toBe("engine-crashed");
    expect(s.fatalMessage).toBe("b");
  });

  it("응답을 받은 뒤 엔진이 두 번 죽어도 retryEngine() 뒤 결과가 오면 ready가 된다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    workers[0].emitError("crash 1");
    workers[1].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    workers[1].emitError("crash 2");
    expect(useSimStore.getState().status).toBe("engine-crashed");

    retryEngine();
    expect(useSimStore.getState().status).toBe("engine-loading");
    workers[2].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    expect(workers[2].posted.map((m) => m.seq)).toEqual([1]);
    workers[2].emit({ type: "result", seq: 1, result: okResult(0.3) });

    const s = useSimStore.getState();
    expect(s.status).toBe("ready");
    expect(s.stats?.center).toBe(0.3);
    expect(s.fatalMessage).toBeNull();
  });
});

describe("ComputeClient: 한 점 읽기", () => {
  function readyClient() {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const samples: unknown[] = [];
    client.subscribe((e) => {
      if (e.type === "sample") samples.push(e.sample);
    });
    workers[0].emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics,
      resist,
    });
    client.request({ scenario: { preset: "dense_ls" } });
    return { workers, client, samples };
  }

  it("한 번에 하나만 보내고, 기다리는 것은 가장 최근 위치만 보낸다", () => {
    const { workers, client, samples } = readyClient();
    const w = workers[0];
    client.sample(9, 9); // 계산 중이라 대기 자리에 둔다
    expect(w.posted).toHaveLength(1);
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });
    client.sample(1, 0);
    client.sample(2, 0);
    client.sample(3, 0);
    expect(w.posted.slice(1)).toEqual([
      { type: "sample", seq: 1, xNm: 9, yNm: 9 },
    ]);
    const first = { xNm: 9, yNm: 9, value: 0.5 };
    w.emit({ type: "sample", seq: 1, sample: first });
    expect(samples).toEqual([first]);
    expect(w.posted.slice(2)).toEqual([
      { type: "sample", seq: 1, xNm: 3, yNm: 0 },
    ]);
  });

  it("새 계산을 요청했어도 화면의 영상에서 읽은 값은 내고, 번호가 다른 답은 버린다", () => {
    const { workers, client, samples } = readyClient();
    const w = workers[0];
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });
    client.sample(1, 0);
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    const onScreen = { xNm: 1, yNm: 0, value: 0.5 };
    w.emit({ type: "sample", seq: 1, sample: onScreen });
    expect(samples).toEqual([onScreen]);

    w.emit({ type: "result", seq: 2, result: okResult(0.3) });
    client.sample(1, 0);
    expect(w.posted.at(-1)).toEqual({ type: "sample", seq: 2, xNm: 1, yNm: 0 });
    // 마지막으로 받은 영상은 2번이다.
    w.emit({ type: "sample", seq: 1, sample: { xNm: 1, yNm: 0, value: 0.9 } });
    expect(samples).toEqual([onScreen]);
  });

  it("계산 중에 받은 위치는 새 영상이 온 뒤 그 영상의 번호로 보낸다", () => {
    const { workers, client } = readyClient();
    const w = workers[0];
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    client.sample(1, 0);
    client.sample(2, 0);
    expect(w.posted.map((m) => m.type)).toEqual(["compute", "compute"]);

    w.emit({ type: "result", seq: 2, result: okResult(0.3) });
    expect(w.posted.slice(2)).toEqual([
      { type: "sample", seq: 2, xNm: 2, yNm: 0 },
    ]);
  });

  it("유휴 중에 죽어 다시 만든 워커에는 마지막 계산을 먼저 다시 보낸다", () => {
    const { workers, client } = readyClient();
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    workers[0].emitError();
    client.sample(1, 0); // 새 워커가 준비되기 전
    const w = workers[1];
    expect(w.posted).toEqual([]);
    w.emit({ type: "ready", version: "t", catalog: [], optics, resist });
    expect(w.posted).toEqual([
      {
        type: "compute",
        seq: 1,
        scenario: { preset: "dense_ls" },
        quality: "final",
        cut: null,
        viewMode: "roi",
      },
    ]);
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });
    client.sample(1, 0);
    expect(w.posted.at(-1)).toEqual({ type: "sample", seq: 1, xNm: 1, yNm: 0 });
  });
});

describe("ComputeClient: 종류별 크래시 횟수", () => {
  const ready = (w: FakeWorker) =>
    w.emit({ type: "ready", version: "t", catalog: [], optics, resist });
  const ok = (w: FakeWorker) =>
    w.emit({ type: "result", seq: 1, result: okResult(0.2) });

  it("T-01-33: sample이 매번 죽으면 계산이 성공해도 두 번째에 engine-crashed로 끝나고 워커가 늘지 않는다", () => {
    const { workers, client, events } = boot();
    client.request({ scenario: { preset: "dense_ls" } });
    ok(workers[0]);
    client.sample(1, 0);
    workers[0].emit({ type: "fatal", seq: 1, message: "sample 1" });
    ready(workers[1]);
    // sample이 돌던 중이었으므로 새 워커는 마지막 계산부터 다시 한다.
    expect(workers[1].posted.map((m) => m.type)).toEqual(["compute"]);
    ok(workers[1]);
    client.sample(2, 0);
    workers[1].emitError("sample 2");
    for (let x = 0; x < 100; x += 1) client.sample(x, 0);

    expect(workers).toHaveLength(2);
    expect(events.filter((e) => e.type === "engine-crashed")).toEqual([
      { type: "engine-crashed", message: "sample 2" },
    ]);
  });

  it("돌던 것이 없을 때 죽으면 계산 크래시로 세고, 새 워커에 다시 보내지 않는다", () => {
    const { workers, client, events } = boot();
    client.request({ scenario: { preset: "dense_ls" } });
    ok(workers[0]);
    workers[0].emitError("idle 1");
    ready(workers[1]);
    // 여기서 다시 계산해 성공하면 횟수가 지워져, 유휴 중에 매번 죽는 워커가 드러나지 않는다.
    expect(workers[1].posted).toEqual([]);
    workers[1].emitError("idle 2");
    expect(events.at(-1)).toEqual({
      type: "engine-crashed",
      message: "idle 2",
    });
    expect(workers).toHaveLength(2);
  });

  it("한 점 읽기가 성공하면 한 점 읽기 크래시 횟수를 되돌린다", () => {
    const { workers, client, events } = boot();
    client.request({ scenario: { preset: "dense_ls" } });
    ok(workers[0]);
    client.sample(1, 0);
    workers[0].emitError("sample 1");
    ready(workers[1]);
    ok(workers[1]);
    client.sample(2, 0);
    workers[1].emit({
      type: "sample",
      seq: 1,
      sample: { xNm: 2, yNm: 0, value: 0.5 },
    });
    client.sample(3, 0);
    workers[1].emitError("sample 3");

    expect(workers).toHaveLength(3);
    expect(events.some((e) => e.type === "engine-crashed")).toBe(false);
  });
});

describe("ComputeClient: 컷라인만 다시 읽기", () => {
  const at = (position_nm: number): CutPosition => ({
    orientation: "horizontal",
    position_nm,
  });
  const ready = (w: FakeWorker) =>
    w.emit({ type: "ready", version: "t", catalog: [], optics, resist });
  const ok = (w: FakeWorker, seq: number) =>
    w.emit({ type: "result", seq, result: okResult(0.2) });
  const data = (positionNm: number): CutData => ({
    orientation: "horizontal",
    positionNm,
    fromNm: -600,
    toNm: 600,
    values: new Float32Array(2),
    blurred: new Float32Array(2),
    intervals: new Float32Array(0),
  });
  const answered = (w: FakeWorker, seq: number, position: number) =>
    w.emit({ type: "cutline", seq, cut: data(position) });
  const cutline = (seq: number, position: number, viewMode = "roi") => ({
    type: "cutline",
    seq,
    cut: at(position),
    viewMode,
  });

  /** 첫 결과까지 받은 클라이언트 */
  function computed() {
    const ctx = boot();
    ctx.client.request({ scenario: { preset: "dense_ls" }, cut: at(0) });
    ok(ctx.workers[0], 1);
    const cuts = () => ctx.events.filter((e) => e.type === "cutline");
    return { ...ctx, w: ctx.workers[0], cuts };
  }

  it("계산, 컷라인, 한 점 읽기가 함께 기다리면 이 순서로 하나씩 나간다", () => {
    const { w, client } = computed();
    client.sample(1, 0); // 나가 있다
    client.sample(2, 0);
    client.cutline(at(10), "roi");
    client.request({
      scenario: { preset: "dense_ls", pitch_nm: 130 },
      cut: at(10),
    });
    client.cutline(at(20), "roi");
    expect(w.posted).toHaveLength(2);

    w.emit({ type: "sample", seq: 1, sample: { xNm: 1, yNm: 0, value: 0.5 } });
    expect(w.posted.at(-1)).toMatchObject({ type: "compute", seq: 2 });
    ok(w, 2);
    // 계산이 기다리는 동안 옮긴 것은 그 계산이 싣고 갔다. 남은 것은 한 점 읽기다.
    expect(w.posted.at(-1)).toMatchObject({ type: "sample", seq: 2, xNm: 2 });

    client.cutline(at(30), "roi");
    client.sample(3, 0);
    w.emit({ type: "sample", seq: 2, sample: { xNm: 2, yNm: 0, value: 0.5 } });
    expect(w.posted.at(-1)).toEqual(cutline(2, 30));
    answered(w, 2, 30);
    expect(w.posted.at(-1)).toMatchObject({ type: "sample", seq: 2, xNm: 3 });
  });

  it("T-01-34: 컷라인을 200번 옮겨도 기다리는 메시지는 하나 이하이고 마지막 위치는 읽힌다", () => {
    const { w, client, cuts } = computed();
    let done = 1;
    let worst = 0;
    const answer = () => {
      const msg = w.posted[done];
      if (msg?.type !== "cutline") throw new Error("cutline 요청이 아니다");
      done += 1;
      answered(w, msg.seq, msg.cut.position_nm);
    };
    for (let i = 1; i <= 200; i += 1) {
      client.cutline(at(i), "roi");
      worst = Math.max(worst, w.posted.length - done);
      if (i % 7 === 0) answer();
      worst = Math.max(worst, w.posted.length - done);
    }
    while (done < w.posted.length) answer();
    expect(worst).toBe(1);
    expect(w.posted.at(-1)).toEqual(cutline(1, 200));
    expect(w.posted.length).toBeLessThan(50);
    expect(cuts().at(-1)).toMatchObject({ cut: { positionNm: 200 } });
  });

  it("답의 영상 번호가 지금 영상과 다르면 버린다", () => {
    const { w, client, cuts } = computed();
    client.cutline(at(10), "roi");
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    answered(w, 0, 10);
    expect(cuts()).toEqual([]);
    ok(w, 2);
    client.cutline(at(20), "roi");
    answered(w, 2, 20);
    expect(cuts()).toEqual([{ type: "cutline", cut: data(20) }]);
  });

  it("기다리는 계산이 있을 때 컷라인을 옮기면 그 계산이 마지막 위치와 표시 영역을 싣고 나간다", () => {
    const { w, client } = computed();
    client.request({
      scenario: { preset: "dense_ls", pitch_nm: 130 },
      cut: at(0),
    });
    client.request({
      scenario: { preset: "dense_ls", pitch_nm: 140 },
      cut: at(0),
    });
    client.cutline(at(10), "roi");
    client.cutline(at(20), "full");
    client.cutline(at(30), "full");
    // 이미 나간 메시지는 건드리지 않는다.
    expect(computeOf(w.posted.at(-1)).cut).toEqual(at(0));

    ok(w, 2);
    expect(w.posted.at(-1)).toMatchObject({
      type: "compute",
      seq: 3,
      cut: at(30),
      viewMode: "full",
    });
    const sent = w.posted.length;
    ok(w, 3);
    expect(w.posted).toHaveLength(sent);
  });

  it("도는 계산만 있을 때 컷라인을 옮기면 그 결과 뒤에 마지막 위치가 새 영상 번호로 나간다", () => {
    const { w, client } = computed();
    client.request({
      scenario: { preset: "dense_ls", pitch_nm: 130 },
      cut: at(0),
    });
    client.cutline(at(10), "roi");
    client.cutline(at(20), "roi");
    client.cutline(at(30), "roi");
    expect(w.posted).toHaveLength(2);
    ok(w, 2);
    expect(w.posted.slice(2)).toEqual([cutline(2, 30)]);
  });

  it("계산의 답이 위반이면 기다리던 컷라인을 비우고 다음 계산이 최신 위치를 싣는다", () => {
    const { w, client } = computed();
    client.request({ scenario: { preset: "dense_ls", cd_nm: 200 } });
    client.cutline(at(30), "roi");
    w.emit({
      type: "result",
      seq: 2,
      result: { ok: false, violations: [violation] },
    });
    expect(w.posted).toHaveLength(2);
  });

  it("계산이 도는 중 죽으면 다시 보낸 계산이 마지막 컷라인을 싣는다", () => {
    const { workers, client } = computed();
    client.request({
      scenario: { preset: "dense_ls", pitch_nm: 130 },
      cut: at(0),
    });
    client.cutline(at(40), "full");
    workers[0].emit({ type: "fatal", seq: 2, message: "trap" });
    ready(workers[1]);
    expect(computeOf(workers[1].posted[0])).toMatchObject({
      cut: at(40),
      viewMode: "full",
    });
    ok(workers[1], 2);
    expect(workers[1].posted).toHaveLength(1);

    // retry()의 계산도 같다. 뒤이어 같은 위치의 cutline이 또 나가지 않는다.
    client.request({ scenario: { preset: "dense_ls", pitch_nm: 140 } });
    client.cutline(at(50), "roi");
    client.retry();
    ready(workers[2]);
    expect(computeOf(workers[2].posted[0])).toMatchObject({
      cut: at(50),
      viewMode: "roi",
    });
    ok(workers[2], 3);
    expect(workers[2].posted).toHaveLength(1);
  });

  it("유휴 중에 죽어 다시 만든 워커에서 옮기면 마지막 계산 하나만 새 위치로 나간다", () => {
    const { workers, client } = computed();
    workers[0].emitError("idle");
    client.cutline(at(40), "roi");
    ready(workers[1]);
    expect(workers[1].posted).toHaveLength(1);
    expect(computeOf(workers[1].posted[0]).cut).toEqual(at(40));
    ok(workers[1], 1);
    expect(workers[1].posted).toHaveLength(1);
  });

  it("요청한 적이 없으면 아무것도 보내지 않고, 멈춘 엔진을 컷라인으로 되살리지 않는다", () => {
    const fresh = boot();
    fresh.client.cutline(at(1), "roi");
    expect(fresh.workers[0].posted).toEqual([]);

    const { workers, client } = computed();
    workers[0].emitError("idle 1");
    ready(workers[1]);
    workers[1].emitError("idle 2");
    client.cutline(at(40), "full");
    expect(workers).toHaveLength(2);
    client.retry();
    ready(workers[2]);
    expect(computeOf(workers[2].posted[0])).toMatchObject({
      cut: at(40),
      viewMode: "full",
    });
  });

  it("T-01-33: cutline이 두 번 이어 죽으면 계산이 성공해도 engine-crashed다", () => {
    const { workers, client, events } = computed();
    client.cutline(at(1), "roi");
    workers[0].emit({ type: "fatal", seq: 1, message: "cutline 1" });
    ready(workers[1]);
    expect(workers[1].posted.map((m) => m.type)).toEqual(["compute"]);
    ok(workers[1], 1);
    client.cutline(at(2), "roi");
    workers[1].emitError("cutline 2");
    for (let x = 0; x < 100; x += 1) client.cutline(at(x), "roi");

    expect(workers).toHaveLength(2);
    expect(events.filter((e) => e.type === "engine-crashed")).toEqual([
      { type: "engine-crashed", message: "cutline 2" },
    ]);
  });

  it("속성: 어떤 순서로 와도 마지막 계산이 성공하면 마지막으로 받은 컷이 마지막 위치와 표시 영역의 것이다", async () => {
    type Op =
      | { kind: "request"; position: number; full: boolean; bad: boolean }
      | { kind: "move"; position: number }
      | { kind: "view"; full: boolean }
      | { kind: "answer" }
      | { kind: "crash" };
    const position = fc.integer({ min: -500, max: 500 });
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant("request" as const),
        position,
        full: fc.boolean(),
        bad: fc.boolean(),
      }),
      fc.record({ kind: fc.constant("move" as const), position }),
      fc.record({ kind: fc.constant("view" as const), full: fc.boolean() }),
      fc.record({ kind: fc.constant("answer" as const) }),
      fc.record({ kind: fc.constant("answer" as const) }),
      fc.record({ kind: fc.constant("crash" as const) }),
    );
    const mode = (full: boolean) => (full ? "full" : "roi") as "full" | "roi";
    const half = (viewMode: "roi" | "full") =>
      viewMode === "full" ? 960 : 600;
    const echo = (cut: CutPosition, viewMode: "roi" | "full"): CutData => ({
      orientation: cut.orientation,
      positionNm: cut.position_nm,
      fromNm: -half(viewMode),
      toNm: half(viewMode),
      values: new Float32Array(0),
      blurred: new Float32Array(0),
      intervals: new Float32Array(0),
    });

    await fc.assert(
      fc.asyncProperty(fc.array(op, { maxLength: 40 }), async (ops) => {
        const { workers, factory } = makeFactory();
        const client = new ComputeClient(factory);
        let received: CutData | null = null;
        let lastResultOk = false;
        let crashed = false;
        client.subscribe((e) => {
          if (e.type === "result") {
            lastResultOk = e.latest && e.result.ok;
            if (e.result.ok) received = e.result.cut ?? null;
          }
          if (e.type === "cutline" && e.cut) received = e.cut;
          if (e.type === "engine-crashed") crashed = true;
        });
        // 가짜 워커의 상태. 진짜 워커처럼 영상 번호가 같을 때만 컷라인을 읽는다.
        const state = new Map<
          FakeWorker,
          { ready: boolean; done: number; image: number; bad: boolean }
        >();
        const of = (w: FakeWorker) => {
          let s = state.get(w);
          if (!s) {
            s = { ready: false, done: 0, image: 0, bad: false };
            state.set(w, s);
          }
          return s;
        };
        const current = () => workers[workers.length - 1];
        const busy = () => {
          const w = current();
          return !of(w).ready || of(w).done < w.posted.length;
        };
        const answer = () => {
          const w = current();
          const s = of(w);
          if (!s.ready) {
            s.ready = true;
            w.emit({
              type: "ready",
              version: "t",
              catalog: [],
              optics,
              resist,
            });
            return;
          }
          const msg = w.posted[s.done];
          if (!msg) return;
          s.done += 1;
          if (msg.type === "compute") {
            s.image = msg.seq;
            s.bad = msg.scenario.cd_nm !== undefined;
            const result: ComputeResult = s.bad
              ? { ok: false, violations: [violation] }
              : {
                  ...(okResult(0.1) as Extract<ComputeResult, { ok: true }>),
                  cut: echo(msg.cut as CutPosition, msg.viewMode),
                };
            w.emit({ type: "result", seq: msg.seq, result });
          } else if (msg.type === "cutline") {
            const readable = msg.seq === s.image && !s.bad;
            const cut = readable ? echo(msg.cut, msg.viewMode) : null;
            w.emit({ type: "cutline", seq: msg.seq, cut });
          }
        };

        let cut = at(0);
        let viewMode: "roi" | "full" = "roi";
        let bad = false;
        const request = () => {
          crashed = false;
          lastResultOk = false;
          client.request({
            scenario: bad
              ? { preset: "dense_ls", cd_nm: 200 }
              : { preset: "dense_ls" },
            cut,
            viewMode,
          });
        };
        request();
        for (const step of ops) {
          switch (step.kind) {
            case "request":
              cut = at(step.position);
              viewMode = mode(step.full);
              bad = step.bad;
              request();
              break;
            case "move":
              cut = at(step.position);
              client.cutline(cut, viewMode);
              break;
            case "view":
              viewMode = mode(step.full);
              client.cutline(cut, viewMode);
              break;
            case "answer":
              answer();
              break;
            case "crash":
              if (!crashed)
                current().emit({ type: "fatal", seq: 0, message: "x" });
              break;
          }
          // 워커에 나가 있는 요청은 늘 하나 이하다.
          expect(current().posted.length - of(current()).done).toBeLessThan(2);
        }
        if (crashed) {
          crashed = false;
          client.retry();
        }
        for (let i = 0; i < 100 && busy(); i += 1) answer();
        expect(busy()).toBe(false);
        if (lastResultOk) expect(received).toEqual(echo(cut, viewMode));
      }),
      { numRuns: 500 },
    );
  });
});

describe("컨투어는 답에 실린 그대로 넘긴다", () => {
  it("result와 cutline의 resist를 바꾸지 않는다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    const w = workers[0];
    w.emit({
      type: "ready",
      version: "t",
      catalog: [],
      optics: { shapes: [], default_shape: "annular" },
      resist,
    });
    const first = { state: "patterned" } as unknown as ResistResult;
    const second = { state: "all_resist" } as unknown as ResistResult;
    client.request({ scenario: { preset: "dense_ls" } });
    w.emit({
      type: "result",
      seq: 1,
      result: { ...okResult(0.2), resist: first },
    });
    client.cutline({ orientation: "horizontal", position_nm: 0 }, "full");
    w.emit({ type: "cutline", seq: 1, cut: null, resist: second });

    const [result, cutline] = events.slice(1);
    if (result?.type !== "result" || !result.result.ok) {
      throw new Error("성공 결과가 아니다");
    }
    expect(result.result.resist).toBe(first);
    expect(cutline).toEqual({ type: "cutline", cut: null, resist: second });
  });
});
