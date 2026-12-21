import { useEffect, useState } from "react";
import {
  PREDICTION_BUCKETS,
  type MatchDetailDTO,
  type PredictionBucket,
  type PredictionDTO,
  type UserDTO,
} from "@krikbuzz/shared";
import { Target, Lock, CheckCircle2 } from "lucide-react";
import { api, ApiClientError } from "../api/client";

export function PredictionsPanel({
  matchId,
  match,
  user,
  myPredictions,
  onPredictionPlaced,
  onOpenAuth,
}: {
  matchId: string;
  match: MatchDetailDTO | null;
  user: UserDTO | null;
  myPredictions: PredictionDTO[];
  onPredictionPlaced: (pred: PredictionDTO) => void;
  onOpenAuth: () => void;
}) {
  const win = match?.predictableWindow;
  const [selectedOver, setSelectedOver] = useState<number>(win?.minOver ?? 1);
  const [bucket, setBucket] = useState<PredictionBucket>("6-10");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (win && win.isOpen && selectedOver < win.minOver) {
      setSelectedOver(win.minOver);
    }
    if (win && win.isOpen && selectedOver > win.maxOver) {
      setSelectedOver(win.minOver);
    }
  }, [win, selectedOver]);

  const overOptions: number[] = [];
  if (win && win.isOpen) {
    for (let o = win.minOver; o <= win.maxOver; o++) {
      overOptions.push(o);
    }
  }

  const alreadyPredictedForSelected =
    win && match
      ? myPredictions.find(
          (p) =>
            p.cycle === match.currentCycle &&
            p.innings === win.innings &&
            p.over === selectedOver,
        )
      : undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!win || !win.isOpen) return;

    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await api.placePrediction(matchId, {
        innings: win.innings,
        over: selectedOver,
        bucket,
      });
      onPredictionPlaced(res.prediction);
      setSuccess(`Locked in ${bucket} runs for Innings ${win.innings}, Over ${selectedOver}!`);
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : "Could not submit prediction. Please try again.";
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-white">
            <Target className="h-4 w-4 text-amber-400" />
            Predict Next Over Runs
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            10 pts exact bucket · 3 pts adjacent · Locked when over begins (IPL 1-indexed)
          </p>
        </div>
      </div>

      {!user ? (
        <div className="rounded-xl border border-dashed border-line bg-slate-950/40 p-4 text-center">
          <p className="text-xs text-slate-300">Sign in to predict upcoming overs and climb the leaderboard.</p>
          <button
            type="button"
            onClick={onOpenAuth}
            className="mt-3 rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Sign in to play
          </button>
        </div>
      ) : !win || !win.isOpen ? (
        <div className="flex items-center gap-2 rounded-xl border border-line bg-slate-950/40 p-3.5 text-xs text-slate-300">
          <Lock className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            All overs in the current innings are locked or started. Next prediction window opens automatically.
          </span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3 rounded-xl border border-line bg-slate-950/40 p-3.5">
          <div>
            <label htmlFor="pred-over" className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Innings {win.innings} · Choose Over
            </label>
            <select
              id="pred-over"
              value={selectedOver}
              onChange={(e) => {
                setSelectedOver(Number(e.target.value));
                setError(null);
                setSuccess(null);
              }}
              className="w-full rounded-lg border border-line bg-stadium px-3 py-2 text-sm font-semibold text-white"
            >
              {overOptions.map((o) => (
                <option key={o} value={o}>
                  Over {o} (deliveries {o - 1}.1 – {o}.0)
                </option>
              ))}
            </select>
          </div>

          <fieldset>
            <legend className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Runs Bucket
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {PREDICTION_BUCKETS.map((b) => {
                const active = bucket === b;
                return (
                  <button
                    key={b}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setBucket(b)}
                    className={`rounded-xl border px-2 py-2.5 text-center text-sm font-bold transition ${
                      active
                        ? "border-amber-400 bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50"
                        : "border-line bg-card text-slate-300 hover:bg-card-elevated"
                    }`}
                  >
                    {b}
                    <span className="block text-[10px] font-normal opacity-80">runs</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {alreadyPredictedForSelected ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                You predicted <strong>{alreadyPredictedForSelected.bucket}</strong> for Over {selectedOver}.
              </span>
            </div>
          ) : (
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Locking prediction…" : `Submit ${bucket} for Over ${selectedOver}`}
            </button>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-rose-300">
              {error}
            </p>
          )}
          {success && (
            <p role="status" className="text-xs font-medium text-emerald-300">
              {success}
            </p>
          )}
        </form>
      )}

      {/* User prediction history */}
      {user && (
        <div>
          <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Your Predictions
          </h4>
          {myPredictions.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line p-3 text-center text-xs text-slate-500">
              No predictions placed yet.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {myPredictions.slice(0, 8).map((p) => (
                <li
                  key={p.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-line/70 bg-slate-950/30 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-slate-200">
                      C{p.cycle} · Inn {p.innings} Ov {p.over}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                      {p.bucket}
                    </span>
                  </div>
                  {p.scoredAt ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        p.points === 10
                          ? "bg-emerald-500/20 text-emerald-300"
                          : p.points === 3
                            ? "bg-sky-500/20 text-sky-300"
                            : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {p.actualRuns} ({p.actualBucket}) · +{p.points} pts
                    </span>
                  ) : (
                    <span className="text-[10px] font-medium text-slate-400">Pending</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
