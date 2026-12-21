import { Download, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { exportBackup, importBackup, useNexus } from "@/lib/stores";

/**
 * Progress saves itself in this browser. A backup file carries it to another browser or
 * device, or back after site data is cleared.
 */
export function BackupPanel() {
  const marks = useNexus((s) => s.owned.length);
  const fileRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [host, setHost] = useState("");
  const [kept, setKept] = useState<boolean | null>(null);

  useEffect(() => {
    setHost(window.location.host);
    void navigator.storage?.persisted?.().then(setKept).catch(() => setKept(null));
  }, [marks]);

  const save = () => {
    const blob = new Blob([JSON.stringify(exportBackup(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nexus-progress-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNote({ tone: "ok", text: "Backup saved to your downloads." });
  };

  const restore = async (file: File) => {
    try {
      const { marks: added } = importBackup(JSON.parse(await file.text()));
      setNote({
        tone: "ok",
        text: added
          ? `Restored. ${added} item${added === 1 ? "" : "s"} added; existing marks kept.`
          : "Restored. Marks merged with what this browser already had.",
      });
    } catch (err) {
      setNote({ tone: "error", text: err instanceof Error && err.message ? err.message : "Couldn't read that file." });
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-surface p-4 hairline sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-display text-[0.62rem] uppercase tracking-[0.16em] text-subtle">Your progress</p>
        <p className="mt-1 text-muted">
          Saves automatically in this browser{host ? ` at ${host}` : ""}
          {kept ? ", protected from automatic clean-up" : ""}. Use a backup to move it to another
          browser or device, or to get it back after clearing site data.
        </p>
        {note ? (
          <p role="status" className={note.tone === "ok" ? "mt-1 text-accent" : "mt-1 text-danger"}>
            {note.text}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="outline" size="sm" onClick={save}>
          <Download className="size-3.5" />
          Save backup
        </Button>
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
          <Upload className="size-3.5" />
          Restore
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void restore(file);
          }}
        />
      </div>
    </div>
  );
}
