import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CLEARED, STEEL_PATH, chartTotals, type ChartNode } from "@/lib/wf/star-chart";

type Filter = "all" | "todo" | "steel";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "todo", label: "Not cleared" },
  { id: "steel", label: "Not cleared on Steel Path" },
];

export function StarChartTracker({
  nodes,
  progress,
  hydrated,
  onSet,
}: {
  nodes: ChartNode[];
  progress: Record<string, number>;
  hydrated: boolean;
  onSet: (ids: string[], bit: number, on: boolean) => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const bitsOf = (id: string) => (hydrated ? (progress[id] ?? 0) : 0);

  // The Steel Path version opens only after the normal clear: ticking it ticks both, and
  // unticking the normal clear unticks both
  const mark = (ids: string[], bit: number, on: boolean) => {
    if (bit === STEEL_PATH && on) onSet(ids, CLEARED | STEEL_PATH, true);
    else if (bit === CLEARED && !on) onSet(ids, CLEARED | STEEL_PATH, false);
    else onSet(ids, bit, on);
  };

  const planets = useMemo(() => {
    const query = q.trim().toLowerCase();
    const groups = new Map<string, ChartNode[]>();
    for (const n of nodes) {
      if (query && !`${n.name} ${n.planet} ${n.type}`.toLowerCase().includes(query)) continue;
      const bits = hydrated ? (progress[n.id] ?? 0) : 0;
      if (filter === "todo" && bits & CLEARED) continue;
      if (filter === "steel" && bits & STEEL_PATH) continue;
      const list = groups.get(n.planet) ?? [];
      list.push(n);
      groups.set(n.planet, list);
    }
    return [...groups.entries()];
  }, [nodes, progress, hydrated, q, filter]);

  const totals = chartTotals(nodes, hydrated ? progress : {});

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search nodes or planets…"
          className="max-w-xs"
        />
        <div className="flex flex-wrap gap-2">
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
      </div>

      <p className="text-sm text-muted">
        Nodes {totals.nodes.done}/{totals.nodes.total} · Junctions {totals.junctions.done}/
        {totals.junctions.total} · {totals.nodes.mastery.toLocaleString()} of{" "}
        {totals.nodes.maxMastery.toLocaleString()} mastery, plus{" "}
        {totals.steel.mastery.toLocaleString()} of {totals.steel.maxMastery.toLocaleString()} on the
        Steel Path. Only nodes that give mastery are listed.
      </p>

      {planets.length ? (
        <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {planets.map(([planet, list]) => {
            const ids = list.map((n) => n.id);
            const allCleared = ids.every((id) => bitsOf(id) & CLEARED);
            const allSteel = ids.every((id) => bitsOf(id) & STEEL_PATH);
            const cleared = ids.filter((id) => bitsOf(id) & CLEARED).length;
            return (
              <section key={planet} className="rounded-xl bg-surface p-3 hairline">
                <header className="flex items-center gap-2">
                  <h3 className="min-w-0 flex-1 truncate font-display text-sm uppercase tracking-[0.14em] text-fg">
                    {planet}
                  </h3>
                  <span className="tabular text-xs text-subtle">
                    {cleared}/{list.length}
                  </span>
                  <Toggle
                    on={allCleared}
                    label="All"
                    title={`${allCleared ? "Unmark" : "Mark"} every ${planet} node as cleared`}
                    onClick={() => mark(ids, CLEARED, !allCleared)}
                  />
                  <Toggle
                    on={allSteel}
                    label="All SP"
                    title={`${allSteel ? "Unmark" : "Mark"} every ${planet} node as cleared on the Steel Path`}
                    onClick={() => mark(ids, STEEL_PATH, !allSteel)}
                  />
                </header>
                <ul className="mt-2 divide-y divide-border">
                  {list.map((n) => {
                    const bits = bitsOf(n.id);
                    return (
                      <li key={n.id} className="flex items-center gap-2 py-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm text-fg">
                            {n.name}
                            {n.junction ? (
                              <span className="ml-2 font-display text-[0.6rem] uppercase tracking-[0.14em] text-accent">
                                Junction
                              </span>
                            ) : null}
                          </p>
                          <p className="truncate text-xs text-subtle">
                            {n.junction ? "Specter" : n.type} · {n.mastery.toLocaleString()} mastery
                          </p>
                        </div>
                        <Toggle
                          on={Boolean(bits & CLEARED)}
                          label="Cleared"
                          title={`${bits & CLEARED ? "Unmark" : "Mark"} ${n.name} as cleared`}
                          onClick={() => mark([n.id], CLEARED, !(bits & CLEARED))}
                        />
                        <Toggle
                          on={Boolean(bits & STEEL_PATH)}
                          label="SP"
                          title={`${bits & STEEL_PATH ? "Unmark" : "Mark"} ${n.name} as cleared on the Steel Path`}
                          onClick={() => mark([n.id], STEEL_PATH, !(bits & STEEL_PATH))}
                        />
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <p className="text-sm text-muted">Nothing matches that filter.</p>
      )}
    </div>
  );
}

function Toggle({
  on,
  label,
  title,
  onClick,
}: {
  on: boolean;
  label: string;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={on}
      className={cn(
        "h-7 shrink-0 rounded-md px-2 font-display text-[0.62rem] uppercase tracking-[0.12em]",
        on ? "bg-accent text-bg" : "bg-elevated text-muted hover:text-fg",
      )}
    >
      {label}
    </button>
  );
}
