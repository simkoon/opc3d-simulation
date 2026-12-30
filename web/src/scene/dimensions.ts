// 장비 단계와 웨이퍼 단계의 치수. 계산 상수가 아니다. 개념 모델의 예시 비례다. 코어로 가지 않고 어떤
// 결과에도 들어가지 않는다. 공개된 일반 값(근거는 02.1-RESEARCH D의 표)과 그림에만 쓰는 값을 여기 한
// 곳에 둔다. 특정 제조사의 형상이나 치수를 옮기지 않는다(D-28). three를 가져오지 않는다.

import type { PartId } from "../state/parts";

export type { PartId };

/** 웨이퍼의 지름. 양산에 쓰는 공개 표준 크기다(SEMI M1, Wikipedia "Wafer (electronics)"). 단위 mm. */
export const WAFER_DIAMETER_MM = 300;
/** 레티클의 한 변. 6인치 정사각 기판(152.4 mm)이다(Wikipedia "Stepper"). 단위 mm. */
export const RETICLE_SIDE_MM = 152;
/** 한 번에 노광하는 필드의 최대 크기 [가로, 세로]. 4배 축소 스캐너의 공개 규격이다. 단위 mm. */
export const FIELD_MM: readonly [number, number] = [26, 33];
/** 레티클 판 위에 확대해 그리는 마스크 무늬의 한 변. 그림에만 쓰는 값이다. 단위 mm. */
export const RETICLE_PATTERN_SIDE_MM = 130;
/** 웨이퍼 위에 확대해 그리는 결과 무늬의 한 변(원에 내접). 그림에만 쓰는 값이다. 단위 mm. */
export const WAFER_PATTERN_SIDE_MM = 210;

/** 웨이퍼 가장자리에 그리는 노치의 깊이. 그림에만 쓰는 값이다(실제는 약 1 mm라 보이지 않는다). 단위 mm. */
export const NOTCH_DRAW_MM = 5;
/** 가운데 필드에 그리는 무늬 자리 표시의 한 변. 그림에만 쓰는 값이고 실제보다 크다. 단위 mm. */
export const PATTERN_MARK_MM = 4;

/** 빛의 심선의 반지름. 그림에만 쓰는 값이다. 단위 m. */
export const CORE_RADIUS = 0.008;
/** 심선이 레티클 판의 위에서 끊기는 높이. 무늬를 가로지르지 않는다. 단위 m. */
export const CORE_GAP_RETICLE_M = 0.06;

/** 바닥의 접촉 그림자를 굽는 넓이 [가로, 두께, 깊이]. 장비의 발자국이다. 그림에만 쓰는 값이다. 단위 m. */
export const FLOOR_SIZE_M: [number, number, number] = [2, 0.04, 0.9];
/** 접촉 그림자의 가운데 x. 왼쪽의 레이저까지 든다. */
export const FLOOR_X_M = -0.35;
/** 바닥 원판의 반지름. 가장자리의 색은 바탕색이다. 그림에만 쓰는 값이다. 단위 m. */
export const FLOOR_RADIUS_M = 4;
/** 바닥이 바탕색으로 흐려지기 시작하는 반지름. 장비는 모두 이 안에 선다. 단위 m. */
export const FLOOR_FADE_START_M = 1.2;
/** 바닥 격자의 간격. 단위 m. */
export const FLOOR_GRID_M = 1;

export interface Part {
  id: PartId;
  /** 중심 [x, y, z]. x는 오른쪽, y는 위, z는 앞이다. 단위 m. */
  center: [number, number, number];
  /** 경계 상자 [가로, 높이, 깊이]. 단위 m. */
  size: [number, number, number];
  /** 원통 부품의 바깥 반지름. 단위 m. */
  radius?: number;
  /** 원통 부품의 광축 방향 길이. 단위 m. */
  length?: number;
}

/**
 * 장비의 부품 여섯. 키의 순서가 빛의 순서다. 광축은 x = 0, z = 0의 세로선이고 빛은 왼쪽의 레이저에서
 * 가운데로 온 뒤 아래로 간다. 비례는 02.1-UI-SPEC "Scanner Model"의 개념 치수이고 실제 장비의 것이
 * 아니다. 높이는 1280 x 720의 기본 시점에서 웨이퍼가 110 px 이상으로 보이도록 낮게 잡았다
 * (composition.test.ts).
 */
export const PARTS: Readonly<Record<PartId, Part>> = {
  /** ArF 엑시머 레이저(광원 종류는 IMG-02). 바닥에 선 캐비닛. 왼쪽. */
  laser: { id: "laser", center: [-0.6, 0.36, -0.1], size: [0.36, 0.72, 0.36] },
  /** 조명계. 앞이 열린 상자. */
  illuminator: {
    id: "illuminator",
    center: [0, 1.01, 0],
    size: [0.42, 0.2, 0.34],
  },
  /** 레티클 스테이지와 152 mm 판. */
  reticle: { id: "reticle", center: [0, 0.81, 0], size: [0.46, 0.07, 0.32] },
  /** 투영 렌즈. 앞을 연 경통. */
  lens: {
    id: "lens",
    center: [0, 0.53, 0],
    size: [0.48, 0.49, 0.48],
    radius: 0.24,
    length: 0.49,
  },
  /** 액침 후드. 앞을 잘라 낸 고리와 물. 고리는 웨이퍼에서 떠 있고 물의 윤곽이 웨이퍼까지 내려온다. */
  hood: {
    id: "hood",
    center: [0, 0.235, 0],
    size: [0.26, 0.11, 0.26],
    radius: 0.13,
    length: 0.06,
  },
  /** 웨이퍼 스테이지. 레일과 블록 위에 척과 300 mm 원판이 놓인다. */
  stage: { id: "stage", center: [0, 0.09, 0], size: [0.5, 0.18, 0.46] },
};
