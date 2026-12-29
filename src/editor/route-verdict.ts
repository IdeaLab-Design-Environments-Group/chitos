import type { RouteResult } from "../schema/route-result.js";

/** ok to build, incomplete if all that is wrong is that pads are left out */
export type Verdict = "ok" | "incomplete" | "failed";

/** Such as "3 of 26", or null when every pad is joined to its net */
export function padsLeftOut({ verification: { nets } }: RouteResult): string | null {
  const pads = nets.reduce((sum, n) => sum + n.terminals, 0);
  const left = nets.reduce((sum, n) => sum + n.terminals - n.reached, 0);
  return left > 0 ? `${left} of ${pads}` : null;
}

export function verdictOf(result: RouteResult): Verdict {
  const { ok, shorts } = result.verification;
  if (ok) return "ok";
  return shorts.length === 0 && padsLeftOut(result) !== null ? "incomplete" : "failed";
}
