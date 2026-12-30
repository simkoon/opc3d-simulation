import { t } from "../i18n/t";
import { getResist, useSimStore } from "../store/simStore";
import { navigateTo } from "./navigate";
import { focusRing } from "./ParamRow";
import type { ProcessStep, StepId } from "./processSteps";

// 화면 위의 공정 단계 띠(02-UI-SPEC "Process Rail", D-25). 어떤 단계가 어떤 순서로 있는지는 받은
// 배열이 정하고, 값은 마지막으로 그려진 결과에서 읽는다.

// 칸의 위쪽 16px는 광축의 자리이고 글자 두 줄은 그 아래에 붙는다. 좁아서 값이 안 보일 때는 이름이
// 남은 32px의 가운데에 선다. 폰 폭에서 이름이 두 줄("Aerial image")이 되어도 광축을 넘지 않는다.
const cellClass =
  "relative flex h-full w-full min-w-0 flex-col items-center justify-end p-0 text-center max-[900px]:justify-center max-[900px]:pt-4";
const nameClass = "w-full px-1 text-label font-semibold";
const valueClass = "w-full truncate px-1 text-label text-ink-secondary";

const buttonClass = `press cursor-pointer border-0 border-b-2 border-transparent bg-page text-ink hover:bg-raised focus-visible:z-10 aria-[current=step]:border-accent aria-[current=step]:bg-accent-soft aria-disabled:cursor-default aria-disabled:hover:bg-page aria-disabled:aria-[current=step]:hover:bg-accent-soft ${focusRing}`;

/** 광축의 한 토막. 빛이 지나면 `beam` 실선이고 아직이면 점선이다. */
const segmentClass = (lit: boolean) =>
  lit
    ? "h-px bg-beam forced-colors:bg-[CanvasText]"
    : "border-t border-dashed border-line-control";

interface AxisProps {
  /** 앞 단계에서 오는 토막이 켜졌는가. 첫 단계는 토막이 없다(null). */
  incoming: boolean | null;
  /** 다음 단계로 가는 토막이 켜졌는가. 마지막 단계는 토막이 없다(null). */
  outgoing: boolean | null;
  /** 빛이 이 단계에 닿았는가 */
  lit: boolean;
  current: boolean;
}

/**
 * 단계 띠를 가로지르는 광축(시그니처). 칸마다 가운데에 마디가 있고 칸끼리 선이 이어진다. 장식이라
 * 보조 기술에서 뺀다. 같은 내용은 칸의 값이 글자로 말한다.
 */
function Axis({ incoming, outgoing, lit, current }: AxisProps) {
  return (
    <span
      aria-hidden="true"
      data-lit={lit}
      className="pointer-events-none absolute inset-x-0 top-0 h-4"
    >
      {incoming !== null && (
        <span
          className={`absolute top-2 left-0 w-1/2 ${segmentClass(incoming)}`}
        />
      )}
      {outgoing !== null && (
        <span
          className={`absolute top-2 left-1/2 w-1/2 ${segmentClass(outgoing)}`}
        />
      )}
      {/* 7px 마디는 1px 선을 위아래 3px씩 감싼다. 지금 보는 단계는 바깥에 고리를 하나 더 두른다. */}
      <span
        className={`absolute top-[5px] left-1/2 size-[7px] -translate-x-1/2 rounded-full ${
          lit
            ? "bg-beam forced-colors:bg-[CanvasText]"
            : "border border-line-control bg-page"
        } ${current ? "outline-1 outline-offset-2 outline-beam" : ""}`}
      />
    </span>
  );
}

interface ProcessRailProps {
  steps: ProcessStep[];
  /** 지금 보는 단계. 3D에서 장비 전체를 볼 때만 없다. */
  current: StepId | null;
  onSelect: (step: StepId) => void;
  /** 누른 뒤 그 영역으로 스크롤하고 포커스를 옮긴다(2D). 3D에서는 포커스가 누른 버튼에 남는다. */
  navigate: boolean;
}

export function ProcessRail({
  steps,
  current,
  onSelect,
  navigate,
}: ProcessRailProps) {
  const meta = useSimStore((s) => s.meta);
  const stats = useSimStore((s) => s.stats);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 엔진이 멈추면 본문이 오류 화면으로 바뀌어 갈 곳이 없다.
  const disabled = useSimStore(
    (s) => s.status === "engine-failed" || s.status === "engine-crashed",
  );
  // 컨투어는 React 상태가 아니다. resistVersion이 바뀜을 알린다.
  useSimStore((s) => s.resistVersion);
  const context = { meta, stats, notComputed, resist: getResist() };
  // 빛이 닿은 단계: 결과가 필요한 단계는 지금 유효한 결과가 있어야 한다.
  const reached = steps.map(
    (step) => !disabled && (!step.result || (stats !== null && !notComputed)),
  );

  return (
    <nav
      data-testid="rail"
      aria-label={t("rail.aria")}
      className="h-12 border-b border-line bg-page"
    >
      <ol className="m-0 mx-auto grid h-full max-w-[1440px] list-none grid-cols-5 px-4 py-0">
        {steps.map((step, i) => {
          const axis = (
            <Axis
              incoming={i === 0 ? null : reached[i]}
              outgoing={i === steps.length - 1 ? null : reached[i + 1]}
              lit={reached[i]}
              current={current === step.id}
            />
          );
          return (
            <li key={step.id} className="min-w-0">
              <button
                type="button"
                data-testid={`rail-${step.id}`}
                aria-current={current === step.id ? "step" : undefined}
                aria-disabled={disabled ? "true" : undefined}
                onClick={() => {
                  if (disabled) return;
                  onSelect(step.id);
                  if (navigate) navigateTo(step.target);
                }}
                className={`${cellClass} ${buttonClass}`}
              >
                {axis}
                <span className={nameClass}>{t(step.name)}</span>
                {/* 좁으면 값은 보이지 않고 버튼의 이름에만 남는다. 잘려도 이름에는 전체가 있다. */}
                <span className={`${valueClass} max-[900px]:sr-only`}>
                  {step.value(context)}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
