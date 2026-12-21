import type { LeaderboardEntryDTO, UserDTO } from "@krikbuzz/shared";
import { Trophy } from "lucide-react";

export function LeaderboardPanel({
  entries,
  currentUser,
  loading,
}: {
  entries: LeaderboardEntryDTO[];
  currentUser: UserDTO | null;
  loading: boolean;
}) {
  if (loading && entries.length === 0) {
    return (
      <div className="space-y-2 p-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-11 animate-pulse rounded-xl bg-slate-800/60" />
        ))}
      </div>
    );
  }

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center gap-1.5">
        <Trophy className="h-4 w-4 text-amber-400" />
        <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center">
          <p className="text-xs font-medium text-slate-300">No scored predictions yet</p>
          <p className="mt-1 text-[11px] text-slate-500">
            Predict the next over to appear here when the over ends.
          </p>
        </div>
      ) : (
        <ul className="space-y-2" aria-label="Prediction leaderboard">
          {entries.map((entry) => {
            const isMe = currentUser?.id === entry.userId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${
                  isMe
                    ? "border-emerald-500/50 bg-emerald-500/10"
                    : "border-line/70 bg-slate-950/35"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-black tabular-nums ${
                      entry.rank === 1
                        ? "bg-amber-400 text-slate-950"
                        : entry.rank === 2
                          ? "bg-slate-300 text-slate-950"
                          : entry.rank === 3
                            ? "bg-orange-500/70 text-white"
                            : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {entry.rank}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-white">
                      {entry.name} {isMe && <span className="text-emerald-300">(you)</span>}
                    </p>
                    <p className="text-[10px] text-slate-400">
                      {entry.exactHits} exact · {entry.adjacentHits} close · {entry.totalPredictions} played
                    </p>
                  </div>
                </div>
                <span className="shrink-0 text-sm font-extrabold tabular-nums text-amber-300">
                  {entry.points} <span className="text-[10px] font-medium text-slate-400">pts</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
