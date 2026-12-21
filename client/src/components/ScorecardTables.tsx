import type { MatchDetailDTO } from "@krikbuzz/shared";
import { formatOvers } from "@krikbuzz/shared";

export function ScorecardTables({ match }: { match: MatchDetailDTO | null }) {
  if (!match) {
    return (
      <div className="p-4 text-xs text-slate-400">Loading scorecard tables…</div>
    );
  }

  const inningsList: Array<"1" | "2"> =
    match.batters["2"].length > 0 ? ["2", "1"] : ["1"];

  return (
    <div className="space-y-4 p-4">
      {inningsList.map((inn) => {
        const batters = match.batters[inn];
        const bowlers = match.bowlers[inn];
        const teamName = inn === "1" ? match.teamA : match.teamB;

        return (
          <div key={inn} className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-300">
              Innings {inn} · {teamName}
            </h4>

            <div className="overflow-x-auto rounded-xl border border-line bg-slate-950/40">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line text-[10px] uppercase text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Batter</th>
                    <th className="px-2 py-2 text-right">R</th>
                    <th className="px-2 py-2 text-right">B</th>
                    <th className="px-2 py-2 text-right">4s</th>
                    <th className="px-2 py-2 text-right">6s</th>
                    <th className="px-3 py-2 text-right">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/50">
                  {batters.map((b) => {
                    const sr = b.balls > 0 ? ((b.runs * 100) / b.balls).toFixed(1) : "0.0";
                    return (
                      <tr key={b.name}>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-100">
                            {b.name}
                            {!b.isOut && <span className="ml-1 text-emerald-400">*</span>}
                          </div>
                          {b.dismissal && (
                            <div className="text-[10px] text-slate-400">{b.dismissal}</div>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right font-bold tabular-nums text-white">
                          {b.runs}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-300">
                          {b.balls}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-sky-300">
                          {b.fours}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums text-amber-300">
                          {b.sixes}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-300">{sr}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {bowlers.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-line bg-slate-950/40">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line text-[10px] uppercase text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Bowler</th>
                      <th className="px-2 py-2 text-right">O</th>
                      <th className="px-2 py-2 text-right">R</th>
                      <th className="px-2 py-2 text-right">W</th>
                      <th className="px-3 py-2 text-right">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50">
                    {bowlers.map((bw) => {
                      const econ =
                        bw.legalBalls > 0
                          ? ((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)
                          : "0.00";
                      return (
                        <tr key={bw.name}>
                          <td className="px-3 py-2 font-medium text-slate-100">{bw.name}</td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-300">
                            {formatOvers(bw.legalBalls)}
                          </td>
                          <td className="px-2 py-2 text-right tabular-nums text-slate-300">
                            {bw.runsConceded}
                          </td>
                          <td className="px-2 py-2 text-right font-bold tabular-nums text-rose-300">
                            {bw.wickets}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                            {econ}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
