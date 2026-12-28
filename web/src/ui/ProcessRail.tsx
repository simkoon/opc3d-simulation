import { t } from "../i18n/t";
import { useSimStore } from "../store/simStore";
import { focusRing } from "./ParamRow";
import type { ProcessStep, StepId } from "./processSteps";

// 화면 위의 공정 단계 띠(02-UI-SPEC "Process Rail", D-25). 어떤 단계가 어떤 순서로 있는지는 받은
// 배열이 정하고, 값은 마지막으로 그려진 결과에서 읽는다.

/** 단계를 누른 뒤 가는 곳의 테두리가 켜져 있는 시간(ms) */
const FLASH_MS = 1200;

const flashTimers = new WeakMap<Element, number>();

/** 테두리를 잠깐 켠다. 켜고 끄는 모양은 index.css의 `flash`가 정한다. */
function flash(element: Element): void {
  element.setAttribute("data-flash", "");
  window.clearTimeout(flashTimers.get(element));
  flashTimers.set(
    element,
    window.setTimeout(() => element.removeAttribute("data-flash"), FLASH_MS),
  );
}

/** 가는 곳을 보이게 하고 포커스를 옮긴다. 이미 다 보이면 스크롤하지 않는다. */
function goTo({ target }: ProcessStep): void {
  if (!target) return;
  // 스크립트로 하는 스크롤은 CSS의 움직임 줄이기 규칙이 막지 못한다.
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelector(target.scroll)?.scrollIntoView({
    block: "nearest",
    behavior: reduced ? "auto" : "smooth",
  });
  document
    .querySelector<HTMLElement>(target.focus)
    ?.focus({ preventScroll: true });
  for (const selector of target.highlight) {
    const element = document.querySelector(selector);
    if (element) flash(element);
  }
}

const cellClass =
  "flex h-full w-full min-w-0 flex-col items-center justify-center px-1 text-center";
const nameClass = "w-full text-label font-semibold";
const valueClass = "w-full truncate text-label text-ink-secondary";

const buttonClass = `press relative cursor-pointer border-0 border-b-2 border-transparent bg-page py-0 text-ink hover:bg-raised focus-visible:z-10 aria-[current=step]:border-accent aria-[current=step]:bg-accent-soft aria-disabled:cursor-default aria-disabled:hover:bg-page aria-disabled:aria-[current=step]:hover:bg-accent-soft ${focusRing}`;

interface ProcessRailProps {
  steps: ProcessStep[];
  /** 지금 보는 단계. 늘 하나다. */
  current: StepId;
  onSelect: (step: StepId) => void;
}

export function ProcessRail({ steps, current, onSelect }: ProcessRailProps) {
  const meta = useSimStore((s) => s.meta);
  const stats = useSimStore((s) => s.stats);
  const notComputed = useSimStore((s) => s.violations.length > 0);
  // 엔진이 멈추면 본문이 오류 화면으로 바뀌어 갈 곳이 없다.
  const disabled = useSimStore(
    (s) => s.status === "engine-failed" || s.status === "engine-crashed",
  );
  const context = { meta, stats, notComputed };

  return (
    <nav
      data-testid="rail"
      aria-label={t("rail.aria")}
      className="h-12 border-b border-line bg-page"
    >
      <ol className="m-0 mx-auto grid h-full max-w-[1440px] list-none grid-cols-5 divide-x divide-line px-4 py-0">
        {steps.map((step) => (
          <li key={step.id} className="min-w-0">
            {step.target ? (
              <button
                type="button"
                data-testid={`rail-${step.id}`}
                aria-current={current === step.id ? "step" : undefined}
                aria-disabled={disabled ? "true" : undefined}
                onClick={() => {
                  if (disabled) return;
                  onSelect(step.id);
                  goTo(step);
                }}
                className={`${cellClass} ${buttonClass}`}
              >
                <span className={nameClass}>{t(step.name)}</span>
                {/* 좁으면 값은 보이지 않고 버튼의 이름에만 남는다. 잘려도 이름에는 전체가 있다. */}
                <span className={`${valueClass} max-[900px]:sr-only`}>
                  {step.value(context)}
                </span>
              </button>
            ) : (
              <div
                data-testid={`rail-${step.id}`}
                className={`${cellClass} rail-hatch text-ink-secondary`}
              >
                <span aria-hidden="true" className={nameClass}>
                  {t(step.name)}
                </span>
                <span aria-hidden="true" className={valueClass}>
                  {step.value(context)}
                </span>
                {step.note && <span className="sr-only">{t(step.note)}</span>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
