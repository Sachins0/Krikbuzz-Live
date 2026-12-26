import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  BallDTO,
  ChatMessageDTO,
  InningsSummaryDTO,
  LeaderboardEntryDTO,
  MatchDetailDTO,
  PredictionDTO,
  UserDTO,
} from "@krikbuzz/shared";
import { Activity, MessageSquare, Sparkles, Target, Trophy, TableProperties } from "lucide-react";
import { api, getStoredToken, setStoredToken } from "./api/client";
import { useMatchSocket } from "./hooks/useMatchSocket";
import { loadOfflineMatchCache, saveOfflineMatchCache } from "./hooks/useOfflineCache";
import { usePushNotifications } from "./hooks/usePushNotifications";
import { ScoreboardHeader } from "./components/ScoreboardHeader";
import { BallByBallFeed } from "./components/BallByBallFeed";
import { PredictionsPanel } from "./components/PredictionsPanel";
import { LeaderboardPanel } from "./components/LeaderboardPanel";
import { FanChatPanel } from "./components/FanChatPanel";
import { AskTheMatchPanel } from "./components/AskTheMatchPanel";
import { InningsSummaryCard } from "./components/InningsSummaryCard";
import { ScorecardTables } from "./components/ScorecardTables";
import { AuthModal } from "./components/AuthModal";
import { AdminSimControls } from "./components/AdminSimControls";
import { SimulatorNotice } from "./components/SimulatorNotice";
import { ErrorBanner, StatusBanners } from "./components/StatusBanners";

const MATCH_ID = "demo";
type MobileTab = "feed" | "predict" | "chat" | "ask" | "scorecard";

export default function App() {
  const cached = useMemo(() => loadOfflineMatchCache(MATCH_ID), []);

  const [match, setMatch] = useState<MatchDetailDTO | null>(cached?.match ?? null);
  const [balls, setBalls] = useState<BallDTO[]>(cached?.balls ?? []);
  const [summaries, setSummaries] = useState<InningsSummaryDTO[]>(cached?.summaries ?? []);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDTO[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageDTO[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionDTO[]>([]);
  const [user, setUser] = useState<UserDTO | null>(null);
  const [simulatorRunning, setSimulatorRunning] = useState<boolean | null>(null);

  const [loading, setLoading] = useState(!cached?.match);
  const [error, setError] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("feed");
  const [wicketAlert, setWicketAlert] = useState<string | null>(null);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(cached?.savedAt ?? null);

  const lastSeqRef = useRef<number>(
    cached?.balls?.length ? Math.max(...cached.balls.map((b) => b.seq)) : 0,
  );
  const push = usePushNotifications(MATCH_ID);

  const hydrate = useCallback(async () => {
    setError(null);
    try {
      const [detailRes, ballsRes, lbRes, chatRes] = await Promise.all([
        api.getMatchDetail(MATCH_ID),
        api.getBallsSince(MATCH_ID, 0),
        api.getLeaderboard(MATCH_ID),
        api.getChat(MATCH_ID, 50),
      ]);

      setMatch(detailRes.match);
      setSimulatorRunning(detailRes.simulatorRunning);
      setSummaries(detailRes.match.summaries);
      setLeaderboard(lbRes.leaderboard);
      setChatMessages(chatRes.messages);

      // Keep newest-first for feed display
      const latestFirst = [...ballsRes.balls].reverse().slice(0, 80);
      setBalls(latestFirst);
      if (ballsRes.balls.length > 0) {
        const maxSeq = Math.max(...ballsRes.balls.map((b) => b.seq));
        lastSeqRef.current = Math.max(lastSeqRef.current, maxSeq);
      }

      saveOfflineMatchCache(MATCH_ID, {
        match: detailRes.match,
        balls: latestFirst,
        summaries: detailRes.match.summaries,
      });
      setOfflineSavedAt(new Date().toISOString());
    } catch (err) {
      if (!cached?.match) {
        setError((err as Error).message || "Failed to load live match data.");
      }
    } finally {
      setLoading(false);
    }
  }, [cached?.match]);

  // Load initial user session if token stored
  useEffect(() => {
    if (getStoredToken()) {
      api
        .me()
        .then((res) => setUser(res.user))
        .catch(() => {
          setStoredToken(null);
          setUser(null);
        });
    }
  }, []);

  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // Load user's predictions whenever auth state changes
  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    api
      .getMyPredictions(MATCH_ID)
      .then((res) => setMyPredictions(res.predictions))
      .catch(() => undefined);
  }, [user]);

  // Persist offline cache on meaningful updates (B2)
  useEffect(() => {
    if (!match) return;
    const timer = setTimeout(() => {
      saveOfflineMatchCache(MATCH_ID, { match, balls, summaries });
      setOfflineSavedAt(new Date().toISOString());
    }, 300);
    return () => clearTimeout(timer);
  }, [match, balls, summaries]);

  const { status: connStatus } = useMatchSocket(MATCH_ID, lastSeqRef, {
    onBall: (ball) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        return [ball, ...prev].slice(0, 80);
      });

      setMatch((prev) => {
        if (!prev) return prev;
        const nextInn = ball.scorecard.innings;
        const nextWindowMin =
          ball.scorecard.status === "completed"
            ? prev.oversPerInnings + 1
            : ball.scorecard.status === "innings_break"
              ? 1
              : ball.scorecard.currentOverDeliveries > 0
                ? ball.scorecard.currentOverNumber + 1
                : ball.scorecard.currentOverNumber;
        return {
          ...prev,
          status: ball.scorecard.status,
          currentCycle: ball.cycle,
          currentInnings: nextInn,
          currentSeq: Math.max(prev.currentSeq, ball.seq),
          scorecard: ball.scorecard,
          predictableWindow: {
            innings: ball.scorecard.status === "innings_break" ? 2 : nextInn,
            minOver: nextWindowMin,
            maxOver: prev.oversPerInnings,
            isOpen:
              ball.scorecard.status !== "completed" &&
              nextWindowMin <= prev.oversPerInnings,
          },
          updatedAt: ball.createdAt,
        };
      });

      // Refresh full batter/bowler tables lightly on over completion or wicket
      if (ball.isWicket || ball.ballInOver === 6) {
        api
          .getMatchDetail(MATCH_ID)
          .then((res) => {
            setMatch(res.match);
            setSummaries(res.match.summaries);
          })
          .catch(() => undefined);
      }

      if (ball.isWicket) {
        const text = `WICKET! ${ball.dismissedBatter ?? ball.batter} (${(ball.wicketType ?? "out").replace("_", " ")}) — ${ball.scorecard.battingTeamShort} ${ball.scorecard.runs}/${ball.scorecard.wickets}`;
        setWicketAlert(text);
      }
    },

    onCommentary: (seq, commentary, mode) => {
      setBalls((prev) =>
        prev.map((b) =>
          b.seq === seq ? { ...b, commentary, commentaryMode: mode } : b,
        ),
      );
    },

    onChat: (msg) => {
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg].slice(-100);
      });
    },

    onLeaderboard: (entries) => {
      setLeaderboard(entries);
      if (user) {
        api
          .getMyPredictions(MATCH_ID)
          .then((res) => setMyPredictions(res.predictions))
          .catch(() => undefined);
      }
    },

    onInningsSummary: (summary) => {
      setSummaries((prev) => {
        if (prev.some((s) => s.id === summary.id)) return prev;
        return [summary, ...prev].slice(0, 6);
      });
    },

    onMatchState: () => {
      api
        .getMatchDetail(MATCH_ID)
        .then((res) => {
          setMatch(res.match);
          setSummaries(res.match.summaries);
        })
        .catch(() => undefined);
    },
  });

  // Auto-dismiss wicket toast after 6s
  useEffect(() => {
    if (!wicketAlert) return;
    const t = setTimeout(() => setWicketAlert(null), 6000);
    return () => clearTimeout(t);
  }, [wicketAlert]);

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setMyPredictions([]);
  };

  const tabs: Array<{ id: MobileTab; label: string; icon: React.ReactNode }> = [
    { id: "feed", label: "Live", icon: <Activity className="h-4 w-4" /> },
    { id: "predict", label: "Predict", icon: <Target className="h-4 w-4" /> },
    { id: "chat", label: "Chat", icon: <MessageSquare className="h-4 w-4" /> },
    { id: "ask", label: "Ask AI", icon: <Sparkles className="h-4 w-4" /> },
    { id: "scorecard", label: "Card", icon: <TableProperties className="h-4 w-4" /> },
  ];

  return (
    <div className="min-h-dvh pb-20 lg:pb-8">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-emerald-500 focus:px-3 focus:py-2 focus:text-xs focus:font-bold focus:text-slate-950"
      >
        Skip to live match content
      </a>

      <ScoreboardHeader
        match={match}
        connStatus={connStatus}
        user={user}
        pushSubscribed={push.subscribed}
        pushBusy={push.busy}
        pushSupported={push.supported}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onTogglePush={() => void push.toggle()}
      />

      <main id="main-content" className="mx-auto max-w-7xl space-y-4 px-3 pt-3 sm:px-5 sm:pt-4">
        <StatusBanners
          connStatus={connStatus}
          offlineSavedAt={offlineSavedAt}
          wicketAlert={wicketAlert}
          onDismissWicket={() => setWicketAlert(null)}
        />

        {push.feedback && (
          <p role="status" className="text-center text-xs text-emerald-300">
            {push.feedback}
          </p>
        )}

        {error && <ErrorBanner message={error} onRetry={() => void hydrate()} />}

        {simulatorRunning === false && (
          <SimulatorNotice
            isAdmin={user?.role === "admin"}
            onOpenAuth={() => setAuthOpen(true)}
          />
        )}

        {user?.role === "admin" && (
          <AdminSimControls
            matchId={MATCH_ID}
            simulatorRunning={simulatorRunning ?? false}
            onStatusChange={setSimulatorRunning}
          />
        )}

        {/* Mobile / Tablet View (tabbed single-column) */}
        <div className="space-y-4 lg:hidden">
          {mobileTab === "feed" && (
            <>
              <InningsSummaryCard summaries={summaries} />
              <section className="overflow-hidden rounded-2xl border border-line bg-card/80">
                <div className="border-b border-line/70 px-4 py-3">
                  <h2 className="text-sm font-bold text-white">Ball-by-Ball Feed</h2>
                </div>
                <BallByBallFeed balls={balls} loading={loading} />
              </section>
            </>
          )}

          {mobileTab === "predict" && (
            <div className="space-y-4">
              <section className="rounded-2xl border border-line bg-card/80">
                <PredictionsPanel
                  matchId={MATCH_ID}
                  match={match}
                  user={user}
                  myPredictions={myPredictions}
                  onPredictionPlaced={(pred) => setMyPredictions((p) => [pred, ...p])}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              </section>
              <section className="rounded-2xl border border-line bg-card/80">
                <LeaderboardPanel entries={leaderboard} currentUser={user} loading={loading} />
              </section>
            </div>
          )}

          {mobileTab === "chat" && (
            <section className="overflow-hidden rounded-2xl border border-line bg-card/80">
              <FanChatPanel
                matchId={MATCH_ID}
                messages={chatMessages}
                user={user}
                onMessageSent={(m) =>
                  setChatMessages((prev) =>
                    prev.some((x) => x.id === m.id) ? prev : [...prev, m],
                  )
                }
                onOpenAuth={() => setAuthOpen(true)}
              />
            </section>
          )}

          {mobileTab === "ask" && (
            <section className="rounded-2xl border border-line bg-card/80">
              <AskTheMatchPanel matchId={MATCH_ID} />
            </section>
          )}

          {mobileTab === "scorecard" && (
            <section className="rounded-2xl border border-line bg-card/80">
              <div className="border-b border-line/70 px-4 py-3">
                <h2 className="text-sm font-bold text-white">Full Scorecard</h2>
              </div>
              <ScorecardTables match={match} />
            </section>
          )}
        </div>

        {/* Desktop 3-Column Layout */}
        <div className="hidden gap-4 lg:grid lg:grid-cols-12">
          {/* Left column: Feed + Summaries + Scorecard */}
          <div className="space-y-4 lg:col-span-5">
            <InningsSummaryCard summaries={summaries} />
            <section className="overflow-hidden rounded-2xl border border-line bg-card/80">
              <div className="flex items-center justify-between border-b border-line/70 px-4 py-3">
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <Activity className="h-4 w-4 text-emerald-400" />
                  Ball-by-Ball Commentary
                </h2>
                <span className="text-[11px] tabular-nums text-slate-400">
                  {balls.length} deliveries
                </span>
              </div>
              <div className="max-h-[540px] overflow-y-auto">
                <BallByBallFeed balls={balls} loading={loading} />
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-card/80">
              <div className="border-b border-line/70 px-4 py-3">
                <h2 className="flex items-center gap-1.5 text-sm font-bold text-white">
                  <TableProperties className="h-4 w-4 text-sky-400" />
                  Match Scorecard
                </h2>
              </div>
              <ScorecardTables match={match} />
            </section>
          </div>

          {/* Middle column: Ask the Match + Predictions */}
          <div className="space-y-4 lg:col-span-4">
            <section className="rounded-2xl border border-line bg-card/80">
              <AskTheMatchPanel matchId={MATCH_ID} />
            </section>

            <section className="rounded-2xl border border-line bg-card/80">
              <PredictionsPanel
                matchId={MATCH_ID}
                match={match}
                user={user}
                myPredictions={myPredictions}
                onPredictionPlaced={(pred) => setMyPredictions((p) => [pred, ...p])}
                onOpenAuth={() => setAuthOpen(true)}
              />
            </section>
          </div>

          {/* Right column: Leaderboard + Fan Chat */}
          <div className="space-y-4 lg:col-span-3">
            <section className="rounded-2xl border border-line bg-card/80">
              <LeaderboardPanel entries={leaderboard} currentUser={user} loading={loading} />
            </section>

            <section className="overflow-hidden rounded-2xl border border-line bg-card/80">
              <FanChatPanel
                matchId={MATCH_ID}
                messages={chatMessages}
                user={user}
                onMessageSent={(m) =>
                  setChatMessages((prev) =>
                    prev.some((x) => x.id === m.id) ? prev : [...prev, m],
                  )
                }
                onOpenAuth={() => setAuthOpen(true)}
              />
            </section>
          </div>
        </div>
      </main>

      {/* Bottom Mobile Navigation */}
      <nav
        aria-label="Match sections"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line/90 bg-[#07131d]/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-5">
          {tabs.map((tab) => {
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setMobileTab(tab.id)}
                className={`flex flex-col items-center gap-0.5 py-2.5 text-[10px] font-semibold transition ${
                  active ? "text-emerald-300" : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Subtle footer note on Desktop */}
      <footer className="mx-auto mt-8 hidden max-w-7xl items-center justify-between px-5 text-[11px] text-slate-500 lg:flex">
        <span>Krikbuzz Live · Real-time WebSocket Match Centre · PWA Offline Ready</span>
        <span className="inline-flex items-center gap-1">
          <Trophy className="h-3 w-3 text-amber-500/80" />
          Predictions: 10 exact · 3 adjacent · IPL 1-indexed overs
        </span>
      </footer>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => setUser(u)}
      />
    </div>
  );
}
