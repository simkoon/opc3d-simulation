import { Fragment, useEffect, useRef } from "react";
import type { PupilData, SourceArc } from "../compute/types";
import { formatDim, formatField, formatPercent } from "../i18n/format";
import { t } from "../i18n/t";
import {
  discPath,
  halfDiscPath,
  hasUndrawnLight,
  imagedOrders,
  imagesOverlap,
  isGrid,
  minStrokePx,
  nearestGroups,
  ORIGIN,
  type OrderMark,
  onlyZero,
  outerRadius,
  outlinesFit,
  type PassState,
  PICTURE,
  PX_PER_UNIT,
  passState,
  placeNames,
  readOrders,
  sectorPath,
  smallDots,
  spectrumPixels,
  toPicture,
} from "../render/pupil";
import { getPupil, useSimStore } from "../store/simStore";
import { focusRing } from "./ParamRow";

// 퓨필 뷰(02-UI-SPEC "Pupil View", D-24). 광원의 모양과 회절 차수, 또는 이어진 스펙트럼을 한
// 그림에 그린다. 차수의 위치, 진폭, 통과 비율은 모두 코어가 준 것이다(C-15). 포커스를 받지 않고
// 값이 바뀌어도 전환 효과 없이 다시 그린다.

/** 빛이 가로축에만 있는 스펙트럼의 띠 높이(px) */
const BAND_PX = 12;
const LABEL_DY = 16;
const CLIP_ID = "pupil-clip";

/** 글자 뒤의 후광 */
const halo = {
  paintOrder: "stroke",
  strokeWidth: 3,
  className: "stroke-panel fill-ink text-label",
} as const;

/** 지름 8px의 차수 점: 전부 통과는 채운 점, 일부는 작은 점이 든 고리, 막힘은 빈 고리. */
function Dot({ state }: { state: PassState }) {
  if (state === "full") {
    return <circle r={4} strokeWidth={1} className="fill-ink stroke-page" />;
  }
  const r = state === "partial" ? 3.25 : 3.5;
  const width = state === "partial" ? 1.5 : 1;
  return (
    <>
      {/* 채워진 광원 위에서도 보이게 고리 밑에 바탕색을 깐다. */}
      <circle
        r={r}
        fill="none"
        strokeWidth={width + 2}
        className="stroke-page"
      />
      <circle r={r} fill="none" strokeWidth={width} className="stroke-ink" />
      {state === "partial" && <circle r={1.5} className="fill-ink" />}
    </>
  );
}

/** 차수가 촘촘할 때의 지름 4px 점. 요소가 천 개를 넘지 않게 상태마다 path 하나로 그린다. */
function SmallDots({ marks }: { marks: OrderMark[] }) {
  const paths = { full: "", partial: "", half: "", blocked: "" };
  for (const o of marks) {
    const { x, y } = toPicture(o.x, o.y);
    const state = passState(o.pass);
    if (state === "partial") {
      paths.partial += discPath(x, y, 1.5);
      paths.half += halfDiscPath(x, y, 1.5);
    } else paths[state] += discPath(x, y, state === "full" ? 2 : 1.5);
  }
  return (
    <>
      <path data-dots="full" d={paths.full} className="fill-ink" />
      <path data-dots="partial" d={paths.half} className="fill-ink" />
      <path d={paths.partial} fill="none" className="stroke-ink" />
      <path
        data-dots="blocked"
        d={paths.blocked}
        fill="none"
        className="stroke-line-control"
      />
    </>
  );
}

function orderName({ m, n }: OrderMark): string {
  const k = m || n;
  if (k === 0) return t("pupil.order.zero");
  return k > 0
    ? t("pupil.order.plus", { m: k })
    : t("pupil.order.minus", { m: -k });
}

/** 차수의 점과 0차, ±1차의 이름. 이름의 자리는 NA 원을 피해 고른다. */
function Orders({
  marks,
  spacing,
  na,
}: {
  marks: OrderMark[];
  spacing: number;
  na: number;
}) {
  return (
    <>
      {smallDots(spacing) ? (
        <SmallDots marks={marks} />
      ) : (
        marks.map((o) => {
          const { x, y } = toPicture(o.x, o.y);
          const state = passState(o.pass);
          return (
            <g
              key={`${o.m},${o.n}`}
              data-testid={`pupil-order-${o.m}-${o.n}`}
              data-pass={state}
              transform={`translate(${x},${y})`}
            >
              <Dot state={state} />
            </g>
          );
        })
      )}
      {placeNames(marks, spacing, na).map(({ mark, x, y }) => (
        <text
          key={`${mark.m},${mark.n}`}
          data-testid={`pupil-name-${mark.m}-${mark.n}`}
          x={x}
          y={y}
          textAnchor="middle"
          {...halo}
        >
          {orderName(mark)}
        </text>
      ))}
    </>
  );
}

/** 광원 조각들의 채움. 너무 좁은 조각은 같은 색 선을 더해 최소 두께로 보인다. */
function SourceFill({ arcs, testId }: { arcs: SourceArc[]; testId?: string }) {
  return arcs.map((arc) => {
    const d = sectorPath(arc);
    return (
      <path
        key={d}
        d={d}
        data-testid={testId}
        strokeWidth={minStrokePx(arc)}
        className="fill-accent stroke-accent"
      />
    );
  });
}

/**
 * 광원의 상: 전체는 1px 윤곽이고 NA 원 안에 든 부분만 채운다. 어느 차수에 그리는지는
 * `imagedOrders`가 고른다. 겹친 상이 여럿이면 채움이 이어져 보이므로 윤곽을 바탕색 테두리와 함께
 * 채움 위에 다시 긋는다. 0차의 윤곽은 `ink`이고 맨 위다. 얇은 광원은 그 윤곽이 채움을 다 덮고 서로
 * 이어져 보이지도 않아 다시 긋지 않는다.
 */
function SourceImages({
  pupil,
  images,
  overlaid,
}: {
  pupil: PupilData;
  images: OrderMark[];
  overlaid: boolean;
}) {
  const paths = pupil.source.map(sectorPath);
  const place = ({ x, y }: OrderMark) => {
    const p = toPicture(x, y);
    return `translate(${p.x},${p.y})`;
  };
  const isZero = ({ m, n }: OrderMark) => m === 0 && n === 0;
  return (
    <>
      <clipPath id={CLIP_ID}>
        <circle cx={ORIGIN.x} cy={ORIGIN.y} r={pupil.na * PX_PER_UNIT} />
      </clipPath>
      {images.map((image) => (
        <g key={`${image.m},${image.n}`} transform={place(image)}>
          {paths.map((d) => (
            <path key={d} d={d} fill="none" className="stroke-line-control" />
          ))}
        </g>
      ))}
      <g clipPath={`url(#${CLIP_ID})`}>
        {images.map((image) => (
          <g
            key={`${image.m},${image.n}`}
            data-testid={`pupil-image-${image.m}-${image.n}`}
            transform={place(image)}
          >
            <SourceFill
              arcs={pupil.source}
              testId={isZero(image) ? "pupil-source" : undefined}
            />
          </g>
        ))}
      </g>
      {/* 0차가 목록의 맨 앞이라 뒤집으면 맨 위에 그려진다. */}
      {overlaid &&
        outlinesFit(pupil.source) &&
        [...images].reverse().map((image) => (
          <g
            key={`${image.m},${image.n}`}
            data-testid={`pupil-outline-${image.m}-${image.n}`}
            transform={place(image)}
            fill="none"
          >
            {paths.map((d) => (
              <Fragment key={d}>
                <path d={d} strokeWidth={3} className="stroke-page" />
                <path
                  d={d}
                  className={
                    isZero(image) ? "stroke-ink" : "stroke-line-control"
                  }
                />
              </Fragment>
            ))}
          </g>
        ))}
    </>
  );
}

/** 이어진 스펙트럼. 흰색의 불투명도라 어두운 바탕 위에서 회색 명암이 된다. */
function Spectrum({
  magnitude,
  nx,
  ny,
}: {
  magnitude: Float32Array;
  nx: number;
  ny: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    canvas.current
      ?.getContext("2d")
      ?.putImageData(
        new ImageData(spectrumPixels(magnitude, nx, ny), nx, ny),
        0,
        0,
      );
  }, [magnitude, nx, ny]);
  const height = ny === 1 ? BAND_PX : ny;
  return (
    <canvas
      ref={canvas}
      width={nx}
      height={ny}
      className="absolute left-0"
      style={{
        width: nx,
        height,
        top: ny === 1 ? ORIGIN.y - height / 2 : 0,
      }}
    />
  );
}

/** 원, 광원, 차수를 그린 그림 한 장 */
function Picture({ pupil, label }: { pupil: PupilData; label: string }) {
  const { content, na } = pupil;
  const marks = content.kind === "orders" ? readOrders(content.orders) : [];
  const r = na * PX_PER_UNIT;
  const outer = outerRadius(pupil.source);
  const images =
    content.kind === "orders"
      ? imagedOrders(marks, content.spacing, outer)
      : [];
  return (
    <>
      {content.kind === "continuous" && <Spectrum {...content} />}
      <svg
        role="img"
        aria-label={label}
        aria-describedby="pupil-orders-line pupil-caption"
        focusable="false"
        width={PICTURE.width}
        height={PICTURE.height}
        className="relative block overflow-visible"
      >
        {content.kind === "orders" ? (
          <SourceImages
            pupil={pupil}
            images={images}
            overlaid={
              imagesOverlap(content.spacing, outer) && images.length > 1
            }
          />
        ) : (
          <g transform={`translate(${ORIGIN.x},${ORIGIN.y})`}>
            {/* 바탕색 테두리는 채움 밑에 깔아 바깥쪽 1px만 보인다. 위에 그으면 얇은 광원이 사라진다. */}
            {pupil.source.map((arc) => (
              <path
                key={sectorPath(arc)}
                d={sectorPath(arc)}
                fill="none"
                strokeWidth={2 + minStrokePx(arc)}
                className="stroke-panel"
              />
            ))}
            <SourceFill arcs={pupil.source} testId="pupil-source" />
          </g>
        )}
        <circle
          data-testid="pupil-na-circle"
          cx={ORIGIN.x}
          cy={ORIGIN.y}
          r={r}
          fill="none"
          strokeWidth={2}
          className="stroke-ink"
        />
        {content.kind === "orders" ? (
          <Orders marks={marks} spacing={content.spacing} na={na} />
        ) : (
          content.background && (
            <g>
              <circle
                cx={ORIGIN.x}
                cy={ORIGIN.y}
                r={4}
                strokeWidth={1}
                className="fill-ink stroke-page"
              />
              <text
                x={ORIGIN.x}
                y={ORIGIN.y + LABEL_DY}
                textAnchor="middle"
                {...halo}
              >
                {t("pupil.background")}
              </text>
            </g>
          )
        )}
        {/* 원의 오른쪽 아래. 바로 아래에는 콘택의 (0, −1)차가 올 수 있다. 촘촘한 점 위에 쓴다. */}
        <text
          x={ORIGIN.x + r * Math.SQRT1_2 + 4}
          y={ORIGIN.y + r * Math.SQRT1_2 + 12}
          {...halo}
        >
          {t("pupil.na", { na: formatField(na, 2) })}
        </text>
      </svg>
    </>
  );
}

/** 그림 아래의 한 줄: 가까운 차수의 통과 비율, 또는 왜 비율이 없는지. 묶음 안에서는 줄을 바꾸지 않는다. */
function OrdersLine({ pupil }: { pupil: PupilData }) {
  if (pupil.content.kind === "continuous") return t("pupil.continuous");
  const marks = readOrders(pupil.content.orders);
  if (onlyZero(marks)) return t("pupil.only_zero");
  const grid = isGrid(marks);
  const groups = nearestGroups(marks);
  return groups.map(({ m, n, pass }, i) => {
    const order =
      m === 0 && n === 0
        ? t("pupil.order.zero")
        : grid
          ? t("pupil.group.grid", { m, n })
          : t("pupil.group.line", { m });
    const more = i < groups.length - 1;
    return (
      <Fragment key={order}>
        {/* 가운뎃점은 앞 묶음에 붙어 다음 줄의 머리에 오지 않는다. */}
        <span className="whitespace-nowrap">
          {t("pupil.order_pass", { order, percent: formatPercent(pass) })}
          {more && " ·"}
        </span>
        {more && " "}
      </Fragment>
    );
  });
}

/** 캡션 세 가지. 모두 같은 칸에 겹쳐 두어 어느 것이 보여도 패널 높이가 같다. */
const CAPTIONS = [
  "pupil.caption",
  "pupil.caption_undrawn",
  "pupil.caption_continuous",
] as const;

function captionOf(pupil: PupilData): (typeof CAPTIONS)[number] {
  const { content } = pupil;
  if (content.kind === "continuous") return "pupil.caption_continuous";
  const marks = readOrders(content.orders);
  const images = imagedOrders(
    marks,
    content.spacing,
    outerRadius(pupil.source),
  );
  return hasUndrawnLight(marks, images)
    ? "pupil.caption_undrawn"
    : "pupil.caption";
}

export function PupilView() {
  const meta = useSimStore((s) => s.meta);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 배열은 React 상태가 아니다. resultVersion이 새 결과를 알린다.
  useSimStore((s) => s.resultVersion);
  const pupil = getPupil();
  const continuous = pupil?.content.kind === "continuous";
  const caption = pupil ? captionOf(pupil) : "pupil.caption";

  return (
    <section
      id="pupil-panel"
      data-region="pupil"
      aria-labelledby="pupil-title"
      className="flash flex h-full w-full min-w-0 flex-col rounded-lg border border-line bg-panel p-2"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2
          id="pupil-title"
          tabIndex={-1}
          className={`m-0 text-body font-semibold ${focusRing}`}
        >
          {t("panel.pupil.title")}
        </h2>
        <p className="m-0 text-label text-ink-secondary">
          {continuous
            ? t("panel.pupil.subtitle_continuous")
            : t("panel.pupil.subtitle")}
        </p>
        <p
          data-testid="pupil-constants"
          className="m-0 ml-auto text-label text-ink-secondary"
        >
          {meta &&
            t("pupil.constants", {
              lambda: formatDim(meta.optics.lambda_nm),
              n: formatDim(meta.optics.immersion_n),
            })}
        </p>
      </div>
      {/* 좁으면 그림의 양옆이 같이 잘린다. 배율은 바꾸지 않는다. 그림은 히트맵처럼 데이터라 강제
          색에서도 그대로 둔다. 흰색의 불투명도인 스펙트럼은 밝은 바탕에서 사라진다. */}
      <div
        className="relative mt-2 flex justify-center overflow-hidden bg-page forced-color-adjust-none"
        style={{ height: PICTURE.height }}
      >
        <div
          data-testid="pupil-view"
          className="relative shrink-0"
          style={{
            width: PICTURE.width,
            height: PICTURE.height,
            opacity: notComputed ? 0.4 : 1,
          }}
        >
          {pupil && meta && (
            <Picture
              pupil={pupil}
              label={t("pupil.aria", {
                shape: t(`shape.${meta.optics.shape}`),
                na: formatField(pupil.na, 2),
              })}
            />
          )}
        </div>
        <div className="pointer-events-none absolute inset-0 border border-line-control" />
      </div>
      <p
        id="pupil-orders-line"
        data-testid="pupil-orders"
        className="m-0 mt-1 min-h-8 text-label"
      >
        {pupil && <OrdersLine pupil={pupil} />}
      </p>
      <div className="grid text-label text-ink-secondary">
        {CAPTIONS.map((key) => (
          <p
            key={key}
            id={key === caption ? "pupil-caption" : undefined}
            className={`col-start-1 row-start-1 m-0 ${key === caption ? "" : "invisible"}`}
          >
            {t(key)}
          </p>
        ))}
      </div>
    </section>
  );
}
