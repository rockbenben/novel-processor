import { inspectNovelSource } from "./novelUtils";

export function run({ source }: { source: string }) {
  return source ? inspectNovelSource(source) : null;
}
