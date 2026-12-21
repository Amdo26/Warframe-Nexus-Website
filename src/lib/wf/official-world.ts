/**
 * Reads Digital Extremes' own world state feed. warframestat.us normally does this for us,
 * but when it stops serving world state the site can still show sorties, fissures, Baro and
 * the rest by parsing the official feed here.
 *
 * The feed speaks in internal codes (SolNode123, MT_DEFENSE, /Lotus/... paths). WFCD's
 * warframe-worldstate-data publishes plain JSON tables that translate them, and is updated
 * alongside game patches. Open-world cycles and the Steel Path rotation are not in the feed;
 * they follow fixed clocks, using the same reference points as WFCD's parser.
 */
import type {
  CycleSnapshot,
  FissureSnapshot,
  InvasionSnapshot,
  Platform,
  SortieSnapshot,
  SyndicateSnapshot,
  WorldSnapshot,
} from "./types";

export const OFFICIAL_WORLD_URL = "https://api.warframe.com/cdn/worldState.php";

const TABLE_URL = "https://raw.githubusercontent.com/WFCD/warframe-worldstate-data/master/data";

type Entry = {
  value?: string;
  desc?: string;
  enemy?: string;
  type?: string;
  name?: string;
  faction?: string;
  num?: number;
};
type Dict = Record<string, Entry | undefined>;

export type WorldTables = {
  lang: Dict;
  nodes: Dict;
  missionTypes: Dict;
  factions: Dict;
  tiers: Dict;
  syndicates: Dict;
  sortie: {
    bosses: Dict;
    modifierTypes: Record<string, string | undefined>;
    modifierDescriptions: Record<string, string | undefined>;
  };
  steelPath: { rotation: { name: string; cost: number }[] };
};

const TABLE_FILES = {
  lang: "languages",
  nodes: "solNodes",
  missionTypes: "missionTypes",
  factions: "factionsData",
  tiers: "fissureModifiers",
  syndicates: "syndicatesData",
  sortie: "sortieData",
  steelPath: "steelPath",
} as const;

export async function loadWorldTables(getJson: (url: string) => Promise<unknown>): Promise<WorldTables> {
  const entries = await Promise.all(
    Object.entries(TABLE_FILES).map(async ([key, file]) => [key, await getJson(`${TABLE_URL}/${file}.json`)]),
  );
  const t = Object.fromEntries(entries) as WorldTables;
  if (!t.lang || !t.nodes || !t.sortie?.bosses) throw new Error("World state tables are incomplete");
  return t;
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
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

/** Feed dates look like {"$date":{"$numberLong":"1797872400000"}}. */
function when(v: unknown): string {
  const raw = rec(rec(v).$date).$numberLong ?? rec(v).$date;
  const ms = Number(raw);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "";
}
function oid(v: unknown) {
  return str(rec(v).$oid);
}

/** The last path segment, spaced out: "/Lotus/.../ArgonCrystal" -> "Argon Crystal". */
function fromPath(path: string) {
  const last = path.split("/").pop() ?? path;
  return last.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
}

function makeLookup(t: WorldTables) {
  const lang = (key: string) => {
    if (!key) return "";
    const hit = t.lang[key] ?? t.lang[key.toLowerCase()];
    return hit?.value ?? "";
  };
  return {
    lang,
    item: (path: string) =>
      lang(path) || lang(path.replace("/StoreItems/", "/")) || (path.startsWith("/") ? fromPath(path) : path),
    node: (code: string) => t.nodes[code]?.value ?? code,
    nodeEnemy: (code: string) => t.nodes[code]?.enemy ?? "",
    nodeType: (code: string) => t.nodes[code]?.type ?? "",
    mission: (code: string) => t.missionTypes[code]?.value ?? code.replace(/^MT_/, "").replace(/_/g, " "),
    faction: (code: string) => t.factions[code]?.value ?? code.replace(/^FC_/, ""),
  };
}

function rewardLabel(raw: unknown, item: (p: string) => string) {
  const r = rec(raw);
  const bits = [
    ...arr(r.countedItems).map((c) => {
      const o = rec(c);
      const count = num(o.ItemCount) || 1;
      const name = item(str(o.ItemType));
      return count > 1 ? `${count} ${name}` : name;
    }),
    ...arr(r.items).map((p) => item(str(p))),
  ].filter(Boolean);
  const credits = num(r.credits);
  if (credits) bits.push(`${credits.toLocaleString()} cr`);
  return bits.join(" · ") || "—";
}

function cycle(id: string, label: string, state: string, activation: number, expiry: number): CycleSnapshot {
  return {
    id,
    label,
    state,
    stateLabel: state.replace(/^\w/, (c) => c.toUpperCase()),
    activation: new Date(activation).toISOString(),
    expiry: new Date(expiry).toISOString(),
  };
}

function bountyEnd(raw: Record<string, unknown>, tag: string) {
  const mission = arr(raw.SyndicateMissions).map(rec).find((m) => str(m.Tag) === tag);
  return mission ? new Date(when(mission.Expiry)).getTime() : NaN;
}

/** Same clocks and reference points as WFCD's warframe-worldstate-parser. */
function cycles(raw: Record<string, unknown>, now: number): CycleSnapshot[] {
  const out: CycleSnapshot[] = [];
  const minute = 60_000;

  // Cetus: the 150-minute bounty cycle ends with 50 minutes of night. Cambion Drift mirrors it.
  const cetusEnd = Math.floor(bountyEnd(raw, "CetusSyndicate") / minute) * minute;
  if (Number.isFinite(cetusEnd) && cetusEnd > now) {
    const night = 50 * minute;
    const isDay = cetusEnd - now > night;
    const expiry = isDay ? cetusEnd - night : cetusEnd;
    const activation = isDay ? cetusEnd - 150 * minute : cetusEnd - night;
    out.push(cycle("cetus", "Cetus", isDay ? "day" : "night", activation, expiry));
    out.push(cycle("cambion", "Cambion Drift", isDay ? "fass" : "vome", activation, expiry));
  }

  // Orb Vallis: 1600 s loop, warm for the first 400 s.
  const vallisLoop = 1_600_000;
  const vallisWarm = 400_000;
  const intoLoop = (now - Date.parse("2026-02-04T19:46:48Z")) % vallisLoop;
  const loopStart = now - intoLoop;
  const warm = intoLoop < vallisWarm;
  out.push(
    cycle(
      "vallis",
      "Orb Vallis",
      warm ? "warm" : "cold",
      warm ? loopStart : loopStart + vallisWarm,
      warm ? loopStart + vallisWarm : loopStart + vallisLoop,
    ),
  );

  // Zariman: 5-hour loop from a known Corpus start, switching faction every 2.5 hours,
  // anchored to the Zariman bounty rotation.
  const zarimanEnd = bountyEnd(raw, "ZarimanSyndicate");
  if (Number.isFinite(zarimanEnd) && zarimanEnd > now) {
    const full = 18_000_000;
    const half = 9_000_000;
    const anchor = zarimanEnd - 5000;
    const elapsed = (((anchor - 1655182800000) % full) + full) % full;
    const isCorpus = full - elapsed > half;
    const expiry = Math.round(zarimanEnd / minute) * minute;
    out.push(cycle("zariman", "Zariman", isCorpus ? "corpus" : "grineer", expiry - half, expiry));
  }

  // Duviri: five 2-hour moods in a 10-hour loop.
  const duviriStates = ["sorrow", "fear", "joy", "anger", "envy"];
  const sec = Math.floor(now / 1000);
  const intoDuviri = (sec - 52) % 36000;
  const duviriExpiry = Math.floor((now + (7200 - (intoDuviri % 7200)) * 1000) / minute) * minute;
  out.push(
    cycle("duviri", "Duviri", duviriStates[Math.floor(intoDuviri / 7200)] ?? "joy", duviriExpiry - 7_200_000, duviriExpiry),
  );

  // Earth: 4 hours of day, 4 of night.
  const intoEarth = sec % 28800;
  const earthExpiry = now + (14400 - (intoEarth % 14400)) * 1000;
  out.push(cycle("earth", "Earth", intoEarth < 14400 ? "day" : "night", earthExpiry - 14_400_000, earthExpiry));

  return out;
}

const BOUNTY_SYNDICATES: Record<string, string> = {
  CetusSyndicate: "Ostrons",
  SolarisSyndicate: "Solaris United",
  EntratiSyndicate: "Entrati",
  ZarimanSyndicate: "The Holdfasts",
  EntratiLabSyndicate: "Cavia",
  HexSyndicate: "The Hex",
};

export function parseOfficialWorld(feed: unknown, t: WorldTables, platform: Platform): WorldSnapshot {
  const raw = rec(feed);
  const now = Date.now();
  const L = makeLookup(t);
  const live = (expiry: string) => !expiry || Date.parse(expiry) > now;

  const sortieOf = (s: Record<string, unknown>, steps: unknown[]): SortieSnapshot | null => {
    const bossCode = str(s.Boss);
    const boss = t.sortie.bosses[bossCode];
    const expiry = when(s.Expiry);
    if (!steps.length || !live(expiry)) return null;
    return {
      id: oid(s._id),
      boss: boss?.name ?? bossCode.replace(/^SORTIE_BOSS_/, ""),
      faction: boss?.faction ?? "",
      expiry,
      missions: steps.map((m) => {
        const o = rec(m);
        const mod = str(o.modifierType);
        return {
          node: L.node(str(o.node)),
          type: L.mission(str(o.missionType)),
          modifier: mod ? (t.sortie.modifierTypes[mod] ?? mod) : undefined,
          modifierDescription: mod ? t.sortie.modifierDescriptions[mod] : undefined,
        };
      }),
    };
  };
  const sortieRaw = rec(arr(raw.Sorties)[0]);
  const archonRaw = rec(arr(raw.LiteSorties)[0]);

  const traderRaw = rec(arr(raw.VoidTraders)[0]);
  const traderStart = when(traderRaw.Activation);
  const traderEnd = when(traderRaw.Expiry);
  const trader: WorldSnapshot["trader"] = traderEnd
    ? {
        // The feed spells him "Baro'Ki Teel"
        character: /baro/i.test(str(traderRaw.Character)) ? "Baro Ki'Teer" : str(traderRaw.Character),
        location: L.node(str(traderRaw.Node)),
        activation: traderStart,
        expiry: traderEnd,
        active: Date.parse(traderStart) <= now && Date.parse(traderEnd) > now,
        inventory: arr(traderRaw.Manifest).map((m) => {
          const o = rec(m);
          return { item: L.item(str(o.ItemType)), ducats: num(o.PrimePrice), credits: num(o.RegularPrice) };
        }),
      }
    : null;

  const fissureOf = (f: Record<string, unknown>, isStorm: boolean): FissureSnapshot | null => {
    const expiry = when(f.Expiry);
    if (!live(expiry)) return null;
    const node = str(f.Node);
    const tierCode = str(f.Modifier) || str(f.ActiveMissionTier);
    const tier = t.tiers[tierCode];
    return {
      id: oid(f._id),
      node: L.node(node),
      missionType: f.MissionType ? L.mission(str(f.MissionType)) : L.nodeType(node),
      enemy: L.nodeEnemy(node),
      tier: tier?.value ?? tierCode,
      tierNum: tier?.num ?? 0,
      expiry,
      isHard: Boolean(f.Hard),
      isStorm,
    };
  };
  const fissures = [
    ...arr(raw.ActiveMissions).map((f) => fissureOf(rec(f), false)),
    ...arr(raw.VoidStorms).map((f) => fissureOf(rec(f), true)),
  ].filter((f): f is FissureSnapshot => Boolean(f));

  const invasions = arr(raw.Invasions)
    .map((i): InvasionSnapshot | null => {
      const o = rec(i);
      if (o.Completed) return null;
      const vsInfestation = /infest/i.test(str(rec(o.DefenderMissionInfo).faction));
      const goal = num(o.Goal) || 1;
      return {
        id: oid(o._id),
        node: L.node(str(o.Node)),
        desc: L.lang(str(o.LocTag)) || "Invasion",
        vsInfestation,
        completion: (1 + num(o.Count) / goal) * (vsInfestation ? 100 : 50),
        attacker: { faction: L.faction(str(o.Faction)), reward: rewardLabel(o.AttackerReward, L.item) },
        defender: { faction: L.faction(str(o.DefenderFaction)), reward: rewardLabel(o.DefenderReward, L.item) },
      };
    })
    .filter((i): i is InvasionSnapshot => Boolean(i));

  const season = rec(raw.SeasonInfo);
  const nightwave: WorldSnapshot["nightwave"] = season.Season
    ? {
        season: num(season.Season),
        tag: str(season.AffiliationTag),
        expiry: when(season.Expiry),
        challenges: arr(season.ActiveChallenges)
          .map((c) => {
            const o = rec(c);
            const path = str(o.Challenge);
            const text = t.lang[path] ?? t.lang[path.toLowerCase()];
            const isDaily = Boolean(o.Daily);
            const isElite = /hard/i.test(path);
            return {
              id: oid(o._id),
              title: text?.value ?? fromPath(path),
              desc: text?.desc ?? "",
              reputation: 1000 + (isDaily ? 0 : 3500) + (isElite ? 2500 : 0),
              isDaily,
              isElite,
              expiry: when(o.Expiry),
            };
          })
          .filter((c) => live(c.expiry)),
      }
    : null;

  const deals = arr(raw.DailyDeals).map((d) => {
    const o = rec(d);
    return {
      id: str(o.StoreItem),
      item: L.item(str(o.StoreItem)),
      originalPrice: num(o.OriginalPrice),
      salePrice: num(o.SalePrice),
      discount: num(o.Discount),
      total: num(o.AmountTotal),
      sold: num(o.AmountSold),
      expiry: when(o.Expiry),
    };
  });

  const events = arr(raw.Goals)
    .map((g) => {
      const o = rec(g);
      const expiry = when(o.Expiry);
      if (!live(expiry)) return null;
      const description = L.lang(str(o.Desc)) || L.lang(str(o.Tag)) || fromPath(str(o.Desc));
      return {
        id: oid(o._id),
        description,
        node: o.Node ? L.node(str(o.Node)) : "",
        expiry,
        health: typeof o.HealthPct === "number" ? o.HealthPct * 100 : undefined,
        faction: o.Faction ? L.faction(str(o.Faction)) : undefined,
      };
    })
    .filter((e): e is NonNullable<typeof e> => Boolean(e?.description));

  const news = arr(raw.Events)
    .map((e) => {
      const o = rec(e);
      if (o.MobileOnly) return null;
      const en = arr(o.Messages).map(rec).find((m) => str(m.LanguageCode) === "en");
      const text = str(en?.Message);
      const message = text.startsWith("/") ? L.lang(text) : text.trim();
      if (!message) return null;
      return {
        id: oid(o._id),
        message,
        link: str(o.Prop),
        image: str(o.ImageUrl),
        date: when(o.Date),
        update: /update|hotfix/i.test(message),
        primeAccess: /prime access/i.test(message),
        stream: /devstream|stream/i.test(message),
      };
    })
    .filter((n): n is NonNullable<typeof n> => Boolean(n))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .slice(0, 14);

  // Steel Path Teshin rotation: 8 rewards, one per week from 16 Nov 2020.
  const week = 7 * 86_400_000;
  const sinceStart = now - Date.parse("2020-11-16T00:00:00Z");
  const reward = t.steelPath.rotation[Math.floor((sinceStart % (8 * week)) / week)];
  const steelPath = reward
    ? { name: reward.name, cost: reward.cost, expiry: new Date(now - (sinceStart % week) + week).toISOString() }
    : null;

  const syndicates = arr(raw.SyndicateMissions)
    .map((s): SyndicateSnapshot | null => {
      const o = rec(s);
      const name = BOUNTY_SYNDICATES[str(o.Tag)];
      const jobs = arr(o.Jobs).map((j) => {
        const job = rec(j);
        const chamber = str(job.locationTag).replace(/^Chamber/, "Chamber ");
        // Isolation Vault jobs carry no job type, only the vault chamber
        const vault = job.isVault ? `Isolation Vault${chamber ? ` (${chamber})` : ""}` : "";
        return {
          type: L.lang(str(job.jobType)) || vault || fromPath(str(job.jobType)),
          minMR: num(job.masteryReq),
          enemyLevels: [num(job.minEnemyLevel), num(job.maxEnemyLevel)].filter(Boolean),
          standing: arr(job.xpAmounts).map(num),
          rewards: [] as string[],
        };
      });
      return name && jobs.length ? { syndicate: name, jobs } : null;
    })
    .filter((s): s is SyndicateSnapshot => Boolean(s));

  const project = arr(raw.ProjectPct).map(num);
  const choices = arr(rec(arr(raw.EndlessXpSchedule)[0]).CategoryChoices).map(rec);
  const pick = (cat: string) => arr(choices.find((c) => str(c.Category) === cat)?.Choices).map(str);

  return {
    timestamp: new Date(num(raw.Time) * 1000 || now).toISOString(),
    platform,
    cycles: cycles(raw, now),
    news,
    sortie: sortieOf(sortieRaw, arr(sortieRaw.Variants)),
    archonHunt: sortieOf(archonRaw, arr(archonRaw.Missions)),
    trader,
    fissures,
    invasions,
    nightwave,
    deals,
    events,
    steelPath,
    syndicates,
    construction: { fomorian: project[0] ?? 0, razorback: project[1] ?? 0 },
    duviriChoices: { normal: pick("EXC_NORMAL"), hard: pick("EXC_HARD") },
  };
}
