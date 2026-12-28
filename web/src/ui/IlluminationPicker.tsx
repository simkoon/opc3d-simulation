import { RadioGroup, Tooltip } from "radix-ui";
import type { ShapeGroup, SourceShape } from "../compute/types";
import { t } from "../i18n/t";
import { selectShape, useSimStore } from "../store/simStore";
import { ShapeIcon } from "./icons";
import { focusRing } from "./ParamRow";

// 이어 붙인 토글 모양의 라디오. Tooltip.Trigger가 data-state를 덮어쓰므로 선택 모양은
// aria-checked로 칠한다.
const itemClass = `press flex cursor-pointer items-center justify-center border border-r-0 border-line-control bg-panel py-0 first:rounded-l-sm last:rounded-r-sm last:border-r hover:bg-raised aria-checked:border-accent aria-checked:bg-accent aria-checked:font-semibold aria-checked:text-on-accent ${focusRing}`;
const shapeClass = `${itemClass} h-14 flex-col px-0 text-label text-ink-secondary compact:h-10`;
const orientClass = `${itemClass} h-11 px-2 text-body text-ink compact:h-7`;

/** 방향을 고를 수 있는 형태. 한 묶음에 형태가 둘인 것들이다. */
type Oriented = Exclude<SourceShape, "conventional" | "annular">;

/** 카탈로그가 오기 전의 자리. 기본 형태에는 방향 줄이 없다. */
export function IlluminationSkeleton() {
  return (
    <div
      data-testid="illumination-skeleton"
      aria-hidden="true"
      className="h-14 rounded-sm bg-panel compact:h-10"
    />
  );
}

/**
 * 조명 고르기: 묶음 네 칸과, 형태가 둘인 묶음의 방향 두 칸. 목록과 묶음은 코어의 광학
 * 카탈로그에서 온다. 묶음을 다시 고르면 그 묶음에서 마지막으로 고른 방향이 돌아온다.
 */
export function IlluminationPicker() {
  const info = useSimStore((s) => s.opticsInfo);
  const shape = useSimStore(selectShape);
  const memory = useSimStore((s) => s.shapeMemory);
  const setShape = useSimStore((s) => s.setShape);
  if (!info || !shape) return <IlluminationSkeleton />;

  const current = info.shapes.find((s) => s.id === shape);
  const groups = [...new Set(info.shapes.map((s) => s.group))];
  /** 묶음을 누르면 고를 형태. 아이콘의 점 배치도 이것을 따른다. */
  const shapeOf = (group: ShapeGroup): SourceShape | undefined =>
    current?.group === group
      ? current.id
      : (memory[group] ?? info.shapes.find((s) => s.group === group)?.id);
  const orients = info.shapes.filter((s) => s.group === current?.group);

  return (
    <div
      id="illumination-group"
      data-region="illumination"
      className="flash flex flex-col gap-1 [--flash-inset:-4px] [--flash-radius:4px]"
    >
      <Tooltip.Provider delayDuration={100} disableHoverableContent>
        <RadioGroup.Root
          aria-label={t("illum.group")}
          value={current?.group ?? ""}
          onValueChange={(value) => {
            const group = groups.find((g) => g === value);
            const next = group && shapeOf(group);
            if (next) setShape(next);
          }}
          className="grid grid-cols-4"
        >
          {groups.map((group) => {
            const icon = shapeOf(group);
            return (
              <Tooltip.Root key={group}>
                <Tooltip.Trigger asChild>
                  <RadioGroup.Item
                    value={group}
                    data-testid={`illum-${group}`}
                    aria-describedby={`illum-desc-${group}`}
                    className={shapeClass}
                  >
                    {icon && <ShapeIcon id={icon} />}
                    <span>{t(`illum.${group}`)}</span>
                  </RadioGroup.Item>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                  <Tooltip.Content
                    side="top"
                    sideOffset={4}
                    collisionPadding={8}
                    className="z-10 max-w-[240px] rounded-sm border border-line-control bg-raised px-2 py-1 text-label text-ink"
                  >
                    {t(`illum.${group}.desc`)}
                  </Tooltip.Content>
                </Tooltip.Portal>
              </Tooltip.Root>
            );
          })}
        </RadioGroup.Root>
      </Tooltip.Provider>
      {/* 툴팁이 닫혀 있어도 라디오의 설명은 남아야 한다. */}
      {groups.map((group) => (
        <span key={group} id={`illum-desc-${group}`} className="sr-only">
          {t(`illum.${group}.desc`)}
        </span>
      ))}
      {orients.length > 1 && (
        <RadioGroup.Root
          aria-label={t("orient.group")}
          value={shape}
          onValueChange={(value) => {
            const next = orients.find((s) => s.id === value);
            if (next) setShape(next.id);
          }}
          className="grid grid-cols-2"
        >
          {orients.map((s) => (
            <RadioGroup.Item
              key={s.id}
              value={s.id}
              data-testid={`orient-${s.id}`}
              className={orientClass}
            >
              {t(`orient.${s.id as Oriented}`)}
            </RadioGroup.Item>
          ))}
        </RadioGroup.Root>
      )}
    </div>
  );
}
