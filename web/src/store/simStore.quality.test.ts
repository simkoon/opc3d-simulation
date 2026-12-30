import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  Meta,
  OpticsInfo,
  PresetId,
  PresetInfo,
  Quality,
  Scenario,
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
} from "./simStore";

// 미리보기에서 최종으로 가는 규칙(P-02, APP-02). 끄는 동안은 preview, 멈추면 final이다. 지켜야 할
// 것은 하나다: 기다리는 요청도 타이머도 눌린 포인터도 없는데 화면이 미리보기인 상태는 없다.

/** 워커가 답하지 않은 계산까지 기억하는 가짜 워커. */
class FakeWorker implements WorkerLike {
  posted: WorkerRequest[] = [];
  answered = 0;
  readied = false;
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: { message?: string }) => void) | null = null;
  postMessage(msg: WorkerRequest): void {
    this.posted.push(msg);
  }
  terminate(): void {}
  emit(data: WorkerResponse): void {
    if (data.type === "ready") this.readied = true;
    this.onmessage?.({ data });
  }
  computes(): ComputeRequest[] {
    return this.posted.filter((m) => m.type === "compute");
  }
}

/** 가짜 코어가 거부하는 CD. 끌다가 위반에 들어가는 경우를 만든다. */
const CD_LIMIT = 100;

/** 시나리오를 알아볼 수 있는 숫자. 화면의 결과가 어느 값의 것인지 본다. */
function marker(s: Scenario): number {
  return (s.cd_nm ?? 60) + 1000 * (s.optics?.na ?? 1.35);
}

/** 코어처럼 답한다. 밀집 L/S는 미리보기를 청해도 final이다(점 수가 같다). */
function fakeCore(req: ComputeRequest): ComputeResult {
  const cd = req.scenario.cd_nm ?? 60;
  if (cd > CD_LIMIT) {
    return {
      ok: false,
      violations: [
        {
          field: "cd",
          error: {
            code: "out_of_range",
            params: { field: "cd", value: cd, min: 10, max: CD_LIMIT },
          },
        },
      ],
    };
  }
  const quality: Quality =
    req.scenario.preset === "dense_ls" ? "final" : req.quality;
  const center = marker(req.scenario);
  return {
    ok: true,
    aerial: new Float32Array([center]),
    stats: { min: 0, max: center, center },
    // 컷라인을 표시 영역에 두는 데 쓰는 항목까지 담는다.
    meta: {
      preset: req.scenario.preset,
      quality,
      tile_nm: [1920, 1920],
      anchor_nm: [0, 0],
      boundary: "periodic",
      dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
    } as unknown as Meta,
  };
}

const catalog = (["dense_ls", "l_shape", "line_end"] as const).map((id) => ({
  id,
  controls: [],
  cut: { orientation: "horizontal", position_nm: 0 },
})) as unknown as PresetInfo[];
const resist = { controls: [], thickness_nm: 100 };
const optics: OpticsInfo = {
  default_shape: "annular",
  shapes: [{ id: "annular", group: "annular", controls: [] }],
};
const ready: WorkerResponse = {
  type: "ready",
  version: "t",
  catalog,
  optics,
  resist,
};

const state = () => useSimStore.getState();

/** 첫 결과까지 마친 스토어와 그 워커들. */
function boot() {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const current = () => workers[workers.length - 1];
  // 진짜 워커는 뜨면 스스로 ready를 보낸다. ready 전의 새 워커는 남은 일이 있는 것으로 세고, 다음
  // answer가 ready를 전한다(engine-crashed 뒤의 새 요청이 워커를 다시 만드는 경우).
  const pending = () =>
    current().readied ? current().computes().length - current().answered : 1;
  const answer = () => {
    const w = current();
    if (!w.readied) {
      w.emit(ready);
      return;
    }
    if (pending() === 0) return;
    const req = w.computes()[w.answered];
    w.answered += 1;
    w.emit({ type: "result", seq: req.seq, result: fakeCore(req) });
  };
  const answerAll = () => {
    while (pending() > 0) answer();
  };
  const last = () => {
    const req = current().computes().at(-1);
    if (!req) throw new Error("계산 요청이 없다");
    return req;
  };
  const qualities = () =>
    current()
      .computes()
      .map((m) => m.quality);
  current().emit(ready);
  answer();
  return { workers, current, pending, answer, answerAll, last, qualities };
}

/** 미리보기가 있는 패턴을 고르고 결과까지 받는다. */
function onSlowPreset(ctx: ReturnType<typeof boot>) {
  state().setPreset("l_shape");
  ctx.answerAll();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stopEngine();
  resetSimStore();
  vi.useRealTimers();
});

describe("요청의 등급", () => {
  it("첫 계산, 숫자 입력, 프리셋, 형태, 되돌리기, setScenario는 바로 final이다", () => {
    const ctx = boot();
    const acts = [
      () => state().setDim("cd", 70),
      () => state().setOptic("na", 1.2),
      () => state().setPreset("l_shape"),
      () => state().setShape("conventional"),
      () => state().resetDims(),
      () => state().resetOptics(),
      () => state().setScenario({ preset: "line_end" }),
    ];
    for (const act of acts) {
      act();
      expect(ctx.last().quality).toBe("final");
      ctx.answerAll();
    }
    expect(ctx.qualities()).toEqual(Array(acts.length + 1).fill("final"));
  });

  it("live 변경은 preview로 청한다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    expect(ctx.last()).toMatchObject({ quality: "preview" });
    ctx.answerAll();
    state().setDim("cd", 70, "live");
    expect(ctx.last()).toMatchObject({ quality: "preview" });
  });
});

describe("포인터를 놓을 때", () => {
  it("마지막 요청이 preview였으면 final을 한 번 청한다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    ctx.answerAll();
    const before = ctx.current().computes().length;

    state().settle();
    // lostpointercapture와 pointercancel이 이어 와도 한 번이다.
    state().settle();
    expect(ctx.current().computes()).toHaveLength(before + 1);
    expect(ctx.last()).toMatchObject({
      quality: "final",
      scenario: { preset: "l_shape", optics: { na: 1.2 } },
    });
    expect(state().status).toBe("recomputing");
    ctx.answerAll();
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it("미리보기 답이 오기 전에 놓아도 final이 뒤따른다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    state().settle();
    ctx.answer();
    expect(state()).toMatchObject({
      status: "recomputing",
      resultQuality: "preview",
    });
    expect(ctx.last().quality).toBe("final");
    ctx.answerAll();
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it("그려진 결과가 이미 마지막 값의 최종이면 청하지 않는다", () => {
    const ctx = boot();
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    ctx.answerAll();
    const before = ctx.current().computes().length;
    state().settle();
    vi.runAllTimers();
    expect(ctx.current().computes()).toHaveLength(before);
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it("움직이지 않고 눌렀다 놓으면 아무것도 청하지 않는다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    const before = ctx.current().computes().length;
    state().beginSlide();
    state().settle();
    expect(ctx.current().computes()).toHaveLength(before);
  });

  it("누른 채 멈춰 있으면 final을 보내지 않는다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    ctx.answerAll();
    vi.advanceTimersByTime(60_000);
    expect(ctx.last().quality).toBe("preview");
    expect(state()).toMatchObject({
      status: "ready",
      resultQuality: "preview",
    });
  });

  it("누른 채 숫자를 확정한 뒤 더 끌어도 놓으면 final이다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    state().setDim("cd", 70);
    state().setOptic("na", 1.1, "live");
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS * 2);
    ctx.answerAll();
    expect(ctx.last().quality).toBe("preview");
    state().settle();
    ctx.answerAll();
    expect(state().resultQuality).toBe("final");
  });
});

describe("키보드", () => {
  it(`마지막 변경 뒤 ${FINAL_AFTER_KEY_MS} ms에 final을 청하고, 그 전에 다시 누르면 다시 잰다`, () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().setOptic("na", 1.34, "live");
    expect(ctx.last().quality).toBe("preview");
    ctx.answerAll();
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS - 1);
    state().setOptic("na", 1.33, "live");
    ctx.answerAll();
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS - 1);
    expect(ctx.last().quality).toBe("preview");
    vi.advanceTimersByTime(1);
    expect(ctx.last()).toMatchObject({
      quality: "final",
      scenario: { optics: { na: 1.33 } },
    });
    ctx.answerAll();
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it("타이머 전에 숫자를 확정하면 final은 한 번뿐이다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().setOptic("na", 1.34, "live");
    state().setOptic("na", 1.2);
    ctx.answerAll();
    const before = ctx.current().computes().length;
    vi.runAllTimers();
    expect(ctx.current().computes()).toHaveLength(before);
  });

  it("stopEngine은 타이머를 지운다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().setOptic("na", 1.34, "live");
    stopEngine();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("늦은 미리보기, 위반, 엔진 오류", () => {
  it("더 새 값의 final을 청한 뒤에 온 미리보기는 최종을 남기지 못하게 하지 않는다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setDim("cd", 70, "live");
    state().setDim("cd", 80);
    ctx.answer();
    ctx.answer();
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
    expect(state().stats?.center).toBe(marker(ctx.last().scenario));
    state().settle();
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it("위반인 값을 끌다가 놓아도 마지막 응답이 위반이면 계산되지 않음이 남는다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setDim("cd", 90, "live");
    ctx.answerAll();
    state().setDim("cd", 120, "live");
    ctx.answerAll();
    state().settle();
    expect(ctx.last().quality).toBe("final");
    ctx.answerAll();
    vi.runAllTimers();
    expect(state().status).toBe("not-computed");
    expect(state().violations).toHaveLength(1);
    // 흐리게 남은 그림은 마지막 유효 결과이고, 그것이 미리보기였다는 사실은 지워지지 않는다.
    expect(state().resultQuality).toBe("preview");
  });

  it("끄는 중에 엔진이 죽고 놓은 뒤 다시 불러오면 최종까지 간다", () => {
    const ctx = boot();
    onSlowPreset(ctx);
    state().beginSlide();
    state().setOptic("na", 1.2, "live");
    for (let i = 0; i < 2; i += 1) {
      ctx.current().emit({ type: "fatal", seq: 0, message: "trap" });
      ctx.current().emit(ready);
    }
    expect(state().status).toBe("engine-crashed");
    state().settle();
    // 놓는 것만으로는 오류 화면을 걷지 않는다.
    expect(state().status).toBe("engine-crashed");

    retryEngine();
    ctx.current().emit(ready);
    ctx.answerAll();
    expect(ctx.last().quality).toBe("final");
    expect(state()).toMatchObject({ status: "ready", resultQuality: "final" });
  });

  it.each(["포인터", "키보드"])(
    "미리보기가 없는 패턴에서 %s로 바꾸는 중에 엔진이 죽었다 돌아와도 등급이 final로 돌아온다",
    (how) => {
      const ctx = boot();
      if (how === "포인터") state().beginSlide();
      state().setOptic("na", 1.2, "live");
      for (let i = 0; i < 2; i += 1) {
        ctx.current().emit({ type: "fatal", seq: 0, message: "trap" });
        ctx.current().emit(ready);
      }
      expect(state().status).toBe("engine-crashed");
      if (how === "포인터") state().settle();
      else vi.advanceTimersByTime(FINAL_AFTER_KEY_MS);

      retryEngine();
      ctx.current().emit(ready);
      ctx.answer();
      // 다시 보낸 미리보기의 답이 이미 최종이라 한 번 더 청하지 않는다.
      expect(ctx.pending()).toBe(0);
      expect(state()).toMatchObject({
        status: "ready",
        resultQuality: "final",
        quality: "final",
      });
    },
  );
});

type Op =
  | { kind: "down" | "up" | "answer" | "crash" | "retry" | "resetDims" }
  | { kind: "live" | "number"; field: "cd" | "na"; value: number }
  | { kind: "preset"; preset: PresetId }
  | { kind: "time"; ms: number };

const value = fc.oneof(
  fc.constantFrom(60, 70, 120),
  fc.integer({ min: 10, max: 130 }),
);
const change = (kind: "live" | "number") =>
  fc.record({
    kind: fc.constant(kind),
    field: fc.constantFrom("cd" as const, "na" as const),
    value,
  });
const simple = (kind: "down" | "up" | "answer" | "crash" | "retry") =>
  fc.record({ kind: fc.constant(kind) });

const op: fc.Arbitrary<Op> = fc.oneof(
  { weight: 3, arbitrary: simple("down") },
  { weight: 3, arbitrary: simple("up") },
  { weight: 6, arbitrary: change("live") },
  { weight: 2, arbitrary: change("number") },
  { weight: 6, arbitrary: simple("answer") },
  { weight: 1, arbitrary: simple("crash") },
  { weight: 1, arbitrary: simple("retry") },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("resetDims" as const) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("preset" as const),
      preset: fc.constantFrom("dense_ls" as const, "l_shape" as const),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("time" as const),
      ms: fc.constantFrom(1, 150, FINAL_AFTER_KEY_MS, 1000),
    }),
  },
);

const broken = () =>
  state().status === "engine-crashed" || state().status === "engine-failed";

/** 조작 순서 하나를 돌린다. 걸음마다 불변 조건을 보고, 마지막에는 손을 놓고 다 기다린다. */
function run(ops: Op[]) {
  stopEngine();
  resetSimStore();
  vi.clearAllTimers();
  const ctx = boot();
  let down = false;

  const check = () => {
    if (down || broken() || ctx.pending() > 0 || vi.getTimerCount() > 0) return;
    // 이제 아무것도 더 일어나지 않는다. 화면은 마지막 값의 최종이거나 계산되지 않음이다.
    const s = state();
    if (s.status === "not-computed") return;
    expect(s.status).toBe("ready");
    expect(s.resultQuality).toBe("final");
    // 등급이 preview로 남으면 주소가 더는 상태를 따라가지 않는다.
    expect(s.quality).toBe("final");
    expect(s.stats?.center).toBe(marker(s.scenario));
  };

  const apply = (o: Op) => {
    switch (o.kind) {
      case "down":
        down = true;
        state().beginSlide();
        return;
      case "up":
        down = false;
        state().settle();
        return;
      case "live":
      case "number": {
        const mode = o.kind === "live" ? "live" : "final";
        if (o.field === "cd") state().setDim("cd", o.value, mode);
        else state().setOptic("na", o.value / 100, mode);
        return;
      }
      case "preset":
        state().setPreset(o.preset);
        return;
      case "resetDims":
        state().resetDims();
        return;
      case "answer":
        ctx.answer();
        return;
      case "time":
        vi.advanceTimersByTime(o.ms);
        return;
      case "crash":
        if (broken()) return;
        ctx.current().emit({ type: "fatal", seq: 0, message: "trap" });
        if (!broken()) ctx.current().emit(ready);
        return;
      case "retry":
        if (!broken()) return;
        retryEngine();
        ctx.current().emit(ready);
        return;
    }
  };

  for (const o of ops) {
    const sent = ctx.current().computes().length;
    const worker = ctx.current();
    const wasDown = down;
    const quiet = o.kind === "time" || o.kind === "answer";
    const asked = state().quality;
    apply(o);
    // 누른 채 시간이 가거나 답이 오는 것만으로는 청하는 등급이 오르지 않는다. 마지막으로 청한 것이
    // 미리보기면 final은 나가지 않는다. 누르기 전에 청해 둔 final은 누른 뒤에 나갈 수 있다.
    if (wasDown && quiet) {
      expect(state().quality).toBe(asked);
      if (asked === "preview" && worker === ctx.current()) {
        const fresh = worker.computes().slice(sent);
        expect(fresh.map((m) => m.quality)).not.toContain("final");
      }
    }
    check();
  }

  down = false;
  state().settle();
  if (broken()) apply({ kind: "retry" });
  for (let i = 0; i < 10; i += 1) {
    ctx.answerAll();
    vi.runAllTimers();
  }
  expect(ctx.pending()).toBe(0);
  check();
  expect(["ready", "not-computed"]).toContain(state().status);
}

describe("불변 조건(속성 테스트)", () => {
  it("어떤 조작 순서 뒤에도, 아무것도 남지 않은 화면은 미리보기가 아니다", async () => {
    // fast-check 5의 assert는 동기 속성에서도 Promise를 낸다. 기다리지 않으면 실패가 이 테스트가
    // 아니라 처리되지 않은 거부로 보인다.
    await fc.assert(
      fc.property(fc.array(op, { minLength: 1, maxLength: 40 }), run),
      { numRuns: 500 },
    );
  });
});
