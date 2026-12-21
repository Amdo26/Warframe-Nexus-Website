import { useEffect, useState } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { periodStart, type Cadence, type ResetRule } from "@/lib/periods";
import type { Platform } from "@/lib/wf/types";

export type CustomTask = {
  id: string;
  title: string;
  cadence: Cadence;
};

/**
 * A collection mark. Owned and mastered are independent: an item can be mastered and then
 * sold. Entries saved before `owned` existed meant "owned", so a missing flag reads as owned.
 */
export type OwnedEntry = {
  slug: string;
  name: string;
  kind: "warframe" | "weapon" | "item";
  owned?: boolean;
  mastered: boolean;
  /** Taken past 30 to rank 40 with Forma (Kuva, Tenet and Coda weapons, necramechs...). */
  rank40?: boolean;
};

export function isRank40(entry?: Pick<OwnedEntry, "rank40"> | null) {
  return Boolean(entry?.rank40);
}

export function isOwned(entry?: Pick<OwnedEntry, "owned"> | null) {
  return Boolean(entry) && entry?.owned !== false;
}

export function isMastered(entry?: Pick<OwnedEntry, "mastered"> | null) {
  return Boolean(entry?.mastered);
}

export type WishItem = {
  slug: string;
  name: string;
  kind: "market" | "codex";
  note?: string;
};

type NexusState = {
  platform: Platform;
  setPlatform: (platform: Platform) => void;
  watchlist: WishItem[];
  toggleWatch: (item: WishItem) => void;
  owned: OwnedEntry[];
  /**
   * Set any mark; the others keep their value. Rank 40 implies mastered, and unmastering clears
   * rank 40. An item with no marks is dropped.
   */
  markProgress: (
    item: Pick<OwnedEntry, "slug" | "name" | "kind">,
    next: { owned?: boolean; mastered?: boolean; rank40?: boolean },
  ) => void;
  clearMarks: (slug: string) => void;
  /**
   * Intrinsic ranks (0-10), 1,500 mastery each. Railjack schools are keyed by name ("Gunnery"),
   * Drifter schools with a prefix ("drifter:Combat").
   */
  intrinsics: Record<string, number>;
  setIntrinsic: (school: string, rank: number) => void;
  /** Count Founders pack exclusives (Excalibur Prime, Lato Prime, Skana Prime) in the Arsenal. */
  includeFounders: boolean;
  setIncludeFounders: (value: boolean) => void;
  /** Star Chart node ID -> bits: 1 = cleared, 2 = cleared on the Steel Path. */
  starChart: Record<string, number>;
  /** Turn one progress bit on or off for many nodes at once (a whole planet). */
  setChartNodes: (ids: string[], bit: number, on: boolean) => void;
  foundry: WishItem[];
  toggleFoundry: (item: WishItem) => void;
  /** Weeklies checklist: task id -> start (ms, UTC) of the period it was ticked in. */
  checkDone: Record<string, number>;
  checkHidden: string[];
  checkCustom: CustomTask[];
  hideDone: boolean;
  toggleCheck: (id: string, cadence: Cadence, rule?: ResetRule) => void;
  resetChecks: (ids: string[]) => void;
  hideTask: (id: string) => void;
  unhideAllTasks: () => void;
  setHideDone: (value: boolean) => void;
  addCustomTask: (title: string, cadence: Cadence) => void;
  removeCustomTask: (id: string) => void;
};

const STORE_KEY = "nexus-tenno";

/**
 * Saved data loads after the page mounts. Until it has, the store holds empty defaults, and
 * saving then would write those over the player's progress. Hold every write until loaded.
 */
let storageReady = false;
const guardedStorage = createJSONStorage<Partial<NexusState>>(() => ({
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => {
    if (storageReady) localStorage.setItem(name, value);
  },
  removeItem: (name) => localStorage.removeItem(name),
}));

/**
 * Browsers may clear site storage when space runs low. Once the player has progress, ask
 * to keep it; Chrome and Edge decide silently, based on how much the site is used.
 */
let askedToKeep = false;
function keepStorage() {
  if (askedToKeep || typeof navigator === "undefined" || !navigator.storage?.persist) return;
  askedToKeep = true;
  void navigator.storage
    .persisted()
    .then((kept) => (kept ? true : navigator.storage.persist()))
    .catch(() => false);
}

export const useNexus = create<NexusState>()(
  persist(
    (set, get) => ({
      platform: "pc",
      setPlatform: (platform) => set({ platform }),
      watchlist: [],
      toggleWatch: (item) => {
        const exists = get().watchlist.some((w) => w.slug === item.slug);
        set({
          watchlist: exists
            ? get().watchlist.filter((w) => w.slug !== item.slug)
            : [{ ...item }, ...get().watchlist].slice(0, 80),
        });
      },
      owned: [],
      markProgress: (item, next) => {
        keepStorage();
        const list = get().owned;
        const current = list.find((o) => o.slug === item.slug);
        const owned = next.owned ?? isOwned(current);
        // Rank 40 comes after rank 30: setting it masters the item, unmastering clears it
        const rank40 = next.mastered === false ? false : (next.rank40 ?? isRank40(current));
        const mastered = rank40 || (next.mastered ?? isMastered(current));
        if (!owned && !mastered) {
          set({ owned: list.filter((o) => o.slug !== item.slug) });
          return;
        }
        const entry: OwnedEntry = {
          slug: item.slug,
          name: item.name,
          kind: item.kind,
          owned,
          mastered,
          ...(rank40 ? { rank40 } : {}),
        };
        set({
          owned: current ? list.map((o) => (o.slug === item.slug ? entry : o)) : [entry, ...list],
        });
      },
      clearMarks: (slug) => set({ owned: get().owned.filter((o) => o.slug !== slug) }),
      intrinsics: {},
      setIntrinsic: (school, rank) => {
        keepStorage();
        const clamped = Math.max(0, Math.min(10, Math.round(rank)));
        set({ intrinsics: { ...get().intrinsics, [school]: clamped } });
      },
      includeFounders: false,
      setIncludeFounders: (value) => set({ includeFounders: value }),
      starChart: {},
      setChartNodes: (ids, bit, on) => {
        keepStorage();
        const next = { ...get().starChart };
        for (const id of ids) {
          const value = on ? (next[id] ?? 0) | bit : (next[id] ?? 0) & ~bit;
          if (value) next[id] = value;
          else delete next[id];
        }
        set({ starChart: next });
      },
      foundry: [],
      toggleFoundry: (item) => {
        const exists = get().foundry.some((w) => w.slug === item.slug);
        set({
          foundry: exists
            ? get().foundry.filter((w) => w.slug !== item.slug)
            : [{ ...item }, ...get().foundry].slice(0, 40),
        });
      },
      checkDone: {},
      checkHidden: [],
      checkCustom: [],
      hideDone: false,
      toggleCheck: (id, cadence, rule) => {
        const start = periodStart(cadence, Date.now(), rule);
        const next = { ...get().checkDone };
        if (next[id] === start) delete next[id];
        else next[id] = start;
        set({ checkDone: next });
      },
      resetChecks: (ids) => {
        const next = { ...get().checkDone };
        for (const id of ids) delete next[id];
        set({ checkDone: next });
      },
      hideTask: (id) => {
        if (get().checkHidden.includes(id)) return;
        set({ checkHidden: [...get().checkHidden, id] });
      },
      unhideAllTasks: () => set({ checkHidden: [] }),
      setHideDone: (value) => set({ hideDone: value }),
      addCustomTask: (title, cadence) => {
        const clean = title.trim().slice(0, 80);
        if (!clean || get().checkCustom.length >= 40) return;
        const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        set({ checkCustom: [...get().checkCustom, { id, title: clean, cadence }] });
      },
      removeCustomTask: (id) => {
        const done = { ...get().checkDone };
        delete done[id];
        set({
          checkCustom: get().checkCustom.filter((t) => t.id !== id),
          checkDone: done,
        });
      },
    }),
    {
      name: STORE_KEY,
      skipHydration: true,
      storage: guardedStorage,
      // The removed profile import saved a Warframe account ID here; leave it out of every
      // save so it's gone from the browser the next time progress is saved
      partialize: (state) => {
        const saved: Partial<NexusState> & { profileId?: string } = { ...state };
        delete saved.profileId;
        return saved;
      },
      onRehydrateStorage: () => (_state, error) => {
        if (error && typeof localStorage !== "undefined") {
          // Keep unreadable data aside instead of silently overwriting it
          const raw = localStorage.getItem(STORE_KEY);
          if (raw) localStorage.setItem(`${STORE_KEY}-unreadable-${Date.now()}`, raw);
        }
        storageReady = true;
      },
    },
  ),
);

export type NexusBackup = {
  app: "nexus";
  version: 1;
  exportedAt: string;
  data: Pick<
    NexusState,
    | "platform"
    | "owned"
    | "intrinsics"
    | "starChart"
    | "includeFounders"
    | "watchlist"
    | "foundry"
    | "checkDone"
    | "checkHidden"
    | "checkCustom"
    | "hideDone"
  >;
};

/** Everything worth keeping, as a file the player can save and restore anywhere. */
export function exportBackup(): NexusBackup {
  const s = useNexus.getState();
  return {
    app: "nexus",
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      platform: s.platform,
      owned: s.owned,
      intrinsics: s.intrinsics,
      starChart: s.starChart,
      includeFounders: s.includeFounders,
      watchlist: s.watchlist,
      foundry: s.foundry,
      checkDone: s.checkDone,
      checkHidden: s.checkHidden,
      checkCustom: s.checkCustom,
      hideDone: s.hideDone,
    },
  };
}

/**
 * Merge a backup into what this browser already has, so restoring never throws away
 * newer marks: an item is owned or mastered if either copy says so, a Star Chart node is
 * cleared if either copy cleared it, Intrinsics keep the
 * higher rank, lists are joined.
 */
export function importBackup(raw: unknown): { marks: number } {
  const root = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data = (root.data ?? (root.state as unknown) ?? root) as Partial<NexusBackup["data"]>;
  if (!data || typeof data !== "object" || !Array.isArray(data.owned)) {
    throw new Error("This file isn't a Nexus backup.");
  }
  const s = useNexus.getState();
  const marks = new Map(s.owned.map((o) => [o.slug, o]));
  let added = 0;
  for (const e of data.owned) {
    if (!e || typeof e.slug !== "string" || typeof e.name !== "string") continue;
    const cur = marks.get(e.slug);
    const owned = isOwned(cur) || isOwned(e);
    const rank40 = isRank40(cur) || isRank40(e);
    const mastered = rank40 || isMastered(cur) || isMastered(e);
    if (!cur) added++;
    marks.set(e.slug, {
      slug: e.slug,
      name: e.name,
      kind: e.kind ?? "item",
      owned,
      mastered,
      ...(rank40 ? { rank40 } : {}),
    });
  }
  const join = <T>(mine: T[], theirs: unknown, key: (t: T) => string) => {
    const seen = new Set(mine.map(key));
    const extra = (Array.isArray(theirs) ? (theirs as T[]) : []).filter(
      (t) => t && !seen.has(key(t)),
    );
    return [...mine, ...extra];
  };
  const checkDone = { ...s.checkDone };
  for (const [id, at] of Object.entries(data.checkDone ?? {})) {
    if (typeof at === "number") checkDone[id] = Math.max(checkDone[id] ?? 0, at);
  }
  const intrinsics = { ...s.intrinsics };
  for (const [school, rank] of Object.entries(data.intrinsics ?? {})) {
    if (typeof rank === "number")
      intrinsics[school] = Math.max(intrinsics[school] ?? 0, Math.min(10, rank));
  }
  const starChart = { ...s.starChart };
  for (const [id, bits] of Object.entries(data.starChart ?? {})) {
    if (typeof bits === "number") starChart[id] = (starChart[id] ?? 0) | (bits & 3);
  }
  useNexus.setState({
    owned: [...marks.values()],
    intrinsics,
    starChart,
    // A backup made with Founders items switched on turns them on here too
    includeFounders: s.includeFounders || data.includeFounders === true,
    watchlist: join(s.watchlist, data.watchlist, (w) => w.slug),
    foundry: join(s.foundry, data.foundry, (w) => w.slug),
    checkCustom: join(s.checkCustom, data.checkCustom, (t) => t.id),
    checkHidden: [
      ...new Set([...s.checkHidden, ...(Array.isArray(data.checkHidden) ? data.checkHidden : [])]),
    ],
    checkDone,
  });
  return { marks: added };
}

export function useHasHydrated() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    const persist = useNexus.persist;
    if (!persist) {
      setHydrated(true);
      return;
    }
    const unsub = persist.onFinishHydration(() => setHydrated(true));
    if (!persist.hasHydrated()) void persist.rehydrate();
    else setHydrated(true);
    // Another tab saved: reload from storage so this tab doesn't save an old copy over it
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORE_KEY) void persist.rehydrate();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      unsub();
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return hydrated;
}
