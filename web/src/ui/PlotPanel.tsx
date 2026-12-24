import type { ReactNode } from "react";
import type { Meta } from "../compute/types";
import { toneText } from "../i18n/presets";
import { t } from "../i18n/t";

interface PlotPanelProps {
  title: string;
  subtitle: string;
  /** 제목 줄 오른쪽 끝의 상태 슬롯("계산 중…"). 너비가 고정이라 제목이 밀리지 않는다. */
  slot?: ReactNode;
  /** 정사각 플롯(`Heatmap`) */
  plot: ReactNode;
  /** 플롯 아래 자리: 마스크 패널은 톤 타일, aerial 패널은 통계 타일 */
  below: ReactNode;
}

// 마스크 패널과 aerial 패널이 같은 구조와 같은 플롯 크기를 쓰게 하는 틀이다(D-01).
export function PlotPanel({
  title,
  subtitle,
  slot,
  plot,
  below,
}: PlotPanelProps) {
  return (
    <section className="flex w-full min-w-0 flex-col gap-3">
      <div className="flex min-h-12 items-start justify-between gap-2">
        <div>
          <h2 className="m-0 text-body font-semibold">{title}</h2>
          <p className="m-0 text-body text-ink-secondary">{subtitle}</p>
        </div>
        <div className="min-h-5 w-[120px] shrink-0">{slot}</div>
      </div>
      {plot}
      {below}
    </section>
  );
}

/** 마스크 패널 아래의 톤 타일. 톤은 프리셋마다 고정이라 글자로만 보인다(D-08). */
export function ToneTile({ tone }: { tone: Meta["tone"] | null }) {
  return (
    <div data-testid="mask-tone" className="bg-secondary px-4 py-2">
      <div className="text-label font-semibold text-ink-secondary">
        {t("tone.label")}
      </div>
      <div className="text-body font-semibold text-ink">
        {tone ? toneText(tone) : ""}
      </div>
    </div>
  );
}
