import { violationMessage } from "./i18n/errors";
import { t } from "./i18n/t";
import { aerialIndex, aerialLut } from "./render/lut";
import { getAerial, retryEngine, useSimStore } from "./store/simStore";
import { Controls } from "./ui/Controls";
import { EngineError } from "./ui/EngineError";
import { buildFieldErrors, NotComputedBadge } from "./ui/ErrorText";
import { Heatmap } from "./ui/Heatmap";
import { Stats } from "./ui/Stats";

function Spinner() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      className="shrink-0 motion-safe:animate-spin"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M8 1.5a6.5 6.5 0 1 1-6.5 6.5" />
    </svg>
  );
}

export function App() {
  const status = useSimStore((s) => s.status);
  const showComputing = useSimStore((s) => s.showComputing);
  const stats = useSimStore((s) => s.stats);
  const meta = useSimStore((s) => s.meta);
  const violations = useSimStore((s) => s.violations);
  const fatalMessage = useSimStore((s) => s.fatalMessage);
  const resultVersion = useSimStore((s) => s.resultVersion);

  const failed = status === "engine-failed";
  const crashed = status === "engine-crashed";

  // 위반은 다음 응답이 올 때까지 남는다. 응답을 기다리는 동안 배지가 깜빡이지 않는다.
  const notComputed = violations.length > 0;
  const hasData = resultVersion > 0;
  const reason = notComputed ? violationMessage(violations[0]) : "";

  // 상태 슬롯: 재계산은 150ms 뒤에만, 첫 계산 전의 상태는 바로 보인다.
  const computingText = t("status.computing");
  const slot =
    showComputing || status === "computing-first" ? (
      <span
        data-testid="status-computing"
        className="flex items-center gap-1 text-label text-ink-secondary"
      >
        <Spinner />
        {computingText}
      </span>
    ) : status === "engine-loading" ? (
      <span className="text-label text-ink-secondary">
        {t("status.loading_engine")}
      </span>
    ) : null;

  // 스크린 리더에는 계산 완료와 계산되지 않음만 알린다.
  const announcement = notComputed
    ? t("status.not_computed_sr", { reason })
    : status === "ready"
      ? t("status.done_sr")
      : "";

  return (
    <div className="min-h-screen bg-page text-body text-ink">
      <header className="bg-secondary px-6 py-4">
        <h1 data-testid="app-title" className="m-0 text-heading font-semibold">
          {t("app.title")}
        </h1>
        <p className="m-0 text-body text-ink-secondary">{t("app.subtitle")}</p>
      </header>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <main className="flex flex-col gap-6 px-4 py-6 min-[900px]:px-6 xl:flex-row xl:gap-8">
        <aside className="w-full max-w-[480px] xl:w-80 xl:shrink-0">
          <Controls fieldErrors={buildFieldErrors(violations)} />
        </aside>

        {failed || crashed ? (
          <EngineError
            kind={failed ? "failed" : "crashed"}
            details={fatalMessage}
            onRetry={retryEngine}
          />
        ) : (
          <section className="flex w-full max-w-[480px] flex-col gap-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="m-0 text-body font-semibold">
                  {t("panel.aerial.title")}
                </h2>
                <p className="m-0 text-body text-ink-secondary">
                  {t("panel.aerial.subtitle")}
                </p>
              </div>
              <div className="min-h-5 w-[120px] shrink-0">{slot}</div>
            </div>
            <Heatmap
              testId="plot-aerial"
              getData={getAerial}
              width={meta?.display_grid[0] ?? 0}
              height={meta?.display_grid[1] ?? 0}
              lut={aerialLut}
              toIndex={aerialIndex}
              version={resultVersion}
              dimmed={notComputed}
              badge={
                notComputed && hasData ? (
                  <NotComputedBadge violations={violations} />
                ) : null
              }
              empty={
                notComputed ? (
                  <>
                    <p className="m-0 font-semibold text-ink">
                      {t("empty.heading")}
                    </p>
                    <p className="m-0">{t("empty.body", { reason })}</p>
                  </>
                ) : (
                  <p className="m-0">{t("empty.initial")}</p>
                )
              }
            />
            <Stats stats={stats} stale={notComputed} />
          </section>
        )}
      </main>
    </div>
  );
}
