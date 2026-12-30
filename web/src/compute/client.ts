import type { ViewMode } from "../render/view";
import type {
  AerialSample,
  ComputeRequest,
  ComputeResult,
  CutData,
  CutPosition,
  OpticsInfo,
  PresetInfo,
  Quality,
  ResistInfo,
  ResistResult,
  Scenario,
  WorkerRequest,
  WorkerResponse,
} from "./types";

/** 계산 요청 하나에 담는 것. 빠진 것은 최종, 프리셋의 처음 컷라인, 관심 영역이다. */
export interface ComputeInput {
  scenario: Scenario;
  quality?: Quality;
  cut?: CutPosition | null;
  viewMode?: ViewMode;
}

// 워커 한 개를 감싸는 클라이언트. 워커에는 늘 요청 하나만 나가 있다.
// - 기다리는 자리는 종류(계산, 한 점 읽기)마다 하나이고 새 요청이 덮어쓴다. 사용자가 아무리 빨리
//   조작해도 워커에 쌓이지 않는다(T-01-34). 보내는 곳은 pump() 하나이고 순서는 SEND_ORDER다.
// - 요청이 하나씩 나가므로 응답의 순서는 뒤집히지 않는다. 성공한 결과는 더 새 요청이 기다려도
//   내고(latest=false) 끄는 동안 화면이 따라오게 한다. 다만 마지막 요청과 프리셋이 다르면 버린다.
//   위반은 마지막 요청의 것일 때만 낸다(D-07).
// - 컷라인과 한 점 읽기의 답은 읽은 영상이 마지막으로 받은 영상일 때 낸다. 계산을 기다리는 동안에는
//   대기 자리에 남고, 보낼 때의 영상 번호를 쓴다.
// - 컷라인은 어느 순서로 와도 마지막 위치가 읽힌다. 규칙은 넷이다.
//   1. cutline()은 마지막 계산 요청의 cut과 viewMode를 늘 새 값으로 바꾼다. 이미 보낸 메시지를
//      건드리지 않도록 객체를 새로 만들고, 대기 자리의 계산도 같은 것으로 바꾼다.
//   2. 기다리는 계산이 있으면 그것으로 끝난다. 그 계산이 최신 위치를 싣고 나간다.
//   3. 없으면 컷라인 대기 자리에 넣는다. 도는 계산은 옛 위치를 싣고 갔으므로 결과가 온 뒤 그 영상의
//      번호로 보낸다. 결과가 위반이면 읽을 영상이 없어 대기 자리를 비우고, 다음 계산이 싣는다.
//   4. 새 계산을 요청하거나 마지막 계산을 다시 대기 자리에 넣을 때는 컷라인 대기 자리를 비운다.
//      그 계산이 최신 위치를 싣고 가기 때문이다.
// - 워커가 트랩(fatal)이나 error 이벤트로 죽으면 돌던 요청의 종류로 센다(돌던 것이 없으면 계산).
//   같은 종류의 성공만 그 횟수를 지우고, 두 번째는 engine-crashed로 끝낸다(T-01-10, T-01-33).
//   첫 번째는 워커를 새로 만들고, 돌던 것이 있었으면 마지막 계산부터 다시 보낸다.
// - 다시 만든 워커가 ready를 한 번도 보내지 않고 error를 내면 계산 크래시가 아니라 로드 실패다.
//   engine-failed로 끝내고 retry()가 올 때까지 워커를 만들지 않는다.
// - ready 전의 로드 오류와 계산 크래시는 계산 횟수를 함께 쓴다. ready에서 되돌리면 매번 죽는
//   요청에서 워커를 끝없이 다시 만든다.

export interface WorkerLike {
  postMessage(msg: WorkerRequest): void;
  terminate(): void;
  onmessage: ((e: { data: WorkerResponse }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
}

export type ClientEvent =
  | {
      type: "ready";
      version: string;
      catalog: PresetInfo[];
      optics: OpticsInfo;
      resist: ResistInfo;
    }
  // latest가 false면 더 새 요청의 결과가 아직 남았다. scenario는 이 결과를 청한 값이다.
  | {
      type: "result";
      result: ComputeResult;
      latest: boolean;
      scenario: Scenario;
    }
  // cut이 null이면 읽을 영상이 없었다. resist는 표시 영역의 창이 바뀌었을 때만 있다.
  | { type: "cutline"; cut: CutData | null; resist?: ResistResult }
  | { type: "sample"; sample: AerialSample }
  | { type: "engine-failed"; message: string }
  | { type: "engine-crashed"; message: string };

export type WorkerFactory = () => WorkerLike;

export const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as WorkerLike;

type Phase = "running" | "failed" | "crashed";

type Kind = "compute" | "cutline" | "sample";
// 여럿이 기다리면 앞의 것부터 보낸다.
const SEND_ORDER: readonly Kind[] = ["compute", "cutline", "sample"];
// 같은 종류가 이만큼 이어서 죽으면 engine-crashed다.
const MAX_CRASHES = 2;

const noCrashes = (): Record<Kind, number> => ({
  compute: 0,
  cutline: 0,
  sample: 0,
});

export class ComputeClient {
  private readonly factory: WorkerFactory;
  private readonly listeners = new Set<(e: ClientEvent) => void>();
  private worker: WorkerLike | null = null;
  private ready = false;
  private phase: Phase = "running";
  private seq = 0;
  private last: ComputeRequest | null = null;
  // 워커에 나가 있는 요청. 늘 하나뿐이다.
  private inFlight: WorkerRequest | null = null;
  // 아직 보내지 않은 요청. 종류마다 하나다.
  private waiting: Partial<Record<Kind, WorkerRequest>> = {};
  private crashes = noCrashes();
  // 지금 워커가 갖고 있는 영상의 번호. 0은 영상이 없다는 뜻이다.
  private imageSeq = 0;

  constructor(factory: WorkerFactory = defaultWorkerFactory) {
    this.factory = factory;
    this.spawn();
  }

  subscribe(listener: (e: ClientEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 워커를 다시 만들거나 retry()할 때는 마지막 요청을 등급, 컷라인, 표시 영역까지 그대로 쓴다. */
  request({
    scenario,
    quality = "final",
    cut = null,
    viewMode = "roi",
  }: ComputeInput): void {
    this.seq += 1;
    this.last = {
      type: "compute",
      seq: this.seq,
      scenario,
      quality,
      cut,
      viewMode,
    };
    // 엔진을 못 불러온 상태(failed)에서는 retry()가 올 때까지 여기에 남는다.
    this.queueLast();

    if (this.phase === "crashed") {
      // 값을 바꿔 보라는 안내(engine.crashed.body)대로 새 요청이면 워커를 새로 만든다.
      this.phase = "running";
      this.crashes = noCrashes();
      this.spawn();
    }
    this.pump();
  }

  /**
   * 컷라인의 자리나 표시 영역이 바뀌었다. 영상은 다시 풀지 않고 그 줄만 읽는다. 답은 "cutline"
   * 이벤트로 온다. 규칙은 파일 머리의 넷이다.
   */
  cutline(cut: CutPosition, viewMode: ViewMode): void {
    if (!this.last) return;
    this.last = { ...this.last, cut, viewMode };
    if (this.waiting.compute) {
      this.waiting.compute = this.last;
      return;
    }
    // 멈춘 엔진은 이것으로 되살리지 않는다. retry()와 새 계산이 위의 값을 싣는다.
    if (this.phase !== "running") return;
    // seq는 보낼 때 정한다.
    this.waiting.cutline = { type: "cutline", seq: 0, cut, viewMode };
    this.pump();
  }

  /**
   * 마지막으로 받은 영상의 한 점을 읽는다. cut을 주면 커서를 그 컷라인 위로 옮긴 점도 읽는다. 답은 "sample" 이벤트로 온다. 다른 요청이 돌거나
   * 기다리면 가장 최근 위치 하나만 남겨 둔다.
   */
  sample(xNm: number, yNm: number, cut: CutPosition | null = null): void {
    if (this.phase !== "running" || !this.last) return;
    // seq는 보낼 때 정한다. 그 사이 새 영상이 왔을 수 있다.
    this.waiting.sample = {
      type: "sample",
      seq: 0,
      xNm,
      yNm,
      ...(cut && { cut }),
    };
    this.pump();
  }

  /** engine-failed나 engine-crashed 상태에서 워커를 새로 만들고 마지막 요청을 다시 보낸다. */
  retry(): void {
    this.disposeWorker();
    this.phase = "running";
    this.crashes = noCrashes();
    // 이미 응답을 받은 요청도 다시 보낸다. 스토어가 결과를 기다리기 때문이다.
    this.queueLast();
    this.spawn();
  }

  dispose(): void {
    this.disposeWorker();
    this.listeners.clear();
  }

  /** 마지막 계산을 대기 자리에 넣는다. 그 계산이 최신 컷라인을 싣고 간다. */
  private queueLast(): void {
    if (!this.last) return;
    this.waiting.compute = this.last;
    delete this.waiting.cutline;
  }

  private spawn(): void {
    const w = this.factory();
    this.worker = w;
    this.ready = false;
    // 종료했거나 교체된 워커의 늦은 메시지는 무시한다.
    w.onmessage = (e) => {
      if (this.worker === w) this.handle(e.data);
    };
    w.onerror = (e) => {
      if (this.worker !== w) return;
      const message = e.message ?? "worker error";
      // ready를 보낸 적 없는 워커가 한 번 다시 만든 뒤에도 죽으면 엔진을 못 불러온 것이다.
      const replaced = Object.values(this.crashes).some((n) => n > 0);
      if (!this.ready && replaced) this.fail(message);
      else this.crash(message);
    };
  }

  private disposeWorker(): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
    }
    this.worker = null;
    this.ready = false;
    this.inFlight = null;
    this.imageSeq = 0;
  }

  /** 워커에 요청을 보내는 유일한 곳. 준비됐고 나가 있는 것이 없을 때만 하나를 보낸다. */
  private pump(): void {
    if (!this.worker || !this.ready || this.inFlight) return;
    // 유휴 중에 죽어 다시 만든 워커에는 영상이 없다. 영상을 읽는 요청보다 마지막 계산이 먼저다.
    // 호출 측은 그 결과를 받고 다시 읽는다.
    const wanted = SEND_ORDER.some((kind) => this.waiting[kind]);
    if (wanted && this.imageSeq === 0) this.queueLast();
    for (const kind of SEND_ORDER) {
      const next = this.waiting[kind];
      if (!next) continue;
      delete this.waiting[kind];
      // 계산이 아닌 요청은 지금 워커의 영상을 읽는다.
      this.inFlight =
        next.type === "compute" ? next : { ...next, seq: this.imageSeq };
      this.worker.postMessage(this.inFlight);
      return;
    }
  }

  private handle(msg: WorkerResponse): void {
    switch (msg.type) {
      case "ready":
        this.ready = true;
        this.emit({
          type: "ready",
          version: msg.version,
          catalog: msg.catalog,
          optics: msg.optics,
          resist: msg.resist,
        });
        this.pump();
        return;
      case "result": {
        if (this.inFlight?.type !== "compute") return;
        const { scenario } = this.inFlight;
        this.inFlight = null;
        this.crashes.compute = 0;
        this.imageSeq = msg.seq;
        const latest = msg.seq === this.last?.seq;
        // 위반이면 읽을 영상이 없다. 다음 계산이 최신 컷라인을 싣는다.
        if (!msg.result.ok) delete this.waiting.cutline;
        const shown = msg.result.ok
          ? msg.result.meta.preset === this.last?.scenario.preset
          : latest;
        if (shown) {
          this.emit({ type: "result", result: msg.result, latest, scenario });
        }
        this.pump();
        return;
      }
      case "sample":
        if (this.inFlight?.type !== "sample") return;
        this.inFlight = null;
        this.crashes.sample = 0;
        if (msg.seq === this.imageSeq) {
          this.emit({ type: "sample", sample: msg.sample });
        }
        this.pump();
        return;
      case "cutline":
        if (this.inFlight?.type !== "cutline") return;
        this.inFlight = null;
        this.crashes.cutline = 0;
        if (msg.seq === this.imageSeq) {
          const { cut, resist } = msg;
          this.emit({ type: "cutline", cut, ...(resist && { resist }) });
        }
        this.pump();
        return;
      case "fatal":
        this.crash(msg.message);
        return;
      case "init-failed":
        this.fail(msg.message);
        return;
    }
  }

  private fail(message: string): void {
    this.disposeWorker();
    this.phase = "failed";
    this.emit({ type: "engine-failed", message });
  }

  private crash(message: string): void {
    const running = this.inFlight;
    const kind: Kind = running?.type ?? "compute";
    this.disposeWorker();
    this.crashes[kind] += 1;
    if (this.crashes[kind] >= MAX_CRASHES) {
      this.phase = "crashed";
      this.waiting = {};
      this.emit({ type: "engine-crashed", message });
      return;
    }
    // 새 워커에는 영상이 없으므로 컷라인이나 한 점 읽기가 돌던 중이었어도 계산이 먼저다.
    if (running) this.queueLast();
    this.spawn();
  }

  private emit(e: ClientEvent): void {
    for (const l of [...this.listeners]) l(e);
  }
}
