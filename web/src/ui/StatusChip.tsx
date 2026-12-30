import type { ReactNode } from "react";
import type { Quality } from "../compute/types";
import { t } from "../i18n/t";
import { useSimStore } from "../store/simStore";
import { Spinner, WarningIcon } from "./icons";

// 높이를 20px로 고정해, 테두리가 있는 상태와 없는 상태가 제목 줄을 밀지 않는다. 테두리를 투명하게
// 두어 자리를 맞추지 않는 것은 강제 색 모드에서 투명한 테두리가 그려지기 때문이다. 평소의 "최종 결과"는
// 패널의 오른쪽 끝에 붙은 조용한 글자이고, 잠깐 보이는 상태일수록 눈에 띈다.
// 장면 위에서는(`fit`) 칩이 오른쪽 위에 붙어 있어 폭이 변해도 밀리는 것이 없고, 글자만큼만 넓다.
const BASE =
  "flex h-5 shrink-0 items-center gap-1 rounded-sm text-label whitespace-nowrap";

interface Look {
  /** 글자 색과 테두리 */
  tone: string;
  body: ReactNode;
}

function look(
  notComputed: boolean,
  computing: boolean,
  quality: Quality | null,
): Look {
  if (notComputed) {
    return {
      tone: "justify-end text-error",
      body: (
        <>
          <WarningIcon />
          {t("status.not_computed")}
        </>
      ),
    };
  }
  if (computing) {
    return {
      tone: "justify-end text-ink-secondary",
      body: (
        <span data-testid="status-computing" className="flex gap-1">
          <Spinner />
          {t("status.computing")}
        </span>
      ),
    };
  }
  if (quality === "preview") {
    return {
      tone: "justify-center border border-dashed border-line-control text-ink",
      body: t("status.preview"),
    };
  }
  if (quality === "final") {
    return {
      tone: "justify-end text-ink-secondary",
      body: t("status.final"),
    };
  }
  return { tone: "", body: null };
}

/**
 * aerial 패널 제목 줄의 상태 칩(02-UI-SPEC "미리보기와 최종"). 위에 있는 것이 우선이다:
 * 계산되지 않음, 계산 중, 미리보기, 최종 결과. 색이 아니라 글자로 구분하고, 미리보기만 점선 테두리를
 * 두른다. 첫 결과 전에도 자리를 잡아 둔다.
 *
 * `data-quality`는 칩의 글자와 무관하게 지금 그려진 결과의 등급이다. 스크린 리더 알림은 App의
 * live 영역 하나가 맡으므로 여기서는 알리지 않는다.
 */
export function StatusChip({
  fit = false,
}: {
  /** 폭을 글자에 맞춘다. 2D 패널의 제목 줄에서는 끈다(고정 폭 112px). */
  fit?: boolean;
}) {
  const notComputed = useSimStore((s) => s.violations.length > 0);
  const computing = useSimStore(
    (s) => s.showComputing || s.status === "computing-first",
  );
  const quality = useSimStore((s) => s.resultQuality);
  const { tone, body } = look(notComputed, computing, quality);
  // 미리보기의 점선 테두리에 글자가 붙지 않게 한다.
  const dashed = !notComputed && !computing && quality === "preview";
  const width = fit ? `w-fit ${dashed ? "px-1" : ""}` : "w-28";
  return (
    <div
      data-testid="result-status"
      data-quality={quality ?? undefined}
      className={`${BASE} ${width} ${tone}`}
    >
      {body}
    </div>
  );
}
