import { ko } from "./ko";

type Dict = typeof ko;
export type Key = keyof Dict;

// 문자열이면 인자 없음, (p) => string 이면 p를 받는다. 모양은 사전에서 유도된다.
type Args<K extends Key> = Dict[K] extends (p: infer P) => string
  ? [params: P]
  : [];

export function t<K extends Key>(key: K, ...args: Args<K>): string {
  const entry: string | ((p: never) => string) = ko[key];
  if (typeof entry === "function") {
    return (entry as (p: unknown) => string)(args[0]);
  }
  return entry;
}
