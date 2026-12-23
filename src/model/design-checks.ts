import { MAX_JOINT_PINS, MIN_JOINT_PINS } from "./design-commands.js";
import type { Design } from "./design.js";
import { fabFootprint, wireable } from "./fab-library.js";
import { fitsOnTile } from "./placed-components.js";
import type { Joint, RouteResult, Tile } from "./route-result.js";

/** Why parts cannot stay as they are, by part id */
export function partProblems(design: Design, faces: readonly Tile[]): Map<string, string> {
  const problems = new Map<string, string>();
  for (const part of design.parts) {
    const place = fitsOnTile(design, faces, part);
    const cables = wireable(part.footprint);
    if (!place.ok) problems.set(part.id, place.reason);
    else if (!cables.ok) problems.set(part.id, cables.reason);
  }
  return problems;
}

/** Why the design cannot be routed yet, as a sentence, or null */
export function routeBlocker(design: Design, faces: readonly Tile[]): string | null {
  if (design.parts.length === 0) return "There are no parts yet.";
  const [problem] = partProblems(design, faces);
  if (problem) return problemSentence(...problem);
  return hasNetToRoute(design) ? null : "No two pads are on the same net yet.";
}

export function problemSentence(part: string, reason: string): string {
  if (reason.startsWith("overlaps")) return `${part} ${reason}.`;
  return /^(off|too)/.test(reason) ? `${part} is ${reason}.` : `${part}: ${reason}.`;
}

function hasNetToRoute({ parts, pads }: Design): boolean {
  const footprints = new Map(parts.map((p) => [p.id, fabFootprint(p.footprint)]));
  const count = new Map<string, number>();
  for (const { part, pad, net } of pads) {
    const copies = footprints.get(part)?.pads.filter((p) => p.name === pad).length ?? 0;
    count.set(net, (count.get(net) ?? 0) + copies);
  }
  return [...count.values()].some((n) => n >= 2);
}

export function cableLength({ nets }: RouteResult): number {
  return nets.reduce((sum, n) => sum + n.length, 0);
}

/** Connector sizes a joint takes, none if even the smallest is too long */
export function pinChoices({ maxPins }: Joint): number[] {
  const most = Math.min(maxPins, MAX_JOINT_PINS);
  return Array.from({ length: Math.max(0, most - MIN_JOINT_PINS + 1) }, (_, i) => MIN_JOINT_PINS + i);
}

/** The pins chosen for a joint, null while they are automatic */
export function pinsOf(design: Design, joint: number): number | null {
  return design.jointPins[joint] ?? null;
}

/** What the router takes for a joint without a choice: a pin for each net that tiles share, as far as they fit */
export function autoPins(design: Design, { maxPins }: Joint): number {
  return Math.max(MIN_JOINT_PINS, Math.min(sharedNets(design), maxPins, MAX_JOINT_PINS));
}

function sharedNets({ parts, pads }: Design): number {
  const tileOf = new Map(parts.map((p) => [p.id, p.tile]));
  const tiles = new Map<string, Set<number | undefined>>();
  for (const { part, net } of pads) tiles.set(net, (tiles.get(net) ?? new Set()).add(tileOf.get(part)));
  return [...tiles.values()].filter((on) => on.size > 1).length;
}

/** Lowers pin counts the joints no longer have room for, to automatic where no connector fits */
export function fitJointPins(design: Design, joints: readonly Joint[]): Design {
  const jointPins = design.jointPins.slice(0, joints.length).map((pins, i) => {
    const { maxPins } = joints[i]!;
    return pins === null || maxPins < MIN_JOINT_PINS ? null : Math.min(pins, maxPins);
  });
  const same = jointPins.length === design.jointPins.length && jointPins.every((pins, i) => pins === design.jointPins[i]);
  return same ? design : { ...design, jointPins };
}
