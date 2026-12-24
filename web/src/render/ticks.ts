// 축 눈금과 스케일 바 길이. 순수 함수만 두고 React와 DOM을 쓰지 않는다.
// 눈금과 길이는 1-2-5 단계(1, 2, 5 × 10^k)에서 고른다.

const STEP_MANTISSAS = [1, 2, 5] as const;
/** 눈금 개수의 목표. 이 값에 가장 가까운 개수를 만드는 1-2-5 간격을 고른다. */
const TARGET_TICK_COUNT = 5;
/** 스케일 바는 표시 너비의 1/이 값 이하다(20%). 곱이 아니라 나눗셈이라 1000 nm의 한계가 정확히 200이다. */
const SCALE_BAR_WIDTH_DIVISOR = 5;

/** 부동소수 오차(0.1 + 0.2 꼴)를 없앤다. */
function clean(v: number): number {
  const rounded = Number(v.toPrecision(12));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** 1-2-5 단계 값을 작은 것부터 `10^kMin`~`10^kMax` 범위에서 만든다. */
function stepValues(kMin: number, kMax: number): number[] {
  const steps: number[] = [];
  for (let k = kMin; k <= kMax; k++) {
    for (const m of STEP_MANTISSAS) steps.push(clean(m * 10 ** k));
  }
  return steps;
}

function ticksFor(min: number, max: number, step: number): number[] {
  // 나눗셈의 반올림 오차로 경계가 한 칸 어긋날 수 있어 양쪽에 한 칸씩 여유를 두고 거른다.
  // 거르는 비교는 정확하므로 눈금은 항상 [min, max] 안에 있다.
  const first = Math.ceil(min / step) - 1;
  const last = Math.floor(max / step) + 1;
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) {
    const v = clean(i * step);
    if (v >= min && v <= max) ticks.push(v);
  }
  return ticks;
}

/**
 * [min, max](양 끝 포함) 안의 눈금. 1-2-5 간격 가운데 눈금 수가 5에 가장 가까운 것을 고르고,
 * 거리가 같으면 더 촘촘한 간격을 고른다. 눈금은 간격의 정수배이고 오름차순이다.
 */
export function niceTicks(min: number, max: number): number[] {
  const width = max - min;
  if (!Number.isFinite(width) || width <= 0) return [];
  const k0 = Math.floor(Math.log10(width));
  let best: number[] = [];
  let bestDistance = Number.POSITIVE_INFINITY;
  // 작은 간격부터 보므로 거리가 같으면 먼저 본(더 촘촘한) 쪽이 남는다.
  for (const step of stepValues(k0 - 1, k0 + 1)) {
    const ticks = ticksFor(min, max, step);
    const distance = Math.abs(ticks.length - TARGET_TICK_COUNT);
    if (distance < bestDistance) {
      best = ticks;
      bestDistance = distance;
    }
  }
  return best;
}

/** 표시 너비(nm)의 20% 이하인 가장 큰 1-2-5 값(nm). */
export function scaleBarLength(viewWidthNm: number): number {
  const limit = viewWidthNm / SCALE_BAR_WIDTH_DIVISOR;
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  const k0 = Math.floor(Math.log10(limit));
  let best = 0;
  for (const step of stepValues(k0 - 1, k0 + 1)) {
    if (step <= limit && step > best) best = step;
  }
  return best;
}
