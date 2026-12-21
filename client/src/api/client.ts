import type {
  AskResponseDTO,
  AuthResponse,
  BallDTO,
  ChatMessageDTO,
  LeaderboardEntryDTO,
  MatchDetailDTO,
  MatchSummaryDTO,
  PredictionBucket,
  PredictionDTO,
  UserDTO,
} from "@krikbuzz/shared";

const TOKEN_STORAGE_KEY = "krikbuzz_auth_token";

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let res: Response;
  try {
    res = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiClientError("Network unavailable. Check your connection.", 0, "NETWORK_ERROR");
  }

  const contentType = res.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const retryHeader = res.headers.get("retry-after");
    const retryAfterSeconds = retryHeader ? Number(retryHeader) : undefined;
    const message =
      (body && typeof body.error === "string" && body.error) ||
      `Request failed (${res.status})`;
    const code = (body && typeof body.code === "string" && body.code) || "HTTP_ERROR";
    throw new ApiClientError(message, res.status, code, retryAfterSeconds);
  }

  return body as T;
}

export const api = {
  health: () => request<{ status: string }>("/api/health"),

  signup: (email: string, password: string, name: string) =>
    request<AuthResponse>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    }),

  login: (email: string, password: string) =>
    request<AuthResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  me: () => request<{ user: UserDTO }>("/api/auth/me"),

  listMatches: () => request<{ matches: MatchSummaryDTO[] }>("/api/matches"),

  getMatchDetail: (matchId: string) =>
    request<{ match: MatchDetailDTO; simulatorRunning: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}`,
    ),

  getBallsSince: (matchId: string, since: number) =>
    request<{ balls: BallDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`,
    ),

  getLeaderboard: (matchId: string) =>
    request<{ leaderboard: LeaderboardEntryDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    ),

  getMyPredictions: (matchId: string) =>
    request<{ predictions: PredictionDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    ),

  placePrediction: (
    matchId: string,
    payload: { innings: 1 | 2; over: number; bucket: PredictionBucket },
  ) =>
    request<{ prediction: PredictionDTO }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getChat: (matchId: string, limit: number = 50) =>
    request<{ messages: ChatMessageDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`,
    ),

  postChat: (matchId: string, text: string) =>
    request<{ message: ChatMessageDTO }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: "POST",
        body: JSON.stringify({ text }),
      },
    ),

  askMatch: (matchId: string, question: string) =>
    request<AskResponseDTO>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: "POST",
      body: JSON.stringify({ question }),
    }),

  simulate: (
    matchId: string,
    payload: {
      action?: "ball" | "start" | "stop";
      count?: number;
      outcome?: {
        runsBat?: number;
        extrasType?: "wd" | "nb" | "b" | "lb" | null;
        extrasRuns?: number;
        isWicket?: boolean;
        wicketType?: "bowled" | "caught" | "lbw" | "run_out" | "stumped" | "hit_wicket" | null;
      };
    } = {},
  ) =>
    request<{ balls: BallDTO[]; match: MatchDetailDTO | MatchSummaryDTO; simulatorRunning: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    ),

  getPushPublicKey: () =>
    request<{ enabled: boolean; publicKey: string | null }>("/api/push/public-key"),

  subscribePush: (sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    matchId: string;
  }) =>
    request<{ subscribed: boolean }>("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(sub),
    }),

  unsubscribePush: (endpoint: string) =>
    request<{ subscribed: boolean }>("/api/push/subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    }),
};
