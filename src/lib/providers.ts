/**
 * 사용자가 직접 연결한 AI 제공자 호출 계층.
 * 키는 사용자의 브라우저(localStorage)에만 저장되고, 요청은 브라우저에서 각 제공자로 바로 간다.
 * (배포자 서버·Firebase 를 거치지 않으므로 배포자의 한도·요금을 쓰지 않는다)
 */

import { CF_RELAY_URL } from "./config";
import { captureGroqHeaders, recordUsage, type Purpose } from "./usage";

export type ProviderId = "gemini" | "openrouter" | "groq" | "mistral" | "cloudflare";
type OpenAIish = Exclude<ProviderId, "gemini">;

/** 화면에 보여 줄 추천 모델(가성비 위주로 몇 개만) */
export interface RecommendedModel {
  id: string;
  label: string;
  note: string;
  role: "gen" | "review" | "light";
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  tagline: string;
  /** 키 입력란 안내(형식 검사는 하지 않는다: 키 형식은 바뀔 수 있다) */
  keyHint: string;
  keyPage: string;
  keyPageLabel: string;
  signupNote: string;
  supportsSearch: boolean;
  defaultGen: string;
  defaultReview: string;
  recommended: RecommendedModel[];
  /** 요청을 동시에 보내지 않는다(초당 요청 제한·분당 토큰 제한이 빡빡한 제공자) */
  sequential?: boolean;
  /** 한도 초과 시 대기 시간을 알려 주지 않으면 이만큼 기다린다 */
  defaultRetryMs?: number;
  /** Cloudflare: 계정 ID + API 토큰 */
  needsAccount?: boolean;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    tagline: "구글 계정으로 무료 키 발급 · 한국어 품질 좋음 · 검색으로 법령 확인 가능",
    keyHint: "AQ.… 또는 AIza… 키 붙여넣기",
    keyPage: "https://aistudio.google.com/apikey",
    keyPageLabel: "Google AI Studio 열기 ↗",
    signupNote:
      "로그인한 구글 계정으로 Google AI Studio 에서 바로 키를 만들 수 있습니다. 카드 등록이 필요 없습니다. 새 키는 ‘AQ.’로 시작하는 것이 정상입니다.",
    supportsSearch: true,
    defaultGen: "gemini-3.8-flash",
    defaultReview: "gemini-3.6-flash",
    recommended: [
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", note: "출제 추천 · 무료 한도", role: "gen" },
      { id: "gemini-3.6-flash", label: "Gemini 3.6 Flash", note: "검증 추천 · 무료 한도", role: "review" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", note: "가장 가볍고 빠름", role: "light" },
    ],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    tagline: "버튼 한 번으로 연결 · 여러 회사 모델 · 무료 모델은 하루 요청 수 제한",
    keyHint: "sk-or-… 키 붙여넣기",
    keyPage: "https://openrouter.ai/settings/keys",
    keyPageLabel: "OpenRouter 키 페이지 ↗",
    signupNote: "OpenRouter 에 구글 계정으로 가입·로그인하고 ‘허용’을 누르면 키가 자동으로 연결됩니다.",
    supportsSearch: false,
    defaultGen: "google/gemma-4-31b-it:free",
    defaultReview: "nvidia/nemotron-3-ultra-550b-a55b:free",
    recommended: [
      { id: "google/gemma-4-31b-it:free", label: "Gemma 4 31B (무료)", note: "출제 추천 · 무료, 하루 50회", role: "gen" },
      { id: "nvidia/nemotron-3-ultra-550b-a55b:free", label: "Nemotron 3 Ultra (무료)", note: "검증 추천 · 무료, 하루 50회", role: "review" },
      { id: "deepseek/deepseek-v4.1-flash-1017", label: "DeepSeek V4.1 Flash", note: "유료 가성비 · 100만 토큰 $0.02/$0.20", role: "gen" },
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", note: "유료 · 100만 토큰 $0.09/$0.36", role: "review" },
    ],
  },
  groq: {
    id: "groq",
    name: "Groq",
    tagline: "매우 빠름 · 무료 플랜 · 분당 토큰 제한이 빡빡함",
    keyHint: "gsk_… 키 붙여넣기",
    keyPage: "https://console.groq.com/keys",
    keyPageLabel: "Groq 콘솔 열기 ↗",
    signupNote: "Groq 콘솔에 구글 계정으로 가입한 뒤 ‘Create API Key’ 로 키를 만들어 붙여넣으세요.",
    supportsSearch: false,
    defaultGen: "qwen/qwen3.8-27b",
    defaultReview: "openai/gpt-oss-120b",
    sequential: true,
    recommended: [
      { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B", note: "출제 추천 · 무료 플랜", role: "gen" },
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", note: "검증 추천 · 무료 플랜", role: "review" },
      { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B", note: "가장 가볍고 빠름", role: "light" },
    ],
  },
  mistral: {
    id: "mistral",
    name: "Mistral AI",
    tagline: "무료 플랜(초당 1회) · 유럽 모델 · 한국어 무난",
    keyHint: "Mistral API 키 붙여넣기",
    keyPage: "https://console.mistral.ai/api-keys",
    keyPageLabel: "Mistral 콘솔 열기 ↗",
    signupNote:
      "Mistral 콘솔에서 무료 Experiment 플랜을 켠 뒤 API 키를 만드세요. 무료 플랜의 요청은 Mistral 모델 학습에 쓰일 수 있습니다.",
    supportsSearch: false,
    defaultGen: "mistral-small-latest",
    defaultReview: "mistral-large-latest",
    sequential: true,
    defaultRetryMs: 1500,
    recommended: [
      { id: "mistral-small-latest", label: "Mistral Small", note: "출제 추천 · 유료 시 100만 토큰 $0.10/$0.30", role: "gen" },
      { id: "mistral-large-latest", label: "Mistral Large", note: "검증 추천 · 고성능", role: "review" },
      { id: "ministral-8b-latest", label: "Ministral 8B", note: "가장 가볍고 빠름", role: "light" },
    ],
  },
  cloudflare: {
    id: "cloudflare",
    name: "Cloudflare Workers AI",
    tagline: "하루 10,000 뉴런 무료 · 오픈 모델 · 계정 ID + 토큰",
    keyHint: "API 토큰 붙여넣기",
    keyPage: "https://dash.cloudflare.com/profile/api-tokens",
    keyPageLabel: "Cloudflare 토큰 만들기 ↗",
    signupNote:
      "Cloudflare 대시보드 › 내 프로필 › API 토큰에서 ‘Workers AI’ 템플릿으로 토큰을 만들고, 대시보드 오른쪽의 계정 ID와 함께 넣으세요.",
    supportsSearch: false,
    defaultGen: "@cf/google/gemma-4-26b-a4b-it",
    defaultReview: "@cf/openai/gpt-oss-120b",
    needsAccount: true,
    recommended: [
      { id: "@cf/google/gemma-4-26b-a4b-it", label: "Gemma 4 26B", note: "출제 추천 · 저렴", role: "gen" },
      { id: "@cf/openai/gpt-oss-120b", label: "GPT-OSS 120B", note: "검증 추천", role: "review" },
      { id: "@cf/openai/gpt-oss-20b", label: "GPT-OSS 20B", note: "가볍고 저렴", role: "light" },
    ],
  },
};

export const PROVIDER_ORDER: ProviderId[] = ["gemini", "openrouter", "groq", "mistral", "cloudflare"];

/** 추천 모델 중 이 키로 실제 쓸 수 있는 것(목록을 못 받았으면 추천 전체) */
export function visibleModels(p: ProviderId, available?: { id: string }[]): RecommendedModel[] {
  const rec = PROVIDERS[p].recommended;
  if (!available?.length) return rec;
  const ids = new Set(available.map((m) => m.id));
  const ok = rec.filter((m) => ids.has(m.id));
  return ok.length ? ok : rec;
}

/** 추천 모델 중에서 출제·검증 기본값을 고른다(가능하면 서로 다른 모델). */
export function pickDefaults(p: ProviderId, available: { id: string }[]): { gen: string; review: string } {
  const vis = visibleModels(p, available);
  const info = PROVIDERS[p];
  const gen = (vis.find((m) => m.role === "gen") ?? vis[0])?.id ?? info.defaultGen;
  const review =
    vis.find((m) => m.role === "review" && m.id !== gen)?.id ?? vis.find((m) => m.id !== gen)?.id ?? gen;
  return { gen, review };
}

/** Cloudflare 키는 ‘계정ID:토큰’ 으로 저장한다 */
export function parseCloudflareKey(key: string): { account: string; token: string } {
  const i = key.indexOf(":");
  return i < 0 ? { account: "", token: key } : { account: key.slice(0, i).trim(), token: key.slice(i + 1).trim() };
}

export interface ModelRef {
  provider: ProviderId;
  model: string;
}

export interface ModelOption {
  id: string;
  label: string;
  free?: boolean;
}

export class ProviderError extends Error {
  constructor(
    public provider: ProviderId,
    public status: number,
    message: string,
    /** Google 오류의 ErrorInfo.reason (예: API_KEY_INVALID, SERVICE_DISABLED) */
    public reason = "",
    public meta: Record<string, string> = {},
  ) {
    super(message);
  }
  /** 한도 초과 시 서버가 알려 준 대기 시간 */
  retryAfterMs?: number;
  /** 하루 한도 초과(기다려도 오늘은 안 풀림) */
  daily?: boolean;
  /** 한 번의 요청이 너무 큼(나눠서 보내야 함) */
  tooLarge?: boolean;
}

/** "6m50.8s", "7.66s", "450ms" → ms */
function groqDurationMs(v: string): number | undefined {
  let ms = 0;
  for (const [, n, u] of v.matchAll(/([\d.]+)(ms|h|m|s)/g)) ms += +n * ({ ms: 1, s: 1000, m: 60000, h: 3600000 } as const)[u as "ms" | "s" | "m" | "h"];
  return ms ? Math.ceil(ms) : undefined;
}

/** "37s", "1.5s" 같은 Google Duration 문자열 → ms */
function durationMs(v: unknown): number | undefined {
  const m = /^([\d.]+)s$/.exec(String(v ?? ""));
  return m ? Math.ceil(Number(m[1]) * 1000) : undefined;
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

/** Cloudflare API 는 브라우저 직접 호출(CORS)을 막으므로 배포자가 올린 중계 Worker 를 거친다 */
function cfRelay(): string {
  if (!CF_RELAY_URL)
    throw new ProviderError("cloudflare", 0, "Cloudflare 중계 주소가 설정되지 않았습니다.", "NO_RELAY");
  return CF_RELAY_URL.replace(/\/+$/, "");
}

function openAIBase(provider: OpenAIish, key: string): string {
  switch (provider) {
    case "openrouter":
      return "https://openrouter.ai/api/v1";
    case "groq":
      return "https://api.groq.com/openai/v1";
    case "mistral":
      return "https://api.mistral.ai/v1";
    case "cloudflare":
      return `${cfRelay()}/client/v4/accounts/${parseCloudflareKey(key).account}/ai/v1`;
  }
}

function openAIHeaders(provider: OpenAIish, key: string): Record<string, string> {
  const token = provider === "cloudflare" ? parseCloudflareKey(key).token : key;
  const h: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  if (provider === "openrouter") {
    h["HTTP-Referer"] = location.origin;
    // 헤더에는 한글을 넣을 수 없다(ISO-8859-1 제한)
    h["X-Title"] = "Gongmuwon Exam Question Generator";
  }
  return h;
}

async function readError(provider: ProviderId, res: Response): Promise<ProviderError> {
  let msg = `${res.status}`;
  let reason = "";
  let meta: Record<string, string> = {};
  let retryAfterMs: number | undefined;
  let daily = false;
  try {
    const j = await res.json();
    msg =
      j?.error?.message ||
      j?.error?.metadata?.raw ||
      j?.errors?.[0]?.message ||
      (typeof j?.message === "string" ? j.message : "") ||
      (typeof j?.detail === "string" ? j.detail : "") ||
      JSON.stringify(j).slice(0, 300);
    const details: Record<string, unknown>[] = j?.error?.details || [];
    for (const d of details) {
      if (!reason && typeof d.reason === "string") {
        reason = d.reason;
        meta = (d.metadata as Record<string, string>) || {};
      }
      if (d.retryDelay) retryAfterMs = durationMs(d.retryDelay);
      for (const v of (d.violations as { quotaId?: string }[]) || []) if (/PerDay/i.test(v.quotaId || "")) daily = true;
    }
    if (!reason && typeof j?.error?.status === "string") reason = j.error.status;
  } catch {
    /* 본문 없음 */
  }
  const ra = Number(res.headers?.get?.("retry-after"));
  if (!retryAfterMs && ra > 0) retryAfterMs = ra * 1000;
  const reset = Number(res.headers?.get?.("x-ratelimit-reset"));
  if (!retryAfterMs && reset > Date.now()) retryAfterMs = reset - Date.now();
  if (/per ?day|daily|requests per day|neurons?/i.test(msg)) daily = true;
  const after = /try again in ([\d.hms]+)/i.exec(msg);
  if (!retryAfterMs && after) retryAfterMs = groqDurationMs(after[1]);
  if (/tokens per day|requests per day|\(TPD\)|\(RPD\)/i.test(msg)) daily = true;
  const tooLarge = res.status === 413 || /request too large|reduce your message size|context length|maximum context/i.test(msg);
  const tpm = /tokens per minute \(TPM\): Limit (\d+)/i.exec(msg);
  if (tpm) tpmLimit[provider] = Number(tpm[1]);
  if (!reason && /tokens per minute/i.test(msg)) reason = "TPM";
  const err = new ProviderError(provider, res.status, msg, reason, meta);
  if (!retryAfterMs && res.status === 429) retryAfterMs = PROVIDERS[provider].defaultRetryMs;
  err.retryAfterMs = retryAfterMs;
  err.daily = daily;
  err.tooLarge = tooLarge;
  return err;
}

/** 연결 확인 겸 모델 목록 조회 */
export async function listModels(provider: ProviderId, key: string): Promise<ModelOption[]> {
  if (provider === "gemini") {
    const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": key.trim() } });
    if (!res.ok) throw await readError(provider, res);
    const j = await res.json();
    return (j.models || [])
      .filter((m: { supportedGenerationMethods?: string[]; name: string }) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m: { name: string }) => ({ id: m.name.replace(/^models\//, ""), label: m.name }));
  }
  if (provider === "openrouter") {
    // 모델 목록은 공개 API. 키 유효성은 /key 로 따로 확인
    const base = openAIBase("openrouter", key);
    const [modelsRes, keyRes] = await Promise.all([fetch(`${base}/models`), fetch(`${base}/key`, { headers: openAIHeaders("openrouter", key) })]);
    if (!keyRes.ok) throw await readError(provider, keyRes);
    if (!modelsRes.ok) throw await readError(provider, modelsRes);
    return ((await modelsRes.json()).data || []).map((m: { id: string }) => ({ id: m.id, label: m.id }));
  }
  if (provider === "cloudflare") {
    const { account, token } = parseCloudflareKey(key);
    if (!/^[0-9a-f]{32}$/i.test(account)) throw new ProviderError("cloudflare", 400, "계정 ID는 32자리 영문·숫자입니다.", "BAD_ACCOUNT");
    if (!token) throw new ProviderError("cloudflare", 400, "API 토큰을 넣어 주세요.", "BAD_TOKEN");
    const res = await fetch(`${cfRelay()}/client/v4/accounts/${account}/ai/models/search?task=Text%20Generation&per_page=200`, {
      headers: openAIHeaders("cloudflare", key),
    });
    if (!res.ok) throw await readError(provider, res);
    return ((await res.json()).result || []).map((m: { name: string }) => ({ id: m.name, label: m.name }));
  }
  const res = await fetch(`${openAIBase(provider, key)}/models`, { headers: openAIHeaders(provider, key) });
  if (!res.ok) throw await readError(provider, res);
  const ids: string[] = [];
  for (const m of (await res.json()).data || []) {
    ids.push(m.id);
    for (const a of m.aliases || []) ids.push(a); // Mistral: *-latest 별칭
  }
  return [...new Set(ids)].map((id) => ({ id, label: id }));
}

export interface ChatRequest {
  system: string;
  user: string;
  /** JSON 스키마(구조화 출력). 지원하지 않으면 프롬프트 지시 + 느슨한 파싱으로 대체 */
  schema?: object;
  temperature: number;
  /** Gemini 전용: Google 검색 그라운딩 */
  search?: boolean;
  /** 사용량 기록용 */
  purpose: Purpose;
  /** 진행 상황(생각 중 / 작성 중 + 글자 수) */
  onProgress?: (p: StreamProgress) => void;
  /** 사용자가 ‘중지’를 누르면 취소 */
  signal?: AbortSignal;
  /** 출력 토큰 상한(분당 토큰 제한이 있는 제공자에서 요청 크기를 맞추는 데 사용) */
  maxOutputTokens?: number;
}

/**
 * 분당 토큰(TPM) 제한. Groq 무료 플랜은 모델당 8,000 정도이고 ‘입력 + 출력 상한’이 이 값을 넘는 요청은 413 으로 거절된다.
 * 응답 헤더로 실제 값을 알게 되면 갱신한다.
 */
const tpmLimit: Partial<Record<ProviderId, number>> = { groq: 8000 };
export function tokenBudget(p: ProviderId): number {
  const t = tpmLimit[p];
  return t ? Math.floor(t * 0.85) : Infinity;
}

/** 한국어 섞인 글의 토큰 수 대략 추정(넉넉하게) */
export function estimateTokens(text: string): number {
  let hangul = 0;
  for (const ch of text) if (ch >= "\uac00" && ch <= "\ud7a3") hangul++;
  return Math.ceil(hangul * 1.1 + (text.length - hangul) / 3.2) + 20;
}

export interface StreamProgress {
  phase: "waiting" | "thinking" | "writing";
  chars: number;
}

/** 아무 데이터도 오지 않으면 끊는 시간, 한 요청의 최대 시간 */
export const IDLE_TIMEOUT_MS = 120_000;
export const TOTAL_TIMEOUT_MS = 300_000;

/** SSE 블록에서 data: 줄만 모은다 */
function sseData(block: string): string {
  return block
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trimStart())
    .join("\n");
}

/**
 * SSE 스트림으로 요청을 보내고 이벤트(JSON)를 하나씩 넘긴다.
 * - 사용자 중지(signal), 무응답(IDLE), 전체 시간(TOTAL) 제한을 건다.
 */
async function streamSSE(
  provider: ProviderId,
  url: string,
  init: RequestInit,
  signal: AbortSignal | undefined,
  onEvent: (data: string) => void,
): Promise<Response> {
  const ctrl = new AbortController();
  let why: "user" | "idle" | "total" | null = null;
  const abort = (w: "user" | "idle" | "total") => {
    why ??= w;
    ctrl.abort();
  };
  if (signal?.aborted) abort("user");
  signal?.addEventListener("abort", () => abort("user"), { once: true });
  const total = setTimeout(() => abort("total"), TOTAL_TIMEOUT_MS);
  let idle = setTimeout(() => abort("idle"), IDLE_TIMEOUT_MS);
  const bump = () => {
    clearTimeout(idle);
    idle = setTimeout(() => abort("idle"), IDLE_TIMEOUT_MS);
  };
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) throw await readError(provider, res);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bump();
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i).replace(/^\r?\n\r?\n/, "");
        const data = sseData(block);
        if (data && data !== "[DONE]") onEvent(data);
      }
    }
    const rest = sseData(buf);
    if (rest && rest !== "[DONE]") onEvent(rest);
    return res;
  } catch (e) {
    if (why === "user") throw new ProviderError(provider, 499, "사용자가 중지했습니다.", "ABORTED");
    if (why === "idle") throw new ProviderError(provider, 408, `${IDLE_TIMEOUT_MS / 1000}초 동안 응답이 없어 중단했습니다.`, "TIMEOUT");
    if (why === "total") throw new ProviderError(provider, 408, `${TOTAL_TIMEOUT_MS / 1000}초가 지나 중단했습니다.`, "TIMEOUT");
    throw e;
  } finally {
    clearTimeout(total);
    clearTimeout(idle);
  }
}

export interface ChatResult {
  text: string;
  sources: { title: string; uri: string }[];
  inTokens: number;
  outTokens: number;
}

/** 모든 AI 호출의 입구. 성공·실패 모두 사용량에 기록한다. */
/** 초당 요청 제한이 있는 제공자(Mistral 무료: 초당 1회)는 요청 시작 간격을 벌린다 */
const MIN_GAP_MS: Partial<Record<ProviderId, number>> = { mistral: 1100 };
const nextSlot: Partial<Record<ProviderId, number>> = {};
async function waitTurn(p: ProviderId) {
  const gap = MIN_GAP_MS[p];
  if (!gap) return;
  const now = Date.now();
  const at = Math.max(now, nextSlot[p] ?? 0);
  nextSlot[p] = at + gap;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export async function chat(ref: ModelRef, key: string, req: ChatRequest): Promise<ChatResult> {
  await waitTurn(ref.provider);
  const base = { t: Date.now(), p: ref.provider, m: ref.model, k: req.purpose };
  try {
    const r =
      ref.provider === "gemini" ? await geminiChat(ref.model, key, req) : await openAIChat(ref.provider, ref.model, key, req);
    recordUsage({ ...base, i: r.inTokens, o: r.outTokens, s: 200 });
    return r;
  } catch (e) {
    recordUsage({ ...base, i: 0, o: 0, s: e instanceof ProviderError ? e.status || 500 : 0 });
    throw e;
  }
}

/** Gemini 3 이상(생각하는 모델): 온도는 기본값(1.0) 유지, 생각 수준을 낮추고 생각 요약을 스트리밍 받는다 */
export const isThinkingGemini = (model: string) => /^gemini-(3|4|[5-9])/.test(model);

async function geminiChat(
  model: string,
  key: string,
  req: ChatRequest,
  structured = true,
  thinking = isThinkingGemini(model),
): Promise<ChatResult> {
  const generationConfig: Record<string, unknown> = {};
  if (thinking) {
    // Google 권장: Gemini 3 계열은 온도를 바꾸지 말 것(0 등으로 낮추면 같은 생각을 반복하다 끝나지 않을 수 있음).
    // 생각 요약을 받으면 생각하는 동안에도 데이터가 와서 ‘무응답 시간 초과’에 걸리지 않는다.
    generationConfig.thinkingConfig = { thinkingLevel: "low", includeThoughts: true };
  } else generationConfig.temperature = req.temperature;
  const useSchema = structured && req.schema && !req.search;
  if (useSchema) {
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseJsonSchema = req.schema;
  }
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: [{ role: "user", parts: [{ text: req.user }] }],
    generationConfig,
  };
  if (req.search) body.tools = [{ google_search: {} }];

  let text = "";
  let finish = "";
  let block = "";
  let usage: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number } = {};
  const chunks: { web?: { uri?: string; title?: string } }[] = [];
  req.onProgress?.({ phase: "waiting", chars: 0 });
  try {
    await streamSSE(
      "gemini",
      `${GEMINI_BASE}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      { method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) },
      req.signal,
      (data) => {
        const j = JSON.parse(data);
        if (j.error) throw new ProviderError("gemini", j.error.code || 500, j.error.message || "오류", j.error.status || "");
        const cand = j.candidates?.[0];
        for (const part of cand?.content?.parts || []) {
          if (part.thought) req.onProgress?.({ phase: "thinking", chars: text.length }); // 생각 요약은 결과에 넣지 않는다
          else if (part.text) {
            text += part.text;
            req.onProgress?.({ phase: "writing", chars: text.length });
          }
        }
        if (cand?.finishReason) finish = cand.finishReason;
        if (cand?.groundingMetadata?.groundingChunks) chunks.push(...cand.groundingMetadata.groundingChunks);
        if (j.promptFeedback?.blockReason) block = j.promptFeedback.blockReason;
        if (j.usageMetadata) usage = j.usageMetadata;
      },
    );
  } catch (e) {
    // 일부 모델이 구조화 출력을 지원하지 않으면 한 번 더 일반 텍스트로 요청
    if (e instanceof ProviderError && e.status === 400) {
      // 생각 설정을 지원하지 않는 모델이면 생각 설정 없이 다시
      if (thinking && /thinking|thought/i.test(e.message)) return geminiChat(model, key, req, structured, false);
      if (useSchema && /schema|mime|json/i.test(e.message)) return geminiChat(model, key, req, false, thinking);
    }
    throw e;
  }
  if (!text) throw new ProviderError("gemini", 200, `빈 응답 (${finish || block || "원인 불명"})`);
  const seen = new Set<string>();
  const sources = chunks
    .map((c) => ({ title: c.web?.title || c.web?.uri || "", uri: c.web?.uri || "" }))
    .filter((x) => x.uri && !seen.has(x.uri) && seen.add(x.uri));
  return {
    text,
    sources,
    inTokens: usage.promptTokenCount || 0,
    outTokens: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0),
  };
}

async function openAIChat(
  provider: OpenAIish,
  model: string,
  key: string,
  req: ChatRequest,
  structured = true,
): Promise<ChatResult> {
  const body: Record<string, unknown> = {
    model,
    temperature: req.temperature,
    stream: true,
    messages: [
      { role: "system", content: req.system },
      {
        role: "user",
        content: req.schema
          ? `${req.user}\n\n반드시 아래 JSON 스키마를 따르는 JSON 객체 하나만 출력하라.\n${JSON.stringify(req.schema)}`
          : req.user,
      },
    ],
  };
  if (structured && req.schema) body.response_format = { type: "json_object" };
  if (req.maxOutputTokens) body[provider === "groq" ? "max_completion_tokens" : "max_tokens"] = req.maxOutputTokens;
  else if (provider === "cloudflare") body.max_tokens = 8192; // Workers AI 기본값(256)으로는 문제가 잘린다
  if (provider === "cloudflare") body.stream_options = { include_usage: true };
  if (provider === "groq" && model.startsWith("openai/gpt-oss")) {
    // 생각(추론) 토큰도 분당 한도에 들어가므로 짧게
    body.reasoning_effort = "low";
    body.include_reasoning = false;
  }

  let raw = "";
  let finish = "";
  let usage: { prompt_tokens?: number; completion_tokens?: number } = {};
  req.onProgress?.({ phase: "waiting", chars: 0 });
  try {
    const res = await streamSSE(
      provider,
      `${openAIBase(provider, key)}/chat/completions`,
      { method: "POST", headers: openAIHeaders(provider, key), body: JSON.stringify(body) },
      req.signal,
      (data) => {
        const j = JSON.parse(data);
        if (j.error) throw new ProviderError(provider, j.error.code || 500, j.error.message || "오류");
        const ch = j.choices?.[0];
        const d = ch?.delta || {};
        if (d.reasoning || d.reasoning_content) req.onProgress?.({ phase: "thinking", chars: raw.length });
        if (d.content) {
          raw += d.content;
          req.onProgress?.({ phase: "writing", chars: raw.length });
        }
        if (ch?.finish_reason) finish = ch.finish_reason;
        if (j.usage) usage = j.usage;
        else if (j.x_groq?.usage) usage = j.x_groq.usage;
      },
    );
    if (provider === "groq") captureGroqHeaders(res.headers, model, (n) => (tpmLimit.groq = n));
  } catch (e) {
    if (structured && req.schema && e instanceof ProviderError && e.status === 400 && /response_format|json/i.test(e.message))
      return openAIChat(provider, model, key, req, false);
    throw e;
  }
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!text) throw new ProviderError(provider, 200, `빈 응답 (${finish || "원인 불명"})`);
  return { text, sources: [], inTokens: usage.prompt_tokens || 0, outTokens: usage.completion_tokens || 0 };
}

/* ---------- OpenRouter OAuth (PKCE) : 버튼 한 번으로 키 받기 ---------- */

const VERIFIER_KEY = "gq_or_verifier";

function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function startOpenRouterLogin(): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const callback = `${location.origin}${location.pathname}?openrouter_callback=1`;
  const url = new URL("https://openrouter.ai/auth");
  url.searchParams.set("callback_url", callback);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("key_label", "공무원 시험 문제 생성기");
  location.assign(url.toString());
}

/** OpenRouter 에서 돌아온 경우 code 를 키로 교환한다. 해당 없으면 null. */
export async function finishOpenRouterLogin(): Promise<string | null> {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  if (!params.has("openrouter_callback") || !code) return null;
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  history.replaceState(null, "", location.pathname);
  sessionStorage.removeItem(VERIFIER_KEY);
  const res = await fetch("https://openrouter.ai/api/v1/auth/keys", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: "S256" }),
  });
  if (!res.ok) throw await readError("openrouter", res);
  const j = await res.json();
  if (!j.key) throw new ProviderError("openrouter", 500, "키를 받지 못했습니다.");
  return j.key as string;
}
