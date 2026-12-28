import { Popover } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "../i18n/t";
import { linkQuery } from "../state/urlSync";
import { selectAnswered, useSimStore, whenAnswered } from "../store/simStore";
import { CheckIcon } from "./icons";
import { focusRing } from "./ParamRow";

/** 복사했다는 표시가 남는 시간(ms) */
const COPIED_MS = 2000;

/** 버튼 아래의 상자. 자동 복사가 거부됐거나 링크를 만들 수 없는 상태다. */
type Box = { kind: "failed"; url: string } | { kind: "unavailable" };

/**
 * 헤더의 "링크 복사"(APP-03). 주소창의 글자가 아니라 지금 상태로 만든 주소를 복사한다. 모르는 키와
 * 해시는 싣지 않는다. 결과의 음성 알림은 `onAnnounce`로 넘긴다.
 */
export function ShareLink({
  onAnnounce,
}: {
  onAnnounce: (text: string) => void;
}) {
  const ready = useSimStore((s) => s.catalog !== null && s.opticsInfo !== null);
  // 계산할 수 없는 값이 있으면 받는 사람이 빈 화면을 본다.
  const blocked = useSimStore((s) => s.violations.length > 0);
  const [copied, setCopied] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const messageId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const reset = () => {
    window.clearTimeout(timer.current);
    setCopied(false);
    onAnnounce("");
  };

  const copy = async () => {
    if (!ready) return;
    // 답을 기다리는 동안의 위반은 앞 값의 것이다. 지금 값의 답을 보고 정한다.
    // 기다릴 것이 없으면 누른 그 자리에서 복사한다. 클립보드 권한이 누른 순간에 묶인 브라우저가 있다.
    if (!selectAnswered(useSimStore.getState())) await whenAnswered();
    const state = useSimStore.getState();
    const query = linkQuery(state, []);
    if (query === null) return;
    if (state.violations.length > 0) {
      reset();
      setBox({ kind: "unavailable" });
      onAnnounce(t("share.unavailable"));
      return;
    }
    const url = `${location.origin}${location.pathname}${query}`;
    try {
      // 보안 연결이 아니면 navigator.clipboard가 없어 여기서 던진다.
      await navigator.clipboard.writeText(url);
    } catch {
      reset();
      setBox({ kind: "failed", url });
      return;
    }
    reset();
    setBox(null);
    setCopied(true);
    onAnnounce(t("share.copied_sr"));
    timer.current = window.setTimeout(reset, COPIED_MS);
  };

  return (
    <Popover.Root
      open={box !== null}
      onOpenChange={(open) => {
        if (open) return;
        setBox(null);
        onAnnounce("");
      }}
    >
      <Popover.Anchor asChild>
        <button
          ref={button}
          type="button"
          data-testid="share-copy"
          aria-disabled={!ready || blocked ? "true" : undefined}
          onClick={copy}
          className={`press inline-flex h-11 w-28 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-sm border border-line-control bg-panel p-0 text-body whitespace-nowrap text-ink hover:bg-raised aria-disabled:cursor-default aria-disabled:border-dashed aria-disabled:text-ink-secondary aria-disabled:hover:bg-panel compact:h-7 ${focusRing}`}
        >
          {copied ? (
            <>
              <CheckIcon />
              {t("share.copied")}
            </>
          ) : (
            t("share.copy")
          )}
        </button>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          data-testid="share-fallback"
          aria-labelledby={messageId}
          side="bottom"
          align="end"
          sideOffset={4}
          collisionPadding={8}
          // 주소를 선택해 두어 바로 복사할 수 있게 한다.
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            input.current?.focus();
            input.current?.select();
          }}
          // 닫으면 버튼으로 돌아간다. 바깥의 다른 컨트롤을 눌러 닫았으면 그 포커스를 빼앗지 않는다.
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            const at = document.activeElement;
            if (!at || at === document.body) button.current?.focus();
          }}
          // 버튼을 다시 누르면 상자를 닫지 않고 다시 복사한다.
          onInteractOutside={(e) => {
            if (button.current?.contains(e.target as Node)) e.preventDefault();
          }}
          className="z-10 flex w-[320px] max-w-[calc(100vw-16px)] flex-col gap-1 rounded-sm border border-line-control bg-raised p-2 text-body text-ink transition-opacity duration-(--motion-base) ease-(--ease-standard) starting:opacity-0"
        >
          <p id={messageId} className="m-0">
            {t(box?.kind === "failed" ? "share.failed" : "share.unavailable")}
          </p>
          {box?.kind === "failed" && (
            <input
              ref={input}
              readOnly
              value={box.url}
              aria-label={t("share.url_aria")}
              aria-describedby={messageId}
              onFocus={(e) => e.currentTarget.select()}
              className={`h-11 w-full min-w-0 rounded-sm border border-line-control bg-page px-2 py-0 text-body text-ink compact:h-7 ${focusRing}`}
            />
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
