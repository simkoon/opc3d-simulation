// 장비 단계와 웨이퍼 단계의 치수. 계산 상수가 아니다. 개념 모델의 예시 비례다. 코어로 가지 않고 어떤
// 결과에도 들어가지 않는다. 공개된 일반 값(근거는 02.1-RESEARCH D의 표)과 그림에만 쓰는 값을 여기 한
// 곳에 둔다. 특정 제조사의 형상이나 치수를 옮기지 않는다(D-28). three를 가져오지 않는다.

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

/** 장비 바닥 평판의 크기 [가로, 두께, 깊이]. 윗면이 y = 0이다. 그림에만 쓰는 값이다. 단위 m. */
export const FLOOR_SIZE_M: [number, number, number] = [2, 0.04, 0.9];
/** 바닥 평판의 가운데 x. 왼쪽의 레이저까지 받친다. */
export const FLOOR_X_M = -0.35;

/** 부품의 id. 화면 라벨의 testid와 같다(02.1-UI-SPEC). 정거장 `source`는 `illuminator`를 본다. */
export type PartId =
  "laser" | "illuminator" | "reticle" | "lens" | "hood" | "stage";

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
 * 아니다. 높이는 1280 x 720의 기본 시점에서 웨이퍼가 80 px 이상으로 보이도록 낮게 잡았다
 * (composition.test.ts).
 */
export const PARTS: Readonly<Record<PartId, Part>> = {
  /** ArF 엑시머 레이저(광원 종류는 IMG-02). 상자. 왼쪽 뒤. */
  laser: { id: "laser", center: [-0.7, 1.3, -0.18], size: [0.5, 0.26, 0.32] },
  /** 조명계. 앞이 열린 상자. */
  illuminator: {
    id: "illuminator",
    center: [0, 1.295, 0],
    size: [0.42, 0.27, 0.34],
  },
  /** 레티클 스테이지와 152 mm 판. */
  reticle: { id: "reticle", center: [0, 0.99, 0], size: [0.46, 0.07, 0.32] },
  /** 투영 렌즈. 앞을 연 경통. */
  lens: {
    id: "lens",
    center: [0, 0.62, 0],
    size: [0.48, 0.67, 0.48],
    radius: 0.24,
    length: 0.67,
  },
  /** 액침 후드. 앞을 잘라 낸 고리와 물. */
  hood: {
    id: "hood",
    center: [0, 0.23, 0],
    size: [0.26, 0.1, 0.26],
    radius: 0.13,
    length: 0.06,
  },
  /** 웨이퍼 스테이지. 레일과 블록 위에 척과 300 mm 원판이 놓인다. */
  stage: { id: "stage", center: [0, 0.09, 0], size: [0.5, 0.18, 0.46] },
};
