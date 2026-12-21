import { cn } from "@/lib/utils";
import { pointsForRank, rankForPoints, rankLabel, rankTitle } from "@/lib/mastery";

export type MasterySource = { label: string; earned: number; max: number };

/** Mastery Rank worked out from everything marked in the Arsenal. */
export function MasteryOverview({ sources, ready }: { sources: MasterySource[]; ready: boolean }) {
  const earned = sources.reduce((sum, s) => sum + s.earned, 0);
  const max = sources.reduce((sum, s) => sum + s.max, 0);
  const rank = rankForPoints(earned);
  const floor = pointsForRank(rank);
  const next = pointsForRank(rank + 1);
  const toNext = Math.max(0, next - earned);
  const pct = Math.min(100, Math.round(((earned - floor) / (next - floor)) * 100));
  const maxRank = rankForPoints(max);

  return (
    <section className="rounded-2xl bg-surface p-5 hairline" aria-label="Mastery Rank overview">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">
            Mastery Rank
          </p>
          <p className="mt-1 font-display text-4xl tracking-[0.08em] text-fg">
            {ready ? rankLabel(rank) : "—"}
            <span className="ml-3 align-middle text-base tracking-[0.12em] text-accent">
              {ready ? rankTitle(rank) : ""}
            </span>
          </p>
        </div>
        <div className="text-right text-sm text-muted">
          <p className="tabular text-fg">
            {ready ? earned.toLocaleString() : "—"}
            <span className="text-subtle"> / {ready ? max.toLocaleString() : "—"} mastery</span>
          </p>
          <p className="text-xs">
            {ready
              ? `Everything tracked here reaches ${rankLabel(maxRank)} (${rankTitle(maxRank)})`
              : ""}
          </p>
        </div>
      </div>

      <div className="mt-4">
        <div className="flex justify-between text-xs text-muted">
          <span>{ready ? `${rankLabel(rank)} → ${rankLabel(rank + 1)}` : ""}</span>
          <span className="tabular">
            {ready ? `${toNext.toLocaleString()} to go (${next.toLocaleString()} needed)` : ""}
          </span>
        </div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-elevated">
          <div className="h-full bg-accent" style={{ width: `${ready ? pct : 0}%` }} />
        </div>
      </div>

      <div className="mt-5 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {sources.map((s) => {
          const share = s.max ? Math.round((s.earned / s.max) * 100) : 0;
          return (
            <div key={s.label}>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-muted">{s.label}</span>
                <span className="tabular text-fg">
                  {ready ? s.earned.toLocaleString() : "—"}
                  <span className="text-subtle">/{ready ? s.max.toLocaleString() : "—"}</span>
                </span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-elevated">
                <div
                  className={cn("h-full", share === 100 ? "bg-live" : "bg-accent")}
                  style={{ width: `${ready ? share : 0}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-4 text-xs text-subtle">
        Worked out from your marks, so it shows the rank your marked progress adds up to. A mastered
        item counts as rank 30. Kuva, Tenet and Coda weapons, the Paracesis and necramechs can go to
        rank 40 with Forma; mark them R40 to count the extra 1,000 (2,000 for a necramech).
      </p>
    </section>
  );
}
