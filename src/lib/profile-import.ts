/**
 * Import progress from a player's public Warframe profile, the same data the in-game profile
 * screen shows. Digital Extremes serves it at api.warframe.com by account ID (a 24-character
 * hex code); there is no lookup by name. Field names follow WFCD's profile-parser.
 *
 *  - LoadOutInventory.XPInfo: affinity earned on every item ever levelled, by game ID, kept
 *    after an item is sold. Mastery comes at rank 30, and rank 40 where an item allows it.
 *  - Missions: Star Chart nodes completed, by node ID; Tier 1 is the Steel Path.
 *  - PlayerSkills: Railjack and Drifter Intrinsic ranks.
 *  - PlayerLevel: the player's Mastery Rank.
 * The profile doesn't list what a player currently owns, so imports set mastery marks only.
 */

import type { WarframeItem, WeaponItem } from "./wf/types";

export const PROFILE_URL = "https://api.warframe.com/cdn/getProfileViewingData.php";

/** Starts the server's error message when the profile service refuses the server's request. */
export const PROFILE_BLOCKED = "[profile-blocked]";

export function profileUrl(accountId: string) {
  return `${PROFILE_URL}?playerId=${accountId}`;
}

/** An account ID is 24 hex characters; pull one out of whatever was pasted (a log line, a URL). */
export function findAccountId(text: string) {
  return /\b[0-9a-f]{24}\b/i.exec(text)?.[0]?.toLowerCase() ?? null;
}

export type ProfileSnapshot = {
  displayName: string;
  masteryRank: number;
  /** Item game ID -> affinity. */
  xp: Record<string, number>;
  /** Node ID -> 1 cleared, 3 cleared on the Steel Path too. */
  missions: Record<string, number>;
  /** Saved under the same keys as the Arsenal's Intrinsics tracker. */
  intrinsics: Record<string, number>;
};

const INTRINSIC_KEYS: Record<string, string> = {
  LPS_TACTICAL: "Tactical",
  LPS_PILOTING: "Piloting",
  LPS_GUNNERY: "Gunnery",
  LPS_ENGINEERING: "Engineering",
  LPS_COMMAND: "Command",
  LPS_DRIFT_COMBAT: "drifter:Combat",
  LPS_DRIFT_RIDING: "drifter:Riding",
  LPS_DRIFT_OPPORTUNITY: "drifter:Opportunity",
  LPS_DRIFT_ENDURANCE: "drifter:Endurance",
};

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Keep only what the Arsenal uses from the raw profile response. */
export function parseProfile(raw: unknown): ProfileSnapshot {
  const result = rec(list(rec(raw).Results)[0]);
  if (!Object.keys(result).length) throw new Error("That profile came back empty.");

  const xp: Record<string, number> = {};
  for (const entry of list(rec(result.LoadOutInventory).XPInfo)) {
    const o = rec(entry);
    if (typeof o.ItemType === "string" && typeof o.XP === "number") {
      xp[o.ItemType] = Math.max(xp[o.ItemType] ?? 0, o.XP);
    }
  }

  const missions: Record<string, number> = {};
  for (const entry of list(result.Missions)) {
    const o = rec(entry);
    const tag = typeof o.Tag === "string" ? o.Tag : typeof o.type === "string" ? o.type : "";
    if (!tag) continue;
    // A Steel Path clear needs the normal clear first, so it sets both
    missions[tag] = (missions[tag] ?? 0) | (o.Tier === 1 ? 3 : 1);
  }

  const intrinsics: Record<string, number> = {};
  const skills = rec(result.PlayerSkills);
  for (const [raw, key] of Object.entries(INTRINSIC_KEYS)) {
    const rank = skills[raw];
    if (typeof rank === "number" && rank > 0) intrinsics[key] = Math.min(10, Math.floor(rank));
  }

  return {
    displayName: typeof result.DisplayName === "string" ? result.DisplayName : "",
    masteryRank: typeof result.PlayerLevel === "number" ? result.PlayerLevel : 0,
    xp,
    missions,
    intrinsics,
  };
}

/** Affinity needed for a rank: 1,000 × rank² for frame-like gear, 500 × rank² for weapons. */
export function affinityForRank(
  item: Pick<WarframeItem | WeaponItem, "kind" | "group">,
  rank: number,
) {
  const frameLike = item.kind === "warframe" || item.group === "kdrive";
  return (frameLike ? 1000 : 500) * rank * rank;
}

export type ImportResult = {
  /** In the shape importBackup merges, so an import never removes existing marks. */
  backup: {
    data: {
      owned: {
        slug: string;
        name: string;
        kind: "warframe" | "weapon";
        owned: boolean;
        mastered: boolean;
        rank40?: boolean;
      }[];
      intrinsics: Record<string, number>;
      starChart: Record<string, number>;
    };
  };
  mastered: number;
  rank40: number;
  nodes: number;
};

/** Turn a profile into Arsenal marks for the items and nodes the site knows. */
export function profileToMarks(
  profile: ProfileSnapshot,
  items: (WarframeItem | WeaponItem)[],
  nodeIds: Set<string>,
): ImportResult {
  const owned: ImportResult["backup"]["data"]["owned"] = [];
  let rank40 = 0;
  for (const item of items) {
    const xp = profile.xp[item.uniqueName] ?? 0;
    if (xp < affinityForRank(item, 30)) continue;
    const at40 = item.maxRank >= 40 && xp >= affinityForRank(item, 40);
    if (at40) rank40++;
    owned.push({
      slug: item.slug,
      name: item.name,
      kind: item.kind,
      owned: false,
      mastered: true,
      ...(at40 ? { rank40: true } : {}),
    });
  }
  const starChart: Record<string, number> = {};
  for (const [id, bits] of Object.entries(profile.missions)) {
    if (nodeIds.has(id)) starChart[id] = bits;
  }
  return {
    backup: { data: { owned, intrinsics: profile.intrinsics, starChart } },
    mastered: owned.length,
    rank40,
    nodes: Object.keys(starChart).length,
  };
}
