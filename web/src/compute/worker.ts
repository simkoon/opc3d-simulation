// 계산 전용 모듈 워커. WASM 인스턴스를 소유하고 계산 외의 일은 하지 않는다.
import { clampCut, cutRange } from "../render/cutline";
import { computeView } from "../render/view";
import init, {
  compute,
  cutline,
  engine_version,
  optics_catalog,
  preset_catalog,
  sample_aerial,
} from "../wasm-pkg/litho_wasm.js";
import type {
  ComputeRequest,
  ComputeResult,
  CutData,
  OpticsInfo,
  PresetInfo,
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
    });
    return true;
  })
  .catch((err: unknown) => {
    ctx.postMessage({ type: "init-failed", message: String(err) });
    return false;
  });

// WASM이 보관한 영상을 만든 compute의 번호
let imageSeq = 0;

/** 방금 계산한 영상에서 표시 영역을 가로지르는 컷라인 한 줄을 읽는다. */
function readCut(
  request: ComputeRequest,
  meta: Extract<ComputeResult, { ok: true }>["meta"],
): CutData | undefined {
  const wanted =
    request.cut ?? catalog.find((p) => p.id === request.scenario.preset)?.cut;
  if (!wanted) return undefined;
  const view = computeView(request.viewMode, meta);
  const cut = clampCut(wanted, view);
  const [fromNm, toNm] = cutRange(cut, view);
  const values = cutline(cut.orientation, cut.position_nm, fromNm, toNm);
  if (!values) return undefined;
  const { orientation, position_nm: positionNm } = cut;
  return { orientation, positionNm, fromNm, toNm, values };
}

ctx.onmessage = async (e) => {
  const msg = e.data;
  if (!(await initialized)) return;
  try {
    if (msg.type === "sample") {
      const { seq, xNm, yNm } = msg;
      const value = seq === imageSeq ? (sample_aerial(xNm, yNm) ?? null) : null;
      ctx.postMessage({ type: "sample", seq, sample: { xNm, yNm, value } });
      return;
    }
    const result = compute(msg.scenario, {
      quality: msg.quality,
    }) as ComputeResult;
    imageSeq = msg.seq;
    const transfer: Transferable[] = [];
    if (result.ok) {
      transfer.push(result.aerial.buffer as ArrayBuffer);
      if (result.mask) transfer.push(result.mask.buffer as ArrayBuffer);
      const cut = readCut(msg, result.meta);
      if (cut) {
        result.cut = cut;
        transfer.push(cut.values.buffer as ArrayBuffer);
      }
    }
    ctx.postMessage({ type: "result", seq: msg.seq, result }, transfer);
  } catch (err) {
    // WASM 트랩 뒤의 인스턴스는 다시 쓰지 않는다. 호출 측이 워커를 새로 만든다.
    ctx.postMessage({ type: "fatal", seq: msg.seq, message: String(err) });
  }
};
