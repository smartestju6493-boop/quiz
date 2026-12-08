import { useSyncExternalStore } from "react";
import { PROVIDERS, type ProviderId } from "./providers";

/**
 * 사용량 기록(이 브라우저에만 저장).
 * - 모든 AI 요청을 기록: 시각, 제공자, 모델, 용도, 입력/출력 토큰, 상태코드
 * - OpenRouter: /key API 로 오늘 무료 요청 사용량을 실시간 조회
 * - Groq: 응답 헤더(x-ratelimit-*)가 보이면 남은 요청 수를 반영
 * - Gemini: 키로는 사용량을 조회할 수 없어, 기록 + 사용자가 입력한 하루 한도로 계산
 */

export type Purpose = "gen" | "blind" | "review";
export const PURPOSE_LABEL: Record<Purpose, string> = { gen: "출제", blind: "블라인드 풀이", review: "검수" };

export interface UsageEntry {
  t: number;
  p: ProviderId;
  m: string;
  k: Purpose;
  i: number;
  o: number;
  /** HTTP 상태(성공 200) */
  s: number;
}

export interface LiveStatus {
  at: number;
  used?: number;
  limit?: number;
  remaining?: number;
  /** 다음 초기화 시각(ms) */
  resetAt?: number;
  /** OpenRouter: 오늘 사용한 크레딧($), 남은 크레딧 한도 */
  creditsToday?: number;
  creditsRemaining?: number | null;
  isFreeTier?: boolean;
  note: string;
}

interface UsageState {
  entries: UsageEntry[];
  live: Partial<Record<ProviderId, LiveStatus>>;
  /** 사용자가 직접 입력한 하루 요청 한도 */
  limits: Partial<Record<ProviderId, number>>;
}

/** 제공자별 '하루'의 기준 시간대 */
export const RESET_TZ: Record<ProviderId, string> = {
  gemini: "America/Los_Angeles", // Gemini 일일 한도는 태평양 시간 자정에 초기화
  openrouter: "UTC", // OpenRouter 무료 모델 일일 한도는 UTC 기준
  groq: "UTC",
  mistral: "UTC",
  cloudflare: "UTC", // 무료 10,000 뉴런은 UTC 자정에 초기화
};
export const RESET_LABEL: Record<ProviderId, string> = {
  gemini: "매일 오후 4~5시(태평양 자정)",
  openrouter: "매일 오전 9시(UTC 자정)",
  groq: "UTC 기준(추정)",
  mistral: "월 단위 한도(초당 1회 제한)",
  cloudflare: "매일 오전 9시(UTC 자정)",
};
/** 기본 하루 요청 한도(모르면 undefined) */
export const DEFAULT_LIMIT: Partial<Record<ProviderId, number>> = { groq: 1000, openrouter: 50 };

const MAX_ENTRIES = 5000;
const KEEP_MS = 60 * 86400_000;

let uid = "anon";
let state: UsageState = { entries: [], live: {}, limits: {} };
const listeners = new Set<() => void>();
const key = () => `gq_usage_${uid}`;

function emit() {
  listeners.forEach((l) => l());
}
function persist() {
  try {
    localStorage.setItem(key(), JSON.stringify(state));
  } catch {
    /* 저장 공간 부족 등은 무시 */
  }
  emit();
}

export function loadUsageFor(userId: string, onEmpty?: () => void) {
  uid = userId;
  try {
    const s = JSON.parse(localStorage.getItem(key()) || "") as UsageState;
    state = { entries: s.entries || [], live: s.live || {}, limits: s.limits || {} };
  } catch {
    state = { entries: [], live: {}, limits: {} };
    onEmpty?.();
  }
  emit();
}

export function useUsage(): UsageState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

export function recordUsage(e: UsageEntry) {
  const cutoff = Date.now() - KEEP_MS;
  const entries = [...state.entries.filter((x) => x.t >= cutoff), e].slice(-MAX_ENTRIES);
  state = { ...state, entries };
  persist();
}

export function setLive(p: ProviderId, s: LiveStatus) {
  state = { ...state, live: { ...state.live, [p]: s } };
  persist();
}

export function setLimit(p: ProviderId, n: number | undefined) {
  const limits = { ...state.limits };
  if (n && n > 0) limits[p] = Math.round(n);
  else delete limits[p];
  state = { ...state, limits };
  persist();
}

export function clearUsage() {
  state = { ...state, entries: [], live: {} };
  persist();
}

/* ---------- 날짜 계산 ---------- */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
export function dayKey(t: number, tz: string): string {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f.format(t);
}

/** 해당 시간대의 다음 자정(ms) */
export function nextMidnight(tz: string, now = Date.now()): number {
  const today = dayKey(now, tz);
  let lo = now;
  let hi = now + 26 * 3600_000;
  // 날짜가 바뀌는 순간을 이분 탐색(1분 정밀도)
  while (hi - lo > 60_000) {
    const mid = (lo + hi) / 2;
    if (dayKey(mid, tz) === today) lo = mid;
    else hi = mid;
  }
  return hi;
}

export function formatDuration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}시간 ${m % 60}분` : `${m}분`;
}

/* ---------- 요약 ---------- */

export interface ProviderToday {
  provider: ProviderId;
  requests: number;
  tokens: number;
  rateLimited: number;
  errors: number;
  used: number;
  limit?: number;
  remaining?: number;
  source: "live" | "local";
  sourceNote: string;
  resetAt: number;
}

export function summarizeToday(s: UsageState, p: ProviderId, now = Date.now()): ProviderToday {
  const tz = RESET_TZ[p];
  const today = dayKey(now, tz);
  const list = s.entries.filter((e) => e.p === p && dayKey(e.t, tz) === today);
  const requests = list.length;
  const tokens = list.reduce((n, e) => n + e.i + e.o, 0);
  const rateLimited = list.filter((e) => e.s === 429).length;
  const errors = list.filter((e) => e.s >= 400 && e.s !== 429).length;
  const live = s.live[p];
  const liveFresh = live && dayKey(live.at, tz) === today;
  const resetAt = live?.resetAt && live.resetAt > now ? live.resetAt : nextMidnight(tz, now);

  if (liveFresh && live.limit !== undefined) {
    const used = live.used ?? (live.remaining !== undefined ? live.limit - live.remaining : requests);
    return {
      provider: p,
      requests,
      tokens,
      rateLimited,
      errors,
      used,
      limit: live.limit,
      remaining: live.remaining ?? Math.max(0, live.limit - used),
      source: "live",
      sourceNote: live.note,
      resetAt,
    };
  }
  const limit = s.limits[p] ?? DEFAULT_LIMIT[p];
  return {
    provider: p,
    requests,
    tokens,
    rateLimited,
    errors,
    used: requests,
    limit,
    remaining: limit !== undefined ? Math.max(0, limit - requests) : undefined,
    source: "local",
    sourceNote:
      s.limits[p] !== undefined
        ? "이 브라우저 기록 · 직접 입력한 한도 기준"
        : limit !== undefined
          ? `이 브라우저 기록 · 기본 한도 ${limit}회 기준`
          : "이 브라우저 기록 · 한도 미입력",
    resetAt,
  };
}

export interface DayBucket {
  day: string;
  label: string;
  byProvider: Record<ProviderId, number>;
  total: number;
}

/** 최근 n일 요청 수(한국 시간 기준 날짜) */
export function dailySeries(s: UsageState, days: number, tz = "Asia/Seoul", now = Date.now()): DayBucket[] {
  const out: DayBucket[] = [];
  const idx = new Map<string, DayBucket>();
  for (let i = days - 1; i >= 0; i--) {
    const t = now - i * 86400_000;
    const day = dayKey(t, tz);
    if (idx.has(day)) continue;
    const [, mm, dd] = day.split("-");
    const b: DayBucket = { day, label: `${+mm}/${+dd}`, byProvider: { gemini: 0, openrouter: 0, groq: 0, mistral: 0, cloudflare: 0 }, total: 0 };
    idx.set(day, b);
    out.push(b);
  }
  for (const e of s.entries) {
    const b = idx.get(dayKey(e.t, tz));
    if (b) {
      b.byProvider[e.p]++;
      b.total++;
    }
  }
  return out;
}

export function purposeBreakdown(s: UsageState, sinceMs: number) {
  const rows = (Object.keys(PURPOSE_LABEL) as Purpose[]).map((k) => ({ k, requests: 0, tokens: 0, failed: 0 }));
  for (const e of s.entries) {
    if (e.t < sinceMs) continue;
    const r = rows.find((x) => x.k === e.k)!;
    r.requests++;
    r.tokens += e.i + e.o;
    if (e.s >= 400) r.failed++;
  }
  return rows;
}

/* ---------- 실시간 조회 ---------- */

/** OpenRouter: 오늘 무료 모델 요청 수와 크레딧 사용량 */
export async function refreshOpenRouter(apiKey: string): Promise<void> {
  const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${apiKey}` } });
  if (!res.ok) throw new Error(`OpenRouter 사용량 조회 실패 (${res.status})`);
  const d = (await res.json()).data || {};
  const f = d.free_model_daily_requests;
  setLive("openrouter", {
    at: Date.now(),
    used: f?.used,
    limit: f?.limit,
    remaining: f?.remaining,
    creditsToday: typeof d.usage_daily === "number" ? d.usage_daily : undefined,
    creditsRemaining: d.limit_remaining ?? null,
    isFreeTier: d.is_free_tier,
    note: "OpenRouter 실시간 · 무료(:free) 모델 요청 기준",
  });
}

/** Groq 응답 헤더에서 일일 요청 한도를 읽는다(브라우저에 노출되는 경우에만). */
export function captureGroqHeaders(h: Headers, model: string, onTpm?: (n: number) => void) {
  const tpm = Number(h.get("x-ratelimit-limit-tokens"));
  if (tpm > 0) onTpm?.(tpm);
  const limit = Number(h.get("x-ratelimit-limit-requests"));
  const remaining = Number(h.get("x-ratelimit-remaining-requests"));
  if (!limit || Number.isNaN(remaining)) return;
  const reset = parseGroqDuration(h.get("x-ratelimit-reset-requests"));
  setLive("groq", {
    at: Date.now(),
    limit,
    remaining,
    used: limit - remaining,
    resetAt: reset ? Date.now() + reset : undefined,
    note: `Groq 응답 헤더 · ${model} 기준`,
  });
}

function parseGroqDuration(v: string | null): number | undefined {
  if (!v) return undefined;
  let ms = 0;
  for (const [, n, u] of v.matchAll(/([\d.]+)(ms|h|m|s)/g)) ms += +n * ({ ms: 1, s: 1000, m: 60000, h: 3600000 } as const)[u as "ms" | "s" | "m" | "h"];
  return ms || undefined;
}

export function providerName(p: ProviderId) {
  return PROVIDERS[p].name;
}
