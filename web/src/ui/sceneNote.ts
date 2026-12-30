// 캔버스 아래 둘째 줄에 둘 주석을 고르는 규칙과 기본 조건의 판정(D-42 L11). 순수 모듈이다.
//
// 기본 조건(기준 패턴, 기본 조명 형태, 디포커스와 확산 길이를 뺀 모든 컨트롤이 기본값)에서는 임계값이
// 영상의 평균이라 디포커스와 확산 길이가 컨투어의 자리를 옮기지 않는다(D-34). 기본값의 수는 여기에 적지
// 않고 코어가 준 컨트롤의 명세에서 읽는다(D-07).

import type { ControlSpec, Scenario, SourceShape } from "../compute/types";
import { levelOf, type Show, type Station } from "../state/viewState";
import { scenarioDim, scenarioOptic } from "../store/simStore";

/** D-34가 임계값을 맞춘 패턴 */
const REFERENCE_PRESET = "dense_ls";

/**
 * 지금 조건에서 안내의 말이 참인가. 명세나 기본 형태를 아직 모르면(카탈로그 전) 거짓이다. 바꿨다가
 * 되돌린 값은 그 컨트롤 한 칸의 절반 안이면 기본값이다. 지금 화면에 없는 컨트롤에 남은 값은 보지 않는다.
 */
export function isIsoFocal(
  scenario: Scenario,
  specs: readonly ControlSpec[],
  shape: SourceShape | undefined,
  defaultShape: SourceShape | undefined,
): boolean {
  // 치수(프리셋의 카탈로그)와 광학(조명 카탈로그)의 명세가 모두 있어야 견줄 수 있다.
  const known = (field: string) => specs.some((s) => s.field === field);
  if (!known("pitch") || !known("na")) return false;
  if (scenario.preset !== REFERENCE_PRESET) return false;
  if (defaultShape === undefined || shape !== defaultShape) return false;
  return specs.every(({ field, default: standard, step }) => {
    if (field === "defocus" || field === "diffusion") return true;
    const value =
      field === "pitch" || field === "cd" || field === "gap"
        ? scenarioDim(scenario, field)
        : scenarioOptic(scenario, field);
    return value === undefined || Math.abs(value - standard) <= step / 2;
  });
}

export type SecondNote =
  "pupil" | "resist" | "part" | "isofocal" | "orientation";

/**
 * 둘째 줄의 주석은 많아야 하나다. 차례가 곧 우선순위다. 레지스트의 두 문장은 수직 측벽의 한계를 말해
 * (T-02.1-50) 레지스트가 그려진 동안에는 부품의 설명보다 앞선다.
 */
export function secondNote({
  at,
  show,
  hasPartNote,
  isoFocal,
}: {
  at: Station;
  show: Show;
  /** 고른 부품에 바꿀 값이 없어 그 설명이 있다. */
  hasPartNote: boolean;
  isoFocal: boolean;
}): SecondNote | null {
  const level = levelOf(at);
  // 결과의 빛의 세기나 레지스트를 웨이퍼 무늬로 보이는 곳
  const printed = level === "machine" || level === "pattern";
  if (at === "lens") return "pupil";
  if (show === "resist" && printed) return "resist";
  if (hasPartNote) return "part";
  if (show === "light" && printed && isoFocal) return "isofocal";
  if (level === "machine" || level === "mask") return "orientation";
  return null;
}
