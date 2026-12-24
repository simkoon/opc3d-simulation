import { formatIntensity } from "./i18n/format";
import { t } from "./i18n/t";
import { aerialIndex, aerialLut } from "./render/lut";
import { getAerial, useSimStore } from "./store/simStore";
import { Heatmap } from "./ui/Heatmap";

export function App() {
  const status = useSimStore((s) => s.status);
  const stats = useSimStore((s) => s.stats);
  const meta = useSimStore((s) => s.meta);
  const resultVersion = useSimStore((s) => s.resultVersion);

  const failed = status === "engine-failed";
  const crashed = status === "engine-crashed";

  const statusText =
    status === "engine-loading"
      ? t("status.loading_engine")
      : status === "computing-first"
        ? t("status.computing")
        : "";

  return (
    <div className="min-h-screen bg-page text-body text-ink">
      <header className="bg-secondary px-6 py-4">
        <h1 data-testid="app-title" className="m-0 text-heading font-semibold">
          {t("app.title")}
        </h1>
        <p className="m-0 text-body text-ink-secondary">{t("app.subtitle")}</p>
      </header>

      <main className="px-6 py-6">
        {failed || crashed ? (
          <section role="alert" className="max-w-[480px] text-error">
            <h2 className="m-0 text-heading font-semibold">
              {failed
                ? t("engine.failed.heading")
                : t("engine.crashed.heading")}
            </h2>
            <p className="m-0 mt-2 text-body">
              {failed ? t("engine.failed.body") : t("engine.crashed.body")}
            </p>
          </section>
        ) : (
          <section className="flex max-w-[480px] flex-col gap-3">
            <div>
              <h2 className="m-0 text-body font-semibold">
                {t("panel.aerial.title")}
              </h2>
              <p className="m-0 text-body text-ink-secondary">
                {t("panel.aerial.subtitle")}
              </p>
            </div>
            <p
              aria-live="polite"
              className="m-0 min-h-[21px] text-body text-ink-secondary"
            >
              {statusText}
            </p>
            <Heatmap
              testId="plot-aerial"
              getData={getAerial}
              width={meta?.display_grid[0] ?? 0}
              height={meta?.display_grid[1] ?? 0}
              lut={aerialLut}
              toIndex={aerialIndex}
              version={resultVersion}
            />
            <div className="bg-secondary px-4 py-3">
              <div className="text-label font-semibold text-ink-secondary">
                {t("stats.center")}
              </div>
              <div
                data-testid="stat-center"
                className="text-display font-semibold"
              >
                {stats ? formatIntensity(stats.center) : ""}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
