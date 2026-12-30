import { afterEach, describe, expect, it } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  ControlSpec,
  Meta,
  OpticsField,
  OpticsInfo,
  PresetId,
  PresetInfo,
  ResistInfo,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import { DEFAULT_VIEW } from "../state/viewState";
import {
  getLinkExtra,
  resetSimStore,
  retryEngine,
  startEngine,
  stopEngine,
  useSimStore,
} from "./simStore";

// 링크로 연 시작 순서(APP-03). 스토어가 스스로 요청하는 것은 첫 ready 한 번뿐이고, 마지막 계산을 다시
// 보내는 일은 ComputeClient가 한다.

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
  computes(): ComputeRequest[] {
    return this.posted.filter((m) => m.type === "compute");
  }
}

const preset = (id: PresetId, position_nm: number): PresetInfo => ({
  id,
  tone: "bright_field",
  boundary: "periodic",
  anchor_nm: [0, 0],
  controls: [
    {
      field: "cd",
      default: 40,
      min: 5,
      max: 700,
      step: 1,
      unit: "nm",
      digits: null,
    },
  ],
  fixed: {},
  cut: { orientation: "horizontal", position_nm },
});

const catalog = [preset("dense_ls", 0), preset("l_shape", 222)];

const na: ControlSpec<OpticsField> = {
  field: "na",
  default: 1.2,
  min: 0.5,
  max: 1.35,
  step: 0.01,
  unit: "none",
  digits: 2,
};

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
  shapes: [{ id: "annular", group: "annular", controls: [na] }],
};

const ready: WorkerResponse = {
  type: "ready",
  version: "t",
  catalog,
  optics,
  resist,
};

const ok = (id: PresetId = "dense_ls"): ComputeResult => ({
  ok: true,
  aerial: new Float32Array(1),
  stats: { min: 0, max: 1, center: 0.5 },
  meta: {
    preset: id,
    quality: "final",
    tile_nm: [1920, 1920],
    display_grid: [864, 864],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  } as unknown as Meta,
});

const violation: ComputeResult = {
  ok: false,
  violations: [
    {
      field: "na",
      error: {
        code: "out_of_range",
        params: { field: "na", value: 2, min: 0.5, max: 1.35 },
      },
    },
  ],
};

const state = () => useSimStore.getState();

afterEach(() => {
  stopEngine();
  resetSimStore();
});

/** 주소를 주고 엔진을 시작한다. ready는 아직 보내지 않는다. */
function start(search = "") {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  }, search);
  const current = () => workers[workers.length - 1];
  const emit = (data: WorkerResponse) => current().emit(data);
  /** 지금 워커의 마지막 계산에 답한다. */
  const answer = (result: ComputeResult = ok()) => {
    const req = current().computes().at(-1);
    if (!req) throw new Error("계산 요청이 없다");
    emit({ type: "result", seq: req.seq, result });
  };
  return { workers, current, emit, answer };
}

const DIFF_LINK = "?v=1&p=l_shape&diff=20";
const LINK = "?v=1&p=l_shape&cd=70&na=1.1&cut=v:42&view=full";
const restored = {
  scenario: { preset: "l_shape", cd_nm: 70, optics: { na: 1.1 } },
  cut: { orientation: "vertical", position_nm: 42 },
  viewMode: "full",
} as const;

describe("첫 ready", () => {
  it("첫 ready 전에는 요청이 없고, 첫 ready에 계산이 정확히 하나 나간다", () => {
    const ctx = start(LINK);
    state().setCursor({ xNm: 1, yNm: 2 });
    state().setViewMode("roi");
    expect(ctx.current().posted).toEqual([]);

    ctx.emit(ready);
    expect(ctx.current().posted).toEqual([
      { type: "compute", seq: 1, quality: "final", ...restored },
    ]);
    expect(state()).toMatchObject({
      scenario: restored.scenario,
      cutline: restored.cut,
      viewMode: "full",
      linkNotice: null,
    });
  });

  it("주소에 값이 없으면 지금 화면의 상태로 하나를 청하고 컷라인은 워커에 맡긴다", () => {
    const ctx = start("?utm_source=x");
    state().setPreset("l_shape");
    expect(ctx.current().posted).toEqual([]);
    ctx.emit(ready);
    expect(ctx.current().posted).toEqual([
      {
        type: "compute",
        seq: 1,
        quality: "final",
        scenario: { preset: "l_shape" },
        cut: null,
        viewMode: "roi",
      },
    ]);
    expect(state().cutline).toEqual({
      orientation: "horizontal",
      position_nm: 222,
    });
    expect(state().linkNotice).toBeNull();
    expect(getLinkExtra()).toEqual([]);
  });

  it("링크에 컷라인이 없으면 프리셋의 처음 자리다", () => {
    start("?p=l_shape").emit(ready);
    expect(state().cutline).toEqual({
      orientation: "horizontal",
      position_nm: 222,
    });
  });

  it("표시 영역 밖의 컷라인은 첫 결과의 영역으로 당긴다", () => {
    const ctx = start("?p=dense_ls&cut=h:9999");
    ctx.emit(ready);
    expect(ctx.current().computes()).toHaveLength(1);
    ctx.answer();
    expect(state().cutline).toEqual({
      orientation: "horizontal",
      position_nm: 600,
    });
  });
});

describe("다시 만든 워커의 ready에는 스토어가 요청하지 않는다", () => {
  const crash = (ctx: ReturnType<typeof start>) =>
    ctx.emit({ type: "fatal", seq: 0, message: "trap" });

  it("결과를 받은 뒤에 죽으면 새 워커에 아무것도 나가지 않는다", () => {
    const ctx = start(LINK);
    ctx.emit(ready);
    ctx.answer(ok("l_shape"));
    crash(ctx);
    ctx.emit(ready);
    expect(ctx.current().posted).toEqual([]);
  });

  it("계산이 도는 중에 죽으면 마지막 요청 하나가 나간다. 주소를 다시 읽지 않는다", () => {
    const ctx = start(LINK);
    ctx.emit(ready);
    ctx.answer(ok("l_shape"));
    state().setDim("cd", 80);
    const last = ctx.current().computes().at(-1);
    crash(ctx);
    ctx.emit(ready);
    expect(ctx.current().posted).toEqual([last]);
    expect(state().scenario.cd_nm).toBe(80);
  });

  it("retry() 뒤에는 정확히 하나다", () => {
    const ctx = start(LINK);
    ctx.emit(ready);
    ctx.answer(ok("l_shape"));
    crash(ctx);
    ctx.emit(ready);
    crash(ctx);
    expect(state().status).toBe("engine-crashed");
    retryEngine();
    ctx.emit(ready);
    expect(ctx.current().posted).toHaveLength(1);
    expect(ctx.current().computes()[0]).toMatchObject(restored);
  });

  it("첫 ready 전에 불러오기가 실패하면 retry() 뒤의 ready가 첫 ready다", () => {
    const ctx = start(LINK);
    ctx.emit({ type: "init-failed", message: "no wasm" });
    expect(state().status).toBe("engine-failed");
    retryEngine();
    expect(ctx.current().posted).toEqual([]);
    ctx.emit(ready);
    expect(ctx.current().posted).toEqual([
      { type: "compute", seq: 1, quality: "final", ...restored },
    ]);
  });
});

describe("링크 알림", () => {
  it.each([
    ["?p=nope", "unreadable"],
    ["?v=99&p=l_shape", "newer"],
    ["?cd=70&foo=1", "ignored"],
    ["?cd=70&foo=1&utm_source=x", "ignored"],
  ])("%s는 %s다", (search, notice) => {
    const ctx = start(search);
    ctx.emit(ready);
    expect(state().linkNotice).toBe(notice);
    expect(ctx.current().computes()).toHaveLength(1);
    state().closeLinkNotice();
    expect(state().linkNotice).toBeNull();
  });

  it("읽을 수 없는 링크와 새 형식은 기본값으로 계산한다", () => {
    for (const search of ["?p=nope&cd=70", "?v=99&cd=70"]) {
      const ctx = start(search);
      ctx.emit(ready);
      expect(ctx.current().computes()[0].scenario).toEqual({
        preset: "dense_ls",
      });
      stopEngine();
      resetSimStore();
    }
  });

  it("링크로 연 첫 결과가 위반이면 invalid다", () => {
    const ctx = start("?na=2&foo=1");
    ctx.emit(ready);
    expect(state().linkNotice).toBe("ignored");
    ctx.answer(violation);
    expect(state()).toMatchObject({
      linkNotice: "invalid",
      status: "not-computed",
      scenario: { preset: "dense_ls", optics: { na: 2 } },
    });
  });

  it("첫 결과가 정상이면 뒤의 위반은 invalid가 아니다", () => {
    const ctx = start("?na=1.1");
    ctx.emit(ready);
    ctx.answer();
    state().setOptic("na", 2);
    ctx.answer(violation);
    expect(state().linkNotice).toBeNull();
  });

  it("첫 결과 전에 사용자가 값을 바꿨으면 그 위반은 링크의 것이 아니다", () => {
    const ctx = start("?na=1.1");
    ctx.emit(ready);
    state().setOptic("na", 2);
    ctx.emit({ type: "result", seq: 1, result: ok() });
    ctx.answer(violation);
    expect(state().linkNotice).toBeNull();
  });

  it("주소에 값이 없으면 첫 결과가 위반이어도 알림이 없다", () => {
    const ctx = start();
    ctx.emit(ready);
    ctx.answer(violation);
    expect(state().linkNotice).toBeNull();
  });

  it("openDefault는 모두 기본값으로 하나를 청하고 알림을 닫는다", () => {
    const ctx = start(`${LINK}&na=2`);
    ctx.emit(ready);
    ctx.answer(violation);
    const sent = ctx.current().computes().length;
    state().openDefault();
    expect(state()).toMatchObject({
      linkNotice: null,
      scenario: { preset: "dense_ls" },
      cutline: { orientation: "horizontal", position_nm: 0 },
      viewMode: "roi",
    });
    expect(state().scenario.optics).toBeUndefined();
    expect(ctx.current().computes()).toHaveLength(sent + 1);
    expect(ctx.current().computes().at(-1)).toMatchObject({
      quality: "final",
      scenario: { preset: "dense_ls" },
      viewMode: "roi",
    });
  });
});

describe("주소를 다시 쓰지 않는 동안", () => {
  it.each(["?p=nope", "?v=99"])(
    "%s: 사용자가 값을 바꾸기 전까지 linkHeld다",
    (search) => {
      const ctx = start(search);
      ctx.emit(ready);
      ctx.answer();
      state().setCursor({ xNm: 1, yNm: 1 });
      state().closeLinkNotice();
      expect(state().linkHeld).toBe(true);
      state().setDim("cd", 70);
      expect(state().linkHeld).toBe(false);
    },
  );

  it("표시 영역과 컷라인을 바꾸는 것도 사용자가 바꾼 것이다", () => {
    for (const act of [
      () => state().setViewMode("full"),
      () => state().moveCutline(30),
    ]) {
      const ctx = start("?p=nope");
      ctx.emit(ready);
      ctx.answer();
      expect(state().linkHeld).toBe(true);
      act();
      expect(state().linkHeld).toBe(false);
      stopEngine();
      resetSimStore();
    }
  });

  it("읽은 링크는 붙잡지 않는다", () => {
    start(LINK).emit(ready);
    expect(state().linkHeld).toBe(false);
  });
});

describe("링크의 확산 길이", () => {
  it("첫 ready에서 diff를 읽어 요청에 싣는다", () => {
    const { current, emit } = start(DIFF_LINK);
    emit(ready);
    expect(state().scenario).toEqual({ preset: "l_shape", diffusion_nm: 20 });
    expect(current().computes()[0].scenario).toEqual(state().scenario);
    expect(state().linkNotice).toBeNull();
  });

  it("diff가 없으면 시나리오에 두지 않는다", () => {
    const { emit } = start(LINK);
    emit(ready);
    expect(state().scenario).not.toHaveProperty("diffusion_nm");
  });
});

describe("보기 상태", () => {
  const view = { at: "pattern", show: "resist", section: true } as const;
  const VIEW_KEYS = "&screen=2d&at=pattern&show=resist&sec=1";

  it("screen은 엔진이 준비되기 전에 읽는다", () => {
    start("?screen=2d");
    expect(state().view).toEqual({ ...DEFAULT_VIEW, screen: "2d" });
  });

  it("at도 엔진이 준비되기 전에 읽는다. 첫 프레임부터 그 단계를 그린다", () => {
    start("?at=pattern");
    expect(state().view).toEqual({ ...DEFAULT_VIEW, at: "pattern" });
  });

  it.each([`${LINK}${VIEW_KEYS}`, `${LINK}${VIEW_KEYS}&foo=1`])(
    "%s: ok·ignored 링크는 view 전체를 받는다",
    (search) => {
      start(search).emit(ready);
      expect(state().view).toEqual({ screen: "2d", ...view });
    },
  );

  it.each([`?p=nope${VIEW_KEYS}`, `?v=99${VIEW_KEYS}`])(
    "%s: unreadable·newer 링크는 screen만 받는다",
    (search) => {
      start(search).emit(ready);
      expect(state().view).toEqual({ ...DEFAULT_VIEW, screen: "2d" });
    },
  );

  it("첫 ready 전에 화면을 바꿨으면 링크가 되돌리지 않는다", () => {
    for (const search of ["?screen=2d&cd=70", "?screen=2d&p=nope", ""]) {
      const ctx = start(search);
      const next = state().view.screen === "2d" ? "3d" : "2d";
      state().setScreen(next);
      ctx.emit(ready);
      expect(state().view.screen, search).toBe(next);
      stopEngine();
      resetSimStore();
    }
  });

  it("링크로 열고 `ready` 전에 옮긴 보기는 남는다", () => {
    for (const search of ["?v=1&p=dense_ls", "?v=1&p=dense_ls&at=mask"]) {
      const ctx = start(search);
      state().goTo("lens");
      state().setShow("resist");
      state().setSection(true);
      state().setViewMode("full");
      ctx.emit(ready);
      expect(state().view, search).toEqual({
        screen: "3d",
        at: "lens",
        show: "resist",
        section: true,
      });
      expect(state().viewMode, search).toBe("full");
      stopEngine();
      resetSimStore();
    }
  });

  it("`ready` 전에 옮기지 않은 항목은 링크의 값을 받는다", () => {
    const ctx = start(`${LINK}&at=pattern&show=resist&sec=1`);
    state().goTo("lens");
    ctx.emit(ready);
    expect(state().view).toEqual({
      screen: "3d",
      at: "lens",
      show: "resist",
      section: true,
    });
    expect(state().viewMode).toBe("full");
  });

  it("보기 상태는 계산을 청하지 않는다", () => {
    const ctx = start();
    ctx.emit(ready);
    ctx.answer();
    const before = ctx.current().posted.length;
    state().setScreen("2d");
    state().goTo("pattern", "resist");
    state().setShow("light");
    state().setSection(true);
    expect(ctx.current().posted).toHaveLength(before);
  });

  it("goTo에 표시를 주지 않으면 지금 표시가 남는다", () => {
    state().setShow("resist");
    state().goTo("reticle");
    expect(state().view).toMatchObject({ at: "reticle", show: "resist" });
  });

  it("같은 값을 넣으면 view 객체가 바뀌지 않는다", () => {
    const before = state().view;
    state().setScreen("3d");
    state().goTo("overview");
    state().setShow("light");
    state().setSection(false);
    expect(state().view).toBe(before);
  });

  it("resetSimStore 뒤에는 기본값이다", () => {
    state().setScreen("2d");
    state().setSection(true);
    resetSimStore();
    expect(state().view).toEqual(DEFAULT_VIEW);
  });
});
