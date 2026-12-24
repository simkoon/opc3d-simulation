import type { Meta, PresetId, PresetInfo } from "../compute/types";
import { formatDim } from "./format";
import { t } from "./t";

// 프리셋 id를 사전 문구로 옮긴다. 프리셋이 늘면 이 switch가 컴파일 오류로 알려 준다.

export function presetName(id: PresetId): string {
  switch (id) {
    case "dense_ls":
      return t("preset.dense_ls.name");
    case "iso_line":
      return t("preset.iso_line.name");
    case "line_end":
      return t("preset.line_end.name");
    case "contact_array":
      return t("preset.contact_array.name");
    case "l_shape":
      return t("preset.l_shape.name");
    default: {
      const unreachable: never = id;
      return unreachable;
    }
  }
}

export function presetDescription(id: PresetId): string {
  switch (id) {
    case "dense_ls":
      return t("preset.dense_ls.desc");
    case "iso_line":
      return t("preset.iso_line.desc");
    case "line_end":
      return t("preset.line_end.desc");
    case "contact_array":
      return t("preset.contact_array.desc");
    case "l_shape":
      return t("preset.l_shape.desc");
    default: {
      const unreachable: never = id;
      return unreachable;
    }
  }
}

/** 기준점(+)이 패턴의 어느 점인지 말하는 문구 */
export function presetAnchor(id: PresetId): string {
  switch (id) {
    case "dense_ls":
      return t("preset.dense_ls.anchor");
    case "iso_line":
      return t("preset.iso_line.anchor");
    case "line_end":
      return t("preset.line_end.anchor");
    case "contact_array":
      return t("preset.contact_array.anchor");
    case "l_shape":
      return t("preset.l_shape.anchor");
    default: {
      const unreachable: never = id;
      return unreachable;
    }
  }
}

/** 톤 문구. 톤은 프리셋마다 고정이고 코어가 정한다(D-08). */
export function toneText(tone: Meta["tone"]): string {
  switch (tone) {
    case "bright_field":
      return t("tone.bright_field");
    case "dark_field":
      return t("tone.dark_field");
    default: {
      const unreachable: never = tone;
      return unreachable;
    }
  }
}

/** 프리셋의 읽기 전용 고정 치수 한 줄. 숫자는 카탈로그의 fixed에서만 온다. */
export function fixedText(preset: PresetInfo): string {
  switch (preset.id) {
    case "dense_ls":
    case "iso_line":
      return t("fixed.line_extent");
    case "line_end":
      return t("fixed.line_end.length", {
        len: formatDim(preset.fixed.line_length_nm),
      });
    case "contact_array":
      return t("fixed.contact.shape");
    case "l_shape":
      return t("fixed.l_shape.arms", {
        v: formatDim(preset.fixed.arm_vertical_nm),
        h: formatDim(preset.fixed.arm_horizontal_nm),
      });
    default: {
      const unreachable: never = preset.id;
      return unreachable;
    }
  }
}
