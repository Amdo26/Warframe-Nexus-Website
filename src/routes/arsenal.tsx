import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState, type ReactNode } from "react";
import { BackupPanel } from "@/components/hud/backup-panel";
import { ItemArt } from "@/components/hud/item-art";
import { StatusNote } from "@/components/hud/world-bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  isMastered,
  isOwned,
  isRank40,
  useHasHydrated,
  useNexus,
  type OwnedEntry,
} from "@/lib/stores";
import { marketAsset, wfImage } from "@/lib/wf/format";
import { useCodex, useMarketCatalog, useStarChart } from "@/lib/wf/hooks";
import { StarChartTracker } from "@/components/hud/star-chart";
import { MasteryOverview, type MasterySource } from "@/components/hud/mastery-overview";
import { INTRINSIC_RANK_MASTERY, itemMastery } from "@/lib/mastery";
import { chartTotals, type ChartTotals } from "@/lib/wf/star-chart";
import type { FrameGroup, WarframeItem, WeaponGroup, WeaponItem } from "@/lib/wf/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/arsenal")({ component: ArsenalPage });

const FILTERS = [
  { id: "all", label: "All" },
  { id: "not-owned", label: "Not owned" },
  { id: "not-mastered", label: "Not mastered" },
  { id: "owned", label: "Owned" },
  { id: "mastered", label: "Mastered" },
  { id: "prime", label: "Prime" },
  { id: "rank40", label: "Rank 40 to do" },
] as const;

type TrackFilter = (typeof FILTERS)[number]["id"];

/** Arsenal tabs: which frame-like and weapon groups each one tracks. */
const SECTIONS: {
  id: string;
  label: string;
  frames?: FrameGroup;
  weapons?: WeaponGroup;
  bodyLabel?: string;
  weaponLabel?: string;
  categories?: string[];
  /** Also track this set of Intrinsic ranks. */
  intrinsics?: IntrinsicSet;
}[] = [
  { id: "warframes", label: "Warframes", frames: "warframe" },
  {
    id: "weapons",
    label: "Weapons",
    weapons: "weapon",
    categories: ["Primary", "Secondary", "Melee"],
  },
  {
    id: "companions",
    label: "Companions",
    frames: "companion",
    weapons: "companion",
    bodyLabel: "Sentinels and pets",
    weaponLabel: "Companion weapons",
  },
  {
    id: "archwing",
    label: "Archwing",
    frames: "archwing",
    weapons: "archwing",
    bodyLabel: "Archwings",
    weaponLabel: "Arch-guns and arch-melee",
    categories: ["Arch-Gun", "Arch-Melee"],
  },
  { id: "necramechs", label: "Necramechs", frames: "necramech" },
  { id: "amps", label: "Amps", weapons: "amp" },
  { id: "kdrives", label: "K-Drives", weapons: "kdrive" },
  { id: "kitguns", label: "Kitguns", weapons: "kitgun" },
  { id: "railjack", label: "Railjack", frames: "railjack", intrinsics: "railjack" },
  { id: "drifter", label: "Drifter", intrinsics: "drifter" },
];

/**
 * Intrinsic sets: every school ranks to 10 and each rank is worth 1,500 mastery. Railjack
 * ranks were first saved under bare school names, so only Drifter keys carry a prefix.
 */
const INTRINSIC_MAX = 10;
const INTRINSICS = {
  railjack: {
    title: "Railjack Intrinsics",
    schools: ["Tactical", "Piloting", "Gunnery", "Engineering", "Command"],
    key: (school: string) => school,
  },
  drifter: {
    title: "Drifter Intrinsics",
    schools: ["Combat", "Riding", "Opportunity", "Endurance"],
    key: (school: string) => `drifter:${school}`,
  },
} as const;
type IntrinsicSet = keyof typeof INTRINSICS;

function intrinsicTotal(set: IntrinsicSet, ranks: Record<string, number>) {
  const { schools, key } = INTRINSICS[set];
  return schools.reduce((sum, school) => sum + (ranks[key(school)] ?? 0), 0);
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="font-display text-[0.7rem] uppercase tracking-[0.2em] text-subtle">
      {children}
    </h2>
  );
}
type Marks = Map<string, OwnedEntry>;
type MarkField = "owned" | "mastered" | "rank40";

function matchesFilter(
  filter: TrackFilter,
  entry: OwnedEntry | undefined,
  item: { isPrime: boolean; maxRank: number },
) {
  const isPrime = item.isPrime;
  // Items that can go past 30 and are not marked as rank 40 yet
  if (filter === "rank40") return item.maxRank >= 40 && !isRank40(entry);
  if (filter === "not-owned") return !isOwned(entry);
  if (filter === "not-mastered") return !isMastered(entry);
  if (filter === "owned") return isOwned(entry);
  if (filter === "mastered") return isMastered(entry);
  if (filter === "prime") return isPrime;
  return true;
}

function ArsenalPage() {
  const hydrated = useHasHydrated();
  const owned = useNexus((s) => s.owned);
  const markProgress = useNexus((s) => s.markProgress);
  const watchlist = useNexus((s) => s.watchlist);
  const foundry = useNexus((s) => s.foundry);
  const toggleFoundry = useNexus((s) => s.toggleFoundry);
  const toggleWatch = useNexus((s) => s.toggleWatch);
  const clearMarks = useNexus((s) => s.clearMarks);
  const intrinsics = useNexus((s) => s.intrinsics);
  const setIntrinsic = useNexus((s) => s.setIntrinsic);
  const starChart = useNexus((s) => s.starChart);
  const setChartNodes = useNexus((s) => s.setChartNodes);
  const includeFoundersSaved = useNexus((s) => s.includeFounders);
  const setIncludeFounders = useNexus((s) => s.setIncludeFounders);
  const includeFounders = hydrated && includeFoundersSaved;
  const chart = useStarChart();
  const codex = useCodex();
  const market = useMarketCatalog();

  // Founders pack exclusives can't be obtained any more; they only count when switched on
  const counts = (item: { founders?: boolean }) => !item.founders || includeFounders;
  const frames = (codex.data?.warframes ?? []).filter(counts);
  const weapons = (codex.data?.weapons ?? []).filter(counts);
  const ownedMap: Marks = useMemo(() => new Map(owned.map((o) => [o.slug, o])), [owned]);

  const sections = SECTIONS.map((s) => {
    const bodies = s.frames ? frames.filter((f) => f.group === s.frames) : [];
    const arms = s.weapons ? weapons.filter((w) => w.group === s.weapons) : [];
    const all = [...bodies, ...arms];
    return {
      ...s,
      bodies,
      arms,
      total: all.length,
      owned: hydrated ? all.filter((i) => isOwned(ownedMap.get(i.slug))).length : 0,
      mastered: hydrated ? all.filter((i) => isMastered(ownedMap.get(i.slug))).length : 0,
    };
  });

  // Mastery points per section: marked items plus Intrinsic ranks, then the Star Chart
  const masterySources: MasterySource[] = sections.map((s) => {
    let earned = 0;
    let max = 0;
    for (const item of [...s.bodies, ...s.arms]) {
      max += itemMastery(item.group, item.kind, item.maxRank);
      const entry = hydrated ? ownedMap.get(item.slug) : undefined;
      if (isMastered(entry)) {
        const rank = isRank40(entry) && item.maxRank >= 40 ? 40 : 30;
        earned += itemMastery(item.group, item.kind, rank);
      }
    }
    if (s.intrinsics) {
      const schools = INTRINSICS[s.intrinsics].schools.length;
      max += schools * INTRINSIC_MAX * INTRINSIC_RANK_MASTERY;
      if (hydrated) earned += intrinsicTotal(s.intrinsics, intrinsics) * INTRINSIC_RANK_MASTERY;
    }
    return { label: s.label, earned, max };
  });
  if (chart.data) {
    const t = chartTotals(chart.data, hydrated ? starChart : {});
    masterySources.push(
      { label: "Star Chart", earned: t.nodes.mastery, max: t.nodes.maxMastery },
      { label: "Steel Path", earned: t.steel.mastery, max: t.steel.maxMastery },
    );
  }
  const masteryReady = hydrated && Boolean(codex.data) && Boolean(chart.data);

  const toggleMark =
    (kind: "warframe" | "weapon") => (item: { slug: string; name: string }, field: MarkField) => {
      const cur = ownedMap.get(item.slug);
      markProgress(
        { slug: item.slug, name: item.name, kind },
        field === "owned"
          ? { owned: !isOwned(cur) }
          : field === "mastered"
            ? { mastered: !isMastered(cur) }
            : { rank40: !isRank40(cur) },
      );
    };

  const ducatTotal = watchlist.reduce((sum, w) => {
    const item = (market.data ?? []).find((i) => i.slug === w.slug);
    return sum + (item?.ducats ?? 0);
  }, 0);

  return (
    <div className="space-y-6">
      <header>
        <p className="font-display text-[0.7rem] uppercase tracking-[0.28em] text-accent">
          Companion
        </p>
        <h1 className="mt-1 font-display text-4xl tracking-[0.12em]">ARSENAL</h1>
        <p className="mt-2 max-w-2xl text-muted">
          Collection tracker for everything that counts toward mastery in the live Codex: warframes,
          weapons, companions, archwing, necramechs, amps, K-Drives, kitguns, Railjack and Drifter
          Intrinsics. Marks stay on this device.
        </p>
      </header>

      <MasteryOverview sources={masterySources} ready={masteryReady} />

      <label className="flex items-start gap-2 text-sm text-muted">
        <input
          type="checkbox"
          className="mt-1 accent-[var(--color-accent)]"
          checked={includeFounders}
          disabled={!hydrated}
          onChange={(e) => setIncludeFounders(e.target.checked)}
        />
        <span>
          Include Founders items: Excalibur Prime, Lato Prime and Skana Prime. They were only in the
          Founders packs and can't be obtained any more, so they're left out of the lists and the
          mastery total unless you have them.
        </span>
      </label>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sections.map((s) => (
          <ProgressStat
            key={s.id}
            label={s.label}
            owned={s.owned}
            mastered={s.mastered}
            total={s.total}
            extra={
              s.intrinsics
                ? {
                    label: "Intrinsics",
                    value: hydrated ? intrinsicTotal(s.intrinsics, intrinsics) : 0,
                    total: INTRINSICS[s.intrinsics].schools.length * INTRINSIC_MAX,
                  }
                : undefined
            }
          />
        ))}
        <StarChartStat
          totals={chart.data ? chartTotals(chart.data, hydrated ? starChart : {}) : null}
        />
        <Stat label="Watchlist ducats" value={hydrated ? String(ducatTotal) : "—"} />
      </div>

      <BackupPanel />

      {codex.error ? <StatusNote error={codex.error} onRetry={() => void codex.refetch()} /> : null}

      <Tabs defaultValue="warframes">
        <TabsList className="flex h-auto w-full flex-wrap">
          {SECTIONS.map((s) => (
            <TabsTrigger key={s.id} value={s.id}>
              {s.label}
            </TabsTrigger>
          ))}
          <TabsTrigger value="starchart">Star Chart</TabsTrigger>
          <TabsTrigger value="foundry">
            Foundry {hydrated && foundry.length ? `(${foundry.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="watch">
            Watchlist {hydrated && watchlist.length ? `(${watchlist.length})` : ""}
          </TabsTrigger>
        </TabsList>

        {sections.map((s) => (
          <TabsContent key={s.id} value={s.id} className="mt-4 space-y-8">
            {codex.isPending ? (
              <SkeletonGrid />
            ) : (
              <>
                {s.frames ? (
                  <section className="space-y-3">
                    {s.weapons ? <SectionTitle>{s.bodyLabel}</SectionTitle> : null}
                    <TrackerGrid
                      items={s.bodies}
                      ownedMap={ownedMap}
                      hydrated={hydrated}
                      onToggle={toggleMark("warframe")}
                    />
                  </section>
                ) : null}
                {s.weapons ? (
                  <section className="space-y-3">
                    {s.frames ? <SectionTitle>{s.weaponLabel}</SectionTitle> : null}
                    <WeaponTracker
                      items={s.arms}
                      categories={s.categories}
                      ownedMap={ownedMap}
                      hydrated={hydrated}
                      onToggle={toggleMark("weapon")}
                    />
                  </section>
                ) : null}
                {s.intrinsics ? (
                  <IntrinsicsPanel
                    set={s.intrinsics}
                    ranks={intrinsics}
                    hydrated={hydrated}
                    onSet={setIntrinsic}
                  />
                ) : null}
              </>
            )}
          </TabsContent>
        ))}

        <TabsContent value="starchart" className="mt-4">
          {chart.error ? (
            <StatusNote error={chart.error} onRetry={() => void chart.refetch()} />
          ) : chart.data ? (
            <StarChartTracker
              nodes={chart.data}
              progress={starChart}
              hydrated={hydrated}
              onSet={setChartNodes}
            />
          ) : (
            <SkeletonGrid />
          )}
        </TabsContent>

        <TabsContent value="foundry" className="mt-4">
          <Panel title="Foundry queue">
            {!hydrated ? (
              <Skeleton className="h-32" />
            ) : foundry.length ? (
              <ul className="space-y-2">
                {foundry.map((f) => {
                  const frame = frames.find((x) => x.slug === f.slug);
                  const weapon = weapons.find((x) => x.slug === f.slug);
                  const img = frame?.imageName || weapon?.imageName;
                  return (
                    <li
                      key={f.slug}
                      className="flex items-center gap-3 rounded-md bg-elevated px-3 py-2"
                    >
                      <div className="size-10 overflow-hidden rounded-sm bg-bg">
                        <ItemArt src={wfImage(img)} alt={f.name} className="size-full" />
                      </div>
                      <Link
                        to="/codex/$slug"
                        params={{ slug: f.slug }}
                        className="min-w-0 flex-1 truncate text-sm hover:text-accent"
                      >
                        {f.name}
                      </Link>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const kind = frame ? "warframe" : "weapon";
                          markProgress({ slug: f.slug, name: f.name, kind }, { owned: true });
                          toggleFoundry(f);
                        }}
                      >
                        Built
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => toggleFoundry(f)}>
                        Remove
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                Pin a build from any Codex page — it lands here until you mark it built.
              </p>
            )}
          </Panel>
        </TabsContent>

        <TabsContent value="watch" className="mt-4">
          <Panel title="Trading watchlist">
            {!hydrated ? (
              <Skeleton className="h-32" />
            ) : watchlist.length ? (
              <ul className="grid gap-2 sm:grid-cols-2">
                {watchlist.map((w) => {
                  const item = (market.data ?? []).find((i) => i.slug === w.slug);
                  return (
                    <li
                      key={w.slug}
                      className="flex items-center gap-3 rounded-md bg-elevated px-3 py-2"
                    >
                      <div className="size-10 overflow-hidden rounded-sm bg-bg">
                        <ItemArt
                          src={marketAsset(item?.thumb || item?.icon)}
                          alt={w.name}
                          className="size-full"
                        />
                      </div>
                      <Link
                        to="/market/$slug"
                        params={{ slug: w.slug }}
                        className="min-w-0 flex-1 truncate text-sm hover:text-accent"
                      >
                        {w.name}
                        {item?.ducats != null ? (
                          <span className="ml-2 text-xs text-accent">{item.ducats} ducats</span>
                        ) : null}
                      </Link>
                      <Button variant="ghost" size="sm" onClick={() => toggleWatch(w)}>
                        Remove
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted">
                Star listings on the market to track platinum and ducats.
              </p>
            )}
          </Panel>
        </TabsContent>
      </Tabs>

      {hydrated && owned.length > 0 && frames.length === 0 ? (
        <Panel title="Saved marks">
          <ul className="space-y-2">
            {owned.map((o) => (
              <li key={o.slug} className="flex items-center justify-between gap-2 text-sm">
                <span>
                  {o.name}
                  {isOwned(o) ? " · owned" : ""}
                  {isMastered(o) ? " · mastered" : ""}
                </span>
                <Button variant="ghost" size="sm" onClick={() => clearMarks(o.slug)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

function TrackerGrid({
  items,
  ownedMap,
  hydrated,
  onToggle,
}: {
  items: WarframeItem[];
  ownedMap: Marks;
  hydrated: boolean;
  onToggle: (item: WarframeItem, field: MarkField) => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<TrackFilter>("all");
  const query = q.trim().toLowerCase();
  const shown = items.filter((f) => {
    if (query && !f.name.toLowerCase().includes(query)) return false;
    return matchesFilter(filter, ownedMap.get(f.slug), f);
  });

  return (
    <div className="space-y-4">
      <TrackerToolbar
        q={q}
        setQ={setQ}
        filter={filter}
        setFilter={setFilter}
        count={shown.length}
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {shown.map((f) => {
          const entry = hydrated ? ownedMap.get(f.slug) : undefined;
          return (
            <article
              key={f.slug}
              className={cn(
                "rounded-xl bg-surface p-3 hairline",
                isMastered(entry) || isOwned(entry) ? "shadow-[var(--shadow-border-hover)]" : "",
              )}
            >
              <Link to="/codex/$slug" params={{ slug: f.slug }} className="block">
                <div className="aspect-square overflow-hidden rounded-md bg-elevated">
                  <ItemArt src={wfImage(f.imageName)} alt={f.name} className="size-full" />
                </div>
                <p className="mt-2 truncate font-display text-sm text-fg">{f.name}</p>
                <p className="truncate text-[0.65rem] text-subtle">{f.acquisition.summary}</p>
              </Link>
              <div className="mt-2 flex gap-1">
                <MarkButtons
                  entry={entry}
                  name={f.name}
                  maxRank={f.maxRank}
                  onToggle={(field) => onToggle(f, field)}
                />
              </div>
            </article>
          );
        })}
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted">Nothing matches that filter.</p>
      ) : null}
    </div>
  );
}

function WeaponTracker({
  items,
  categories,
  ownedMap,
  hydrated,
  onToggle,
}: {
  items: WeaponItem[];
  /** Category chips to offer; none when the list has a single kind. */
  categories?: string[];
  ownedMap: Marks;
  hydrated: boolean;
  onToggle: (item: WeaponItem, field: MarkField) => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<TrackFilter>("all");
  const [cat, setCat] = useState("all");
  const query = q.trim().toLowerCase();
  const shown = items.filter((w) => {
    if (cat !== "all" && w.category !== cat) return false;
    if (query && !w.name.toLowerCase().includes(query) && !w.type.toLowerCase().includes(query))
      return false;
    return matchesFilter(filter, ownedMap.get(w.slug), w);
  });

  return (
    <div className="space-y-4">
      <TrackerToolbar q={q} setQ={setQ} filter={filter} setFilter={setFilter} count={shown.length}>
        {categories?.length
          ? ["all", ...categories].map((c) => (
              <button key={c} type="button" onClick={() => setCat(c)} aria-pressed={cat === c}>
                <Badge tone={cat === c ? "accent" : "outline"}>{c}</Badge>
              </button>
            ))
          : null}
      </TrackerToolbar>
      <div className="overflow-hidden rounded-2xl bg-surface hairline">
        {shown.slice(0, 180).map((w) => {
          const entry = hydrated ? ownedMap.get(w.slug) : undefined;
          return (
            <div
              key={w.slug}
              className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-0"
            >
              <div className="size-10 overflow-hidden rounded-sm bg-elevated">
                <ItemArt src={wfImage(w.imageName)} alt={w.name} className="size-full" />
              </div>
              <Link to="/codex/$slug" params={{ slug: w.slug }} className="min-w-0 flex-1">
                <p className="truncate text-sm text-fg hover:text-accent">{w.name}</p>
                <p className="truncate text-xs text-subtle">
                  {w.type} · {w.acquisition.summary}
                </p>
              </Link>
              <MarkButtons
                entry={entry}
                name={w.name}
                maxRank={w.maxRank}
                onToggle={(field) => onToggle(w, field)}
              />
            </div>
          );
        })}
      </div>
      {shown.length > 180 ? (
        <p className="text-xs text-subtle">Showing 180 of {shown.length} — narrow the search.</p>
      ) : null}
      {shown.length === 0 ? (
        <p className="text-sm text-muted">Nothing matches that filter.</p>
      ) : null}
    </div>
  );
}

function TrackerToolbar({
  q,
  setQ,
  filter,
  setFilter,
  count,
  children,
}: {
  q: string;
  setQ: (v: string) => void;
  filter: TrackFilter;
  setFilter: (v: TrackFilter) => void;
  count: number;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search the tracker…"
        className="max-w-xs"
      />
      <div className="flex flex-wrap gap-2">
        {children}
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            aria-pressed={filter === f.id}
          >
            <Badge tone={filter === f.id ? "accent" : "outline"}>{f.label}</Badge>
          </button>
        ))}
      </div>
      <span className="font-display text-xs uppercase tracking-[0.16em] text-subtle">
        {count} listed
      </span>
    </div>
  );
}

function MarkButtons({
  entry,
  name,
  maxRank,
  onToggle,
}: {
  entry: OwnedEntry | undefined;
  name: string;
  maxRank: number;
  onToggle: (field: MarkField) => void;
}) {
  const owned = isOwned(entry);
  const mastered = isMastered(entry);
  const rank40 = isRank40(entry);
  return (
    <>
      <MarkButton
        active={owned}
        onClick={() => onToggle("owned")}
        label={owned ? "Owned" : "Own"}
        title={owned ? `Unmark ${name} as owned` : `Mark ${name} as owned`}
      />
      <MarkButton
        active={mastered}
        onClick={() => onToggle("mastered")}
        label={mastered ? "Mastered" : "Master"}
        title={mastered ? `Unmark ${name} as mastered` : `Mark ${name} as mastered`}
      />
      {maxRank >= 40 ? (
        <MarkButton
          active={rank40}
          onClick={() => onToggle("rank40")}
          label="R40"
          title={rank40 ? `Unmark ${name} as rank 40` : `Mark ${name} as rank 40 (Forma past 30)`}
        />
      ) : null}
    </>
  );
}

function MarkButton({
  active,
  onClick,
  label,
  title,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={cn(
        "h-7 rounded-md px-2 font-display text-[0.62rem] uppercase tracking-[0.12em]",
        active ? "bg-accent text-bg" : "bg-elevated text-muted hover:text-fg",
      )}
    >
      {label}
    </button>
  );
}

function ProgressRow({
  name,
  value,
  total,
  bar,
}: {
  name: string;
  value: number;
  total: number;
  bar: string;
}) {
  return (
    <div className="mt-2">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted">{name}</span>
        <span className="tabular text-fg">
          {value.toLocaleString()}
          <span className="text-subtle">/{total ? total.toLocaleString() : "—"}</span>
          <span className="ml-2 text-subtle">
            {total ? `${(total - value).toLocaleString()} to go` : ""}
          </span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-elevated">
        <div
          className={cn("h-full", bar)}
          style={{ width: `${total ? Math.round((value / total) * 100) : 0}%` }}
        />
      </div>
    </div>
  );
}

function StarChartStat({ totals }: { totals: ChartTotals | null }) {
  return (
    <div className="rounded-xl bg-surface p-4 hairline">
      <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">
        Star Chart
      </p>
      <ProgressRow
        name="Nodes"
        value={totals?.nodes.done ?? 0}
        total={totals?.nodes.total ?? 0}
        bar="bg-accent"
      />
      <ProgressRow
        name="Junctions"
        value={totals?.junctions.done ?? 0}
        total={totals?.junctions.total ?? 0}
        bar="bg-muted"
      />
      <ProgressRow
        name="Steel Path mastery"
        value={totals?.steel.mastery ?? 0}
        total={totals?.steel.maxMastery ?? 0}
        bar="bg-live"
      />
    </div>
  );
}

function ProgressStat({
  label,
  owned,
  mastered,
  total,
  extra,
}: {
  label: string;
  owned: number;
  mastered: number;
  total: number;
  /** One more progress line, such as Railjack Intrinsic ranks. */
  extra?: { label: string; value: number; total: number };
}) {
  const row = (name: string, n: number, of: number, bar: string) => (
    <ProgressRow name={name} value={n} total={of} bar={bar} />
  );
  return (
    <div className="rounded-xl bg-surface p-4 hairline">
      <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">{label}</p>
      {/* The Drifter has no items to own, only Intrinsics */}
      {total ? row("Mastered", mastered, total, "bg-accent") : null}
      {total ? row("Owned", owned, total, "bg-muted") : null}
      {extra ? row(extra.label, extra.value, extra.total, "bg-live") : null}
    </div>
  );
}

function IntrinsicsPanel({
  set,
  ranks,
  hydrated,
  onSet,
}: {
  set: IntrinsicSet;
  ranks: Record<string, number>;
  hydrated: boolean;
  onSet: (key: string, rank: number) => void;
}) {
  const { title, schools, key } = INTRINSICS[set];
  const total = hydrated ? intrinsicTotal(set, ranks) : 0;
  const max = schools.length * INTRINSIC_MAX;
  return (
    <Panel title={title}>
      <p className="text-sm text-muted">
        Each rank is worth 1,500 mastery. Set the rank you've reached in each school.
      </p>
      <ul className="mt-4 space-y-3">
        {schools.map((school) => {
          const rank = hydrated ? (ranks[key(school)] ?? 0) : 0;
          const setRank = (n: number) => onSet(key(school), n);
          return (
            <li key={school} className="flex items-center gap-3">
              <span className="w-28 shrink-0 font-display text-xs uppercase tracking-[0.14em] text-fg">
                {school}
              </span>
              <button
                type="button"
                className="size-7 shrink-0 rounded-md bg-elevated text-muted hover:text-fg disabled:opacity-40"
                onClick={() => setRank(rank - 1)}
                disabled={rank <= 0}
                aria-label={`Lower ${school} rank`}
              >
                −
              </button>
              <div className="flex flex-1 gap-1" role="group" aria-label={`${school} rank`}>
                {Array.from({ length: INTRINSIC_MAX }, (_, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setRank(rank === i + 1 ? i : i + 1)}
                    aria-label={`Set ${school} to rank ${i + 1}`}
                    aria-pressed={rank >= i + 1}
                    className={cn(
                      "h-3 flex-1 rounded-sm",
                      rank >= i + 1 ? "bg-live" : "bg-elevated hover:bg-border-strong",
                    )}
                  />
                ))}
              </div>
              <button
                type="button"
                className="size-7 shrink-0 rounded-md bg-elevated text-muted hover:text-fg disabled:opacity-40"
                onClick={() => setRank(rank + 1)}
                disabled={rank >= INTRINSIC_MAX}
                aria-label={`Raise ${school} rank`}
              >
                +
              </button>
              <span className="w-12 shrink-0 text-right tabular text-sm text-fg">
                {rank}/{INTRINSIC_MAX}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-subtle">
        {total}/{max} ranks · {(total * 1500).toLocaleString()} of {(max * 1500).toLocaleString()}{" "}
        mastery
      </p>
    </Panel>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface p-4 hairline">
      <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">{label}</p>
      <p className="tabular font-display text-3xl text-fg">{value}</p>
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {Array.from({ length: 10 }).map((_, i) => (
        <Skeleton key={i} className="h-48" />
      ))}
    </div>
  );
}
