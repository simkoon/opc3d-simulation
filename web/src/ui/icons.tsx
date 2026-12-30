import type { ReactNode } from "react";
import type { PresetId, SourceShape } from "../compute/types";

// 인라인 SVG 아이콘(24 x 24, currentColor). 이름은 늘 옆 글자나 aria-label이 주므로 보조 기술에서
// 뺀다. 아이콘 라이브러리를 쓰지 않는다.

/** 프리셋 아이콘의 모양. 16 x 16 격자에 그린 채운 도형이고 가운데로 옮겨 쓴다(시안 001). */
const PRESET_PATHS: Record<PresetId, string> = {
  // 세로 막대 셋
  dense_ls: "M1 0h3v16H1zM7 0h3v16H7zM13 0h3v16h-3z",
  // 세로 막대 하나
  iso_line: "M6 0h4v16H6z",
  // 끝을 마주 본 세로 막대 둘
  line_end: "M6 0h4v6H6zM6 10h4v6H6z",
  // 사각형 2 x 2
  contact_array: "M1 1h5v5H1zM10 1h5v5h-5zM1 10h5v5H1zM10 10h5v5h-5z",
  // L자
  l_shape: "M3 0h4v12h9v4H3z",
};

export function PresetIcon({ id }: { id: PresetId }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      className="shrink-0"
      fill="currentColor"
    >
      <path transform="translate(4 4)" d={PRESET_PATHS[id]} />
    </svg>
  );
}

/** 극의 중심. 24 x 24 격자에서 가운데(12, 12)로부터 7 떨어진 자리다. */
const POLE_DOTS: Partial<Record<SourceShape, [number, number][]>> = {
  dipole_x: [
    [5, 12],
    [19, 12],
  ],
  dipole_y: [
    [12, 5],
    [12, 19],
  ],
  cquad: [
    [5, 12],
    [19, 12],
    [12, 5],
    [12, 19],
  ],
  quasar: [
    [7, 7],
    [17, 7],
    [7, 17],
    [17, 17],
  ],
};

/** 조명 형태 아이콘: 채운 원, 고리, 극의 점. 점 배치가 방향을 따른다. */
export function ShapeIcon({ id }: { id: SourceShape }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="20"
      height="20"
      className="shrink-0"
      fill="currentColor"
    >
      {id === "conventional" && <circle cx="12" cy="12" r="8" />}
      {id === "annular" && (
        <circle
          cx="12"
          cy="12"
          r="7"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
        />
      )}
      {POLE_DOTS[id]?.map(([cx, cy]) => (
        <circle key={`${cx},${cy}`} cx={cx} cy={cy} r="3.5" />
      ))}
    </svg>
  );
}

/** 선 아이콘. 16px로 보이고 선 두께도 2px다. 안의 좌표는 16 x 16이다. */
function LineIcon({
  className,
  children,
}: {
  className: string;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="16"
      height="16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g transform="scale(1.5)">{children}</g>
    </svg>
  );
}

export function CheckIcon() {
  return (
    <LineIcon className="shrink-0 text-accent">
      <path d="M3 8.5l3.2 3.2L13 4.8" />
    </LineIcon>
  );
}

/** 기본값으로 되돌리기: 시계 반대 방향으로 도는 화살표 */
export function ResetIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M3 8a5 5 0 1 0 1.6-3.7" />
      <path d="M3 2.5v3h3" />
    </LineIcon>
  );
}

export function CloseIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </LineIcon>
  );
}

/**
 * 장면 밖 부품이 있는 쪽. 위를 가리키는 화살표를 버튼의 `data-docked`에 따라 돌리고, 묶이지 않은
 * 라벨에서는 숨는다. 고른 칸에서도 `accent`가 아니라 무채색이다(방향을 알리는 것뿐이다).
 */
export function DockArrowIcon() {
  return (
    <LineIcon className="hidden shrink-0 text-ink-secondary group-data-docked:block group-data-[docked=down]:rotate-180 group-data-[docked=left]:-rotate-90 group-data-[docked=right]:rotate-90">
      <path d="M8 13V3M4 7l4-4 4 4" />
    </LineIcon>
  );
}

/** 색만으로 전달하지 않도록 오류 문장 앞에 붙는 경고 아이콘 */
export function WarningIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M8 1.5 15 14H1L8 1.5Z" />
      <path d="M8 6v4" />
      <circle cx="8" cy="11.9" r="0.4" fill="currentColor" />
    </LineIcon>
  );
}

/** 계산 중 표시. 움직임 줄이기에서는 멈추고 옆 글자가 남는다. */
export function Spinner() {
  return (
    <LineIcon className="shrink-0 motion-safe:animate-spin">
      <path d="M8 1.5a6.5 6.5 0 1 1-6.5 6.5" />
    </LineIcon>
  );
}

/** 왼쪽으로 돌리기: 가운데 점 위를 넘어 왼쪽으로 내려오는 화살표. 오른쪽은 좌우를 뒤집은 것이다. */
export function RotateLeftIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M13.5 11a5.5 5.5 0 0 0-11 0" />
      <path d="M1 8.2 2.5 11l2.8-1.6" />
      <circle cx="8" cy="11" r="1" fill="currentColor" />
    </LineIcon>
  );
}

export function RotateRightIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M2.5 11a5.5 5.5 0 0 1 11 0" />
      <path d="M15 8.2 13.5 11l-2.8-1.6" />
      <circle cx="8" cy="11" r="1" fill="currentColor" />
    </LineIcon>
  );
}

function Magnifier({ children }: { children: ReactNode }) {
  return (
    <LineIcon className="shrink-0">
      <circle cx="6.8" cy="6.8" r="4.8" />
      <path d="M10.4 10.4 14 14" />
      {children}
    </LineIcon>
  );
}

export function ZoomInIcon() {
  return (
    <Magnifier>
      <path d="M4.6 6.8H9M6.8 4.6V9" />
    </Magnifier>
  );
}

export function ZoomOutIcon() {
  return (
    <Magnifier>
      <path d="M4.6 6.8H9" />
    </Magnifier>
  );
}

/** 처음 시점: 집 */
export function HomeIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M2 7.5 8 2.5l6 5" />
      <path d="M3.5 7v6.5h9V7" />
    </LineIcon>
  );
}

/** 위에서 보기: 판을 향해 내려오는 화살표 */
export function TopViewIcon() {
  return (
    <LineIcon className="shrink-0">
      <path d="M8 1.5V8M5.5 5.8 8 8.3l2.5-2.5" />
      <path d="M2 11.5 8 9.8l6 1.7-6 2.7Z" />
    </LineIcon>
  );
}
