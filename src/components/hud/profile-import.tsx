import { ExternalLink, RefreshCw, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { rankLabel } from "@/lib/mastery";
import {
  findAccountId,
  parseProfile,
  PROFILE_BLOCKED,
  profileToMarks,
  profileUrl,
  type ProfileSnapshot,
} from "@/lib/profile-import";
import { importBackup, useNexus } from "@/lib/stores";
import { getProfile } from "@/lib/wf/api";
import type { WarframeItem, WeaponItem } from "@/lib/wf/types";

/**
 * Fill the Arsenal from the player's public Warframe profile: mastered and rank 40 items,
 * Star Chart clears and Intrinsic ranks. Marks are only ever added, never removed.
 *
 * The site's server fetches the profile first. Digital Extremes refuses that request from some
 * cloud hosts, so the panel can also take the profile as the player's own browser sees it:
 * open the link, then paste the page's text or upload it as a file.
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
  const [pasted, setPasted] = useState("");
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (savedId && !text) setText(savedId);
  }, [savedId, text]);

  const accountId = findAccountId(text);

  const apply = (profile: ProfileSnapshot) => {
    const result = profileToMarks(profile, items, nodeIds);
    importBackup(result.backup);
    if (accountId) setProfileId(accountId);
    const intrinsicRanks = Object.values(profile.intrinsics).reduce((a, b) => a + b, 0);
    const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    setNote({
      tone: "ok",
      text:
        `Imported ${profile.displayName || "your profile"} (in-game ${rankLabel(profile.masteryRank)}): ` +
        `${count(result.mastered, "mastered item")}, ${result.rank40} at rank 40, ` +
        `${count(result.nodes, "Star Chart node")} and ${count(intrinsicRanks, "Intrinsic rank")}. ` +
        `Existing marks were kept.`,
    });
    setManual(false);
    setPasted("");
  };

  const fetchProfile = async () => {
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
      apply(await getProfile({ data: { accountId } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (message.startsWith(PROFILE_BLOCKED) || !message) {
        setManual(true);
        setNote({
          tone: "error",
          text: "Warframe's profile service didn't let this site fetch it. Use the steps below instead.",
        });
      } else {
        setNote({ tone: "error", text: message });
      }
    } finally {
      setBusy(false);
    }
  };

  const importText = (raw: string) => {
    try {
      apply(parseProfile(JSON.parse(raw)));
    } catch (err) {
      setNote({
        tone: "error",
        text:
          err instanceof SyntaxError
            ? "That isn't the profile data. Copy everything on the page the link opens."
            : err instanceof Error && err.message
              ? err.message
              : "Couldn't read that profile data.",
      });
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
          void fetchProfile();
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

      {manual ? (
        <div className="mt-3 space-y-2 rounded-lg bg-elevated p-3 text-sm">
          <p className="text-muted">
            1. Open your profile data in a new tab
            {accountId ? "" : " (enter your account ID above first)"}:
          </p>
          {accountId ? (
            <Button asChild variant="outline" size="sm">
              <a href={profileUrl(accountId)} target="_blank" rel="noreferrer">
                Open my profile data <ExternalLink className="size-3.5" />
              </a>
            </Button>
          ) : null}
          <p className="text-muted">
            2. Select everything on that page (Ctrl+A), copy it, and paste it here. Or save the page
            and upload the file.
          </p>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            aria-label="Profile data"
            placeholder='{"Results":[{"AccountId": …'
            rows={4}
            spellCheck={false}
            className="w-full rounded-md bg-bg p-2 font-mono text-xs text-fg hairline"
          />
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!pasted.trim() || !ready}
              onClick={() => importText(pasted)}
            >
              Import pasted data
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!ready}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="size-3.5" />
              Upload saved page
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json,.txt,.php"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) importText(await file.text());
              }}
            />
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="mt-2 text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
          onClick={() => setManual(true)}
        >
          Paste profile data instead
        </button>
      )}

      <details className="mt-3 text-xs text-subtle">
        <summary className="cursor-pointer text-muted hover:text-fg">
          Where do I find my account ID?
        </summary>
        <div className="mt-2 space-y-2">
          <p>
            Your account ID is a 24-character code of numbers and the letters a–f. Warframe doesn't
            show it in game, and current versions no longer write it to the game's log either, so
            for many players there's no easy way to find it.
          </p>
          <p>
            Worth checking on PC: open{" "}
            <code className="text-fg">%LOCALAPPDATA%\Warframe\EE.log</code> in a text editor and
            search for <code className="text-fg">Logged in</code>. If the line ends with a code in
            brackets, like{" "}
            <code className="text-fg">Logged in YourName (5a1b2c3d4e5f60718293a4b5)</code>, that
            code is your ID and you can paste the whole line here. If it ends with just your name,
            your log doesn't have it.
          </p>
          <p>
            Other codes in the log are mostly item IDs. The <code className="text-fg">mm=</code>{" "}
            code next to your name looks like a matchmaking ID rather than your account ID, and the{" "}
            <code className="text-fg">memberAccountId</code> codes belong to other players in your
            squads.
          </p>
          <p>
            Digital Extremes' profile service also refuses some requests, so even with the right ID
            an import can fail for a while. If you can't import, mark your progress by hand and use
            Save backup to keep it.
          </p>
          <p>
            The ID is sent only to Digital Extremes' profile service, and is remembered on this
            device so you can sync again later.
          </p>
        </div>
      </details>
    </div>
  );
}
