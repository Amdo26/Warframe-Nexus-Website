import { createServerFn } from "@tanstack/react-start";
import type {
  Acquisition,
  CodexItem,
  DropSource,
  FrameGroup,
  MarketItem,
  MarketOrder,
  Platform,
  RecentOrder,
  RelicItem,
  RelicReward,
  WarframeItem,
  WeaponGroup,
  WeaponItem,
  WorldSnapshot,
} from "./types";
import { marketNameToSlug, normalizePlatform, slugify, worldPath } from "./format";
import { loadWorldTables, OFFICIAL_WORLD_URL, parseOfficialWorld } from "./official-world";
import { parseStarChart, STAR_CHART_URL } from "./star-chart";

type CacheEntry<T> = { at: number; data: T };
const cache = new Map<string, CacheEntry<unknown>>();

async function cached<T>(
  key: string,
  ttl: number,
  fn: () => Promise<T>,
  maxStale = Infinity,
): Promise<T> {
  const hit = cache.get(key) as CacheEntry<T> | undefined;
  if (hit && Date.now() - hit.at < ttl) return hit.data;
  try {
    const data = await fn();
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    // Serve old data during a short outage, but not forever: too-old data must show an error
    if (hit && Date.now() - hit.at < maxStale) return hit.data;
    throw err;
  }
}

async function getJson(url: string, headers?: Record<string, string>) {
  const res = await fetch(url, {
    // warframe.market answers 403 to Node's default "node" User-Agent, so name the client
    headers: { Accept: "application/json", "User-Agent": "nexus-warframe-companion", ...headers },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Upstream ${res.status} for ${url}`);
  return res.json() as Promise<unknown>;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function arr(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}
function str(v: unknown, fallback = "") {
  return typeof v === "string" ? v : fallback;
}
function num(v: unknown, fallback = 0) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function bool(v: unknown, fallback = false) {
  return typeof v === "boolean" ? v : fallback;
}

function rewardLabel(raw: unknown) {
  const r = rec(raw);
  if (!r) return "";
  const counted = arr(r.countedItems)
    .map((item) => {
      const it = rec(item);
      if (!it) return "";
      const count = num(it.count, 1);
      const name = str(it.type) || str(it.key);
      return count > 1 ? `${count} ${name}` : name;
    })
    .filter(Boolean);
  const items = arr(r.items)
    .map((item) => str(item))
    .filter(Boolean);
  const credits = num(r.credits);
  const bits = [...counted, ...items];
  if (credits) bits.push(`${credits.toLocaleString()} cr`);
  return bits.join(" · ") || "—";
}

function parseCycle(
  id: string,
  label: string,
  raw: unknown,
  stateOf: (o: Record<string, unknown>) => { state: string; stateLabel: string },
) {
  const o = rec(raw);
  if (!o) return null;
  const { state, stateLabel } = stateOf(o);
  return {
    id,
    label,
    state,
    stateLabel,
    expiry: str(o.expiry),
    activation: str(o.activation),
  };
}

function slimWorld(raw: unknown, platform: Platform): WorldSnapshot {
  const d = rec(raw) ?? {};
  const now = Date.now();

  const cycles = [
    parseCycle("cetus", "Cetus", d.cetusCycle, (o) => {
      const day = bool(o.isDay, str(o.state) === "day");
      return { state: day ? "day" : "night", stateLabel: day ? "Day" : "Night" };
    }),
    parseCycle("vallis", "Orb Vallis", d.vallisCycle, (o) => {
      const warm = bool(o.isWarm, str(o.state) === "warm");
      return { state: warm ? "warm" : "cold", stateLabel: warm ? "Warm" : "Cold" };
    }),
    parseCycle("cambion", "Cambion Drift", d.cambionCycle, (o) => {
      const state = str(o.state, "fass").toLowerCase();
      return { state, stateLabel: state === "vome" ? "Vome" : "Fass" };
    }),
    parseCycle("zariman", "Zariman", d.zarimanCycle, (o) => {
      const corpus = bool(o.isCorpus, str(o.state).toLowerCase() === "corpus");
      return {
        state: corpus ? "corpus" : "grineer",
        stateLabel: corpus ? "Corpus" : "Grineer",
      };
    }),
    parseCycle("duviri", "Duviri", d.duviriCycle, (o) => {
      const state = str(o.state, "joy");
      return { state, stateLabel: state.replace(/^\w/, (c) => c.toUpperCase()) };
    }),
    parseCycle("earth", "Earth", d.earthCycle, (o) => {
      const day = bool(o.isDay, str(o.state) === "day");
      return { state: day ? "day" : "night", stateLabel: day ? "Day" : "Night" };
    }),
  ].filter((c): c is NonNullable<typeof c> => Boolean(c && c.expiry));

  const news = arr(d.news)
    .map((item) => {
      const n = rec(item);
      if (!n || bool(n.mobileOnly)) return null;
      return {
        id: str(n.id),
        message: str(n.message),
        link: str(n.link),
        image: str(n.imageLink),
        date: str(n.date),
        update: bool(n.update),
        primeAccess: bool(n.primeAccess),
        stream: bool(n.stream),
      };
    })
    .filter((n): n is NonNullable<typeof n> => Boolean(n?.message))
    .slice(0, 14);

  const parseSortie = (rawS: unknown): WorldSnapshot["sortie"] => {
    const s = rec(rawS);
    if (!s) return null;
    const missions = [
      ...arr(s.variants).map((v) => {
        const m = rec(v) ?? {};
        return {
          node: str(m.node),
          type: str(m.missionType) || str(m.type),
          modifier: str(m.modifier) || undefined,
          modifierDescription: str(m.modifierDescription) || undefined,
        };
      }),
      ...arr(s.missions).map((v) => {
        const m = rec(v) ?? {};
        return {
          node: str(m.node),
          type: str(m.type) || str(m.missionType),
          modifier: str(m.modifier) || undefined,
        };
      }),
    ].filter((m) => m.node || m.type);
    if (!missions.length && !str(s.boss)) return null;
    return {
      id: str(s.id),
      boss: str(s.boss),
      faction: str(s.faction),
      expiry: str(s.expiry),
      missions,
    };
  };

  const traders = arr(d.voidTraders).length ? arr(d.voidTraders) : [d.voidTrader];
  const traderRaw = rec(traders[0]);
  const trader: WorldSnapshot["trader"] = traderRaw
    ? {
        character: str(traderRaw.character, "Baro Ki'Teer"),
        location: str(traderRaw.location),
        activation: str(traderRaw.activation),
        expiry: str(traderRaw.expiry),
        active:
          remainingLive(str(traderRaw.activation), str(traderRaw.expiry), now) &&
          now >= new Date(str(traderRaw.activation)).getTime(),
        inventory: arr(traderRaw.inventory).map((it) => {
          const o = rec(it) ?? {};
          return {
            item: str(o.item) || str(o.uniqueName),
            ducats: num(o.ducats),
            credits: num(o.credits),
          };
        }),
      }
    : null;

  const fissures = arr(d.fissures)
    .map((item) => {
      const f = rec(item) ?? {};
      const expiry = str(f.expiry);
      if (expiry && new Date(expiry).getTime() < now) return null;
      return {
        id: str(f.id),
        node: str(f.node),
        missionType: str(f.missionType),
        enemy: str(f.enemy),
        tier: str(f.tier),
        tierNum: num(f.tierNum),
        expiry,
        isHard: bool(f.isHard),
        isStorm: bool(f.isStorm),
      };
    })
    .filter((f): f is NonNullable<typeof f> => Boolean(f?.node));

  const invasions = arr(d.invasions)
    .map((item) => {
      const i = rec(item) ?? {};
      if (bool(i.completed)) return null;
      const attacker = rec(i.attacker) ?? {};
      const defender = rec(i.defender) ?? {};
      return {
        id: str(i.id),
        node: str(i.node),
        desc: str(i.desc),
        vsInfestation: bool(i.vsInfestation),
        completion: num(i.completion),
        attacker: {
          faction: str(attacker.faction),
          reward: rewardLabel(attacker.reward),
        },
        defender: {
          faction: str(defender.faction),
          reward: rewardLabel(defender.reward),
        },
      };
    })
    .filter((i): i is NonNullable<typeof i> => Boolean(i?.node));

  const nw = rec(d.nightwave);
  const nightwave = nw
    ? {
        season: num(nw.season),
        tag: str(nw.tag),
        expiry: str(nw.expiry),
        challenges: arr(nw.activeChallenges).map((c) => {
          const o = rec(c) ?? {};
          return {
            id: str(o.id),
            title: str(o.title),
            desc: str(o.desc),
            reputation: num(o.reputation),
            isDaily: bool(o.isDaily),
            isElite: bool(o.isElite),
            expiry: str(o.expiry),
          };
        }),
      }
    : null;

  const deals = arr(d.dailyDeals).map((item) => {
    const o = rec(item) ?? {};
    return {
      id: str(o.id),
      item: str(o.item),
      originalPrice: num(o.originalPrice),
      salePrice: num(o.salePrice),
      discount: num(o.discount),
      total: num(o.total),
      sold: num(o.sold),
      expiry: str(o.expiry),
    };
  });

  const events = arr(d.events)
    .map((item) => {
      const o = rec(item) ?? {};
      const expiry = str(o.expiry);
      if (expiry && new Date(expiry).getTime() < now) return null;
      return {
        id: str(o.id),
        description: str(o.description),
        node: str(o.node) || str(o.victimNode),
        expiry,
        health: typeof o.health === "number" ? o.health : undefined,
        faction: str(o.faction) || undefined,
      };
    })
    .filter((e): e is NonNullable<typeof e> => Boolean(e?.description));

  const sp = rec(d.steelPath);
  const reward = rec(sp?.currentReward);
  const steelPath =
    sp && reward
      ? { name: str(reward.name), cost: num(reward.cost), expiry: str(sp.expiry) }
      : null;

  const wanted = ["ostrons", "solaris united", "entrati", "the holdfasts", "cavia", "hex"];
  const syndicates = arr(d.syndicateMissions)
    .map((item) => {
      const o = rec(item) ?? {};
      const name = str(o.syndicate);
      if (!wanted.some((w) => name.toLowerCase().includes(w))) return null;
      const jobs = arr(o.jobs).map((j) => {
        const job = rec(j) ?? {};
        return {
          type: str(job.type),
          minMR: num(job.minMR ?? job.masteryReq),
          enemyLevels: arr(job.enemyLevels).map((n) => num(n)),
          standing: arr(job.standingStages).map((n) => num(n)),
          rewards: arr(job.rewardPool)
            .map((n) => str(n))
            .filter(Boolean)
            .slice(0, 8),
        };
      });
      return { syndicate: name, jobs };
    })
    .filter((s): s is NonNullable<typeof s> => Boolean(s?.jobs.length));

  const cons = rec(d.constructionProgress) ?? {};
  const duviri = rec(d.duviriCycle) ?? {};
  const choices = arr(duviri.choices);
  const pick = (key: string) => {
    const found = choices
      .map(rec)
      .find((c) => str(c?.categoryKey).includes(key) || str(c?.category) === key);
    return arr(found?.choices).map((c) => str(c));
  };

  return {
    timestamp: str(d.timestamp),
    platform,
    cycles,
    news,
    sortie: parseSortie(d.sortie),
    archonHunt: parseSortie(d.archonHunt),
    trader,
    fissures,
    invasions,
    nightwave,
    deals,
    events,
    steelPath,
    syndicates,
    construction: {
      fomorian: num(parseFloat(str(cons.fomorianProgress) || "0")),
      razorback: num(parseFloat(str(cons.razorbackProgress) || "0")),
    },
    duviriChoices: { normal: pick("NORMAL"), hard: pick("HARD") },
  };
}

function remainingLive(activation: string, expiry: string, now: number) {
  const end = new Date(expiry).getTime();
  const start = new Date(activation).getTime();
  if (!Number.isFinite(end)) return false;
  if (Number.isFinite(start) && now < start) return false;
  return end > now;
}

const SKIP_PARTS =
  /^(orokin cell|alloy plate|ferrite|nano spores|salvage|polymer bundle|rubedo|argon crystal|control module|neural sensors|morphics|gallium|plastids|neurodes|oxium|cryotic|tellurium|nitain extract|kuva|forma|circuits|hexenon|credits|detonite ampule|fieldron sample|mutagen sample|grokdrul|coprun|lucent teroglobe|voidgel orb|entrati lanthorn|plastid|salvage)$/i;

function slimLocation(loc: string) {
  return loc.replace(/\s*\((Radiant|Exceptional|Flawless|Intact)\)/gi, "").trim();
}

function scoreLocation(loc: string) {
  if (/relic/i.test(loc)) return 6;
  if (/bounty/i.test(loc)) return 5;
  if (/quest|simaris|chipper|kahl|saya/i.test(loc)) return 5;
  if (/assassination|onslaught|circuit|duviri/i.test(loc)) return 4;
  if (/lab|dojo|research/i.test(loc)) return 3;
  if (/skirmish|railjack|conclave/i.test(loc)) return 0;
  return 2;
}

function parseAcquisition(o: Record<string, unknown>, itemName: string): Acquisition {
  const intro = rec(o.introduced);
  const sources: DropSource[] = [];
  const seen = new Set<string>();

  for (const raw of arr(o.components)) {
    const c = rec(raw);
    if (!c) continue;
    const part = str(c.name);
    if (!part || SKIP_PARTS.test(part)) continue;
    const byLoc = new Map<string, { chance: number; rarity: string }>();
    for (const d of arr(c.drops)) {
      const dr = rec(d);
      if (!dr) continue;
      const loc = slimLocation(str(dr.location));
      if (!loc || /conclave/i.test(loc)) continue;
      const chance = num(dr.chance);
      const prev = byLoc.get(loc);
      if (!prev || chance > prev.chance) byLoc.set(loc, { chance, rarity: str(dr.rarity) });
    }
    const ranked = [...byLoc.entries()].sort((a, b) => b[1].chance - a[1].chance).slice(0, 4);
    for (const [location, v] of ranked) {
      const key = `${part}|${location}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push({
        part,
        location,
        chance: v.chance || undefined,
        rarity: v.rarity || undefined,
      });
    }
    if (sources.length >= 18) break;
  }

  const vaulted = bool(o.vaulted);
  const marketCost = typeof o.marketCost === "number" ? o.marketCost : undefined;
  const bpCost = typeof o.bpCost === "number" ? o.bpCost : undefined;
  const introduced = str(intro?.name) || undefined;
  const releaseDate = str(intro?.date) || str(o.releaseDate) || undefined;
  const preferred = sources.filter((s) => scoreLocation(s.location) > 0);
  const listed = preferred.length ? preferred : sources;

  let summary = "";
  const best = listed
    .slice()
    .sort((a, b) => scoreLocation(b.location) - scoreLocation(a.location))[0];
  if (listed.some((s) => /relic/i.test(s.location)))
    summary = vaulted ? "Vaulted · Relics" : "Relics";
  else if (listed.some((s) => /bounty/i.test(s.location))) summary = "Bounties";
  else if (best && scoreLocation(best.location) >= 3) {
    summary = best.location.length > 42 ? `${best.location.slice(0, 40)}…` : best.location;
  } else if (marketCost) summary = `Market · ${marketCost}p`;
  else if (listed.length && best) {
    const loc = best.location;
    summary = loc.length > 42 ? `${loc.slice(0, 40)}…` : loc;
  } else if (/umbra/i.test(itemName)) summary = "The Sacrifice quest";
  else summary = "Clan lab / quest";

  return { introduced, releaseDate, vaulted, marketCost, bpCost, sources: listed, summary };
}

/**
 * Game text carries markup for the in-game UI: <DT_SLASH_COLOR> style icon tags (the
 * element's name follows them anyway) and |DAMAGE| style slots the game fills with
 * numbers we don't have. Drop the tags; show an unfilled slot as "X".
 */
function cleanGameText(text: string) {
  return (
    text
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<[A-Z][A-Z0-9_]*>/g, "")
      // Key prompts the game draws as button icons
      .replace(/\|LEFT_ATTACK\|/g, "[Fire]")
      .replace(/\|RIGHT_ATTACK\|/g, "[Aim]")
      .replace(/\|[A-Z][A-Z0-9_]*\|/g, "X")
      .replace(/\s+/g, " ")
      .trim()
  );
}

const SLOT = /\|[A-Z][A-Z0-9_]*\|/;

const FRAME_GROUPS: Record<string, FrameGroup | undefined> = {
  Warframe: "warframe",
  Archwing: "archwing",
  Necramech: "necramech",
  Sentinel: "companion",
  Pets: "companion",
};

/**
 * Founders pack exclusives: no player can get them any more. They stay in the Codex but are
 * flagged, so the Arsenal leaves them out unless the player switches them on.
 */
const FOUNDERS = new Set([
  "/Lotus/Powersuits/Excalibur/ExcaliburPrime",
  "/Lotus/Weapons/Tenno/Pistol/LatoPrime",
  "/Lotus/Weapons/Tenno/Melee/LongSword/SkanaPrime",
]);

/** Frame companions that don't count toward mastery, checked against the in-game Equipment list. */
const NO_MASTERY = new Set(["/Lotus/Powersuits/Brysko/Hound/BryskoHoundSuit"]); // Laika

/** "Smeeta Kavat" -> "Kavat", "Helminth Charger" -> "Charger". */
function petKind(name: string) {
  return /(Kubrow|Kavat|Moa|Hound|Predasite|Vulpaphyla|Charger)$/i.exec(name)?.[1] ?? "Companion";
}

/** Pets, necramechs and a few gear pieces have no vendor in the data; say where they come from. */
const KNOWN_SOURCE: Record<string, string> = {
  Kubrow: "Incubator · Kubrow egg",
  Kavat: "Incubator · Kavat genetic code",
  Moa: "Fortuna · Legs",
  Hound: "Fortuna · Legs",
  Predasite: "Necralisk · Son",
  Vulpaphyla: "Necralisk · Son",
  Charger: "Helminth",
  Necramech: "Necraloid · Deimos",
  // By item name, where the data lists no vendor
  "Mote Prism": "Cetus · Quills (Onkko)",
  Feverspine: "Deimos · Necralisk",
};

function asWarframe(raw: unknown, wikiAbilities = new Map<string, string>()): WarframeItem | null {
  const o = rec(raw);
  if (!o) return null;
  const name = str(o.name);
  if (!name) return null;
  const rawType = str(o.type) || "Warframe";
  // Companions that come with a warframe (Khora's Venari and Venari Prime) are filed in
  // Pets.json as non-masterable "Warframe" entries, but they rank to 30 and give 6,000 mastery
  // each (wiki Mastery Rank Checklist).
  // Brysko's Laika is filed the same way but gives no mastery: the in-game Equipment list
  // doesn't include her, though the wiki checklist does.
  const frameCompanion =
    str(o.category) === "Pets" && rawType === "Warframe" && !NO_MASTERY.has(str(o.uniqueName));
  const group = frameCompanion ? "companion" : FRAME_GROUPS[rawType];
  if (!group) return null;
  // Not collectable: the Helminth system entry, mutagens and other pet parts
  if (o.masterable === false && !frameCompanion) return null;
  const type = frameCompanion
    ? companionKind(str(o.uniqueName))
    : rawType === "Pets"
      ? petKind(name)
      : rawType;
  const abilities = arr(o.abilities).map((a) => {
    if (typeof a === "string") return { name: a, description: "" };
    const ab = rec(a) ?? {};
    let description = str(ab.description);
    // Game text with an unfilled slot: the wiki's copy usually has it written out
    if (SLOT.test(description)) {
      const wiki =
        wikiAbilities.get(str(ab.uniqueName)) ??
        wikiAbilities.get(`name:${str(ab.name).toLowerCase()}`);
      if (wiki) description = wiki;
    }
    return { name: str(ab.name), description: cleanGameText(description).slice(0, 280) };
  });
  return {
    kind: "warframe",
    group,
    name,
    slug: slugify(name),
    uniqueName: str(o.uniqueName),
    description: cleanGameText(str(o.description)).slice(0, 400),
    health: num(o.health),
    shield: num(o.shield),
    armor: num(o.armor),
    power: num(o.power),
    sprint: num(o.sprintSpeed ?? o.sprint),
    masteryReq: num(o.masteryReq),
    // Necramechs rank to 40 with Forma; the data only flags weapons (maxLevelCap)
    maxRank: group === "necramech" ? 40 : num(o.maxLevelCap) || 30,
    founders: FOUNDERS.has(str(o.uniqueName)) || undefined,
    polarities: arr(o.polarities)
      .map((p) => str(p))
      .filter(Boolean),
    aura: str(o.aura) || undefined,
    isPrime: bool(o.isPrime) || /prime/i.test(name),
    imageName: str(o.imageName),
    abilities,
    passive: cleanGameText(str(o.passiveDescription)) || undefined,
    type,
    acquisition: frameCompanion
      ? { ...parseAcquisition(o, name), summary: frameCompanionSource(str(o.uniqueName), name) }
      : withKnownSource(parseAcquisition(o, name), type),
  };
}

/** ".../Powersuits/Khora/Kavat/..." -> "Kavat"; ".../Brysko/Hound/..." -> "Hound". */
function companionKind(path: string) {
  return /\/(Kubrow|Kavat|Moa|Hound|Predasite|Vulpaphyla)\//i.exec(path)?.[1] ?? "Companion";
}

/** ".../Powersuits/Khora/..." -> "Comes with Khora" (or Khora Prime for a Prime companion). */
function frameCompanionSource(path: string, name: string) {
  const frame = /\/Powersuits\/([^/]+)\//.exec(path)?.[1];
  if (!frame) return "Comes with its warframe";
  return `Comes with ${frame}${/prime/i.test(name) ? " Prime" : ""}`;
}

function withKnownSource(acquisition: Acquisition, type: string): Acquisition {
  const source = KNOWN_SOURCE[type];
  return source && !acquisition.sources.length ? { ...acquisition, summary: source } : acquisition;
}

const KEEP_DAMAGE = [
  "impact",
  "puncture",
  "slash",
  "heat",
  "cold",
  "electricity",
  "toxin",
  "blast",
  "radiation",
  "gas",
  "magnetic",
  "viral",
  "corrosive",
  "void",
  "tau",
  "true",
];

/**
 * Modular gear gives mastery through one part each: an amp's prism, a K-Drive's deck, a
 * kitgun's chamber (shared by its primary and secondary forms). Track that part and skip the
 * rest. WFCD marks every amp part, and the Infested kitgun chambers, as non-masterable, so
 * those are recognised by their path ("Barrel") rather than the flag.
 */
function modularPart(
  o: Record<string, unknown>,
): { group: WeaponGroup; category: string; type: string } | "skip" | null {
  const type = str(o.type);
  const path = str(o.uniqueName);
  if (type === "Amp") {
    return /Barrel/.test(path) ? { group: "amp", category: "Amp", type: "Amp prism" } : "skip";
  }
  if (type === "K-Drive Component") {
    return o.masterable ? { group: "kdrive", category: "K-Drive", type: "K-Drive deck" } : "skip";
  }
  // Infested kitgun parts are filed as "Pistol" in Misc.json; real pistols such as the
  // Spectra Vandal (path ".../CorpusModularPistol/...") are not in Misc
  const infestedKitPart = type === "Pistol" && str(o.category) === "Misc" && /Modular/.test(path);
  if (type === "Kitgun Component" || infestedKitPart) {
    return /\/Barrels?\//.test(path)
      ? { group: "kitgun", category: "Kitgun", type: "Kitgun chamber" }
      : "skip";
  }
  return null;
}

function asWeapon(raw: unknown): WeaponItem | null {
  const o = rec(raw);
  if (!o) return null;
  const name = str(o.name);
  if (!name) return null;
  const rawCategory = str(o.category);
  const rawType = str(o.type);
  if (["Pets", "Sentinels"].includes(rawCategory)) return null;
  const modular = modularPart(o);
  if (modular === "skip") return null;
  // Not collectable: Conclave copies of Zaw strikes, Zaw grips and links
  if (o.masterable === false && !modular) return null;
  const companion = rawType === "Companion Weapon";
  const group: WeaponGroup = modular
    ? modular.group
    : companion
      ? "companion"
      : /^Arch-/.test(rawCategory)
        ? "archwing"
        : "weapon";
  const category = modular ? modular.category : companion ? "Companion" : rawCategory;
  const dmgRaw = rec(o.damage) ?? {};
  const damage: Record<string, number> = {};
  // Modular parts carry junk damage values (around 4e16) in the data
  const realDamage = !modular;
  for (const key of KEEP_DAMAGE) {
    const n = num(dmgRaw[key]);
    if (realDamage && n > 0.01 && n < 1e7) damage[key] = Math.round(n * 10) / 10;
  }
  return {
    kind: "weapon",
    group,
    name,
    slug: slugify(name),
    uniqueName: str(o.uniqueName),
    description: str(o.description).slice(0, 280),
    type: modular ? modular.type : rawType,
    category,
    productCategory: str(o.productCategory),
    masteryReq: num(o.masteryReq),
    maxRank: num(o.maxLevelCap) || 30,
    founders: FOUNDERS.has(str(o.uniqueName)) || undefined,
    totalDamage: Math.round(num(o.totalDamage) * 10) / 10,
    critChance: num(o.criticalChance),
    critMult: num(o.criticalMultiplier),
    status: num(o.procChance),
    fireRate: num(o.fireRate),
    riven: num(o.omegaAttenuation),
    mag: typeof o.magazineSize === "number" ? o.magazineSize : undefined,
    reload: typeof o.reloadTime === "number" ? o.reloadTime : undefined,
    trigger: str(o.trigger) || undefined,
    isPrime: bool(o.isPrime) || /prime/i.test(name),
    imageName: str(o.imageName),
    damage,
    acquisition: withKnownSource(parseAcquisition(o, name), name),
  };
}

function i18nName(item: Record<string, unknown>) {
  const i18n = rec(item.i18n);
  const en = rec(i18n?.en) ?? rec(i18n?.en_US);
  return en;
}

function asMarketItem(raw: unknown): MarketItem | null {
  const o = rec(raw);
  if (!o) return null;
  const slug = str(o.slug) || str(o.url_name);
  const en = i18nName(o);
  const name = str(en?.name) || str(o.item_name) || slug.replace(/_/g, " ");
  if (!slug || !name) return null;
  return {
    id: str(o.id),
    slug,
    name,
    tags: arr(o.tags)
      .map((t) => str(t))
      .filter(Boolean),
    thumb: str(en?.thumb),
    icon: str(en?.icon),
    ducats: typeof o.ducats === "number" ? o.ducats : undefined,
    maxRank: typeof o.maxRank === "number" ? o.maxRank : undefined,
  };
}

function presenceRank(status: string) {
  const s = status.toLowerCase().replace(/[\s_-]/g, "");
  if (s === "ingame") return 0;
  if (s === "online") return 1;
  return 2;
}

function takeByPresence(orders: MarketOrder[], priceDir: 1 | -1, perBucket = 24) {
  const buckets: MarketOrder[][] = [[], [], []];
  const ranked = [...orders].sort((a, b) => priceDir * (a.platinum - b.platinum));
  for (const order of ranked) {
    const bucket = buckets[presenceRank(order.status)];
    if (bucket.length < perBucket) bucket.push(order);
  }
  return buckets.flat();
}

function asOrder(raw: unknown): MarketOrder | null {
  const o = rec(raw);
  if (!o) return null;
  const type = str(o.type) === "buy" ? "buy" : "sell";
  const user = rec(o.user) ?? {};
  return {
    id: str(o.id),
    type,
    platinum: num(o.platinum),
    quantity: num(o.quantity, 1),
    rank: typeof o.rank === "number" ? o.rank : undefined,
    user: str(user.ingameName) || str(user.ingame_name) || "Tenno",
    status: str(user.status, "offline"),
    reputation: num(user.reputation),
    updatedAt: str(o.updatedAt) || str(o.createdAt),
  };
}

const RELIC_STATES = ["Intact", "Exceptional", "Flawless", "Radiant"] as const;

function isRelicState(s: string): s is (typeof RELIC_STATES)[number] {
  return (RELIC_STATES as readonly string[]).includes(s);
}

// WFCD's item database (the source behind warframestat.us) is rebuilt from the game's
// own export within days of every update, while api.warframestat.us can lag for months.
// Read it first, and use warframestat.us only to fill gaps or when GitHub is unreachable.
const WFCD_DATA = "https://raw.githubusercontent.com/WFCD/warframe-items/master/data/json";

/** WFCD lists an item's parts by uniqueName only; give each one its name and drop table. */
function resolveComponents(items: unknown[], parts: Map<string, Record<string, unknown>>) {
  return items.map((raw) => {
    const o = rec(raw);
    if (!o) return raw;
    const components = arr(o.components).map((c) => {
      const comp = rec(c);
      if (!comp || str(comp.name)) return c;
      const part = parts.get(str(comp.uniqueName));
      return part ? { ...comp, name: str(part.name), drops: arr(part.drops) } : comp;
    });
    return { ...o, components };
  });
}

async function loadWfcdCodex() {
  // Necramechs are in Warframes.json; companions and archwing gear have files of their own
  const frameFiles = ["Warframes", "Sentinels", "Pets", "Archwing"];
  const weaponFiles = [
    "Primary",
    "Secondary",
    "Melee",
    "SentinelWeapons",
    "Arch-Gun",
    "Arch-Melee",
  ];
  const [frameLists, weaponLists, misc, components] = await Promise.all([
    Promise.all(frameFiles.map((f) => getJson(`${WFCD_DATA}/${f}.json`))),
    Promise.all(weaponFiles.map((f) => getJson(`${WFCD_DATA}/${f}.json`))),
    getJson(`${WFCD_DATA}/Misc.json`),
    getJson(`${WFCD_DATA}/Components.json`),
  ]);
  const parts = new Map<string, Record<string, unknown>>();
  for (const c of arr(components)) {
    const o = rec(c);
    if (o && str(o.uniqueName)) parts.set(str(o.uniqueName), o);
  }
  // Misc.json also holds capturas, ship parts and the like; keep only modular gear parts
  const gear = arr(misc).filter((m) => {
    const o = rec(m);
    const type = str(o?.type);
    return (
      ["Amp", "K-Drive Component", "Kitgun Component"].includes(type) ||
      (type === "Pistol" && /Modular/.test(str(o?.uniqueName)))
    );
  });
  return {
    warframes: resolveComponents(frameLists.flatMap(arr), parts),
    weapons: resolveComponents([...weaponLists.flatMap(arr), ...gear], parts),
  };
}

async function loadWarframestatCodex() {
  const [frames, weapons] = await Promise.all([
    getJson(
      "https://api.warframestat.us/warframes?remove=patchlogs,conclave,color,wikiaThumbnail,wikiaUrl",
    ),
    getJson("https://api.warframestat.us/weapons?remove=patchlogs,attacks"),
  ]);
  return { warframes: arr(frames), weapons: arr(weapons) };
}

/**
 * Game data writes passives and some abilities with unfilled slots ("+|EFFICIENCY|% Heavy
 * Attack Efficiency"). The wiki's Lua data modules have that text written out with real
 * values, keyed by the same internal name. Read one field from every entry of a module,
 * keyed by internal name and by `name:<display name>` for entries the wiki files under
 * another ID.
 */
async function loadWikiField(page: string, field: string) {
  const res = await fetch(`https://wiki.warframe.com/w/${page}?action=raw`, {
    headers: { "User-Agent": "nexus-warframe-companion" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`Upstream ${res.status} for ${page}`);
  const lua = await res.text();
  const values = new Map<string, string>();
  const unquote = (s: string) =>
    s.replace(/\\(r|n|t|"|'|\\)/g, (_, c: string) =>
      c === "r" || c === "n" || c === "t" ? " " : c,
    );
  const read = (block: string, key: string) =>
    new RegExp(`\\n\\t+${key} = "((?:[^"\\\\]|\\\\.)*)"`).exec(block)?.[1];
  // Each entry is a block opening two tabs in: `\t\t["Ash Prime"] = {` or `\t\tAsh = {`
  for (const block of lua.split(/\n\t\t(?=(?:\["[^"]+"\]|\w+) = \{)/)) {
    const value = read(block, field);
    if (!value) continue;
    const text = unquote(value);
    const id = read(block, "InternalName");
    const name = read(block, "Name");
    if (id) values.set(unquote(id), text);
    if (name) values.set(`name:${unquote(name).toLowerCase()}`, text);
  }
  return values;
}

/**
 * Some frames come as two halves that share one slot (Sirius & Orion is listed as
 * "Sirius & Orion" and "Orion & Sirius"). Show them as one entry: the half with build
 * parts, with both halves' abilities labelled by who uses them.
 */
function joinDuoFrames(frames: WarframeItem[]) {
  const byName = new Map(frames.map((f) => [f.name.toLowerCase(), f]));
  const absorbed = new Set<WarframeItem>();
  const out: WarframeItem[] = [];
  for (const frame of frames) {
    if (absorbed.has(frame)) continue;
    const halves = /^(.+?) & (.+)$/.exec(frame.name);
    const twin = halves && byName.get(`${halves[2]} & ${halves[1]}`.toLowerCase());
    if (!halves || !twin) {
      out.push(frame);
      continue;
    }
    absorbed.add(twin);
    const [main, other] =
      twin.acquisition.sources.length > frame.acquisition.sources.length
        ? [twin, frame]
        : [frame, twin];
    const who = (f: WarframeItem) => f.name.split(" & ")[0];
    const shared = new Set(
      main.abilities
        .filter((a) => other.abilities.some((b) => b.name === a.name))
        .map((a) => a.name),
    );
    const own = (f: WarframeItem) =>
      f.abilities
        .filter((a) => !shared.has(a.name))
        .map((a) => ({ ...a, name: `${who(f)}: ${a.name}` }));
    out.push({
      ...main,
      abilities: [...own(main), ...own(other), ...main.abilities.filter((a) => shared.has(a.name))],
    });
  }
  return out;
}

/** Prefer the fresher list; add items only the other has; borrow drop data it lacks. */
function mergeItems<T extends WarframeItem | WeaponItem>(fresh: T[], fallback: T[]): T[] {
  const key = (i: T) => i.uniqueName || i.slug;
  const old = new Map(fallback.map((i) => [key(i), i]));
  const merged = fresh.map((item) => {
    const prev = old.get(key(item));
    old.delete(key(item));
    if (prev && !item.acquisition.sources.length && prev.acquisition.sources.length) {
      return {
        ...item,
        acquisition: {
          ...item.acquisition,
          sources: prev.acquisition.sources,
          summary: prev.acquisition.summary,
        },
      };
    }
    return item;
  });
  const seen = new Set(merged.map((i) => i.slug));
  for (const item of old.values()) if (!seen.has(item.slug)) merged.push(item);
  return onePerSlug(merged).sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Pages and collection marks are keyed by slug, so two entries with one name are one item
 * to the player (Grimoire is listed again as the Doppelganger's copy). Keep the real one:
 * not a copy, and with the most acquisition data.
 */
function onePerSlug<T extends WarframeItem | WeaponItem>(items: T[]): T[] {
  const copy = /Doppelganger|PvPVariant|Conclave/i;
  const score = (i: T) => (copy.test(i.uniqueName) ? 0 : 1000) + i.acquisition.sources.length;
  const best = new Map<string, T>();
  for (const item of items) {
    const prev = best.get(item.slug);
    if (!prev || score(item) > score(prev)) best.set(item.slug, item);
  }
  return [...best.values()];
}

/**
 * The Railjack's Plexus ranks to 30 like a warframe and counts for mastery, but no item feed
 * lists it, so it is described here. Railjack armaments give no mastery and are not tracked.
 */
const PLEXUS: WarframeItem = {
  kind: "warframe",
  group: "railjack",
  name: "Plexus",
  slug: "plexus",
  uniqueName: "/Lotus/Types/Game/CrewShip/RailJack/DefaultHarness",
  description:
    "The Railjack's modding system. It ranks up during Railjack missions to Rank 30 and can take Forma.",
  health: 0,
  shield: 0,
  armor: 0,
  power: 0,
  sprint: 0,
  masteryReq: 0,
  maxRank: 30,
  polarities: ["vazarin", "madurai", "naramon"],
  isPrime: false,
  imageName: "https://wiki.warframe.com/images/Plexus.png",
  abilities: [],
  type: "Plexus",
  acquisition: { vaulted: false, sources: [], summary: "The Archwing quest" },
};

async function loadCodex() {
  return cached("codex-v21", 1000 * 60 * 60, async () => {
    const [wfcd, stat, wiki, wikiAbilities] = await Promise.allSettled([
      loadWfcdCodex(),
      loadWarframestatCodex(),
      loadWikiField("Module:Warframes/data", "Passive"),
      loadWikiField("Module:Ability/data", "Description"),
    ]);
    if (wfcd.status === "rejected" && stat.status === "rejected") throw wfcd.reason;
    const abilityText =
      wikiAbilities.status === "fulfilled" ? wikiAbilities.value : new Map<string, string>();
    const parse = (src: PromiseSettledResult<{ warframes: unknown[]; weapons: unknown[] }>) => {
      const raw = src.status === "fulfilled" ? src.value : { warframes: [], weapons: [] };
      return {
        warframes: raw.warframes
          .map((f) => asWarframe(f, abilityText))
          .filter((x): x is WarframeItem => Boolean(x)),
        weapons: raw.weapons.map(asWeapon).filter((x): x is WeaponItem => Boolean(x)),
      };
    };
    const fresh = parse(wfcd);
    const fallback = parse(stat);
    const passives = wiki.status === "fulfilled" ? wiki.value : new Map<string, string>();
    return {
      warframes: [...joinDuoFrames(mergeItems(fresh.warframes, fallback.warframes)), PLEXUS].map(
        (f) => {
          const name = f.name.toLowerCase();
          // A Prime shares its base frame's passive, which covers Primes the wiki hasn't added yet
          const passive = [
            passives.get(f.uniqueName),
            passives.get(`name:${name}`),
            passives.get(`name:${name.replace(/ prime$/, "")}`),
          ].find(Boolean);
          return passive ? { ...f, passive: cleanGameText(passive) } : f;
        },
      ),
      weapons: mergeItems(fresh.weapons, fallback.weapons),
    };
  });
}

async function loadMarket() {
  return cached("market-items", 1000 * 60 * 30, async () => {
    const raw = await getJson("https://api.warframe.market/v2/items", {
      Platform: "pc",
      Language: "en",
    });
    const data = rec(raw)?.data ?? rec(raw)?.payload;
    const list = Array.isArray(data) ? data : arr(rec(data)?.items);
    return list.map(asMarketItem).filter((x): x is MarketItem => Boolean(x));
  });
}

export const getWorldState = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const o = rec(data);
    return { platform: normalizePlatform(str(o?.platform, "pc")) };
  })
  .handler(async ({ data }): Promise<WorldSnapshot> => {
    const platform = data.platform;
    return cached(
      `world:${platform}`,
      20_000,
      async () => {
        try {
          const raw = await getJson(
            `https://api.warframestat.us/${worldPath(platform)}?language=en`,
          );
          return slimWorld(raw, platform);
        } catch (err) {
          // warframestat.us sometimes stops serving world state (404) for days; read the
          // game's own feed instead. Since cross-save, every platform shares one world state.
          try {
            const [feed, tables] = await Promise.all([
              getJson(OFFICIAL_WORLD_URL),
              cached("world-tables", 1000 * 60 * 60 * 6, () =>
                loadWorldTables((url) => getJson(url)),
              ),
            ]);
            return parseOfficialWorld(feed, tables, platform);
          } catch {
            throw err;
          }
        }
      },
      5 * 60_000,
    );
  });

export const getCodex = createServerFn({ method: "POST" }).handler(async () => loadCodex());

export const getCodexItem = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const slug = str(rec(data)?.slug);
    if (!slug) throw new Error("Missing item");
    return { slug };
  })
  .handler(async ({ data }): Promise<CodexItem | null> => {
    const { warframes, weapons } = await loadCodex();
    return (
      warframes.find((f) => f.slug === data.slug) ??
      weapons.find((w) => w.slug === data.slug) ??
      null
    );
  });

export const getMarketCatalog = createServerFn({ method: "POST" }).handler(async () =>
  loadMarket(),
);

export const getMarketOrders = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const o = rec(data);
    const slug = str(o?.slug);
    if (!slug) throw new Error("Missing item");
    return { slug, platform: normalizePlatform(str(o?.platform, "pc")) };
  })
  .handler(async ({ data }) => {
    const raw = await getJson(
      `https://api.warframe.market/v2/orders/item/${encodeURIComponent(data.slug)}`,
      {
        Platform: data.platform,
        Language: "en",
        Crossplay: "true",
      },
    );
    const list = arr(rec(raw)?.data)
      .map(asOrder)
      .filter((x): x is MarketOrder => Boolean(x));
    const sells = takeByPresence(
      list.filter((o) => o.type === "sell"),
      1,
    );
    const buys = takeByPresence(
      list.filter((o) => o.type === "buy"),
      -1,
    );
    const catalog = await loadMarket();
    const item = catalog.find((i) => i.slug === data.slug) ?? null;
    return { item, sells, buys };
  });

export const getRecentOrders = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    const o = rec(data);
    return { platform: normalizePlatform(str(o?.platform, "pc")) };
  })
  .handler(async ({ data }) => {
    const raw = await getJson("https://api.warframe.market/v2/orders/recent", {
      Platform: data.platform,
      Language: "en",
      Crossplay: "true",
    });
    const catalog = await loadMarket();
    const byId = new Map(catalog.map((i) => [i.id, i]));
    const tape: RecentOrder[] = [];
    for (const row of arr(rec(raw)?.data).slice(0, 80)) {
      const order = asOrder(row);
      const o = rec(row) ?? {};
      if (!order) continue;
      const item = byId.get(str(o.itemId));
      tape.push({
        ...order,
        itemId: str(o.itemId),
        item: item ? { slug: item.slug, name: item.name, thumb: item.thumb } : null,
      });
    }
    return tape;
  });

export const getStarChart = createServerFn({ method: "POST" }).handler(async () =>
  cached("star-chart", 1000 * 60 * 60 * 12, async () => {
    const res = await fetch(STAR_CHART_URL, {
      headers: { "User-Agent": "nexus-warframe-companion" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`Upstream ${res.status} for Star Chart data`);
    return parseStarChart(await res.text());
  }),
);

export const getRelics = createServerFn({ method: "POST" }).handler(async () => {
  return cached("relics", 1000 * 60 * 60 * 12, async () => {
    const raw = await getJson("https://drops.warframestat.us/data/relics.json");
    const relics = arr(rec(raw)?.relics);
    const map = new Map<string, RelicItem>();
    for (const row of relics) {
      const o = rec(row) ?? {};
      const tier = str(o.tier);
      const name = str(o.relicName);
      const state = str(o.state);
      if (!tier || !name || !isRelicState(state)) continue;
      const key = `${tier} ${name}`;
      let relic = map.get(key);
      if (!relic) {
        relic = { key, tier, name, rewards: [] };
        map.set(key, relic);
      }
      for (const reward of arr(o.rewards)) {
        const r = rec(reward) ?? {};
        const itemName = str(r.itemName);
        const rarity = str(r.rarity);
        const chance = num(r.chance);
        if (!itemName) continue;
        let found = relic.rewards.find((x) => x.itemName === itemName);
        if (!found) {
          found = {
            itemName,
            rarity,
            intact: 0,
            exceptional: 0,
            flawless: 0,
            radiant: 0,
          };
          relic.rewards.push(found);
        }
        const field = state.toLowerCase() as keyof RelicReward;
        if (field in found && field !== "itemName" && field !== "rarity") {
          (found as unknown as Record<string, number | string>)[field] = chance;
        }
      }
    }
    return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
  });
});

export function lookupMarketItem(itemName: string, catalog: MarketItem[]) {
  const slug = marketNameToSlug(itemName);
  return (
    catalog.find((i) => i.slug === slug) ||
    catalog.find((i) => i.slug === `${slug}_blueprint`) ||
    catalog.find((i) => i.name.toLowerCase() === itemName.toLowerCase())
  );
}
