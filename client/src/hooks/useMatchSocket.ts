import { useEffect, useRef, useState } from "react";
import type {
  BallDTO,
  ChatMessageDTO,
  InningsSummaryDTO,
  LeaderboardEntryDTO,
  MatchSummaryDTO,
  WsServerMessage,
} from "@krikbuzz/shared";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

export interface UseMatchSocketHandlers {
  onBall: (ball: BallDTO) => void;
  onCommentary: (seq: number, commentary: string, mode: "llm" | "fallback") => void;
  onChat: (msg: ChatMessageDTO) => void;
  onLeaderboard: (entries: LeaderboardEntryDTO[]) => void;
  onInningsSummary: (summary: InningsSummaryDTO) => void;
  onMatchState: (match: MatchSummaryDTO) => void;
}

export function useMatchSocket(
  matchId: string,
  initialSinceRef: React.MutableRefObject<number>,
  handlers: UseMatchSocketHandlers,
): { status: ConnectionStatus; reconnectCount: number } {
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [reconnectCount, setReconnectCount] = useState(0);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;

      if (!navigator.onLine) {
        setStatus("offline");
        return;
      }

      setStatus(attempt === 0 ? "connecting" : "reconnecting");
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const since = Math.max(0, initialSinceRef.current);
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;

      try {
        ws = new WebSocket(url);
      } catch {
        scheduleRetry();
        return;
      }

      ws.onopen = () => {
        if (disposed) return;
        setStatus("live");
        if (attempt > 0) {
          setReconnectCount((c) => c + 1);
        }
        attempt = 0;
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case "ball": {
            if (msg.seq > initialSinceRef.current) {
              initialSinceRef.current = msg.seq;
            }
            const { type: _t, ...ball } = msg;
            handlersRef.current.onBall(ball);
            break;
          }
          case "commentary":
            handlersRef.current.onCommentary(msg.seq, msg.commentary, msg.mode);
            break;
          case "chat":
            handlersRef.current.onChat(msg.message);
            break;
          case "leaderboard":
            handlersRef.current.onLeaderboard(msg.leaderboard);
            break;
          case "innings_summary":
            handlersRef.current.onInningsSummary(msg.summary);
            break;
          case "match_state":
            handlersRef.current.onMatchState(msg.match);
            break;
          default:
            break;
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        scheduleRetry();
      };

      ws.onerror = () => {
        // onclose handles retry
      };
    };

    const scheduleRetry = () => {
      if (disposed) return;
      if (!navigator.onLine) {
        setStatus("offline");
        return;
      }
      setStatus("reconnecting");
      attempt += 1;
      const base = Math.min(10_000, 500 * 2 ** Math.min(attempt, 5));
      const jitter = Math.random() * 400;
      retryTimer = setTimeout(connect, base + jitter);
    };

    const handleOnline = () => {
      if (retryTimer) clearTimeout(retryTimer);
      attempt = 1;
      connect();
    };

    const handleOffline = () => {
      if (retryTimer) clearTimeout(retryTimer);
      ws?.close();
      setStatus("offline");
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    connect();

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      ws?.close();
    };
  }, [matchId, initialSinceRef]);

  return { status, reconnectCount };
}
