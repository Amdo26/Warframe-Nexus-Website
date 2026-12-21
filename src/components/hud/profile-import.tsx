import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rankLabel } from "@/lib/mastery";
import { findAccountId, profileToMarks } from "@/lib/profile-import";
import { importBackup, useNexus } from "@/lib/stores";
import { getProfile } from "@/lib/wf/api";
import type { WarframeItem, WeaponItem } from "@/lib/wf/types";

/**
 * Fill the Arsenal from the player's public Warframe profile: mastered and rank 40 items,
 * Star Chart clears and Intrinsic ranks. Marks are only ever added, never removed.
 */
export function ProfileImportPanel({
  items,
  nodeIds,
  ready,
}: {
  items: (WarframeItem | WeaponItem)[];
  nodeIds: Set<string>;
  ready: boolean;
}) {
  const savedId = useNexus((s) => s.profileId);
  const setProfileId = useNexus((s) => s.setProfileId);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (savedId && !text) setText(savedId);
  }, [savedId, text]);

  const run = async () => {
    const accountId = findAccountId(text);
    if (!accountId) {
      setNote({
        tone: "error",
        text: "Paste your 24-character account ID (letters a-f and numbers).",
      });
      return;
    }
    setBusy(true);
    setNote(null);
    try {
      const profile = await getProfile({ data: { accountId } });
      const result = profileToMarks(profile, items, nodeIds);
      importBackup(result.backup);
      setProfileId(accountId);
      const intrinsicRanks = Object.values(profile.intrinsics).reduce((a, b) => a + b, 0);
      setNote({
        tone: "ok",
        text:
          `Imported ${profile.displayName || "your profile"} (in-game ${rankLabel(profile.masteryRank)}): ` +
          `${result.mastered} mastered items, ${result.rank40} of them at rank 40, ` +
          `${result.nodes} Star Chart nodes and ${intrinsicRanks} Intrinsic ranks. ` +
          `Existing marks were kept.`,
      });
    } catch (err) {
      setNote({
        tone: "error",
        text:
          err instanceof Error && err.message
            ? err.message
            : "Couldn't reach Warframe's profile service.",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl bg-surface p-4 hairline">
      <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">
        Import from your Warframe profile
      </p>
      <p className="mt-1 text-sm text-muted">
        Reads your public profile to mark what you've mastered (and taken to rank 40), the Star
        Chart nodes you've cleared and your Intrinsic ranks. It can't see what you currently own.
      </p>
      <form
        className="mt-3 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Account ID, e.g. 5a1b2c3d4e5f60718293a4b5"
          aria-label="Warframe account ID"
          className="sm:max-w-sm"
          spellCheck={false}
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={busy || !ready}
          className="sm:self-center"
        >
          <RefreshCw className={busy ? "size-3.5 animate-spin" : "size-3.5"} />
          {busy ? "Importing…" : savedId ? "Sync again" : "Import"}
        </Button>
      </form>
      {!ready ? (
        <p className="mt-2 text-xs text-subtle">Waiting for the item list to load…</p>
      ) : null}
      {note ? (
        <p
          role="status"
          className={note.tone === "ok" ? "mt-2 text-sm text-accent" : "mt-2 text-sm text-danger"}
        >
          {note.text}
        </p>
      ) : null}
      <details className="mt-3 text-xs text-subtle">
        <summary className="cursor-pointer text-muted hover:text-fg">
          Where do I find my account ID?
        </summary>
        <p className="mt-2">
          On PC, open the file <code className="text-fg">%LOCALAPPDATA%\Warframe\EE.log</code> in a
          text editor and search for <code className="text-fg">Logged in</code>. The 24-character
          code in brackets after your name is your account ID. You can paste the whole line here.
          The ID is sent to Digital Extremes' profile service to read your profile, and remembered
          on this device so you can sync again later.
        </p>
      </details>
    </div>
  );
}
