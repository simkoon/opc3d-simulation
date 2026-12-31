// 화질 단계의 판정(D-33, D-41, 02.1-UI-SPEC "화질 단계"). 순수 함수이고 three를 가져오지 않는다.
// 결과 데이터(텍스처, 컨투어 점, 레지스트 형상)는 어느 단계에서도 같다. 달라지는 것은 장식과 픽셀 비율뿐이다.

export type Tier = "high" | "low";

/** 첫 이동의 평균 프레임 간격이 이 값(ms)을 넘으면 낮춘다. 30 fps의 간격이다. */
export const TIER_FRAME_MS = 33;
/**
 * 평균으로 정하는 데 필요한 간격의 수(첫 값을 버린 뒤). 800 ms의 이동은 한 프레임이 160 ms인 기기에서도
 * 다섯 프레임이라 넷이 남는다. 이보다 적으면 남은 것이 모두 아주 느릴 때만 정한다.
 */
export const TIER_MIN_FRAMES = 4;
/**
 * 간격 하나의 상한(ms). 이동 중의 한 번의 멈춤(가비지 수집, 탭 전환)이 빠른 기기의 평균을 넘기지
 * 않게 한다. 정말 느린 기기는 모든 간격이 상한이라 그대로 걸린다.
 */
const SAMPLE_CAP_MS = 100;
/**
 * 간격이 `TIER_MIN_FRAMES`개보다 적어도 `low`로 정하는 데 필요한 수. 하나는 빠른 기기의 한 번의 멈춤일
 * 수 있어 둘이다.
 */
const SLOW_MIN_FRAMES = 2;

/**
 * 이동 하나의 프레임 간격으로 단계를 정한다. 첫 값은 쉬다가 처음 돈 프레임이라 쉰 시간이 들어 있어
 * 버린다. 남은 간격이 `TIER_MIN_FRAMES`개보다 적으면, `SLOW_MIN_FRAMES`개 이상이고 모두
 * `SAMPLE_CAP_MS` 이상일 때 `low`다. 한 프레임이 수백 ms인 기기는 이동마다 두세 개만 남아, 다음 이동을
 * 기다리면 끝내 낮추지 못한다. 그 밖에 표본이 모자라면 null이다.
 */
export function decideTier(intervalsMs: readonly number[]): Tier | null {
  const samples = intervalsMs.slice(1);
  if (samples.length < TIER_MIN_FRAMES) {
    const allSlow = samples.every((ms) => ms >= SAMPLE_CAP_MS);
    return samples.length >= SLOW_MIN_FRAMES && allSlow ? "low" : null;
  }
  const sum = samples.reduce((s, ms) => s + Math.min(ms, SAMPLE_CAP_MS), 0);
  return sum / samples.length > TIER_FRAME_MS ? "low" : "high";
}

/** 픽셀 비율의 상한. 터치와 좁은 창은 화면이 촘촘해 1.5로 충분하다. */
export function maxDpr({
  tier,
  coarse,
  narrow,
}: {
  tier: Tier;
  /** `pointer: coarse` */
  coarse: boolean;
  /** 폭 900px 미만 */
  narrow: boolean;
}): number {
  if (tier === "low") return 1;
  return coarse || narrow ? 1.5 : 2;
}

export interface TierSettings {
  /** 원통의 분할 수 */
  cylinderSegments: number;
  /** 유리와 물의 면. 끄면 모서리선만 남는다. */
  glassFaces: boolean;
  /** 환경 반사. 끄면 반구광이 대신한다. */
  environment: boolean;
  contactShadows: boolean;
}

const SETTINGS: Record<Tier, TierSettings> = {
  high: {
    cylinderSegments: 64,
    glassFaces: true,
    environment: true,
    contactShadows: true,
  },
  low: {
    cylinderSegments: 32,
    glassFaces: false,
    environment: false,
    contactShadows: false,
  },
};

export const tierSettings = (tier: Tier): TierSettings => SETTINGS[tier];

/** GPU 없이 CPU로 그리는 렌더러의 이름에 들어 있는 말 */
const SOFTWARE = /swiftshader|llvmpipe|software/i;

export function isSoftwareRenderer(renderer: string | null): boolean {
  return renderer !== null && SOFTWARE.test(renderer);
}

/**
 * 소프트웨어 렌더러는 재 보지 않고 `low`로 시작한다(D-41). 이름을 읽을 수 없으면 `high`로 시작하고
 * 첫 이동의 측정(D-33)에 맡긴다.
 */
export function initialTier(renderer: string | null): Tier {
  return isSoftwareRenderer(renderer) ? "low" : "high";
}
