/**
 * Mastery Rank maths, from the Warframe Wiki's Mastery Rank page and Module:MasteryRank.
 *
 * Mastery points per item, for ranking it to 30:
 *  - 6,000: warframes, companions, archwings, K-Drive decks, the Plexus, necramechs
 *  - 3,000: weapons, including kitgun chambers, Zaw strikes, amp prisms, sentinel and
 *    archwing weapons
 *  - 1,500 per Railjack or Drifter Intrinsic rank; Star Chart nodes vary; Junctions 1,000
 * Kuva, Tenet and Coda weapons, the Paracesis and necramechs can go past 30 to 40 with
 * Forma (4,000 and 8,000); a "mastered" mark means rank 30 and a "rank 40" mark the rest.
 *
 * Rank N needs 2,500 × N² points up to MR 30 (2,250,000). Each Legendary rank after that
 * needs another 147,500.
 */

import type { FrameGroup, WeaponGroup } from "@/lib/wf/types";

/** Mastery per rank gained: 200 for frame-like gear, 100 for weapons. */
export const FRAME_RANK_MASTERY = 200;
export const WEAPON_RANK_MASTERY = 100;
export const INTRINSIC_RANK_MASTERY = 1500;

const MR30 = 2500 * 30 * 30;
const LEGENDARY_STEP = 147500;

/**
 * Mastery for ranking an item to `rank`: 30 gives 6,000 (frame-like) or 3,000 (weapon); 40,
 * for items that can go that far, gives 8,000 or 4,000.
 */
export function itemMastery(
  group: FrameGroup | WeaponGroup,
  kind: "warframe" | "weapon",
  rank = 30,
) {
  // K-Drive decks are filed with weapons but rank like a frame
  const perRank =
    kind === "warframe" || group === "kdrive" ? FRAME_RANK_MASTERY : WEAPON_RANK_MASTERY;
  return perRank * rank;
}

/** Points needed to reach a rank (0 for unranked). Ranks above 30 are Legendary. */
export function pointsForRank(rank: number) {
  if (rank <= 30) return 2500 * rank * rank;
  return MR30 + (rank - 30) * LEGENDARY_STEP;
}

export function rankForPoints(points: number) {
  if (points >= MR30) return 30 + Math.floor((points - MR30) / LEGENDARY_STEP);
  return Math.floor(Math.sqrt(points / 2500));
}

const TITLES = [
  "Initiate",
  "Novice",
  "Disciple",
  "Seeker",
  "Hunter",
  "Eagle",
  "Tiger",
  "Dragon",
  "Sage",
];

export function rankTitle(rank: number) {
  if (rank <= 0) return "Unranked";
  if (rank > 30) return `Legendary ${rank - 30}`;
  if (rank === 28) return "Master";
  if (rank === 29) return "Middle Master";
  if (rank === 30) return "True Master";
  const name = TITLES[Math.floor((rank - 1) / 3)];
  const tier = (rank - 1) % 3;
  return tier === 0 ? name : `${tier === 1 ? "Silver" : "Gold"} ${name}`;
}

/** Display label: "MR 24" or "L3". */
export function rankLabel(rank: number) {
  return rank > 30 ? `L${rank - 30}` : `MR ${rank}`;
}
