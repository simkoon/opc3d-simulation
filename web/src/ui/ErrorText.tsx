import type { ParamField, Violation } from "../compute/types";
import { violationMessage } from "../i18n/errors";
import { t } from "../i18n/t";
import { useControlSpecs } from "../store/simStore";
import type { FieldErrors } from "./Controls";
import { WarningIcon } from "./icons";

// 문장은 사전 템플릿과 코어가 준 숫자 params로만 만들고 React 텍스트 노드로 그린다(T-01-14).

/** 입력의 aria-describedby가 가리키는 오류 문장의 id */
export const errorTextId = (field: ParamField): string =>
  `control-${field}-error-text`;

/** 위반이 난 컨트롤 바로 아래의 문장. 같은 컨트롤에 위반이 둘 이상이면 문장이 둘 이상이다. */
export function ErrorText({
  field,
  violations,
}: {
  field: ParamField;
  violations: Violation[];
}) {
  const specs = useControlSpecs();
  return (
    <div
      id={errorTextId(field)}
      data-testid={`control-${field}-error`}
      className="flex flex-col gap-1 pb-1 text-body text-error"
    >
      {violations.map((v, i) => (
        // 코어가 준 순서가 곧 순서이고 목록이 바뀌면 통째로 다시 그린다.
        // biome-ignore lint/suspicious/noArrayIndexKey: 위반에는 안정 id가 없다
        <p key={i} className="m-0 flex gap-1">
          {/* 첫 줄의 글자 높이에 아이콘을 맞춘다. */}
          <span className="flex h-5 shrink-0 items-center">
            <WarningIcon />
          </span>
          <span>{violationMessage(v, specs)}</span>
        </p>
      ))}
    </div>
  );
}

/** 위반 목록에서 컨트롤별 오류 요소를 만든다. field가 null인 위반은 배지로만 알린다. */
export function buildFieldErrors(violations: Violation[]): FieldErrors {
  const byField = new Map<ParamField, Violation[]>();
  for (const v of violations) {
    if (v.field === null) continue;
    const list = byField.get(v.field) ?? [];
    list.push(v);
    byField.set(v.field, list);
  }
  const out: FieldErrors = {};
  for (const [field, list] of byField) {
    out[field] = {
      id: errorTextId(field),
      node: <ErrorText field={field} violations={list} />,
    };
  }
  return out;
}

/**
 * 계산되지 않음 배지: 경고 아이콘, 상태 글자, 첫 위반 문장, 위반이 더 있으면 "외 n건".
 * 마스크 패널에도 같은 배지가 붙으므로 testId로 두 배지를 구분한다.
 */
export function NotComputedBadge({
  violations,
  testId = "badge-not-computed",
}: {
  violations: Violation[];
  testId?: string;
}) {
  const specs = useControlSpecs();
  const first = violations[0];
  if (!first) return null;
  const more = violations.length - 1;
  return (
    <div
      data-testid={testId}
      className="flex max-w-[90%] flex-col gap-1 rounded-sm border border-error bg-raised px-4 py-2 text-error"
    >
      <div className="flex items-center gap-1 text-label font-semibold">
        <WarningIcon />
        <span>{t("status.not_computed")}</span>
      </div>
      <p className="m-0 text-body text-ink">
        {violationMessage(first, specs)}
        {more > 0 && (
          <span className="text-ink-secondary">
            {" "}
            {t("status.not_computed_more", { n: String(more) })}
          </span>
        )}
      </p>
    </div>
  );
}
