"use client";

import { useMemo } from "react";
import { useLocalStorage } from "@/app/hooks/useLocalStorage";
import type { Direction, ProtectedRule } from "./types";

const emptyRules: ProtectedRule[] = [];

const isProtectedRule = (value: unknown): value is ProtectedRule =>
  value !== null && typeof value === "object" &&
  "from" in value && typeof value.from === "string" &&
  "to" in value && typeof value.to === "string";

export function useProtectedRules(direction: Direction): [ProtectedRule[], (rules: ProtectedRule[]) => void] {
  const [stored, setRules] = useLocalStorage<unknown>(`chinese-conversion-protectedRules-${direction}`, emptyRules);
  // Preserve well-formed drafts and leave the original storage alone until a rule is saved.
  const rules = useMemo(() => Array.isArray(stored) ? stored.filter(isProtectedRule) : emptyRules, [stored]);
  return [rules, setRules];
}
