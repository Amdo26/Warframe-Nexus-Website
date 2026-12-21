/**
 * Star Chart mastery. Clearing a node's main objective for the first time gives a fixed amount
 * of mastery, which differs by node and is zero for many (Lua, the Void, Kuva Fortress...).
 * Beating a Junction's specter gives 1,000. The Steel Path versions pay the same again.
 *
 * No item feed carries these values; the wiki's Module:Missions/data lists every node with its
 * MasteryExp, kept current by its editors (it already has Update 45's Fornax and Perita nodes).
 */

export const STAR_CHART_URL = "https://wiki.warframe.com/w/Module:Missions/data?action=raw";

export type ChartNode = {
  /** Game ID, e.g. SolNode94; also the key progress is saved under. */
  id: string;
  name: string;
  planet: string;
  type: string;
  mastery: number;
  junction: boolean;
};

/** Each node is one line of the module: `{ Name = "Apollodorus", Planet = "Mercury", ... },` */
export function parseStarChart(lua: string): ChartNode[] {
  const nodes: ChartNode[] = [];
  const seen = new Set<string>();
  for (const line of lua.split("\n")) {
    if (!/^\s*\{\s*Name\s*=/.test(line)) continue;
    const field = (key: string) => {
      const m = new RegExp(`\\b${key}\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|(-?[\\d.]+))`).exec(line);
      return m ? (m[1] ?? m[2] ?? "") : "";
    };
    const id = field("InternalName");
    const mastery = Number(field("MasteryExp")) || 0;
    if (!id || mastery <= 0 || seen.has(id)) continue;
    seen.add(id);
    const type = field("Type");
    nodes.push({
      id,
      name: field("Name"),
      planet: field("Planet") || "Other",
      type,
      mastery,
      junction: /junction/i.test(type),
    });
  }
  if (nodes.length < 50) throw new Error("Star Chart data looks incomplete");
  return nodes;
}

/** Saved progress per node: bit 1 = cleared, bit 2 = cleared on the Steel Path. */
export const CLEARED = 1;
export const STEEL_PATH = 2;

export type ChartTotals = {
  nodes: { done: number; total: number; mastery: number; maxMastery: number };
  junctions: { done: number; total: number };
  steel: { mastery: number; maxMastery: number };
};

/** Mastery earned and available, split the way the in-game profile splits it. */
export function chartTotals(nodes: ChartNode[], progress: Record<string, number>): ChartTotals {
  const t: ChartTotals = {
    nodes: { done: 0, total: 0, mastery: 0, maxMastery: 0 },
    junctions: { done: 0, total: 0 },
    steel: { mastery: 0, maxMastery: 0 },
  };
  for (const n of nodes) {
    const bits = progress[n.id] ?? 0;
    if (n.junction) {
      t.junctions.total++;
      if (bits & CLEARED) t.junctions.done++;
    } else {
      t.nodes.total++;
      if (bits & CLEARED) t.nodes.done++;
    }
    t.nodes.maxMastery += n.mastery;
    t.steel.maxMastery += n.mastery;
    if (bits & CLEARED) t.nodes.mastery += n.mastery;
    if (bits & STEEL_PATH) t.steel.mastery += n.mastery;
  }
  return t;
}
