/**
 * Turns an item's raw drop rows into the "Acquisition" panel. The rows come from the official
 * drop tables by way of WFCD, and need three corrections before they can be shown:
 *
 *  1. Some Fornax rows are filed under a route ("Lastbloom Lounge To Manifold 90-Bf
 *     (Assassination)") whose mission type is wrong. Each is a copy of a row that is also filed
 *     under its real mission, so the route rows are dropped.
 *  2. A few parts are linked to another item's blueprint (Penta to Carmine Penta, War to Broken
 *     War). Each row names what it drops, so rows that name something else are dropped.
 *  3. Items with no drops at all need a source from elsewhere; see item-sources.ts.
 */
import type { Acquisition, DropSource } from "./types";
import { EXTRA_SOURCES, headlineFor, knownSource } from "./item-sources";

const MISSIONS_PER_PART = 6;
const RELICS_PER_PART = 4;
export const UNKNOWN_SOURCE = "Source not listed yet";

const SKIP_PARTS =
  /^(orokin cell|alloy plate|ferrite|nano spores|salvage|polymer bundle|rubedo|argon crystal|control module|neural sensors|morphics|gallium|plastids?|neurodes|oxium|cryotic|tellurium|nitain extract|kuva|forma|circuits|hexenon|credits|detonite ampule|fieldron sample|mutagen sample|grokdrul|coprun|lucent teroglobe|voidgel orb|entrati lanthorn)$/i;

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown) {
  return typeof v === "string" ? v : "";
}
function num(v: unknown) {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** "Fornax/Lastbloom Lounge To Manifold 90-Bf (Assassination)": a route, not a mission. */
export function isRouteLabel(location: string) {
  return /^Fornax\/.+ To .+\(/i.test(location);
}

/** Does this row drop a part of this item, rather than of a similarly named one? */
export function dropsOwnPart(dropped: string, itemName: string, part: string) {
  if (!dropped) return true;
  const what = plain(dropped);
  const item = plain(itemName);
  if (what === item || what.startsWith(`${item} `)) return true;
  // Parts with names of their own: Broken War's "War Hilt", Dual Decurion's "Decurion Barrel"
  return part !== "Blueprint" && what.replace(/ blueprint$/, "") === plain(part);
}

const isRelic = (location: string) => /relic/i.test(location);
const withoutRotation = (location: string) => location.replace(/, Rotation [A-D]$/, "");

/** "Fornax/Mayhem (Mayhem)" -> "Mayhem, Fornax"; "Venus/Fossa (Assassination)" -> "Fossa, Venus (Assassination)". */
export function prettyLocation(location: string) {
  const loc = location.replace(/\s*\((Radiant|Exceptional|Flawless|Intact)\)/gi, "").trim();
  const m = /^([^/]+)\/(.+?)(?: \(([^()]+)\))?(, Rotation [A-D])?$/.exec(loc);
  if (!m || isRelic(loc)) return loc;
  const [, planet, node, mode, rotation = ""] = m;
  const circuit = /^Endless: (Tier \d+)/.exec(node);
  if (planet === "Duviri" && circuit) {
    return `The Circuit, ${circuit[1]}${/hard/i.test(node + mode) ? " (Steel Path)" : ""}${rotation}`;
  }
  return `${node}, ${planet}${mode && mode !== node ? ` (${mode})` : ""}${rotation}`;
}

function collectSources(o: Record<string, unknown>, itemName: string) {
  const sources: DropSource[] = [];
  for (const raw of arr(o.components)) {
    const part = str(rec(raw)?.name);
    if (!part || SKIP_PARTS.test(part)) continue;
    // One row per mission, at its best rotation, so rotations don't crowd out other missions
    const best = new Map<string, DropSource>();
    for (const row of arr(rec(raw)?.drops)) {
      const d = rec(row);
      const location = str(d?.location);
      if (!d || !location || /conclave/i.test(location) || isRouteLabel(location)) continue;
      if (!dropsOwnPart(str(d.type), itemName, part)) continue;
      const shown = prettyLocation(location);
      const chance = num(d.chance);
      const key = withoutRotation(shown);
      if (chance > (best.get(key)?.chance ?? -1)) {
        best.set(key, {
          part,
          location: shown,
          chance: chance || undefined,
          rarity: str(d.rarity) || undefined,
        });
      }
    }
    const ranked = [...best.values()].sort((a, b) => (b.chance ?? 0) - (a.chance ?? 0));
    const relics = ranked.some((s) => isRelic(s.location));
    sources.push(...ranked.slice(0, relics ? RELICS_PER_PART : MISSIONS_PER_PART));
  }
  return [...sources, ...(EXTRA_SOURCES[itemName] ?? [])];
}

/**
 * How often a row's roll comes up. Endless missions pay rotations in the order A, A, B, C, so
 * a C reward is one roll in four. Spy pays all three every run, and missions without rotations
 * pay every time.
 */
function rollRate(location: string) {
  const rotation = /, Rotation ([A-D])$/.exec(location)?.[1];
  if (!rotation || /\bspy\b/i.test(location)) return 1;
  return rotation === "A" ? 0.5 : 0.25;
}

/** The place that covers the most parts, then the one with the best odds per run. */
function bestPlace(sources: DropSource[]) {
  const places = new Map<string, { parts: Set<string>; odds: number }>();
  for (const s of sources) {
    const key = withoutRotation(s.location).replace(/ · .*standing$/, "");
    const p = places.get(key) ?? { parts: new Set<string>(), odds: 0 };
    p.parts.add(s.part);
    p.odds += (s.chance ?? 0) * rollRate(s.location);
    places.set(key, p);
  }
  return [...places].sort(
    (a, b) => b[1].parts.size - a[1].parts.size || b[1].odds - a[1].odds,
  )[0]?.[0];
}

function summarise(o: Record<string, unknown>, name: string, type: string, sources: DropSource[]) {
  const set = headlineFor(name);
  if (set) return set;
  const platinum = typeof o.marketCost === "number" ? o.marketCost : undefined;
  if (sources.some((s) => isRelic(s.location)))
    return o.vaulted === true ? "Vaulted · Relics" : "Relics";
  // The Circuit's normal track hands out Market blueprints at about 1%; it isn't where you get them
  const real = sources.filter((s) => !/^The Circuit, Tier/.test(s.location) || (s.chance ?? 0) > 5);
  if (!real.length) {
    const known = knownSource(name, type);
    if (known) return known;
    if (platinum) return `Market · ${platinum}p`;
    return sources.length ? "Market · blueprint" : UNKNOWN_SOURCE;
  }
  if (real.some((s) => /bounty|bounties/i.test(s.location))) return "Bounties";
  const place = bestPlace(real) ?? UNKNOWN_SOURCE;
  return place.length > 42 ? `${place.slice(0, 40)}…` : place;
}

export function parseAcquisition(o: Record<string, unknown>, name: string, type = ""): Acquisition {
  const intro = rec(o.introduced);
  const sources = collectSources(o, name);
  return {
    introduced: str(intro?.name) || undefined,
    releaseDate: str(intro?.date) || str(o.releaseDate) || undefined,
    vaulted: o.vaulted === true,
    marketCost: typeof o.marketCost === "number" ? o.marketCost : undefined,
    bpCost: typeof o.bpCost === "number" ? o.bpCost : undefined,
    sources,
    summary: summarise(o, name, type, sources),
  };
}
