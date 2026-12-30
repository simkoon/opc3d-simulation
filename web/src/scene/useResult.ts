// 장면이 그릴 결과 핸들 하나(SCN-02, T-02.1-40). 결과에 묶인 것은 모두 이 하나에서 읽어 일부만 먼저
// 바뀌지 않는다. 큰 배열은 React 상태가 아니고, 버전이 오를 때만 다시 읽는다.

import { useMemo } from "react";
import type { CutData, Meta, PupilData, ResistResult } from "../compute/types";
import { computeView } from "../render/view";
import {
  getAerial,
  getCut,
  getMask,
  getPupil,
  getResist,
  useSimStore,
} from "../store/simStore";
import { matchesWindow } from "./pattern";

export interface SceneResult {
  /** 영상의 번호(`resultVersion`) */
  version: number;
  meta: Meta;
  aerial: Float32Array;
  mask: Float32Array | null;
  /** 관심 영역 창으로 읽은 컨투어. 없거나(계산되지 않음) 다른 창의 것이면 null이다. */
  resist: ResistResult | null;
  pupil: PupilData | null;
  cut: CutData | null;
}

/** 첫 결과 전에는 null이다. */
export function useSceneResult(): SceneResult | null {
  const resultVersion = useSimStore((s) => s.resultVersion);
  const resistVersion = useSimStore((s) => s.resistVersion);
  const cutVersion = useSimStore((s) => s.cutVersion);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 배열은 모듈 변수다. 버전이 갱신을 알린다.
  return useMemo(() => {
    const { meta } = useSimStore.getState();
    const aerial = getAerial();
    if (!meta || !aerial) return null;
    const resist = getResist();
    return {
      version: resultVersion,
      meta,
      aerial,
      mask: getMask(),
      resist:
        resist && matchesWindow(resist.windowNm, computeView("roi", meta))
          ? resist
          : null,
      pupil: getPupil(),
      cut: getCut(),
    };
  }, [resultVersion, resistVersion, cutVersion]);
}
