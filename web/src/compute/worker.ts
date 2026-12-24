// 계산 전용 모듈 워커. WASM 인스턴스를 소유하고 계산 외의 일은 하지 않는다.
import init, {
  compute,
  engine_version,
  preset_catalog,
} from "../wasm-pkg/litho_wasm.js";
import type {
  ComputeResult,
  PresetInfo,
  WorkerRequest,
  WorkerResponse,
} from "./types";

interface WorkerScope {
  postMessage(msg: WorkerResponse, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;

const initialized: Promise<boolean> = init().then(
  () => {
    ctx.postMessage({
      type: "ready",
      version: engine_version(),
      catalog: preset_catalog() as PresetInfo[],
    });
    return true;
  },
  (err: unknown) => {
    ctx.postMessage({ type: "init-failed", message: String(err) });
    return false;
  },
);

ctx.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type !== "compute") return;
  if (!(await initialized)) return;
  try {
    const result = compute(msg.scenario) as ComputeResult;
    const transfer: Transferable[] = [];
    if (result.ok) {
      transfer.push(result.aerial.buffer as ArrayBuffer);
      if (result.mask) transfer.push(result.mask.buffer as ArrayBuffer);
    }
    ctx.postMessage({ type: "result", seq: msg.seq, result }, transfer);
  } catch (err) {
    // WASM 트랩 뒤의 인스턴스는 다시 쓰지 않는다. 호출 측이 워커를 새로 만든다.
    ctx.postMessage({ type: "fatal", seq: msg.seq, message: String(err) });
  }
};
