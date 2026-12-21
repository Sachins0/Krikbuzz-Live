import { useState } from "react";
import { Shield, Play, Pause, FastForward, Flame } from "lucide-react";
import { api, ApiClientError } from "../api/client";

export function AdminSimControls({
  matchId,
  simulatorRunning,
  onStatusChange,
}: {
  matchId: string;
  simulatorRunning: boolean;
  onStatusChange: (running: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async (label: string, payload: Parameters<typeof api.simulate>[1]) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.simulate(matchId, payload);
      onStatusChange(res.simulatorRunning);
      setMsg(label);
    } catch (err) {
      setMsg(err instanceof ApiClientError ? err.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Admin simulator controls"
      className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
          <Shield className="h-3.5 w-3.5" />
          Admin Simulator Controls
        </div>
        <span className="text-[10px] text-slate-400">
          Auto: {simulatorRunning ? "Running" : "Paused"}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run("Emitted 1 ball", { action: "ball", count: 1 })}
          className="inline-flex items-center gap-1 rounded-lg bg-card-elevated px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
        >
          <FastForward className="h-3 w-3" /> +1 Ball
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run("Emitted 6 balls", { action: "ball", count: 6 })}
          className="rounded-lg bg-card-elevated px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-700"
        >
          +6 Balls
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run("Triggered wicket!", {
              action: "ball",
              outcome: { runsBat: 0, isWicket: true, wicketType: "bowled" },
            })
          }
          className="inline-flex items-center gap-1 rounded-lg bg-rose-500/20 px-2.5 py-1.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30"
        >
          <Flame className="h-3 w-3" /> Wicket
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run("Triggered SIX!", {
              action: "ball",
              outcome: { runsBat: 6 },
            })
          }
          className="rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30"
        >
          SIX
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(simulatorRunning ? "Auto-sim paused" : "Auto-sim resumed", {
              action: simulatorRunning ? "stop" : "start",
            })
          }
          className="inline-flex items-center gap-1 rounded-lg border border-line bg-slate-950/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          {simulatorRunning ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
          {simulatorRunning ? "Pause" : "Start"}
        </button>
      </div>

      {msg && <p className="mt-2 text-[11px] text-amber-200">{msg}</p>}
    </section>
  );
}
