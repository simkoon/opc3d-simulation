// 주소창이 화면의 상태를 따라가게 한다(APP-03). 최종 결과만 쓰고, 뒤로 가기 기록을 쌓지 않는다
// (replaceState). 브라우저는 짧은 시간에 너무 자주 부르면 SecurityError를 던지므로 간격을 둔다
// (T-02-21).

import { getLinkExtra, useSimStore } from "../store/simStore";
import { writeUrl } from "./url";

export const URL_WRITE_INTERVAL_MS = 500;

type State = ReturnType<typeof useSimStore.getState>;

/** 지금 상태의 쿼리 문자열. 카탈로그가 오기 전에는 만들 수 없어 null이다. */
export function linkQuery(
  state: State,
  extra: readonly [string, string][],
): string | null {
  const { catalog, opticsInfo, resistInfo, scenario, cutline, viewMode, view } =
    state;
  if (!catalog || !opticsInfo || !resistInfo) return null;
  return writeUrl(
    { scenario, cutline, viewMode, view },
    {
      presets: catalog,
      optics: opticsInfo,
      resist: resistInfo.controls,
    },
    extra,
  );
}

/**
 * 주소창에 쓸 수 있는 상태면 그 쿼리, 아니면 null이다. 화면의 그림이 지금 값의 최종이어야 하고, 끄는
 * 중이 아니어야 한다. 읽을 수 없었던 링크는 사용자가 값을 바꾸기 전까지 그대로 둔다.
 */
function writableQuery(state: State): string | null {
  const settled =
    state.status === "ready" &&
    state.quality === "final" &&
    state.resultQuality === "final" &&
    !state.sliding &&
    state.cutGrip !== "drag" &&
    state.violations.length === 0 &&
    !state.linkHeld;
  return settled ? linkQuery(state, getLinkExtra()) : null;
}

/**
 * 간격에 한 번만 쓰는 쓰기. 간격 안에 온 것은 마지막 것만 남겨 간격이 끝날 때 쓴다. `replace`가 던지는
 * 예외는 삼키고, 다음 쓰기에서 다시 시도한다.
 */
export function createUrlWriter(
  replace: (query: string) => void,
  now: () => number = () => performance.now(),
) {
  let written: string | null = null;
  let pending: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastAt = Number.NEGATIVE_INFINITY;

  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    pending = null;
  };

  const flush = () => {
    const query = pending;
    stop();
    if (query === null) return;
    lastAt = now();
    try {
      replace(query);
      written = query;
    } catch {
      // written이 그대로라 다음 write가 다시 쓴다.
    }
  };

  const write = (query: string) => {
    if (query === written) {
      stop();
      return;
    }
    pending = query;
    if (timer !== null) return;
    const wait = lastAt + URL_WRITE_INTERVAL_MS - now();
    if (wait <= 0) flush();
    else timer = setTimeout(flush, wait);
  };

  return { write, flush, stop };
}

// 지금 도는 동기화의 flush. 페이지를 스스로 다시 불러오기 전에 쓴다.
let activeFlush: (() => void) | null = null;

/** 기다리는 주소 쓰기를 지금 한다. 동기화가 없으면 아무것도 하지 않는다. */
export function flushUrl(): void {
  activeFlush?.();
}

/**
 * 스토어를 따라 주소를 쓴다. `stop`은 구독과 기다리는 쓰기를 멈추고, `flush`는 기다리는 쓰기를 지금
 * 한다.
 */
export function startUrlSync(
  replace: (query: string) => void,
  now?: () => number,
): { flush: () => void; stop: () => void } {
  const writer = createUrlWriter(replace, now);
  // 다른 구독자가 상태를 더 바꿨을 수 있어 받은 인자가 아니라 지금 상태를 읽는다.
  const unsubscribe = useSimStore.subscribe((s, prev) => {
    const query = writableQuery(useSimStore.getState());
    if (query === null) return;
    writer.write(query);
    // 화면과 보는 곳은 누른 즉시 주소에 있어야 한다. 누를 때만 바뀌어 간격을 둘 까닭이 없다.
    if (s.view !== prev.view) writer.flush();
  });
  activeFlush = writer.flush;
  return {
    flush: writer.flush,
    stop: () => {
      if (activeFlush === writer.flush) activeFlush = null;
      unsubscribe();
      writer.stop();
    },
  };
}
