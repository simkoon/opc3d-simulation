// 화면 안의 컨트롤로 가는 공통 동작(02-UI-SPEC "Process Rail", 02.1-UI-SPEC "Part Selection"): 보이게
// 스크롤하고 포커스를 옮기고 관련 묶음의 테두리를 잠깐 켠다. 2D의 단계 띠, 3D의 단계 띠, 장비 부품이
// 함께 쓴다. 선택자는 코드의 고정 표에서만 오고, 찾지 못하면 아무 일도 하지 않는다.

/** 테두리가 켜져 있는 시간(ms) */
const FLASH_MS = 1200;

const flashTimers = new WeakMap<Element, number>();

/** 테두리를 잠깐 켠다. 켜고 끄는 모양은 index.css의 `flash`가 정한다. */
export function flash(element: Element): void {
  element.setAttribute("data-flash", "");
  window.clearTimeout(flashTimers.get(element));
  flashTimers.set(
    element,
    window.setTimeout(() => element.removeAttribute("data-flash"), FLASH_MS),
  );
}

export interface NavigateTarget {
  /** 보이게 스크롤할 영역 */
  scroll: string | null;
  /** 포커스를 옮길 요소 */
  focus: string | null;
  /** 테두리를 잠깐 켤 영역 */
  highlight: readonly string[];
}

/**
 * `focus`가 거짓이면 스크롤하지도 포커스를 옮기지도 않고 테두리만 켠다. 이미 다 보이면 스크롤하지
 * 않는다.
 */
export function navigateTo(
  target: NavigateTarget,
  { focus = true }: { focus?: boolean } = {},
): void {
  if (focus) {
    // 스크립트로 하는 스크롤은 CSS의 움직임 줄이기 규칙이 막지 못한다.
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (target.scroll) {
      document.querySelector(target.scroll)?.scrollIntoView({
        block: "nearest",
        behavior: reduced ? "auto" : "smooth",
      });
    }
    if (target.focus) {
      document
        .querySelector<HTMLElement>(target.focus)
        ?.focus({ preventScroll: true });
    }
  }
  for (const selector of target.highlight) {
    const element = document.querySelector(selector);
    if (element) flash(element);
  }
}
