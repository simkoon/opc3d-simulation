// 계산 전용 모듈 워커. WASM 인스턴스를 소유하고 계산 외의 일은 하지 않는다.
import { clampCut, cursorOnCut, cutRange } from "../render/cutline";
import { computeView, type ViewMode } from "../render/view";
import init, {
  compute,
  cutline,
  engine_version,
  optics_catalog,
  preset_catalog,
  resist,
  resist_catalog,
  resist_cutline,
  sample_aerial,
  sample_resist,
} from "../wasm-pkg/litho_wasm.js";
import type {
  ComputeResult,
  CutData,
  CutPosition,
  Meta,
  OpticsInfo,
  PresetInfo,
  ResistInfo,
  ResistResult,
  ResistState,
  WorkerRequest,
  WorkerResponse,
} from "./types";

interface WorkerScope {
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

// preset_catalog()의 결과. 컷라인의 처음 자리를 여기서 읽는다.
let catalog: PresetInfo[] = [];

// 실패 처리를 성공 처리 뒤에 잇는다. init()의 실패뿐 아니라 ready를 만드는 중의 예외도
// init-failed가 된다. 워커 안의 처리되지 않은 거부는 메인 스레드에 닿지 않는다.
const initialized: Promise<boolean> = init()
  .then(() => {
    catalog = preset_catalog() as PresetInfo[];
    ctx.postMessage({
      type: "ready",
      version: engine_version(),
      catalog,
      optics: optics_catalog() as OpticsInfo,
      resist: resist_catalog() as ResistInfo,
    });
    return true;
  })
  .catch((err: unknown) => {
    ctx.postMessage({ type: "init-failed", message: String(err) });
    return false;
  });

/** WASM `resist`의 답. 이름만 다르고 [`ResistResult`]와 같다. */
interface RawResist {
  state: ResistState;
  window_nm: [number, number, number, number];
  step_nm: number;
  level: number;
  diffusion_nm: number;
  opens_at: number;
  remains_at: number;
  line_points: Float32Array;
  line_offsets: Uint32Array;
  polygon_points: Float32Array;
  ring_offsets: Uint32Array;
  polygon_rings: Uint32Array;
  target_points: Float32Array;
  target_offsets: Uint32Array;
}

// WASM이 보관한 영상을 만든 compute의 번호
let imageSeq = 0;
// 그 영상의 메타. 마지막 결과가 위반이면 읽을 영상이 없어 null이다.
let imageMeta: Meta | null = null;
// 그 영상에서 마지막으로 컨투어를 읽은 창. 창이 같으면 컨투어도 같다.
let resistKey = "";

/** 표시 영역의 창. 경계 조건은 코어가 창을 타일에 자를지를 정한다. */
const windowKey = (viewMode: ViewMode, meta: Meta) => {
  const { cx, cy, halfWidth } = computeView(viewMode, meta);
  return `${meta.boundary} ${cx} ${cy} ${halfWidth}`;
};

/** 보관한 영상에서 표시 영역의 컨투어를 읽는다. 임계하고 자르는 일은 코어가 한다. */
function readResist(viewMode: ViewMode, meta: Meta): ResistResult | undefined {
  const { cx, cy, halfWidth } = computeView(viewMode, meta);
  resistKey = windowKey(viewMode, meta);
  const raw = resist(
    cx - halfWidth,
    cx + halfWidth,
    cy - halfWidth,
    cy + halfWidth,
    meta.display_pixel_nm,
  ) as RawResist | null;
  if (!raw) return undefined;
  return {
    state: raw.state,
    windowNm: raw.window_nm,
    stepNm: raw.step_nm,
    level: raw.level,
    diffusionNm: raw.diffusion_nm,
    opensAt: raw.opens_at,
    remainsAt: raw.remains_at,
    linePoints: raw.line_points,
    lineOffsets: raw.line_offsets,
    polygonPoints: raw.polygon_points,
    ringOffsets: raw.ring_offsets,
    polygonRings: raw.polygon_rings,
    targetPoints: raw.target_points,
    targetOffsets: raw.target_offsets,
  };
}

const resistBuffers = (r: ResistResult) =>
  [
    r.linePoints,
    r.lineOffsets,
    r.polygonPoints,
    r.ringOffsets,
    r.polygonRings,
    r.targetPoints,
    r.targetOffsets,
  ].map((a) => a.buffer as ArrayBuffer);

/**
 * 보관한 영상에서 표시 영역을 가로지르는 컷라인 한 줄을 읽는다. 확산 뒤 표본과 구간은 같은 줄에서
 * 읽는다. 코어는 고립 패턴의 범위를 타일 안으로 자르지만 표시 영역은 늘 타일 안이라 두 표본의
 * 범위가 같다.
 */
function readCut(
  wanted: CutPosition,
  viewMode: ViewMode,
  meta: Meta,
): CutData | undefined {
  const view = computeView(viewMode, meta);
  const cut = clampCut(wanted, view);
  const [fromNm, toNm] = cutRange(cut, view);
  const values = cutline(cut.orientation, cut.position_nm, fromNm, toNm);
  if (!values) return undefined;
  const line = resist_cutline(
    cut.orientation,
    cut.position_nm,
    fromNm,
    toNm,
  ) as Pick<CutData, "blurred" | "intervals"> | null;
  if (!line) return undefined;
  const { orientation, position_nm: positionNm } = cut;
  const { blurred, intervals } = line;
  return {
    orientation,
    positionNm,
    fromNm,
    toNm,
    values,
    blurred,
    intervals,
  };
}

const cutBuffers = (c: CutData) =>
  [c.values, c.blurred, c.intervals].map((a) => a.buffer as ArrayBuffer);

ctx.onmessage = async (e) => {
  const msg = e.data;
  if (!(await initialized)) return;
  try {
    if (msg.type === "sample") {
      const { seq, xNm, yNm, cut } = msg;
      const held = (read: typeof sample_aerial, x: number, y: number) =>
        seq === imageSeq ? (read(x, y) ?? null) : null;
      const sample = { xNm, yNm, value: held(sample_aerial, xNm, yNm) };
      const on = cut && cursorOnCut({ xNm, yNm }, cut);
      ctx.postMessage({
        type: "sample",
        seq,
        sample: on
          ? {
              ...sample,
              cutValue: held(sample_aerial, on.xNm, on.yNm),
              cutBlurred: held(sample_resist, on.xNm, on.yNm),
            }
          : sample,
      });
      return;
    }
    if (msg.type === "cutline") {
      const { seq, cut, viewMode } = msg;
      const meta = seq === imageSeq ? imageMeta : null;
      const data = meta ? (readCut(cut, viewMode, meta) ?? null) : null;
      // 컷라인을 끄는 동안에는 컨투어를 다시 만들지 않는다(T-02.1-16).
      const contour =
        meta && windowKey(viewMode, meta) !== resistKey
          ? readResist(viewMode, meta)
          : undefined;
      ctx.postMessage(
        {
          type: "cutline",
          seq,
          cut: data,
          ...(contour && { resist: contour }),
        },
        [
          ...(data ? cutBuffers(data) : []),
          ...(contour ? resistBuffers(contour) : []),
        ],
      );
      return;
    }
    const result = compute(msg.scenario, {
      quality: msg.quality,
    }) as ComputeResult;
    imageSeq = msg.seq;
    imageMeta = result.ok ? result.meta : null;
    resistKey = "";
    const transfer: Transferable[] = [];
    if (result.ok) {
      transfer.push(result.aerial.buffer as ArrayBuffer);
      if (result.mask) transfer.push(result.mask.buffer as ArrayBuffer);
      if (result.pupil) {
        const { content } = result.pupil;
        const array =
          content.kind === "orders" ? content.orders : content.magnitude;
        transfer.push(array.buffer as ArrayBuffer);
      }
      const wanted =
        msg.cut ?? catalog.find((p) => p.id === msg.scenario.preset)?.cut;
      const cut = wanted && readCut(wanted, msg.viewMode, result.meta);
      if (cut) {
        result.cut = cut;
        transfer.push(...cutBuffers(cut));
      }
      const contour = readResist(msg.viewMode, result.meta);
      if (contour) {
        result.resist = contour;
        transfer.push(...resistBuffers(contour));
      }
    }
    ctx.postMessage({ type: "result", seq: msg.seq, result }, transfer);
  } catch (err) {
    // WASM 트랩 뒤의 인스턴스는 다시 쓰지 않는다. 호출 측이 워커를 새로 만든다.
    ctx.postMessage({ type: "fatal", seq: msg.seq, message: String(err) });
  }
};
