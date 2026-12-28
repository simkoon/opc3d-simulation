import type { ParamField } from "../compute/types";
import type { Key } from "./t";

/** 컨트롤 필드를 사전 키로 옮긴다. 필드가 늘면 이 switch가 컴파일 오류로 알려 준다. */
export function fieldKey(field: ParamField): Key {
  switch (field) {
    case "pitch":
      return "field.pitch";
    case "cd":
      return "field.cd";
    case "gap":
      return "field.gap";
    case "na":
      return "field.na";
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}
