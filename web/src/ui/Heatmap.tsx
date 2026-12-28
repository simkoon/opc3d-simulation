import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { formatAxisTick } from "../i18n/format";
import { t } from "../i18n/t";
import { scaleBarLength } from "../render/ticks";
import {
  type View,
  type ViewMeta,
  viewToSourceRect,
  visibleRectInPlot,
} from "../render/view";

interface HeatmapProps {
  testId: string;
  /** 표시 격자 크기의 행 우선 배열. 행 0이 가장 아래(-y)다. */
  getData: () => Float32Array | null;
  /** 표시 격자의 가로, 세로 픽셀 수 */
  width: number;
  height: number;
  /** 256항 RGBA LUT */
  lut: Uint8ClampedArray;
  /** 값 -> LUT 인덱스(0..255) */
  toIndex: (v: number) => number;
  /** 새 유효 결과가 올 때마다 오르는 번호. 0이면 아직 그릴 것이 없다. */
  version: number;
  /** true이면 마지막 유효 결과를 opacity 0.4로 남긴다(계산되지 않음). */
  dimmed?: boolean;
  /** 플롯 위 가운데에 올리는 요소(계산되지 않음 배지) */
  badge?: ReactNode;
  /** 유효 결과가 한 번도 없을 때 플롯 안에 그리는 내용 */
  empty?: ReactNode;
  /** 두 패널이 공유하는 표시 영역. null이면 표시 격자 전체를 그리고 스케일 바는 없다. */
  view: View | null;
  /** 표시 영역을 표시 격자의 부분으로 바꾸는 데 쓰는 결과 메타 */
  meta: ViewMeta | null;
  /** 스케일 바 칩의 testid */
  scalebarTestId: string;
  /**
   * 플롯 위에 겹치는 SVG 요소(경계선 등). 좌표는 플롯의 가로·세로를 100으로 둔 백분율을 쓴다
   * (`nmToPlot(view, 100, ...)`). 포인터 이벤트를 받지 않는다.
   */
  overlay?: ReactNode;
  /** 플롯 상자의 맨 위에 겹치는 입력 요소(포인터와 키보드로 값을 읽는다) */
  interaction?: ReactNode;
}

// 배열을 ImageData로 옮긴다. 배열의 행 0이 아래이므로 화면 위쪽부터 거꾸로 읽는다(C-03).
function buildSource(
  data: Float32Array,
  w: number,
  h: number,
  lut: Uint8ClampedArray,
  toIndex: (v: number) => number,
): HTMLCanvasElement | null {
  if (w <= 0 || h <= 0 || data.length !== w * h) return null;
  const src = document.createElement("canvas");
  src.width = w;
  src.height = h;
  const ctx = src.getContext("2d");
  if (!ctx) return null;
  const image = ctx.createImageData(w, h);
  const px = image.data;
  for (let y = 0; y < h; y++) {
    const row = (h - 1 - y) * w;
    for (let x = 0; x < w; x++) {
      const li = toIndex(data[row + x]) * 4;
      const o = (y * w + x) * 4;
      px[o] = lut[li];
      px[o + 1] = lut[li + 1];
      px[o + 2] = lut[li + 2];
      px[o + 3] = lut[li + 3];
    }
  }
  ctx.putImageData(image, 0, 0);
  return src;
}

export function Heatmap({
  testId,
  getData,
  width,
  height,
  lut,
  toIndex,
  version,
  dimmed = false,
  badge,
  empty,
  view,
  meta,
  scalebarTestId,
  overlay,
  interaction,
}: HeatmapProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [sizePx, setSizePx] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sourceRef = useRef<HTMLCanvasElement | null>(null);
  const hasData = version > 0;

  // 보이는 canvas의 내부 해상도는 CSS 크기 x devicePixelRatio다.
  const paint = useRef(() => {});
  paint.current = () => {
    const canvas = canvasRef.current;
    const src = sourceRef.current;
    if (!canvas || !src) return;
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.round(canvas.clientHeight * dpr));
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // 표시 격자의 일부만 그린다. 표시 영역이 타일보다 크면 타일과 겹치는 부분만 그리고 나머지는 비운다.
    if (view && meta) {
      const s = viewToSourceRect(view, meta);
      const d = visibleRectInPlot(view, 1, meta);
      if (s.sw > 0 && s.sh > 0 && d.w > 0 && d.h > 0) {
        ctx.drawImage(
          src,
          s.sx,
          s.sy,
          s.sw,
          s.sh,
          d.x * cw,
          d.y * ch,
          d.w * cw,
          d.h * ch,
        );
      }
    } else {
      ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, cw, ch);
    }
  };

  // version이 바뀌면 오프스크린 canvas를 다시 만들어 그린다. 배열은 React 상태가 아니다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: version이 새 결과를 알리는 신호다
  useLayoutEffect(() => {
    const data = getData();
    sourceRef.current = data
      ? buildSource(data, width, height, lut, toIndex)
      : null;
    paint.current();
  }, [version, getData, width, height, lut, toIndex]);

  // 표시 영역이 바뀌면 같은 오프스크린 canvas의 다른 부분을 그린다.
  // biome-ignore lint/correctness/useExhaustiveDependencies: 표시 영역의 값이 신호다
  useLayoutEffect(() => {
    paint.current();
  }, [view?.cx, view?.cy, view?.halfWidth, meta]);

  // 레이아웃 크기가 바뀌면 다시 그리고, 스케일 바 막대의 px 길이를 위해 플롯 크기를 잰다.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(() => {
      setSizePx(box.clientWidth);
      paint.current();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  // 크기는 그대로인데 배율만 바뀌면(창을 다른 화면으로 옮길 때) 위의 관찰자가 알지 못한다. 조건이
  // 지금 배율 하나라서 바뀔 때마다 새로 건다.
  useEffect(() => {
    let query: MediaQueryList | null = null;
    const watch = () => {
      query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      query.addEventListener("change", onChange, { once: true });
    };
    const onChange = () => {
      paint.current();
      watch();
    };
    watch();
    return () => query?.removeEventListener("change", onChange);
  }, []);

  // 스케일 바: 길이는 표시 너비에서, 막대의 px 길이는 같은 표시 너비와 플롯의 실제 크기에서 나온다.
  const barNm = view ? scaleBarLength(2 * view.halfWidth) : 0;
  const barPx = view ? (barNm / (2 * view.halfWidth)) * sizePx : 0;

  return (
    // 컷라인 손잡이가 테두리 밖으로 6px 나온다. 오른쪽의 범례가 그 위를 덮지 않게 앞에 둔다.
    <div
      ref={boxRef}
      data-testid={testId}
      className="relative z-1 aspect-square w-full max-w-[480px] bg-page"
    >
      {hasData && (
        <canvas
          ref={canvasRef}
          style={{ opacity: dimmed ? 0.4 : 1 }}
          className="absolute inset-0 block h-full w-full transition-opacity duration-100 motion-reduce:transition-none"
        />
      )}
      {!hasData && empty && (
        <div
          data-testid="empty-state"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-body text-ink-secondary"
        >
          {empty}
        </div>
      )}
      {/* 테두리는 위에 겹친다. 캔버스가 플롯 상자 전체를 채워 축 눈금의 위치와 1px도 어긋나지 않는다. */}
      <div className="pointer-events-none absolute inset-0 border border-line-control" />
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        {overlay}
      </svg>
      {view && barNm > 0 && (
        <div
          data-testid={scalebarTestId}
          className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-2 bg-overlay-chip px-2 py-1 text-label font-semibold text-overlay-line forced-color-adjust-none"
        >
          <span
            aria-hidden="true"
            data-testid={`${scalebarTestId}-bar`}
            style={{ width: barPx }}
            className="block h-[3px] bg-overlay-line"
          />
          <span>{t("scalebar.label", { len: formatAxisTick(barNm) })}</span>
        </div>
      )}
      {badge && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {badge}
        </div>
      )}
      {interaction}
    </div>
  );
}
