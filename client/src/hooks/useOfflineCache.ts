import type { BallDTO, InningsSummaryDTO, MatchDetailDTO } from "@krikbuzz/shared";

const CACHE_KEY_PREFIX = "krikbuzz_offline_cache_v1_";

export interface OfflineMatchCache {
  match: MatchDetailDTO | null;
  balls: BallDTO[];
  summaries: InningsSummaryDTO[];
  savedAt: string;
}

export function saveOfflineMatchCache(
  matchId: string,
  data: Omit<OfflineMatchCache, "savedAt">,
): void {
  try {
    const payload: OfflineMatchCache = {
      match: data.match,
      balls: data.balls.slice(0, 60),
      summaries: data.summaries.slice(0, 6),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(`${CACHE_KEY_PREFIX}${matchId}`, JSON.stringify(payload));
  } catch {
    // Storage quota full or unavailable — ignore gracefully
  }
}

export function loadOfflineMatchCache(matchId: string): OfflineMatchCache | null {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineMatchCache;
    if (!parsed || typeof parsed.savedAt !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}
