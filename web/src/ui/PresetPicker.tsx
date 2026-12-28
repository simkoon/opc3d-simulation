import { RadioGroup, Tooltip } from "radix-ui";
import { presetDescription, presetName, toneText } from "../i18n/presets";
import { t } from "../i18n/t";
import { useSimStore } from "../store/simStore";
import { PresetIcon } from "./icons";
import { focusRing } from "./ParamRow";

/** 아이콘 다섯 칸과 이름 줄의 자리. */
function Skeleton() {
  return (
    <div
      data-testid="presets-skeleton"
      aria-hidden="true"
      className="flex flex-col gap-1"
    >
      <div className="grid grid-cols-5 gap-1">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-12 rounded-sm bg-panel compact:h-10" />
        ))}
      </div>
      <div className="h-5 w-24 rounded-sm bg-panel" />
    </div>
  );
}

const itemClass = `press flex h-12 cursor-pointer items-center justify-center rounded-sm border border-line-control bg-panel p-0 text-ink-secondary hover:bg-raised aria-checked:border-2 aria-checked:border-accent aria-checked:bg-accent-soft aria-checked:text-accent compact:h-10 ${focusRing}`;

// 프리셋 목록과 톤은 코어의 카탈로그가 정한다. 카탈로그 순서대로 아이콘 한 줄에 놓는다.
// 고른 프리셋의 이름과 톤은 아래에 글자로 남는다. 톤은 프리셋마다 고정이고 전환 스위치는 없다(D-08).
export function PresetPicker() {
  const catalog = useSimStore((s) => s.catalog);
  const preset = useSimStore((s) => s.scenario.preset);
  const setPreset = useSimStore((s) => s.setPreset);
  const selected = catalog?.find((p) => p.id === preset);

  return (
    <section
      id="preset-group"
      data-region="preset"
      aria-labelledby="preset-title"
      className="flash flex flex-col gap-1 [--flash-inset:-4px] [--flash-radius:4px]"
    >
      {/* 링크 알림의 버튼이 사라질 때 포커스를 옮겨 오는 곳이다. */}
      <h2
        id="preset-title"
        tabIndex={-1}
        className={`m-0 text-body font-semibold ${focusRing}`}
      >
        {t("preset.group")}
      </h2>
      {!catalog ? (
        <Skeleton />
      ) : (
        <Tooltip.Provider delayDuration={100} disableHoverableContent>
          <RadioGroup.Root
            aria-labelledby="preset-title"
            value={preset}
            onValueChange={(value) => {
              const next = catalog.find((p) => p.id === value);
              if (next) setPreset(next.id);
            }}
            className="grid grid-cols-5 gap-1"
          >
            {catalog.map((p) => (
              <Tooltip.Root key={p.id}>
                {/* Tooltip.Trigger는 data-state를 덮어쓰므로 선택 모양은 aria-checked로 칠한다. */}
                <Tooltip.Trigger asChild>
                  <RadioGroup.Item
                    value={p.id}
                    data-testid={`preset-radio-${p.id}`}
                    aria-label={presetName(p.id)}
                    aria-describedby={`preset-desc-${p.id}`}
                    className={itemClass}
                  >
                    <PresetIcon id={p.id} />
                  </RadioGroup.Item>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side="top"
                    sideOffset={4}
                    collisionPadding={8}
                    className="z-10 max-w-[240px] rounded-sm border border-line-control bg-raised px-2 py-1 text-label text-ink"
                  >
                    <span className="block font-semibold">
                      {presetName(p.id)}
                    </span>
                    <span className="block text-ink-secondary">
                      {presetDescription(p.id)}
                    </span>
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            ))}
          </RadioGroup.Root>
          {selected && (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-body font-semibold text-ink">
                {presetName(selected.id)}
              </span>
              <span
                data-testid={`preset-tone-${selected.id}`}
                className="text-label text-ink-secondary"
              >
                {toneText(selected.tone)}
              </span>
            </div>
          )}
          {/* 툴팁이 닫혀 있어도 라디오의 설명은 남아야 한다. */}
          {catalog.map((p) => (
            <span key={p.id} id={`preset-desc-${p.id}`} className="sr-only">
              {presetDescription(p.id)}
            </span>
          ))}
        </Tooltip.Provider>
      )}
    </section>
  );
}
