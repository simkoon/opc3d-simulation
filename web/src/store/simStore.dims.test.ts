import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkerLike } from "../compute/client";
import type {
  ComputeRequest,
  ComputeResult,
  ControlSpec,
  CutData,
  Meta,
  OpticsField,
  OpticsInfo,
  PresetInfo,
  WorkerRequest,
  WorkerResponse,
} from "../compute/types";
import {
  COMPUTING_INDICATOR_DELAY_MS,
  FINAL_AFTER_KEY_MS,
  getAerial,
  getCut,
  getMask,
  resetSimStore,
  scenarioOptic,
  selectControlSpecs,
  selectDoneAnnounced,
  selectMaskPreset,
  selectShape,
  startEngine,
  stopEngine,
  useSimStore,
  whenAnswered,
} from "./simStore";

/** 기록된 메시지가 compute 요청인지 확인하고 돌려준다. */
function computeOf(m: WorkerRequest | undefined): ComputeRequest {
  if (m?.type !== "compute") throw new Error("compute 요청이 아니다");
  return m;
}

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

const catalog: PresetInfo[] = [
  {
    id: "dense_ls",
    tone: "bright_field",
    boundary: "periodic",
    anchor_nm: [0, 0],
    controls: [
      {
        field: "pitch",
        default: 100,
        min: 50,
        max: 900,
        step: 1,
        unit: "nm",
        digits: null,
      },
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
    cut: { orientation: "horizontal", position_nm: 0 },
  },
  {
    id: "l_shape",
    tone: "bright_field",
    boundary: "window",
    anchor_nm: [0, 0],
    controls: [],
    fixed: {},
    cut: { orientation: "horizontal", position_nm: 222 },
  },
];

const optic = (
  field: OpticsField,
  value: number,
  unit: "none" | "degree" = "none",
): ControlSpec<OpticsField> => ({
  field,
  default: value,
  min: 0,
  max: 100,
  step: 0.01,
  unit,
  digits: 2,
});

// 코어의 값과 다른 숫자를 써서, 화면이 자기 상수를 쓰면 드러나게 한다.
const na = optic("na", 1.2);
const sigmaOut = optic("sigma_out", 0.8);
const sigmaIn = optic("sigma_in", 0.6);
const poleAngle = optic("pole_angle", 40, "degree");
const ring = [sigmaOut, sigmaIn, na];
const poles = [sigmaOut, sigmaIn, poleAngle, na];

const resist = { controls: [], thickness_nm: 100 };
const optics: OpticsInfo = {
  default_shape: "annular",
  shapes: [
    { id: "conventional", group: "conventional", controls: [sigmaOut, na] },
    { id: "annular", group: "annular", controls: ring },
    { id: "dipole_x", group: "dipole", controls: poles },
    { id: "dipole_y", group: "dipole", controls: poles },
    { id: "cquad", group: "quadrupole", controls: poles },
    { id: "quasar", group: "quadrupole", controls: poles },
  ],
};

const ok = (center: number): ComputeResult => ({
  ok: true,
  aerial: new Float32Array([center]),
  stats: { min: 0, max: center, center },
  meta: {
    preset: "dense_ls",
    quality: "final",
    tile_nm: [1920, 1920],
    anchor_nm: [0, 0],
    boundary: "periodic",
    dims: { pitch_nm: 120, cd_nm: 60, gap_nm: null },
  } as unknown as Meta,
});

function boot() {
  const workers: FakeWorker[] = [];
  startEngine(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const w = workers[0];
  w.emit({ type: "ready", version: "t", catalog, optics, resist });
  const { seq } = computeOf(w.posted.at(-1));
  w.emit({ type: "result", seq, result: ok(0.1) });
  return w;
}

/**
 * 나가 있는 계산에 답한다. 클라이언트는 한 번에 하나만 보내므로, 다음 요청이 바로 나가는지 보려면
 * 먼저 답해야 한다.
 */
function answer(w: FakeWorker) {
  const { seq } = computeOf(w.posted.at(-1));
  w.emit({ type: "result", seq, result: ok(0.2) });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stopEngine();
  resetSimStore();
  vi.useRealTimers();
});

describe("simStore 치수 상태", () => {
  it("ready가 코어의 카탈로그를 스토어에 싣는다", () => {
    boot();
    expect(useSimStore.getState().catalog).toEqual(catalog);
  });

  it("setDim은 NaN과 범위 밖 값도 그대로 시나리오에 넣어 요청한다", () => {
    const w = boot();
    const { setDim } = useSimStore.getState();
    setDim("cd", Number.NaN);
    expect(computeOf(w.posted.at(-1)).scenario.cd_nm).toBeNaN();
    answer(w);
    setDim("cd", 5000);
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({
      preset: "dense_ls",
      cd_nm: 5000,
    });
    answer(w);
    setDim("pitch", -3);
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({
      preset: "dense_ls",
      cd_nm: 5000,
      pitch_nm: -3,
    });
  });

  it("resetDims는 치수를 시나리오에서 지워 코어의 기본값에 맡긴다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 70);
    answer(w);
    useSimStore.getState().resetDims();
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({ preset: "dense_ls" });
  });

  it("150ms 안에 응답이 오면 showComputing은 켜지지 않는다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 61);
    expect(useSimStore.getState().status).toBe("recomputing");
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS - 1);
    expect(useSimStore.getState().showComputing).toBe(false);
    w.emit({ type: "result", seq: 2, result: ok(0.2) });
    vi.advanceTimersByTime(1000);
    expect(useSimStore.getState().showComputing).toBe(false);
    expect(useSimStore.getState().status).toBe("ready");
  });

  it("150ms가 지나도 응답이 없을 때만 켜지고 응답이 오면 꺼진다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 61);
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS);
    expect(useSimStore.getState().showComputing).toBe(true);
    w.emit({ type: "result", seq: 2, result: ok(0.2) });
    expect(useSimStore.getState().showComputing).toBe(false);
  });

  it("위반 응답도 계산 중 표시를 끄고 위반은 다음 응답까지 남는다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 500);
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS);
    expect(useSimStore.getState().showComputing).toBe(true);
    const violation = {
      field: "cd" as const,
      error: {
        code: "cd_not_less_than_pitch" as const,
        params: { cd_nm: 500, pitch_nm: 100 },
      },
    };
    w.emit({
      type: "result",
      seq: 2,
      result: { ok: false, violations: [violation] },
    });
    expect(useSimStore.getState().showComputing).toBe(false);
    expect(useSimStore.getState().violations).toEqual([violation]);

    // 다시 요청해도 직전 응답의 위반은 새 응답이 올 때까지 지워지지 않는다.
    useSimStore.getState().setDim("cd", 40);
    expect(useSimStore.getState().violations).toEqual([violation]);
    w.emit({ type: "result", seq: 3, result: ok(0.3) });
    expect(useSimStore.getState().violations).toEqual([]);
  });

  it("setPreset은 치수를 지우고 새 프리셋의 기본값으로 바로 요청한다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 70);
    answer(w);
    useSimStore.getState().setDim("pitch", 90);
    answer(w);
    useSimStore.getState().setPreset("l_shape");
    expect(useSimStore.getState().scenario).toEqual({ preset: "l_shape" });
    expect(computeOf(w.posted.at(-1)).scenario).toEqual({ preset: "l_shape" });
    expect(useSimStore.getState().status).toBe("recomputing");
  });

  it("selectMaskPreset은 새 패턴의 결과가 올 때까지 그려진 패턴이다", () => {
    const shown = () => selectMaskPreset(useSimStore.getState())?.id;
    expect(shown()).toBeUndefined();
    const w = boot();
    const { setOptic, setPreset } = useSimStore.getState();
    setOptic("na", 9);
    w.emit({ type: "result", seq: 2, result: { ok: false, violations: [] } });
    setPreset("l_shape");
    expect(shown()).toBe("dense_ls");
    w.emit({ type: "result", seq: 3, result: { ok: false, violations: [] } });
    expect(shown()).toBe("dense_ls");
    setOptic("na", 1.2);
    const drawn = ok(0.2) as Extract<ComputeResult, { ok: true }>;
    w.emit({
      type: "result",
      seq: 4,
      result: { ...drawn, meta: { ...drawn.meta, preset: "l_shape" } },
    });
    expect(shown()).toBe("l_shape");
  });

  it("selectMaskPreset은 그려진 것이 없으면 고른 패턴이다", () => {
    useSimStore.setState({ catalog, scenario: { preset: "l_shape" } });
    expect(selectMaskPreset(useSimStore.getState())?.id).toBe("l_shape");
  });

  it("whenAnswered는 마지막 요청의 답이나 엔진 오류까지 기다린다", async () => {
    const w = boot();
    await whenAnswered();
    let answered = 0;
    const wait = () =>
      whenAnswered().then(() => {
        answered += 1;
      });
    const { setDim } = useSimStore.getState();
    const settle = () => vi.advanceTimersByTimeAsync(0);

    setDim("cd", 61);
    setDim("cd", 500);
    const first = wait();
    w.emit({ type: "result", seq: 2, result: ok(0.2) });
    await settle();
    // 앞 값의 답이다.
    expect(answered).toBe(0);
    w.emit({ type: "result", seq: 3, result: { ok: false, violations: [] } });
    await first;
    expect(answered).toBe(1);

    setDim("cd", 40);
    const second = wait();
    w.emit({ type: "init-failed", message: "no wasm" });
    await second;
    expect(answered).toBe(2);
  });

  it("결과의 mask 배열을 getMask로 읽고, mask가 없는 결과는 null이다", () => {
    const w = boot();
    expect(getMask()).toBeNull();
    useSimStore.getState().setDim("cd", 61);
    const mask = new Float32Array([0, 1]);
    w.emit({
      type: "result",
      seq: 2,
      result: { ...(ok(0.2) as Extract<ComputeResult, { ok: true }>), mask },
    });
    expect(getMask()).toBe(mask);
  });
});

describe("simStore 광학 상태", () => {
  const scenarioOf = (w: FakeWorker) => computeOf(w.posted.at(-1)).scenario;

  it("ready가 광학 카탈로그를 스토어에 싣는다", () => {
    boot();
    expect(useSimStore.getState().opticsInfo).toEqual(optics);
  });

  it("selectControlSpecs는 지금 프리셋의 컨트롤 뒤에 지금 형태의 광학 컨트롤을 붙인다", () => {
    boot();
    const fields = () =>
      selectControlSpecs(useSimStore.getState()).map((c) => c.field);
    expect(fields()).toEqual(["pitch", "cd", "sigma_out", "sigma_in", "na"]);
    useSimStore.getState().setShape("conventional");
    expect(fields()).toEqual(["pitch", "cd", "sigma_out", "na"]);
    useSimStore.getState().setShape("quasar");
    expect(fields()).toEqual([
      "pitch",
      "cd",
      "sigma_out",
      "sigma_in",
      "pole_angle",
      "na",
    ]);
  });

  it("setOptic은 NaN과 범위 밖 값도 그대로 시나리오에 넣어 요청한다", () => {
    const w = boot();
    const { setOptic } = useSimStore.getState();
    expect(scenarioOptic(useSimStore.getState().scenario, "na")).toBe(
      undefined,
    );
    setOptic("na", 0.8);
    expect(scenarioOf(w)).toEqual({ preset: "dense_ls", optics: { na: 0.8 } });
    expect(scenarioOptic(useSimStore.getState().scenario, "na")).toBe(0.8);
    expect(useSimStore.getState().status).toBe("recomputing");
    answer(w);
    setOptic("na", Number.NaN);
    expect(scenarioOf(w).optics?.na).toBeNaN();
    answer(w);
    setOptic("na", 9);
    expect(scenarioOf(w).optics?.na).toBe(9);
  });

  it("setPreset과 resetDims는 광학을 남긴다", () => {
    const w = boot();
    useSimStore.getState().setOptic("na", 0.9);
    answer(w);
    useSimStore.getState().setDim("cd", 70);
    answer(w);
    useSimStore.getState().resetDims();
    expect(scenarioOf(w)).toEqual({ preset: "dense_ls", optics: { na: 0.9 } });
    answer(w);
    useSimStore.getState().setPreset("l_shape");
    expect(scenarioOf(w)).toEqual({ preset: "l_shape", optics: { na: 0.9 } });
  });

  it("resetOptics는 치수를 남기고 광학만 지운다", () => {
    const w = boot();
    useSimStore.getState().setDim("cd", 70);
    answer(w);
    useSimStore.getState().setOptic("na", 0.9);
    answer(w);
    useSimStore.getState().resetOptics();
    expect(scenarioOf(w)).toEqual({ preset: "dense_ls", cd_nm: 70 });
  });
});

describe("simStore 조명 형태", () => {
  const scenarioOf = (w: FakeWorker) => computeOf(w.posted.at(-1)).scenario;
  const state = () => useSimStore.getState();

  it("형태를 고르기 전에는 카탈로그의 기본 형태다", () => {
    boot();
    expect(selectShape(state())).toBe("annular");
    expect(state().scenario.optics).toBeUndefined();
  });

  it("setShape는 shape만 바꾸고 시그마와 열림각은 남긴다", () => {
    const w = boot();
    state().setOptic("sigma_in", 0.5);
    answer(w);
    state().setOptic("pole_angle", 60);
    answer(w);
    state().setShape("dipole_x");
    expect(scenarioOf(w)).toEqual({
      preset: "dense_ls",
      optics: { shape: "dipole_x", sigma_in: 0.5, pole_angle: 60 },
    });
    expect(state().status).toBe("recomputing");
    answer(w);
    state().setShape("conventional");
    expect(scenarioOf(w).optics).toEqual({
      shape: "conventional",
      sigma_in: 0.5,
      pole_angle: 60,
    });
  });

  it("묶음마다 마지막으로 고른 방향을 기억한다", () => {
    boot();
    state().setShape("dipole_y");
    state().setShape("annular");
    expect(state().shapeMemory.dipole).toBe("dipole_y");
    expect(selectShape(state())).toBe("annular");
  });

  it("setShape를 거치지 않고 들어온 형태도 떠날 때 기억한다", () => {
    boot();
    state().setScenario({ preset: "dense_ls", optics: { shape: "quasar" } });
    state().setShape("annular");
    expect(state().shapeMemory.quadrupole).toBe("quasar");
  });

  it("resetOptics는 형태와 방향 기억까지 되돌리고 치수는 남긴다", () => {
    const w = boot();
    state().setDim("cd", 70);
    answer(w);
    state().setShape("dipole_y");
    answer(w);
    state().setOptic("pole_angle", 60);
    answer(w);
    state().resetOptics();
    expect(scenarioOf(w)).toEqual({ preset: "dense_ls", cd_nm: 70 });
    expect(selectShape(state())).toBe("annular");
    expect(state().shapeMemory).toEqual({});
    expect(state().lastEditedField).toBeNull();
  });

  it("setPreset은 형태를 포함한 광학 전체를 남긴다", () => {
    const w = boot();
    state().setShape("cquad");
    answer(w);
    state().setOptic("sigma_out", 0.5);
    answer(w);
    state().setPreset("l_shape");
    expect(scenarioOf(w)).toEqual({
      preset: "l_shape",
      optics: { shape: "cquad", sigma_out: 0.5 },
    });
  });

  it("lastEditedField는 마지막으로 바꾼 치수나 광학 필드다", () => {
    boot();
    expect(state().lastEditedField).toBeNull();
    state().setOptic("sigma_out", 0.5);
    expect(state().lastEditedField).toBe("sigma_out");
    state().setDim("cd", 61);
    expect(state().lastEditedField).toBe("cd");
  });
});

describe("simStore 끄는 동안의 결과", () => {
  /** 요청 둘을 보낸다. 2번은 워커에 나가고 3번은 기다리므로 2번의 결과는 중간 결과다. */
  function dragging() {
    const w = boot();
    useSimStore.getState().setOptic("na", 1.1);
    useSimStore.getState().setOptic("na", 1.0);
    return w;
  }

  it("중간 결과는 배열, 통계, resultVersion을 바꾸고 recomputing으로 남는다", () => {
    const w = dragging();
    const aerial = new Float32Array([0.5]);
    w.emit({
      type: "result",
      seq: 2,
      result: {
        ...(ok(0.5) as Extract<ComputeResult, { ok: true }>),
        aerial,
      },
    });
    const s = useSimStore.getState();
    expect(s.status).toBe("recomputing");
    expect(s.stats?.center).toBe(0.5);
    expect(s.resultVersion).toBe(2);
    expect(getAerial()).toBe(aerial);
  });

  it("마지막 요청의 결과가 오면 ready가 된다", () => {
    const w = dragging();
    w.emit({ type: "result", seq: 2, result: ok(0.5) });
    w.emit({ type: "result", seq: 3, result: ok(0.6) });
    const s = useSimStore.getState();
    expect(s.status).toBe("ready");
    expect(s.stats?.center).toBe(0.6);
  });

  it("중간 결과가 오면 계산 중 표시의 150ms를 다시 잰다", () => {
    const w = dragging();
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS - 50);
    w.emit({ type: "result", seq: 2, result: ok(0.5) });
    // 마지막 요청 뒤로는 150ms가 지났지만 결과가 그 사이에 도착했다.
    vi.advanceTimersByTime(COMPUTING_INDICATOR_DELAY_MS - 1);
    expect(useSimStore.getState().showComputing).toBe(false);
    vi.advanceTimersByTime(1);
    expect(useSimStore.getState().showComputing).toBe(true);
  });
});

describe("simStore 컷라인", () => {
  const state = () => useSimStore.getState();
  const requestOf = (w: FakeWorker) => computeOf(w.posted.at(-1));
  const first = { orientation: "horizontal", position_nm: 0 };
  const moved = { orientation: "vertical" as const, position_nm: 42 };
  const cutData: CutData = {
    orientation: "horizontal",
    positionNm: 0,
    fromNm: -600,
    toNm: 600,
    values: new Float32Array([0.5]),
    blurred: new Float32Array([0.5]),
    intervals: new Float32Array(0),
  };

  it("카탈로그가 오기 전에는 없고 ready가 지금 프리셋의 처음 자리로 채운다", () => {
    const workers: FakeWorker[] = [];
    startEngine(() => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    });
    expect(state().cutline).toBeNull();
    workers[0].emit({ type: "ready", version: "t", catalog, optics, resist });
    expect(state().cutline).toEqual(first);
    // 첫 ready에 계산이 하나 나간다. 컷라인 자리는 비워 보내고 워커가 처음 자리를 쓴다.
    expect(workers[0].posted).toHaveLength(1);
    expect(requestOf(workers[0])).toMatchObject({ cut: null, viewMode: "roi" });
  });

  it("프리셋을 바꾸면 그 프리셋의 처음 자리를 청한다", () => {
    const w = boot();
    useSimStore.setState({ cutline: moved });
    // 자리가 바뀌면 cutline 요청이 나간다. 답해야 다음 계산이 나간다.
    w.emit({ type: "cutline", seq: 1, cut: null });
    state().setPreset("l_shape");
    const want = { orientation: "horizontal", position_nm: 222 };
    expect(state().cutline).toEqual(want);
    expect(requestOf(w).cut).toEqual(want);
  });

  it("링크처럼 시나리오가 통째로 와도 프리셋이 바뀌면 처음 자리다", () => {
    boot();
    useSimStore.setState({ cutline: moved });
    state().setScenario({ preset: "dense_ls", cd_nm: 61 });
    expect(state().cutline).toEqual(moved);
    state().setScenario({ preset: "l_shape" });
    expect(state().cutline?.position_nm).toBe(222);
  });

  it("치수, 광학, 조명 형태, 되돌리기는 컷라인을 옮기지 않는다", () => {
    const w = boot();
    useSimStore.setState({ cutline: moved });
    w.emit({ type: "cutline", seq: 1, cut: null });
    const actions = [
      () => state().setDim("cd", 61),
      () => state().setOptic("na", 0.9),
      () => state().setShape("quasar"),
      () => state().resetDims(),
      () => state().resetOptics(),
    ];
    for (const act of actions) {
      act();
      expect(state().cutline).toEqual(moved);
      expect(requestOf(w).cut).toEqual(moved);
      answer(w);
    }
  });

  it("표시 영역을 바꾸면 계산하지 않고 컷라인만 그 영역으로 다시 읽는다", () => {
    const w = boot();
    const sent = w.posted.length;
    state().setViewMode("full");
    expect(w.posted).toHaveLength(sent + 1);
    expect(w.posted.at(-1)).toEqual({
      type: "cutline",
      seq: 1,
      viewMode: "full",
      cut: first,
    });
    expect(state().status).toBe("ready");
    w.emit({ type: "cutline", seq: 1, cut: null });
    // 같은 영역을 다시 고르면 청하지 않는다.
    state().setViewMode("full");
    expect(w.posted).toHaveLength(sent + 1);
  });

  it("결과의 컷을 getCut이 주고 위반 뒤에도 마지막 유효 컷이 남는다", () => {
    const w = boot();
    state().setDim("cd", 61);
    w.emit({
      type: "result",
      seq: 2,
      result: {
        ...(ok(0.2) as Extract<ComputeResult, { ok: true }>),
        cut: cutData,
      },
    });
    expect(getCut()).toBe(cutData);
    state().setDim("cd", 500);
    w.emit({ type: "result", seq: 3, result: { ok: false, violations: [] } });
    expect(getCut()).toBe(cutData);
  });
});

// 도즈는 영상을 바꾸지 않는다(D-22). 상태 칩이 움직이지 않도록 등급을 건드리지 않는다.
describe("simStore 도즈", () => {
  const state = () => useSimStore.getState();
  const requestOf = (w: FakeWorker) => computeOf(w.posted.at(-1));

  it("도즈를 끌어도 최종으로 청하고 타이머를 걸지 않는다", () => {
    const w = boot();
    const sent = w.posted.length;
    state().beginSlide();
    state().setOptic("dose", 1.2, "live");
    expect(requestOf(w)).toMatchObject({
      quality: "final",
      scenario: { optics: { dose: 1.2 } },
    });
    expect(state().quality).toBe("final");
    answer(w);
    state().settle();
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS * 2);
    expect(w.posted).toHaveLength(sent + 1);
  });

  it("방향키로 도즈를 옮겨도 등급은 그대로다", () => {
    const w = boot();
    const sent = w.posted.length;
    state().setOptic("dose", 1.01, "live");
    answer(w);
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS * 2);
    expect(state().quality).toBe("final");
    expect(w.posted).toHaveLength(sent + 1);
  });

  it("도즈만 바꾸면 계산 완료 알림이 요청 중에도 답 뒤에도 그대로다", () => {
    const w = boot();
    expect(selectDoneAnnounced(state())).toBe(true);
    const dose = [
      () => state().setOptic("dose", 1.01, "live"),
      () => state().setOptic("dose", 1.02, "live"),
      () => state().resetOptics(),
    ];
    for (const act of dose) {
      act();
      expect(state().status).toBe("recomputing");
      expect(selectDoneAnnounced(state())).toBe(true);
      answer(w);
      expect(selectDoneAnnounced(state())).toBe(true);
    }
  });

  it("영상이 바뀌는 값은 답이 올 때까지 완료가 아니다", () => {
    const w = boot();
    state().setDim("cd", 61);
    expect(selectDoneAnnounced(state())).toBe(false);
    // 그 사이에 도즈를 바꿔도 새 영상의 완료를 앞당기지 않는다.
    state().setOptic("dose", 1.2);
    expect(selectDoneAnnounced(state())).toBe(false);
    answer(w);
    answer(w);
    expect(selectDoneAnnounced(state())).toBe(true);
    state().setOptic("na", 1.2);
    expect(selectDoneAnnounced(state())).toBe(false);
  });

  it("값이 처음으로 돌아와도 그 사이의 중간 결과가 그려져 있으면 완료가 아니다", () => {
    const w = boot();
    state().beginSlide();
    state().setDim("cd", 40, "live");
    answer(w);
    expect(selectDoneAnnounced(state())).toBe(true);
    state().setDim("cd", 61, "live");
    state().setDim("cd", 40, "live");
    // 61의 답이다. 밀집 L/S는 미리보기를 청해도 최종이 온다.
    answer(w);
    expect(state()).toMatchObject({
      status: "recomputing",
      resultQuality: "final",
    });
    expect(selectDoneAnnounced(state())).toBe(false);
    answer(w);
    expect(selectDoneAnnounced(state())).toBe(true);
  });

  it("다른 값의 최종을 기다리는 중에 도즈를 바꿔도 그 최종은 나간다", () => {
    const w = boot();
    state().setOptic("na", 1.1, "live");
    state().setOptic("dose", 1.2, "live");
    expect(state().quality).toBe("preview");
    answer(w);
    vi.advanceTimersByTime(FINAL_AFTER_KEY_MS);
    answer(w);
    expect(requestOf(w)).toMatchObject({
      quality: "final",
      scenario: { optics: { na: 1.1, dose: 1.2 } },
    });
  });
});
