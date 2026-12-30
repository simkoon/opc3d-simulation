import type { ParamField, SourceShape } from "../compute/types";
import type { Key } from "./t";

/**
 * 컨트롤 필드를 사전 키로 옮긴다. 필드가 늘면 이 switch가 컴파일 오류로 알려 준다.
 * 라벨, 스크린 리더 이름, 오류 문장이 함께 쓴다.
 */
export function fieldKey(field: ParamField, shape?: SourceShape): Key {
  switch (field) {
    case "pitch":
      return "field.pitch";
    case "cd":
      return "field.cd";
    case "gap":
      return "field.gap";
    case "sigma_out":
      // 원형에는 안쪽 시그마가 없어 "바깥쪽"이라고 부르지 않는다.
      return shape === "conventional" ? "field.sigma" : "field.sigma_out";
    case "sigma_in":
      return "field.sigma_in";
    case "pole_angle":
      return "field.pole_angle";
    case "na":
      return "field.na";
    case "defocus":
      return "field.defocus";
    case "dose":
      return "field.dose";
    case "diffusion":
      return "field.diffusion";
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}
