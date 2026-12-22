import { countTextLines } from "@/app/utils/textUtils";
import { reorderChaptersByTitle, splitInlineChapterTitles, formatNovelText } from "./novelUtils";
import { createProtectedConverter } from "@/app/components/protectedRuleManager/createProtectedConverter";
import type { Conversion } from "@/app/components/protectedRuleManager/createProtectedConverter";

export type RunSummary = { beforeLines: number; afterLines: number; beforeChars: number; afterChars: number };

const buildRunSummary = (before: string, after: string): RunSummary => ({
  beforeLines: countTextLines(before),
  afterLines: countTextLines(after),
  beforeChars: before.length,
  afterChars: after.length,
});

type Request = { source: string } & (
  | { action: "format"; options: Parameters<typeof formatNovelText>[1]; conversion?: Conversion }
  | { action: "split" | "reorder" }
);

export function chapters(source: string, action: "split" | "reorder") {
  const result = action === "split" ? { output: splitInlineChapterTitles(source), chapters: 0 } : reorderChaptersByTitle(source);
  // An unchanged split or missing headings leaves the previous result intact.
  // Do not clone the entire source back to the page for these notifications.
  if (action === "split" ? result.output === source : !result.chapters) {
    return { output: "", summary: null, chapters: 0 };
  }
  return { ...result, summary: buildRunSummary(source, result.output) };
}

export async function run(request: Request, converter?: (input: string) => string) {
  const { source, action } = request;
  if (action !== "format") return chapters(source, action);
  const { conversion, options } = request;
  const convert = converter ?? (conversion && await createProtectedConverter(conversion.options, conversion.rules));
  const output = await formatNovelText(convert ? convert(source) : source, options);
  return { output, summary: buildRunSummary(source, output), chapters: 0 };
}
