import type {
  AerialSample,
  ComputeRequest,
  ComputeResult,
  OpticsInfo,
  PresetInfo,
  Scenario,
  WorkerRequest,
  WorkerResponse,
} from "./types";

// 워커 한 개를 감싸는 최신 우선 클라이언트.
// - 요청마다 증가하는 seq를 붙이고, 가장 최근 요청의 응답만 구독자에게 넘긴다(Pitfall 8).
// - 워커가 트랩(fatal)이나 error 이벤트로 죽으면 새로 만들어 마지막 요청을 한 번만 다시 보낸다(T-01-10).
//   두 번째 실패는 engine-crashed로 끝낸다. 성공 응답이 오면 재시도 횟수를 되돌린다.
// - 다시 만든 워커가 ready를 한 번도 보내지 않고 error를 내면 계산 크래시가 아니라 로드 실패다.
//   engine-failed로 끝내고 retry()가 올 때까지 워커를 만들지 않는다.
// - ready 전의 로드 오류와 계산 크래시는 그 한 번의 재시도를 함께 쓴다. 첫 워커의 로드 오류 뒤 다음
//   워커가 ready가 되어도 성공 응답 전까지는 되돌리지 않아서, 그 사이의 첫 크래시는 재시도 없이
//   engine-crashed가 된다. ready에서 되돌리면 매번 죽는 요청에서 워커를 끝없이 다시 만든다.
// - 한 점 읽기(sample)는 한 번에 하나만 보내고, 기다리는 것은 가장 최근 위치 하나만 남긴다.
//   포인터가 빨리 움직여도 워커에 쌓이지 않는다.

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
    }
  | { type: "result"; result: ComputeResult }
  | { type: "sample"; sample: AerialSample }
  | { type: "engine-failed"; message: string }
  | { type: "engine-crashed"; message: string };

export type WorkerFactory = () => WorkerLike;

export const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  }) as unknown as WorkerLike;

type Phase = "running" | "failed" | "crashed";

export class ComputeClient {
  private readonly factory: WorkerFactory;
  private readonly listeners = new Set<(e: ClientEvent) => void>();
  private worker: WorkerLike | null = null;
  private ready = false;
  private phase: Phase = "running";
  private seq = 0;
  private last: ComputeRequest | null = null;
  // last가 아직 응답을 받지 못했는가(워커가 죽었을 때 다시 보낼지 정한다)
  private outstanding = false;
  // 아직 워커에 보내지 못한 요청이 last인가
  private pending = false;
  private crashRetried = false;
  // 지금 워커가 last의 영상을 갖고 있는가(워커를 다시 만들면 없다)
  private hasImage = false;
  private sampleInFlight = false;
  private sampleWaiting: { xNm: number; yNm: number } | null = null;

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

  request(scenario: Scenario): void {
    this.seq += 1;
    this.last = { type: "compute", seq: this.seq, scenario };
    this.outstanding = true;
    this.hasImage = false;
    this.sampleWaiting = null;

    if (this.phase === "crashed") {
      // 값을 바꿔 보라는 안내(engine.crashed.body)대로 새 요청이면 워커를 새로 만든다.
      this.phase = "running";
      this.crashRetried = false;
      this.spawn();
    }
    if (this.phase === "failed") {
      // 엔진을 못 불러온 상태에서는 retry()가 올 때까지 보관만 한다.
      this.pending = true;
      return;
    }
    if (this.worker && this.ready) {
      this.pending = false;
      this.worker.postMessage(this.last);
    } else {
      this.pending = true;
    }
  }

  /**
   * 마지막 결과 영상의 한 점을 읽는다. 답은 "sample" 이벤트로 온다. 계산을 기다리는 중이면
   * 버린다. 새 결과가 온 뒤에 호출 측이 다시 요청한다.
   */
  sample(xNm: number, yNm: number): void {
    if (this.phase !== "running" || !this.last || this.outstanding) return;
    this.sampleWaiting = { xNm, yNm };
    this.flushSample();
  }

  private flushSample(): void {
    if (!this.sampleWaiting || !this.last || this.outstanding) return;
    if (!this.worker || !this.ready || this.sampleInFlight) return;
    if (!this.hasImage) {
      // 유휴 중에 죽어 다시 만든 워커다. 영상을 다시 만들면 호출 측이 결과를 받고 다시 읽는다.
      this.sampleWaiting = null;
      this.outstanding = true;
      this.worker.postMessage(this.last);
      return;
    }
    const { xNm, yNm } = this.sampleWaiting;
    this.sampleWaiting = null;
    this.sampleInFlight = true;
    this.worker.postMessage({ type: "sample", seq: this.last.seq, xNm, yNm });
  }

  /** engine-failed나 engine-crashed 상태에서 워커를 새로 만들고 마지막 요청을 다시 보낸다. */
  retry(): void {
    this.disposeWorker();
    this.phase = "running";
    this.crashRetried = false;
    // 이미 응답을 받은 요청도 다시 보낸다. 스토어가 결과를 기다리기 때문이다.
    // outstanding까지 세워야 다시 보낸 계산이 죽어도 다음 워커에 한 번 더 보낸다.
    this.outstanding = this.last !== null;
    this.pending = this.outstanding;
    this.spawn();
  }

  dispose(): void {
    this.disposeWorker();
    this.listeners.clear();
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
      if (!this.ready && this.crashRetried) this.fail(message);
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
    this.hasImage = false;
    this.sampleInFlight = false;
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
        });
        if (this.pending && this.last && this.worker) {
          this.pending = false;
          this.worker.postMessage(this.last);
        }
        this.flushSample();
        return;
      case "result":
        // 워커가 살아 있다는 증거다. 이후 fatal에도 재시도를 한 번 허용한다.
        this.crashRetried = false;
        if (this.last && msg.seq === this.last.seq) {
          this.outstanding = false;
          this.hasImage = true;
          this.emit({ type: "result", result: msg.result });
        }
        return;
      case "sample":
        this.sampleInFlight = false;
        // 그 사이 새 계산을 요청했으면 옛 영상의 값이다.
        if (this.last && msg.seq === this.last.seq) {
          this.emit({ type: "sample", sample: msg.sample });
        }
        this.flushSample();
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
    this.disposeWorker();
    if (this.crashRetried) {
      this.phase = "crashed";
      this.emit({ type: "engine-crashed", message });
      return;
    }
    this.crashRetried = true;
    this.pending = this.outstanding;
    this.spawn();
  }

  private emit(e: ClientEvent): void {
    for (const l of [...this.listeners]) l(e);
  }
}
