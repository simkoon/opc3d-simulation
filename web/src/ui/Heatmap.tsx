import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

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
}: HeatmapProps) {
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
    ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, cw, ch);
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

  // 레이아웃 크기가 바뀌면 다시 그린다.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!hasData || !canvas) return;
    const observer = new ResizeObserver(() => paint.current());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [hasData]);

  return (
    <div
      data-testid={testId}
      className="relative aspect-square w-full max-w-[480px] border border-line-control bg-page"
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
      {badge && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          {badge}
        </div>
      )}
    </div>
  );
}
