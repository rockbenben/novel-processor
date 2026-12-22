import type { ConverterOptions } from "js-opencc";
import type { ProtectedRule } from "./types";

export async function createProtectedConverter(options: ConverterOptions, rules: readonly ProtectedRule[]) {
  const dictionary = rules.filter((rule) => rule.from && rule.to).map((rule) => [rule.from, rule.to]);
  const { createConverter } = await import("js-opencc");
  // An empty dictionary disables protection without triggering the Node dictionary loader.
  return createConverter(options, dictionary);
}

export interface Conversion {
  options: Parameters<typeof createProtectedConverter>[0];
  rules: Parameters<typeof createProtectedConverter>[1];
}
