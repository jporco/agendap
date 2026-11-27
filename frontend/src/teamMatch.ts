import { searchText as fold } from "./searchText.ts";

export function teamMatches(parts: string[], query: string) {
  const text = fold(query.trim());
  if (!text) return true;
  return parts.some((part) => fold(part).includes(text));
}
