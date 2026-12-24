import { t } from "../i18n/t";

interface EngineErrorProps {
  kind: "failed" | "crashed";
  /** 기술 정보로 보이는 치명 오류 메시지 */
  details: string | null;
  onRetry: () => void;
}

export function EngineError({ kind, details, onRetry }: EngineErrorProps) {
  const failed = kind === "failed";
  return (
    <section
      role="alert"
      data-testid="engine-error"
      className="flex max-w-[480px] flex-col gap-2 text-error"
    >
      <h2 className="m-0 text-heading font-semibold">
        {failed ? t("engine.failed.heading") : t("engine.crashed.heading")}
      </h2>
      <p className="m-0 text-body">
        {failed ? t("engine.failed.body") : t("engine.crashed.body")}
      </p>
      {failed && (
        <button
          type="button"
          data-testid="engine-retry"
          onClick={onRetry}
          className="h-10 self-start border border-accent bg-accent px-4 text-body font-semibold text-page focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
        >
          {t("engine.failed.retry")}
        </button>
      )}
      {details && (
        <details className="text-body text-ink-secondary">
          <summary className="cursor-pointer">
            {t("engine.failed.details")}
          </summary>
          <pre className="m-0 mt-2 whitespace-pre-wrap break-words text-label">
            {details}
          </pre>
        </details>
      )}
    </section>
  );
}
