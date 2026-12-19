/*
 * Combinations: a layer that joins two features of the same base, with the code that only makes sense when a
 * project has both (see "Combinations" in docs/layers.md). Its name is the two features in alphabetical order, joined by
 * "+": solid/prettier+tailwindcss joins solid/prettier and solid/tailwindcss. The name is all that says what it
 * joins; its start.json needs nothing of its own.
 */
import { NAME } from "./name.ts";

export const JOIN = "+";

/**
 * The two features a combination name joins, e.g. ["prettier", "tailwindcss"] for prettier+tailwindcss; undefined
 * for a name that is not a combination's. Two names only, each a valid NAME, different, in alphabetical order.
 */
export function joinedFeatures(name: string): [string, string] | undefined {
  const parts = name.split(JOIN);
  if (parts.length !== 2) return undefined;
  const [a, b] = parts as [string, string];
  return NAME.test(a) && NAME.test(b) && a < b ? [a, b] : undefined;
}

/** Whether the name has the form of a combination's, right or wrong: it holds a "+". */
export function looksLikeCombination(name: string): boolean {
  return name.includes(JOIN);
}

/** The combination name of two features, in alphabetical order: combinationName("b", "a") is "a+b". */
export function combinationName(a: string, b: string): string {
  return a < b ? `${a}${JOIN}${b}` : `${b}${JOIN}${a}`;
}

/**
 * Why a name with a "+" is not a valid combination name, for error messages; undefined if it is one.
 * Names the right spelling when only the order is wrong.
 */
export function combinationProblem(name: string): string | undefined {
  if (joinedFeatures(name) !== undefined) return undefined;
  const parts = name.split(JOIN);
  if (parts.length === 2 && parts.every((part) => NAME.test(part)) && parts[0] !== parts[1]) {
    return `a combination names its two features in alphabetical order: ${combinationName(parts[0]!, parts[1]!)}`;
  }
  return `a combination is two different features joined by "${JOIN}", e.g. prettier${JOIN}tailwindcss`;
}
