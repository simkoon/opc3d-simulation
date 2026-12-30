// WASM / Worker 계약의 TypeScript 쪽 모양. Rust 쪽(crates/litho-core)이 이 모양대로 직렬화한다.
// 물리 상수와 검증 규칙은 여기에 두지 않는다.

import type { ViewMode } from "../render/view";

export type PresetId =
  "dense_ls" | "iso_line" | "line_end" | "contact_array" | "l_shape";
/** 패턴 치수. 프리셋마다 있는 것이 다르다. */
export type DimField = "pitch" | "cd" | "gap";
/** 광학 설정의 숫자 값. 모든 프리셋에 같고, 어느 것이 있는지는 조명 형태가 정한다. */
export type OpticsField =
  "sigma_out" | "sigma_in" | "pole_angle" | "na" | "defocus" | "dose";
/** 레지스트의 숫자 값. 영상을 바꾸지 않고 컨투어만 바꾼다(D-35). */
export type ResistField = "diffusion";
export type ParamField = DimField | OpticsField | ResistField;

/** 조명 형태. 코어의 SourceShape와 같은 이름이다. */
export type SourceShape =
  "conventional" | "annular" | "dipole_x" | "dipole_y" | "cquad" | "quasar";
/** 조명 고르기의 첫 줄. 형태가 둘인 묶음은 둘째 줄에서 방향을 고른다. */
export type ShapeGroup = "conventional" | "annular" | "dipole" | "quadrupole";

export type Unit = "nm" | "none" | "degree";

/** 코어가 준 컨트롤 하나. 범위, 기본값, 한 칸 크기, 단위, 자릿수의 유일한 출처다(D-07). */
export interface ControlSpec<F extends ParamField = ParamField> {
  field: F;
  default: number;
  min: number;
  max: number;
  step: number;
  unit: Unit;
  /** 보일 소수 자릿수. null이면 입력한 값 그대로다. */
  digits: number | null;
}

/** 사용자가 바꾼 광학 값만 담는다. 없는 값은 코어의 기본값이다. */
export interface OpticsInput {
  shape?: SourceShape;
  sigma_out?: number;
  sigma_in?: number;
  pole_angle?: number;
  na?: number;
  defocus?: number;
  dose?: number;
}

/** 컷라인의 방향. 가로선은 y가 고정이고 세로선은 x가 고정이다(D-23). */
export type CutOrientation = "horizontal" | "vertical";

/** 컷라인의 자리. `position_nm`은 고정된 좌표(타일 중심 기준 웨이퍼 nm)다. */
export interface CutPosition {
  orientation: CutOrientation;
  position_nm: number;
}

/** 컷라인 한 줄의 표본. `fromNm`부터 `toNm`까지 양 끝을 포함한 등간격이다. */
export interface CutData {
  orientation: CutOrientation;
  positionNm: number;
  fromNm: number;
  toNm: number;
  values: Float32Array;
  /** `values`와 같은 자리에서 확산 뒤의 영상을 읽은 표본 */
  blurred: Float32Array;
  /** 선 위에서 레지스트가 남는 구간. `from, to`(nm) 쌍을 이어 붙였고 구간의 수는 `length / 2`다. */
  intervals: Float32Array;
}

/** 창 안의 결과가 어떤 종류인지. 코어의 ResistState와 같은 이름이다. */
export type ResistState = "patterned" | "all_resist" | "all_removed";

/**
 * 워커가 붙이는 한 창의 레지스트(C-16, C-17). 좌표는 타일 중심 기준 웨이퍼 nm이고 점 배열은
 * `[x, y, x, y, …]`다. 오프셋 배열은 선(고리)마다 시작 점 번호이고 끝에 전체 점 수가 온다.
 */
export interface ResistResult {
  state: ResistState;
  /** 읽은 창 [x0, x1, y0, y1]. 고립 패턴은 타일 안으로 잘린다. */
  windowNm: [number, number, number, number];
  stepNm: number;
  /** 컨투어의 임계선(임계값 ÷ 도즈). */
  level: number;
  diffusionNm: number;
  /** 도즈가 이보다 크면 창 안에 열리는 곳이 생긴다. 무한대일 수 있다. */
  opensAt: number;
  /** 도즈가 이 이하면 창 안에 레지스트가 남는 곳이 생긴다. 무한대일 수 있다. */
  remainsAt: number;
  /** 인쇄 경계만 담은 선. 닫힌 선은 첫 점을 끝에 되풀이한다. */
  linePoints: Float32Array;
  lineOffsets: Uint32Array;
  /** 창으로 잘라 닫은 레지스트 영역의 고리. 첫 점을 되풀이하지 않는다. */
  polygonPoints: Float32Array;
  ringOffsets: Uint32Array;
  /** 폴리곤마다 첫 고리 번호(끝에 전체 고리 수). 첫 고리가 바깥, 나머지가 구멍이다. */
  polygonRings: Uint32Array;
  /** 타깃 레이아웃의 윤곽. 닫힌 선은 첫 점을 끝에 되풀이한다. */
  targetPoints: Float32Array;
  targetOffsets: Uint32Array;
}

/** 조명 형태 하나와 그 형태의 컨트롤. 목록에 없는 값은 계산과 검증에 들어가지 않는다. */
export interface ShapeInfo {
  id: SourceShape;
  group: ShapeGroup;
  controls: ControlSpec<OpticsField>[];
}

export interface OpticsInfo {
  shapes: ShapeInfo[];
  default_shape: SourceShape;
}

export interface Scenario {
  preset: PresetId;
  pitch_nm?: number;
  cd_nm?: number;
  gap_nm?: number;
  optics?: OpticsInput;
  /** 레지스트의 확산 길이(nm). 없으면 코어의 기본값이다. */
  diffusion_nm?: number;
}

/** 코어의 resist_catalog(). 레지스트 컨트롤의 범위와 기본값의 출처다(D-07). */
export interface ResistInfo {
  controls: ControlSpec<ResistField>[];
  /** 그림에만 쓰는 예시 두께(nm) */
  thickness_nm: number;
}

export type LithoError =
  | {
      code: "cd_not_less_than_pitch";
      params: { cd_nm: number; pitch_nm: number };
    }
  | {
      code: "out_of_range";
      params: { field: ParamField; value: number; min: number; max: number };
    }
  | { code: "not_finite"; params: { field: ParamField } }
  | {
      code: "sigma_in_not_less_than_sigma_out";
      params: { sigma_in: number; sigma_out: number; min_difference: number };
    }
  | {
      code: "pixel_too_coarse";
      params: {
        axis: "x" | "y";
        pixel_nm: number;
        max_pixel_nm: number;
        na: number;
        lambda_nm: number;
      };
    }
  | {
      code: "isolated_tile_too_small";
      params: { tile_nm: number; min_tile_nm: number };
    }
  | { code: "grid_too_large"; params: { n: number; max_n: number } }
  | { code: "overlapping_features"; params: { a: number; b: number } };

export interface Violation {
  field: ParamField | null;
  error: LithoError;
}

/** 방향별 해상 한계 피치(nm). y 방향으로 반복되지 않는 패턴이면 y가 null이다. */
export interface CutoffPitch {
  x: number;
  y: number | null;
}

/**
 * 계산의 등급. 요청에서는 바라는 것이고, 결과의 `meta.quality`는 실제로 계산한 것이다. 줄일
 * 광원점이 없는 패턴은 preview를 요청해도 final이 온다.
 */
export type Quality = "preview" | "final";

export interface Meta {
  preset: PresetId;
  dims: {
    pitch_nm: number | null;
    cd_nm: number | null;
    gap_nm: number | null;
  };
  tile_nm: [number, number];
  grid: [number, number];
  display_grid: [number, number];
  pixel_nm: number;
  display_pixel_nm: number;
  source_points: number;
  quality: Quality;
  boundary: "periodic" | "window";
  tone: "bright_field" | "dark_field";
  anchor_nm: [number, number];
  cutoff_pitch_nm: CutoffPitch | null;
  optics: {
    lambda_nm: number;
    na: number;
    shape: SourceShape;
    sigma_out: number;
    /** 안쪽 반경이 없는 형태(원형)에서는 null */
    sigma_in: number | null;
    /** 극이 없는 형태(원형, 환형)에서는 null */
    pole_angle_deg: number | null;
    defocus_nm: number;
    /** 액침 굴절률. 파장과 함께 고정 상수다 */
    immersion_n: number;
    dose: number;
    magnification: number;
  };
  /** 레지스트 임계값. 코어의 상수다(C-14). */
  threshold: number;
  /** 임계선의 높이. 나눗셈은 코어가 한다. */
  threshold_over_dose: number;
  /** 레지스트의 확산 길이. 가우시안 표준편차(nm). 영상을 바꾸지 않는다. */
  diffusion_nm: number;
  /** 레지스트 두께(nm). 그림에만 쓰는 예시 값이고 코어의 상수다. */
  resist_thickness_nm: number;
}

export interface Stats {
  min: number;
  max: number;
  center: number;
}

/** 광원의 연결된 조각 하나(고리 부채꼴). 좌표는 방향 사인 λf이고 각도는 +x에서 반시계다(C-15). */
export interface SourceArc {
  r_in: number;
  r_out: number;
  start_deg: number;
  span_deg: number;
}

/** 반복되는 패턴의 회절 차수이거나, 반복되지 않는 패턴의 이어진 스펙트럼이다. */
export type PupilContent =
  | {
      kind: "orders";
      /** 이웃 차수의 거리 λ/피치 */
      spacing: number;
      /** 차수마다 [m, n, x, y, amplitude, pass] 여섯 수 */
      orders: Float32Array;
    }
  | {
      kind: "continuous";
      nx: number;
      /** 끝이 없는 선은 1이다. 빛이 가로축에만 있다. */
      ny: number;
      step: number;
      /** 바탕을 지난 빛(원점의 델타)이 있는가. magnitude에는 없다. */
      background: boolean;
      /** 행 우선 [iy][ix], 0행이 -y다. 가장 큰 값이 1이다. */
      magnitude: Float32Array;
    };

/** 퓨필 뷰가 그리는 것. 영상을 푼 광원점으로 코어가 센다(C-15). */
export interface PupilData {
  na: number;
  source: SourceArc[];
  content: PupilContent;
}

export type ComputeResult =
  | {
      ok: true;
      aerial: Float32Array;
      mask?: Float32Array;
      stats: Stats;
      meta: Meta;
      pupil?: PupilData;
      /** 워커가 붙이는 컷라인 표본. 코어의 compute 결과에는 없다. */
      cut?: CutData;
      /** 워커가 표시 영역의 창으로 읽어 붙이는 컨투어. 코어의 compute 결과에는 없다. */
      resist?: ResistResult;
    }
  | { ok: false; violations: Violation[] };

export interface PresetInfo {
  id: PresetId;
  tone: Meta["tone"];
  boundary: Meta["boundary"];
  anchor_nm: [number, number];
  controls: ControlSpec<DimField>[];
  fixed: Record<string, number>;
  /** 이 패턴을 고르면 컷라인이 처음 놓이는 자리 */
  cut: CutPosition;
}

// 워커 메시지 (main -> worker)
export type ComputeRequest = {
  type: "compute";
  seq: number;
  scenario: Scenario;
  quality: Quality;
  /** null이면 워커가 프리셋의 처음 자리를 쓴다. */
  cut: CutPosition | null;
  /** 컷라인이 지나는 범위를 정하는 표시 영역 */
  viewMode: ViewMode;
};

/** 계산된 영상의 한 점(웨이퍼 nm)을 읽는 요청. seq는 그 영상을 만든 compute의 번호다. */
export type SampleRequest = {
  type: "sample";
  seq: number;
  xNm: number;
  yNm: number;
  /** 있으면 커서를 이 컷라인 위로 옮긴 점도 함께 읽는다. */
  cut?: CutPosition;
};

/** 이미 푼 영상에서 컷라인 한 줄만 다시 읽는 요청. seq는 그 영상을 만든 compute의 번호다. */
export type CutlineRequest = {
  type: "cutline";
  seq: number;
  cut: CutPosition;
  viewMode: ViewMode;
};

export type WorkerRequest = ComputeRequest | CutlineRequest | SampleRequest;

/** 한 점의 강도. 타일 밖이면 value가 null이다. */
export interface AerialSample {
  xNm: number;
  yNm: number;
  value: number | null;
  /** 같은 커서를 컷라인 위로 옮긴 점의 강도. 요청에 컷라인이 있었을 때만 있다. */
  cutValue?: number | null;
  /** `cutValue`와 같은 점의 확산 뒤 값 */
  cutBlurred?: number | null;
}

// 워커 메시지 (worker -> main)
export type WorkerResponse =
  // catalog, optics, resist는 코어의 preset_catalog(), optics_catalog(), resist_catalog() 결과다.
  // 슬라이더 범위와 기본값의 유일한 출처다(D-07).
  | {
      type: "ready";
      version: string;
      catalog: PresetInfo[];
      optics: OpticsInfo;
      resist: ResistInfo;
    }
  | { type: "result"; seq: number; result: ComputeResult }
  // cut이 null이면 읽을 영상이 없었다.
  // resist는 표시 영역의 창이 바뀌었을 때만 있다. 컷라인 위치만 옮기면 컨투어는 그대로다.
  | {
      type: "cutline";
      seq: number;
      cut: CutData | null;
      resist?: ResistResult;
    }
  | { type: "sample"; seq: number; sample: AerialSample }
  | { type: "fatal"; seq: number; message: string }
  | { type: "init-failed"; message: string };
