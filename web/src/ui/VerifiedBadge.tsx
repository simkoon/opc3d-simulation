import { Tooltip } from "radix-ui";
import { VERIFICATION_DOC_URL } from "../config";
import { t } from "../i18n/t";
import { CheckIcon } from "./icons";
import { focusRing } from "./ParamRow";

// 헤더 오른쪽의 "검증됨" 표시와 검증 근거 링크(D-18). 앱 안에는 검증 표나 수치를 그리지 않는다.
// 근거는 README의 Validation 절에 있고, 링크는 빌드가 https 주소를 정했을 때만 그린다.

export function VerifiedBadge() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Tooltip.Provider delayDuration={100}>
        <Tooltip.Root>
          <Tooltip.Trigger asChild>
            <button
              type="button"
              data-testid="verified-badge"
              className={`press inline-flex min-h-11 cursor-help items-center gap-1 rounded-sm border-0 bg-transparent p-0 text-label font-semibold text-ink compact:min-h-7 ${focusRing}`}
            >
              <CheckIcon />
              {t("app.verified.badge")}
            </button>
          </Tooltip.Trigger>
          <Tooltip.Portal>
            <Tooltip.Content
              side="bottom"
              align="end"
              sideOffset={4}
              className="z-10 max-w-[280px] rounded-sm border border-line-control bg-raised px-2 py-1 text-label text-ink"
            >
              {t("app.verified.tooltip")}
            </Tooltip.Content>
          </Tooltip.Portal>
        </Tooltip.Root>
      </Tooltip.Provider>
      {VERIFICATION_DOC_URL ? (
        <a
          data-testid="verified-link"
          href={VERIFICATION_DOC_URL}
          target="_blank"
          rel="noopener"
          className={`inline-flex min-h-11 items-center rounded-sm text-label font-semibold text-accent underline underline-offset-2 compact:min-h-7 ${focusRing}`}
        >
          {t("app.verified.link")}
          <span className="sr-only">{t("app.verified.new_tab")}</span>
        </a>
      ) : null}
    </div>
  );
}
