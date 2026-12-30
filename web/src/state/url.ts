// 화면의 상태를 주소의 쿼리 문자열로 옮기고 다시 읽는다(APP-03). 순수 함수만 둔다.
// store/는 화면의 상태를, 이 폴더는 밖으로 나가는 표현을 맡는다.
//
// 형식(v=1)은 아래 순서의 키다. 지금 프리셋과 조명 형태에 있는 값은 기본값까지 모두 적고, 없는 값은
// 적지 않는다.
//
//   v      형식의 버전
//   p      프리셋의 이름
//   pitch, cd, gap                 치수(nm)
//   src    조명 형태의 이름
//   sin, sout, pole, na, z, dose   광학 값(안쪽·바깥쪽 시그마, 극 열림각, NA, 디포커스 nm, 도즈)
//   diff   레지스트의 확산 길이(nm)
//   cut    컷라인. h:<y nm>(가로선) 또는 v:<x nm>(세로선)
//   view   표시 영역. roi 또는 full
//   screen 화면. 3d 또는 2d. 2D일 때만 적는다
//   at     3D에서 보는 곳(viewState.ts의 STATIONS). overview가 아닐 때만 적는다
//   show   인쇄 패턴의 표시. light 또는 resist. resist일 때만 적는다
//   sec    단면. 0 또는 1. 켜졌을 때만 sec=1을 적는다
//
// 버전은 기존 키의 뜻이 바뀔 때만 올린다. 새 키를 더할 때는 올리지 않고, "없으면 지금까지의 동작"이
// 되게 정한다. screen은 예외다. 없으면 3D이고, screen 없는 옛 링크도 3D로 연다(D-29). screen은 고정
// 목록이고 계산에 들어가지 않으므로 링크의 나머지를 읽을 수 없어도(unreadable, newer) 읽는다.
//
// 주소는 믿을 수 없는 입력이다. 이름은 카탈로그와 대조해 카탈로그의 글자를 쓰고, 숫자는 읽기만 한다.
// 값의 옳고 그름은 코어의 validate가 판정한다(D-07). 광원점 수, 격자, 계산 등급은 싣지 않는다.

import type {
  ControlSpec,
  CutPosition,
  DimField,
  OpticsField,
  OpticsInfo,
  OpticsInput,
  ParamField,
  PresetId,
  PresetInfo,
  ResistField,
  Scenario,
} from "../compute/types";
import type { ViewMode } from "../render/view";
import {
  DEFAULT_VIEW,
  SCREENS,
  type Screen,
  SHOWS,
  STATIONS,
  type Station,
  type ViewState,
} from "./viewState";

export const URL_VERSION = 1;
/** 이보다 긴 글자는 읽지 않는다(T-02-20). */
export const URL_MAX_LENGTH = 2048;

/** 코어가 준 카탈로그. 아는 이름과 컨트롤의 유일한 출처다. */
export interface UrlCatalog {
  presets: PresetInfo[];
  optics: OpticsInfo;
  /** 레지스트의 컨트롤. 프리셋과 조명 형태에 상관없이 늘 있다. */
  resist: ControlSpec<ResistField>[];
}

/** 주소에 담는 화면의 상태 */
export interface UrlState {
  scenario: Scenario;
  /** null이면 프리셋의 처음 자리다. */
  cutline: CutPosition | null;
  viewMode: ViewMode;
  view: ViewState;
}

/**
 * none은 아는 키가 하나도 없는 주소, ignored는 일부를 빼고 읽은 주소다. 추적용 키는 빼도 ignored가
 * 아니다. unreadable과 newer의 상태는 view.screen 말고는 기본값이다.
 */
export type LinkStatus = "none" | "ok" | "ignored" | "unreadable" | "newer";

export interface LinkRead {
  state: UrlState;
  status: LinkStatus;
  /**
   * 아는 키와 함께 온 모르는 키와 값. 주소를 다시 쓸 때만 쓰고 화면에는 넘기지 않는다. 추적용 키는
   * 들어가지 않는다. none이면 비어 있다. 이 앱의 링크가 아니라서, 남기면 앱이 쓴 주소를 다시 열 때
   * 아무것도 빠지지 않았는데 ignored가 된다.
   */
  extra: [string, string][];
}

/** 컨트롤과 키의 대응. 읽기와 쓰기가 함께 쓰고, 적힌 순서가 주소의 순서다. */
const CONTROL_KEYS: Record<ParamField, string> = {
  pitch: "pitch",
  cd: "cd",
  gap: "gap",
  sigma_in: "sin",
  sigma_out: "sout",
  pole_angle: "pole",
  na: "na",
  defocus: "z",
  dose: "dose",
  diffusion: "diff",
};

const KNOWN_KEYS = new Set([
  "v",
  "p",
  "src",
  "cut",
  "view",
  "screen",
  "at",
  "show",
  "sec",
  ...Object.values(CONTROL_KEYS),
]);

/** 광고와 메일이 링크에 붙이는 추적용 키. 알리지도 않고 주소에 다시 적지도 않는다. */
const TRACKING_KEYS = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "ttclid",
  "twclid",
  "li_fat_id",
  "igshid",
  "mc_cid",
  "mc_eid",
]);
const isTracking = (key: string): boolean =>
  key.startsWith("utm_") || TRACKING_KEYS.has(key);

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/**
 * 입력 칸의 `parseNumber`와 같은 규칙에 지수 표기를 더한다. `String(1e-7)`이 `1e-7`이라 이것이 없으면
 * 왕복이 깨진다. 읽을 수 없으면 NaN이다.
 */
export function readNumber(text: string): number {
  const normalized = text.trim().replace("\u2212", "-");
  return NUMBER.test(normalized) ? Number(normalized) : Number.NaN;
}

const defaultState = (catalog: UrlCatalog): UrlState => ({
  scenario: { preset: catalog.presets[0]?.id ?? "dense_ls" },
  cutline: null,
  viewMode: "roi",
  view: { ...DEFAULT_VIEW },
});

/** 고정 목록의 값이면 그 값, 아니면 undefined. 주소의 글자가 상태에 그대로 들어가지 않는다. */
const listed = <T extends string>(
  list: readonly T[],
  text: string | null | undefined,
): T | undefined => list.find((value) => value === text);

/**
 * 카탈로그가 필요 없는 screen만 읽는다. 엔진이 준비되기 전에 어느 화면인지 알아야 2D 링크가 3D 코드를
 * 받지 않는다. 읽을 수 없으면 null이다.
 */
export function readScreen(search: string): Screen | null {
  if (search.length > URL_MAX_LENGTH) return null;
  return listed(SCREENS, new URLSearchParams(search).get("screen")) ?? null;
}

/**
 * 카탈로그 없이 읽는 `at`. 첫 프레임부터 링크가 가리키는 단계를 그리려고 엔진이 준비되기 전에 읽는다.
 * 읽을 수 없는 길이나 버전의 링크, 모르는 값이면 null이다.
 */
export function readStation(search: string): Station | null {
  if (search.length > URL_MAX_LENGTH) return null;
  const params = new URLSearchParams(search);
  const version = readNumber(params.get("v") ?? String(URL_VERSION));
  if (!Number.isInteger(version) || version < 1 || version > URL_VERSION) {
    return null;
  }
  return listed(STATIONS, params.get("at")) ?? null;
}

function readCut(text: string): CutPosition | null {
  const match = /^([hv]):(.*)$/.exec(text);
  if (!match) return null;
  const position_nm = readNumber(match[2]);
  if (!Number.isFinite(position_nm)) return null;
  return {
    orientation: match[1] === "h" ? "horizontal" : "vertical",
    position_nm,
  };
}

export function readUrl(search: string, catalog: UrlCatalog): LinkRead {
  const screen = readScreen(search) ?? DEFAULT_VIEW.screen;
  const rejected = (status: LinkStatus): LinkRead => {
    const state = defaultState(catalog);
    state.view.screen = screen;
    return { state, status, extra: [] };
  };
  if (search.length > URL_MAX_LENGTH) return rejected("unreadable");

  const known = new Map<string, string>();
  const extra: [string, string][] = [];
  for (const [key, value] of new URLSearchParams(search)) {
    if (isTracking(key)) continue;
    if (!KNOWN_KEYS.has(key)) extra.push([key, value]);
    else if (!known.has(key)) known.set(key, value);
  }
  if (known.size === 0) return rejected("none");

  // 버전을 먼저 본다. 새 형식의 링크에는 이 앱이 모르는 이름이 있을 수 있다.
  const version = readNumber(known.get("v") ?? String(URL_VERSION));
  if (!Number.isInteger(version) || version < 1) return rejected("unreadable");
  if (version > URL_VERSION) return rejected("newer");

  const state = defaultState(catalog);
  const name = known.get("p") ?? state.scenario.preset;
  const preset = catalog.presets.find((p) => p.id === name);
  const src = known.get("src");
  const shape = catalog.optics.shapes.find(
    (s) => s.id === (src ?? catalog.optics.default_shape),
  );
  if (!preset || (src !== undefined && !shape)) return rejected("unreadable");

  // 지금 프리셋과 형태에 있는 값만 읽는다. 화면에 없는 값은 계산과 검증에 들어가지 않는다.
  const scenario: Scenario = { preset: preset.id };
  for (const { field } of preset.controls) {
    const text = known.get(CONTROL_KEYS[field]);
    if (text !== undefined) scenario[`${field}_nm`] = readNumber(text);
  }
  const optics: OpticsInput = {};
  if (src !== undefined && shape) optics.shape = shape.id;
  for (const { field } of shape?.controls ?? []) {
    const text = known.get(CONTROL_KEYS[field]);
    if (text !== undefined) optics[field] = readNumber(text);
  }
  if (Object.keys(optics).length > 0) scenario.optics = optics;
  for (const { field } of catalog.resist) {
    const text = known.get(CONTROL_KEYS[field]);
    if (text !== undefined) scenario[`${field}_nm`] = readNumber(text);
  }
  state.scenario = scenario;

  // 버전을 올리지 않고 더한 새 키일 수 있어, 모르는 키는 뺐다고 알린다.
  let dropped = extra.length > 0;
  const cut = known.get("cut");
  if (cut !== undefined) {
    state.cutline = readCut(cut);
    if (!state.cutline) dropped = true;
  }
  const view = known.get("view");
  if (view === "roi" || view === "full") state.viewMode = view;
  else if (view !== undefined) dropped = true;

  /** 고정 목록의 키 하나. 없으면 기본값이고, 모르는 값이면 기본값을 쓰고 뺐다고 알린다. */
  const pick = <T extends string>(
    key: string,
    list: readonly T[],
    fallback: T,
  ): T => {
    const text = known.get(key);
    if (text === undefined) return fallback;
    const value = listed(list, text);
    if (value === undefined) dropped = true;
    return value ?? fallback;
  };
  state.view = {
    screen: pick("screen", SCREENS, DEFAULT_VIEW.screen),
    at: pick("at", STATIONS, DEFAULT_VIEW.at),
    show: pick("show", SHOWS, DEFAULT_VIEW.show),
    section: pick("sec", ["0", "1"], "0") === "1",
  };

  return { state, status: dropped ? "ignored" : "ok", extra };
}

/** NaN은 빈 값으로 적는다. 다시 읽으면 NaN이다. */
const numberText = (n: number): string => (Number.isNaN(n) ? "" : String(n));

/** `?`로 시작하는 쿼리 문자열 */
export function writeUrl(
  state: UrlState,
  catalog: UrlCatalog,
  extra: readonly [string, string][],
): string {
  const { scenario, cutline, viewMode, view } = state;
  const preset: PresetId = scenario.preset;
  const shape = scenario.optics?.shape ?? catalog.optics.default_shape;
  const pairs: [string, string][] = [
    ["v", String(URL_VERSION)],
    ["p", preset],
  ];
  const push = <F extends ParamField>(
    controls: ControlSpec<F>[],
    chosen: (field: F) => number | undefined,
  ) => {
    for (const [field, key] of Object.entries(CONTROL_KEYS)) {
      const spec = controls.find((c) => c.field === field);
      if (spec) {
        pairs.push([key, numberText(chosen(spec.field) ?? spec.default)]);
      }
    }
  };
  push<DimField>(
    catalog.presets.find((p) => p.id === preset)?.controls ?? [],
    (field) => scenario[`${field}_nm`],
  );
  pairs.push(["src", shape]);
  push<OpticsField>(
    catalog.optics.shapes.find((s) => s.id === shape)?.controls ?? [],
    (field) => scenario.optics?.[field],
  );
  push<ResistField>(catalog.resist, (field) => scenario[`${field}_nm`]);
  if (cutline && Number.isFinite(cutline.position_nm)) {
    const axis = cutline.orientation === "horizontal" ? "h" : "v";
    pairs.push(["cut", `${axis}:${cutline.position_nm}`]);
  }
  pairs.push(["view", viewMode]);
  // 보기 키는 기본값이 아닌 것만 적는다.
  if (view.screen !== DEFAULT_VIEW.screen) pairs.push(["screen", view.screen]);
  if (view.at !== DEFAULT_VIEW.at) pairs.push(["at", view.at]);
  if (view.show !== DEFAULT_VIEW.show) pairs.push(["show", view.show]);
  if (view.section) pairs.push(["sec", "1"]);

  // ":"는 쿼리에 그대로 쓸 수 있다. cut의 값이 읽히게 남긴다.
  const text = (list: [string, string][]) =>
    `?${new URLSearchParams(list).toString().replaceAll("%3A", ":")}`;
  const query = text([...pairs, ...extra]);
  // 모르는 항목 때문에 읽을 수 없는 길이가 되면 그것을 버린다.
  return query.length > URL_MAX_LENGTH ? text(pairs) : query;
}
