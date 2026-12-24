import { RadioGroup } from "radix-ui";
import { presetDescription, presetName, toneText } from "../i18n/presets";
import { t } from "../i18n/t";
import { useSimStore } from "../store/simStore";

const focusRing =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

function Skeleton() {
  return (
    <div
      data-testid="presets-skeleton"
      aria-hidden="true"
      className="flex flex-col gap-2"
    >
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="h-14 w-full bg-secondary" />
      ))}
    </div>
  );
}

// 프리셋 목록, 톤, 고정 치수는 코어의 카탈로그가 정한다. 카탈로그 순서대로 그린다.
// 톤은 프리셋마다 고정이고 화면에 글자로 보이며 전환 스위치는 없다(D-08).
export function PresetPicker() {
  const catalog = useSimStore((s) => s.catalog);
  const preset = useSimStore((s) => s.scenario.preset);
  const setPreset = useSimStore((s) => s.setPreset);

  return (
    <section aria-labelledby="preset-title" className="flex flex-col gap-2">
      <h2 id="preset-title" className="m-0 text-body font-semibold">
        {t("preset.group")}
      </h2>
      {!catalog ? (
        <Skeleton />
      ) : (
        <RadioGroup.Root
          aria-labelledby="preset-title"
          value={preset}
          onValueChange={(value) => {
            const next = catalog.find((p) => p.id === value);
            if (next) setPreset(next.id);
          }}
          className="flex flex-col gap-2"
        >
          {catalog.map((p) => (
            <RadioGroup.Item
              key={p.id}
              value={p.id}
              data-testid={`preset-radio-${p.id}`}
              className={`flex min-h-11 w-full cursor-pointer items-start gap-3 border border-line-control bg-page px-3 py-2 text-left data-[state=checked]:border-2 data-[state=checked]:border-accent ${focusRing}`}
            >
              <span
                aria-hidden="true"
                className="mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border border-line-control"
              >
                <RadioGroup.Indicator className="block size-2 rounded-full bg-accent" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-body font-semibold text-ink">
                  {presetName(p.id)}
                </span>
                <span className="text-body text-ink-secondary">
                  {presetDescription(p.id)}
                </span>
                <span
                  data-testid={`preset-tone-${p.id}`}
                  className="text-label text-ink-secondary"
                >
                  {toneText(p.tone)}
                </span>
              </span>
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      )}
    </section>
  );
}
