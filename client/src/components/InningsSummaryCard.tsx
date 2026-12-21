import type { InningsSummaryDTO } from "@krikbuzz/shared";
import { Sparkles, ListChecks } from "lucide-react";

export function InningsSummaryCard({ summaries }: { summaries: InningsSummaryDTO[] }) {
  if (summaries.length === 0) return null;

  return (
    <div className="space-y-3">
      {summaries.map((sum) => (
        <section
          key={sum.id}
          aria-label={`Innings ${sum.innings} AI summary`}
          className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-amber-500/10 via-card to-card p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ListChecks className="h-4 w-4 text-amber-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Innings {sum.innings} Summary · {sum.teamName}
              </h3>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                sum.mode === "llm"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              <Sparkles className="h-2.5 w-2.5" />
              {sum.mode === "llm" ? "AI" : "Fallback"}
            </span>
          </div>
          <p className="mt-2 text-sm text-slate-100">{sum.summaryText}</p>
          <ul className="mt-2.5 space-y-1.5">
            {sum.highlights.map((h, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-slate-300">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-[10px] font-bold text-amber-300">
                  {i + 1}
                </span>
                <span>{h}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
