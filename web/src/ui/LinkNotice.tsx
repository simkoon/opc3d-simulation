import { type Key, t } from "../i18n/t";
import { type LinkNoticeKind, useSimStore } from "../store/simStore";
import { CloseIcon, WarningIcon } from "./icons";
import { buttonClass, focusRing } from "./ParamRow";

/** 문구는 사전에서만 온다. 주소의 글자는 옮기지 않는다(T-02-18). */
const MESSAGES: Record<LinkNoticeKind, Extract<Key, `link.${string}`>> = {
  unreadable: "link.unreadable",
  newer: "link.newer",
  invalid: "link.invalid",
  ignored: "link.ignored",
};

/**
 * 누른 버튼은 알림과 함께 사라진다. 버튼에 포커스가 있었으면 바로 다음 묶음(패턴 선택)의 제목으로
 * 옮긴다. 엔진이 멈춘 화면에도 있는 자리다. 마우스로 눌러 포커스가 다른 곳에 있으면 건드리지 않는다.
 */
function leaveNotice(button: HTMLButtonElement): void {
  if (document.activeElement !== button) return;
  document
    .querySelector<HTMLElement>("#preset-title")
    ?.focus({ preventScroll: true });
}

/** 알림 한 줄의 모양 */
const rowClass =
  "mt-2 flex flex-wrap items-center gap-2 rounded-sm border-l-2 border-warning bg-raised px-2 py-1";

/**
 * WebGL2가 없어 2D 분석으로 연 까닭. 링크 알림과 함께 뜰 수 있게 줄이 따로다. 브라우저가 바뀌지 않는
 * 동안 참이라 닫는 버튼이 없다.
 */
export function WebglNotice() {
  return (
    <div className="mx-auto max-w-[1440px] px-4">
      <div data-testid="webgl-notice" className={rowClass}>
        <span className="flex shrink-0 text-warning">
          <WarningIcon />
        </span>
        <p role="status" className="m-0 min-w-0 flex-1 basis-60 text-body">
          {t("webgl.unavailable")}
        </p>
      </div>
    </div>
  );
}

/**
 * 단계 띠와 본문 사이의 알림 한 줄(02-UI-SPEC "잘못된 링크"). 닫을 때까지 남는다. 알림이 읽히도록
 * status 영역은 늘 두고 글자만 넣는다. 알림이 없으면 높이를 차지하지 않는다.
 */
export function LinkNotice() {
  const notice = useSimStore((s) => s.linkNotice);
  const openDefault = useSimStore((s) => s.openDefault);
  const close = useSimStore((s) => s.closeLinkNotice);
  return (
    <div className="mx-auto max-w-[1440px] px-4">
      <div
        data-testid={notice ? "link-notice" : undefined}
        className={`transition-opacity duration-(--motion-base) ease-(--ease-standard) ${
          notice ? `${rowClass} opacity-100` : "opacity-0"
        }`}
      >
        {notice && (
          <span className="flex shrink-0 text-warning">
            <WarningIcon />
          </span>
        )}
        <p role="status" className="m-0 min-w-0 flex-1 basis-60 text-body">
          {notice ? t(MESSAGES[notice]) : ""}
        </p>
        {notice === "invalid" && (
          <button
            type="button"
            data-testid="link-open-default"
            onClick={(e) => {
              leaveNotice(e.currentTarget);
              openDefault();
            }}
            className={`${buttonClass} h-11 shrink-0 px-2 compact:h-7`}
          >
            {t("link.open_default")}
          </button>
        )}
        {notice && (
          <button
            type="button"
            aria-label={t("notice.close")}
            onClick={(e) => {
              leaveNotice(e.currentTarget);
              close();
            }}
            className={`press inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent p-0 text-ink hover:bg-panel compact:size-7 ${focusRing}`}
          >
            <CloseIcon />
          </button>
        )}
      </div>
    </div>
  );
}
