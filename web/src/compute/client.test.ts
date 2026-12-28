import { afterEach, describe, expect, it } from "vitest";
import {
  getAerial,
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
  Meta,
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
  workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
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
      workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
      expect(computeOf(workers[1].posted[0]).quality).toBe(quality);

      workers[1].emit({ type: "fatal", seq: 1, message: "trap again" });
      client.retry();
      workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    expect(computeOf(workers[1].posted[0])).toMatchObject({
      cut,
      viewMode: "full",
    });
  });
});

describe("ComputeClient: ready", () => {
  it("ready 이벤트가 광학 카탈로그를 넘긴다", () => {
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
    });
    expect(events).toEqual([
      { type: "ready", version: "t", catalog: [], optics: info },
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

    w.emit({ type: "ready", version: "t", catalog: [], optics });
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
    w.emit({ type: "ready", version: "t", catalog: [], optics });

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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    client.request({ scenario: { preset: "dense_ls" } });

    workers[0].emit({ type: "fatal", seq: 1, message: "unreachable" });
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(events.some((e) => e.type === "engine-crashed")).toBe(false);

    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    client.request({ scenario: { preset: "dense_ls" } });

    workers[0].emitError("script error");
    expect(workers).toHaveLength(2);
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[1].emitError("script error 2");
    expect(events.at(-1)).toMatchObject({ type: "engine-crashed" });
  });

  it("계산이 성공하면 계산 크래시 횟수를 되돌려 다음 계산 fatal에도 한 번 재시도한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    const events: ClientEvent[] = [];
    client.subscribe((e) => events.push(e));
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.9) });
    expect(events.filter((e) => e.type === "result")).toHaveLength(0);
  });

  it("engine-crashed 뒤 새 요청이 오면 워커를 새로 만들어 다시 시도한다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    client.request({ scenario: { preset: "dense_ls" } });
    workers[0].emit({ type: "fatal", seq: 1, message: "x" });
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[1].emit({ type: "fatal", seq: 1, message: "y" });
    expect(workers).toHaveLength(2);

    client.request({ scenario: { preset: "dense_ls", pitch_nm: 130 } });
    expect(workers).toHaveLength(3);
    workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });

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
    workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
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
    ctx.workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    ctx.workers[1].emitError("crash 2");
    expect(ctx.events.at(-1)).toMatchObject({ type: "engine-crashed" });
    ctx.client.retry();
    expect(ctx.workers).toHaveLength(3);
    return ctx;
  }

  it("engine-crashed에서 마지막 요청을 ready 뒤에 정확히 한 번 다시 보낸다", () => {
    const { workers, events } = retriedAfterIdleCrash();
    expect(workers[2].posted).toHaveLength(0);
    workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
    expect(workers[2].posted).toEqual([resent]);

    workers[2].emit({ type: "result", seq: 1, result: okResult(0.3) });
    expect(events.at(-1)).toMatchObject({
      type: "result",
      result: { stats: { center: 0.3 } },
    });
  });

  it("다시 보낸 계산 중에 죽으면 다음 워커에 한 번 더 보낸다", () => {
    const { workers } = retriedAfterIdleCrash();
    workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[2].emit({ type: "fatal", seq: 1, message: "crash on resend" });
    expect(workers).toHaveLength(4);
    workers[3].emit({ type: "ready", version: "t", catalog: [], optics });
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
      workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
      expect(workers[2].posted).toEqual([resent]);
    },
  );

  it("요청한 적이 없으면 retry() 뒤에도 아무것도 보내지 않는다", () => {
    const { workers, factory } = makeFactory();
    const client = new ComputeClient(factory);
    workers[0].emit({ type: "init-failed", message: "boom" });
    client.retry();
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    expect(workers[1].posted).toHaveLength(0);
  });
});

describe("simStore", () => {
  it("ready와 첫 결과로 loading -> computing-first -> ready로 간다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    expect(useSimStore.getState().status).toBe("engine-loading");

    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    const holdsTyped = Object.values(useSimStore.getState()).some(
      (v) => v instanceof Float32Array,
    );
    expect(holdsTyped).toBe(false);
  });

  it("시나리오가 바뀌면 다시 요청하고 recomputing이 된다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });

    useSimStore.getState().setScenario({ preset: "dense_ls", pitch_nm: 130 });
    expect(useSimStore.getState().status).toBe("recomputing");
    expect(workers[0].posted.at(-1)?.seq).toBe(2);
  });

  it("ok가 false인 결과는 not-computed가 되고 직전의 배열과 stats를 지우지 않는다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[0].emit({ type: "fatal", seq: 1, message: "a" });
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[1].emit({ type: "fatal", seq: 1, message: "b" });
    const s = useSimStore.getState();
    expect(s.status).toBe("engine-crashed");
    expect(s.fatalMessage).toBe("b");
  });

  it("응답을 받은 뒤 엔진이 두 번 죽어도 retryEngine() 뒤 결과가 오면 ready가 된다", () => {
    const { workers, factory } = makeFactory();
    startEngine(factory);
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[0].emit({ type: "result", seq: 1, result: okResult(0.2) });
    workers[0].emitError("crash 1");
    workers[1].emit({ type: "ready", version: "t", catalog: [], optics });
    workers[1].emitError("crash 2");
    expect(useSimStore.getState().status).toBe("engine-crashed");

    retryEngine();
    expect(useSimStore.getState().status).toBe("engine-loading");
    workers[2].emit({ type: "ready", version: "t", catalog: [], optics });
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
    workers[0].emit({ type: "ready", version: "t", catalog: [], optics });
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
    w.emit({ type: "ready", version: "t", catalog: [], optics });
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
    w.emit({ type: "ready", version: "t", catalog: [], optics });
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
