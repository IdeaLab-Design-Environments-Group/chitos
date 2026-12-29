/** What the flat and folded views draw, before or after routing. */
import type { Joint, RoutedComponent, RouteResult, Tile } from "../schema/route-result.js";

export interface NetScene {
  faces: readonly Tile[];
  joints: readonly Joint[];
  components: readonly RoutedComponent[];
  /** Cables, holes and connectors, null until routed */
  result: RouteResult | null;
  /** CSS colour per net name */
  colors: Readonly<Record<string, string>>;
}
