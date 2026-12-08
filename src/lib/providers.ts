/**
 * 사용자가 직접 연결한 AI 제공자 호출 계층.
 * 키는 사용자의 브라우저(localStorage)에만 저장되고, 요청은 브라우저에서 각 제공자로 바로 간다.
 * (배포자 서버·Firebase 를 거치지 않으므로 배포자의 한도·요금을 쓰지 않는다)
 */

import { captureGroqHeaders, recordUsage, type Purpose } from "./usage";

export type ProviderId = "gemini" | "openrouter" | "groq";

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  tagline: string;
  keyPrefix: string;
  keyPage: string;
  signupNote: string;
  supportsSearch: boolean;
  defaultGen: string;
  defaultReview: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    tagline: "구글 계정으로 무료 키 발급 · 한국어 품질 좋음 · 검색으로 법령 확인 가능",
    keyPrefix: "AIza",
    keyPage: "https://aistudio.google.com/apikey",
    signupNote:
      "로그인한 구글 계정으로 Google AI Studio 에서 바로 키를 만들 수 있습니다. 카드 등록이 필요 없습니다. Google Cloud 콘솔에서 따로 만든 키는 API 사용 설정·키 제한을 직접 맞춰야 하니, AI Studio 에서 만드는 것을 권장합니다.",
    supportsSearch: true,
    defaultGen: "gemini-3.8-flash",
    defaultReview: "gemini-4-hydrogen",
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    tagline: "버튼 한 번으로 연결 · 여러 회사 모델 선택 · 무료 모델은 하루 요청 수 제한",
    keyPrefix: "sk-or-",
    keyPage: "https://openrouter.ai/settings/keys",
    signupNote: "OpenRouter 에 구글 계정으로 가입·로그인하고 ‘허용’을 누르면 키가 자동으로 연결됩니다.",
    supportsSearch: false,
    defaultGen: "google/gemma-4-31b-it:free",
    defaultReview: "nvidia/nemotron-3-ultra-550b-a55b:free",
  },
  groq: {
    id: "groq",
    name: "Groq",
    tagline: "매우 빠름 · 무료 플랜 · 오픈 모델 중심",
    keyPrefix: "gsk_",
    keyPage: "https://console.groq.com/keys",
    signupNote: "Groq 콘솔에 구글 계정으로 가입한 뒤 ‘Create API Key’ 로 키를 만들어 붙여넣으세요.",
    supportsSearch: false,
    defaultGen: "openai/gpt-oss-120b",
    defaultReview: "qwen/qwen3.8-27b",
  },
};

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
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
const OPENAI_BASE: Record<"openrouter" | "groq", string> = {
  openrouter: "https://openrouter.ai/api/v1",
  groq: "https://api.groq.com/openai/v1",
};

function openAIHeaders(provider: "openrouter" | "groq", key: string): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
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
  try {
    const j = await res.json();
    msg = j?.error?.message || j?.error?.metadata?.raw || JSON.stringify(j).slice(0, 300);
    const info = (j?.error?.details || []).find((d: { reason?: string }) => d?.reason);
    if (info) {
      reason = String(info.reason);
      meta = info.metadata || {};
    } else if (typeof j?.error?.status === "string") reason = j.error.status;
  } catch {
    /* 본문 없음 */
  }
  return new ProviderError(provider, res.status, msg, reason, meta);
}

/** 연결 확인 겸 모델 목록 조회 */
export async function listModels(provider: ProviderId, key: string): Promise<ModelOption[]> {
  if (provider === "gemini") {
    const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
    if (!res.ok) throw await readError(provider, res);
    const j = await res.json();
    return (j.models || [])
      .filter((m: { supportedGenerationMethods?: string[]; name: string }) =>
        m.supportedGenerationMethods?.includes("generateContent") && /gemini|gemma/.test(m.name) && !/image|tts|audio|live|embedding/.test(m.name),
      )
      .map((m: { name: string; displayName?: string }) => {
        const id = m.name.replace(/^models\//, "");
        return { id, label: m.displayName ? `${m.displayName} (${id})` : id };
      });
  }
  if (provider === "openrouter") {
    // 모델 목록은 공개 API. 키 유효성은 /key 로 따로 확인
    const [modelsRes, keyRes] = await Promise.all([
      fetch(`${OPENAI_BASE.openrouter}/models`),
      fetch(`${OPENAI_BASE.openrouter}/key`, { headers: openAIHeaders("openrouter", key) }),
    ]);
    if (!keyRes.ok) throw await readError(provider, keyRes);
    if (!modelsRes.ok) throw await readError(provider, modelsRes);
    const j = await modelsRes.json();
    const list: ModelOption[] = (j.data || [])
      .filter((m: { architecture?: { output_modalities?: string[] } }) =>
        (m.architecture?.output_modalities ?? ["text"]).includes("text"),
      )
      .map((m: { id: string; name?: string; pricing?: { prompt?: string; completion?: string } }) => {
        const free = m.id.endsWith(":free") || (m.pricing?.prompt === "0" && m.pricing?.completion === "0");
        return { id: m.id, label: `${free ? "[무료] " : ""}${m.name || m.id}`, free };
      });
    return list.sort((a, b) => Number(!!b.free) - Number(!!a.free) || a.label.localeCompare(b.label));
  }
  const res = await fetch(`${OPENAI_BASE.groq}/models`, { headers: openAIHeaders("groq", key) });
  if (!res.ok) throw await readError(provider, res);
  const j = await res.json();
  return (j.data || [])
    .filter((m: { id: string }) => !/whisper|tts|orpheus|guard|safeguard/.test(m.id))
    .map((m: { id: string }) => ({ id: m.id, label: m.id }));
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
}

export interface ChatResult {
  text: string;
  sources: { title: string; uri: string }[];
  inTokens: number;
  outTokens: number;
}

/** 모든 AI 호출의 입구. 성공·실패 모두 사용량에 기록한다. */
export async function chat(ref: ModelRef, key: string, req: ChatRequest): Promise<ChatResult> {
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

async function geminiChat(model: string, key: string, req: ChatRequest, structured = true): Promise<ChatResult> {
  const generationConfig: Record<string, unknown> = { temperature: req.temperature };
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
  const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await readError("gemini", res);
    // 일부 모델이 구조화 출력을 지원하지 않으면 한 번 더 일반 텍스트로 요청
    if (useSchema && res.status === 400 && /schema|mime|json/i.test(err.message)) return geminiChat(model, key, req, false);
    throw err;
  }
  const j = await res.json();
  const cand = j.candidates?.[0];
  const text = (cand?.content?.parts || [])
    .filter((p: { thought?: boolean }) => !p.thought)
    .map((p: { text?: string }) => p.text || "")
    .join("");
  if (!text) throw new ProviderError("gemini", 200, `빈 응답 (${cand?.finishReason || j.promptFeedback?.blockReason || "원인 불명"})`);
  const seen = new Set<string>();
  const sources = (cand?.groundingMetadata?.groundingChunks || [])
    .map((c: { web?: { uri?: string; title?: string } }) => ({ title: c.web?.title || c.web?.uri || "", uri: c.web?.uri || "" }))
    .filter((s: { uri: string }) => s.uri && !seen.has(s.uri) && seen.add(s.uri));
  const um = j.usageMetadata || {};
  return { text, sources, inTokens: um.promptTokenCount || 0, outTokens: (um.candidatesTokenCount || 0) + (um.thoughtsTokenCount || 0) };
}

async function openAIChat(
  provider: "openrouter" | "groq",
  model: string,
  key: string,
  req: ChatRequest,
  structured = true,
): Promise<ChatResult> {
  const body: Record<string, unknown> = {
    model,
    temperature: req.temperature,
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
  const res = await fetch(`${OPENAI_BASE[provider]}/chat/completions`, {
    method: "POST",
    headers: openAIHeaders(provider, key),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await readError(provider, res);
    if (structured && req.schema && res.status === 400 && /response_format|json/i.test(err.message))
      return openAIChat(provider, model, key, req, false);
    throw err;
  }
  if (provider === "groq") captureGroqHeaders(res.headers, model);
  const j = await res.json();
  if (j.error) throw new ProviderError(provider, j.error.code || 500, j.error.message || "오류");
  const raw: string = j.choices?.[0]?.message?.content || "";
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!text) throw new ProviderError(provider, 200, `빈 응답 (${j.choices?.[0]?.finish_reason || "원인 불명"})`);
  return { text, sources: [], inTokens: j.usage?.prompt_tokens || 0, outTokens: j.usage?.completion_tokens || 0 };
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
