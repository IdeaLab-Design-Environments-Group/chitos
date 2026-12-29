export const PWR_COLOUR = "#ff0000";
export const GND_COLOUR = "#222222";

/** For added nets, in order */
export const NET_PALETTE: readonly string[] = [
  "#1f6feb", // blue
  "#16a34a", // green
  "#9333ea", // purple
  "#0891b2", // teal
  "#db2777", // magenta
  "#65a30d", // olive
  "#7c3aed", // violet
  "#0369a1", // deep blue
  "#15803d", // deep green
  "#a21caf", // plum
];

/** First unused palette colour. Wraps by count once all are taken. */
export function nextNetColour(taken: Iterable<string>): string {
  const used = new Set<string>();
  for (const c of taken) used.add(c.toLowerCase());
  for (const c of NET_PALETTE) {
    if (!used.has(c.toLowerCase())) return c;
  }
  return NET_PALETTE[used.size % NET_PALETTE.length]!;
}
