import type { Subject } from "../subjects";
import { DEMO_MODE } from "./config";
import { chat, estimateTokens, PROVIDERS, ProviderError, tokenBudget, type ChatRequest, type ChatResult, type ModelRef, type ProviderId, type StreamProgress } from "./providers";
import { getSettings } from "./settings";
import {
  blindSchema,
  blindSystemPrompt,
  CIRCLED,
  generationSchema,
  generationSystemPrompt,
  generationUserPrompt,
  renderQuestion,
  quickReviewSchema,
  reviewSchema,
  reviewSystemPrompt,
  type PlanItem,
} from "./prompts";
import type { Difficulty, Question, QuestionCore, QuestionFormat, QuestionTopic, Verification } from "./types";
import { demoGenerate, demoVerify } from "./demo";

export const BATCH = 8;

/** 한 번에 보낼 문항 수. 분당 토큰 제한이 빡빡한 제공자(Groq 무료 등)는 작게 보낸다. */
export function batchSize(provider?: ProviderId): number {
  return provider && tokenBudget(provider) < Infinity ? 3 : BATCH;
}

/** 요청 종류별 예상 출력 토큰(문항당 + 기본) */
const OUT_PER: Record<"gen" | "blind" | "review" | "quick", [number, number]> = {
  gen: [1300, 800],
  blind: [160, 500],
  review: [650, 900],
  quick: [800, 1000],
};
const wantOut = (k: keyof typeof OUT_PER, n: number) => OUT_PER[k][0] * n + OUT_PER[k][1];

function uid(): string {
  return crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2);
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 선택한 주제들에 N 문항을 고르게 배분하고, 유형·정답 번호도 고르게 섞는다. */
export function buildPlan(topics: QuestionTopic[], n: number, formats: QuestionFormat[]): PlanItem[] {
  if (!topics.length) throw new Error("출제할 단원을 하나 이상 선택하세요.");
  if (!formats.length) throw new Error("문항 유형을 하나 이상 선택하세요.");
  // 단원(장) 단위로 먼저 고르게 돌리고, 장 안에서는 주제를 무작위로 고른다.
  const byChapter = new Map<string, QuestionTopic[]>();
  topics.forEach((t) => byChapter.set(t.chapterId, [...(byChapter.get(t.chapterId) || []), t]));
  const chapters = shuffle([...byChapter.values()].map((list) => shuffle(list)));
  const picks: QuestionTopic[] = [];
  const cursor = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const ci = i % chapters.length;
    const k = cursor.get(ci) || 0;
    picks.push(chapters[ci][k % chapters[ci].length]);
    cursor.set(ci, k + 1);
  }
  const answers: number[] = [];
  while (answers.length < n) answers.push(...shuffle([1, 2, 3, 4]));
  const fmts: QuestionFormat[] = [];
  while (fmts.length < n) fmts.push(...shuffle(formats));
  return shuffle(picks).map((topic, index) => ({ index, topic, format: fmts[index], targetAnswer: answers[index] }));
}

function parseJsonLoose<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end < 0) throw new Error("모델 응답에서 JSON 을 찾지 못했습니다.");
  return JSON.parse(body.slice(start, end + 1)) as T;
}

function normalizeCore(raw: Partial<QuestionCore> | null | undefined): QuestionCore | null {
  if (!raw || !raw.stem || !Array.isArray(raw.options) || raw.options.length < 4) return null;
  const options = raw.options.slice(0, 4).map((o) => String(o).replace(/^\s*[①②③④1-4][.)]?\s*/, ""));
  const notes = Array.isArray(raw.optionNotes) ? raw.optionNotes.slice(0, 4).map(String) : [];
  while (notes.length < 4) notes.push("");
  const answer = Number(raw.answer);
  if (!(answer >= 1 && answer <= 4)) return null;
  return {
    stem: String(raw.stem).trim(),
    boxItems: Array.isArray(raw.boxItems)
      ? raw.boxItems.map((b) => String(b).replace(/^\s*[ㄱ-ㅎ][.)]\s*/, "")).filter(Boolean)
      : [],
    options,
    answer,
    explanation: String(raw.explanation || ""),
    optionNotes: notes,
    keyConcepts: Array.isArray(raw.keyConcepts) ? raw.keyConcepts.map(String) : [],
    basis: String(raw.basis || ""),
  };
}

/** Gemini 키 관련 오류를 원인별로 풀어서 안내 */
function geminiKeyHelp(e: ProviderError): string | null {
  const r = e.reason;
  const m = e.message;
  const site = `${location.origin}/*`;
  if (r === "ACCESS_TOKEN_TYPE_UNSUPPORTED" || /ACCESS_TOKEN_TYPE_UNSUPPORTED|token type/i.test(m))
    return (
      "Google 이 이 ‘AQ.’ 형식 키를 이 요청에서 받아 주지 않았습니다(앱이 아닌 Google 쪽 응답). 키 자체는 정상일 수 있습니다. " +
      "Google AI Studio(aistudio.google.com/apikey)에서 키를 새로 만들어 다시 연결하거나, 잠시 뒤 다시 시도하세요. 계속되면 다른 AI(Groq·Mistral 등)를 함께 연결해 두세요."
    );
  if (r === "API_KEY_INVALID" || /API key not valid/i.test(m))
    return "Gemini 키가 올바르지 않습니다. 복사할 때 앞뒤가 잘리지 않았는지, 삭제된 키가 아닌지 확인하세요. 방금 만든 키라면 1~2분 뒤 다시 시도해 보세요.";
  if (r === "SERVICE_DISABLED" || /has not been used in project|is disabled/i.test(m))
    return (
      "이 키가 만들어진 Google Cloud 프로젝트에서 Gemini API(Generative Language API)가 꺼져 있습니다. " +
      (e.meta.activationUrl ? `${e.meta.activationUrl} 에서 ‘사용’을 누르고 ` : "Google Cloud 콘솔 › API 및 서비스 › 라이브러리에서 ‘Generative Language API’를 사용 설정한 뒤 ") +
      "몇 분 뒤 다시 시도하세요. 가장 간단한 방법은 Google AI Studio(aistudio.google.com/apikey)에서 키를 만드는 것입니다."
    );
  if (r === "API_KEY_HTTP_REFERRER_BLOCKED" || /referer|referrer/i.test(m))
    return `이 키에 ‘웹사이트 제한’이 걸려 있어 이 사이트에서 쓸 수 없습니다. Google Cloud 콘솔 › API 및 서비스 › 사용자 인증 정보 › 해당 키 › 애플리케이션 제한사항에 ${site} 를 추가하거나 ‘없음’으로 바꾸세요.`;
  if (r === "API_KEY_SERVICE_BLOCKED" || /are blocked/i.test(m))
    return "이 키의 ‘API 제한사항’에서 Gemini API(Generative Language API)가 허용되지 않았습니다. Google Cloud 콘솔 › 사용자 인증 정보 › 해당 키 › API 제한사항에 ‘Generative Language API’를 추가하거나 ‘키 제한 안함’으로 바꾸세요.";
  if (r === "API_KEY_ANDROID_APP_BLOCKED" || r === "API_KEY_IOS_APP_BLOCKED" || r === "API_KEY_IP_ADDRESS_BLOCKED")
    return "이 키에 Android/iOS 앱 또는 IP 주소 제한이 걸려 있어 웹사이트에서 쓸 수 없습니다. 키의 애플리케이션 제한사항을 ‘웹사이트’(이 사이트 주소) 또는 ‘없음’으로 바꾸세요.";
  if (r === "CONSUMER_SUSPENDED" || /leaked|denied access|suspended/i.test(m))
    return "이 키나 프로젝트가 Google 에 의해 차단되었습니다. Google AI Studio(aistudio.google.com/apikey)에서 새 키를 만들어 연결하세요.";
  if (/location is not supported/i.test(m)) return "현재 접속 지역에서는 Gemini API 를 쓸 수 없다는 응답입니다. VPN 을 쓰고 있다면 끄고 다시 시도하세요.";
  if (e.status === 429 && /limit: ?0\b/.test(m))
    return "이 키의 프로젝트에는 선택한 모델의 무료 한도가 없습니다(0). ‘AI 연결’에서 다른 모델(예: Flash 계열)을 고르거나, AI Studio 기본 프로젝트의 키를 쓰세요.";
  if (e.status === 403 || r === "PERMISSION_DENIED")
    return "Gemini 가 요청을 거부했습니다(권한 없음). 키의 제한사항(웹사이트·API 제한)과, 키를 만든 프로젝트에서 Generative Language API 가 켜져 있는지 확인하세요.";
  return null;
}

export function friendlyError(e: unknown): string {
  if (e instanceof ProviderError) {
    const name = PROVIDERS[e.provider].name;
    if (e.reason === "ABORTED") return "중지했습니다.";
    if (e.reason === "TIMEOUT")
      return `${name} 응답이 너무 오래 걸려 중단했습니다(${e.message}). 문항 수를 줄이거나, ‘AI 연결’에서 더 가벼운 모델(Flash-Lite 계열)을 골라 보세요.`;
    const code = e.reason ? ` [${e.reason}]` : "";
    if (e.reason === "NO_RELAY")
      return "이 사이트에는 Cloudflare 중계 서버가 설정되지 않아 Cloudflare Workers AI 를 쓸 수 없습니다. 다른 AI 를 연결해 주세요.";
    if (e.reason === "BAD_ACCOUNT" || e.reason === "BAD_TOKEN") return e.message;
    if (e.provider === "cloudflare" && (e.status === 401 || e.status === 403 || /auth/i.test(e.message)))
      return `Cloudflare 토큰이 올바르지 않거나 권한이 부족합니다. 토큰에 ‘Workers AI’(읽기) 권한이 있는지, 계정 ID가 토큰을 만든 계정과 같은지 확인하세요. (${e.message})`;
    if (e.provider === "cloudflare" && e.daily)
      return `Cloudflare 무료 하루 한도(10,000 뉴런)를 다 썼습니다. 오전 9시(UTC 자정)에 초기화됩니다. (${e.message})`;
    if (e.provider === "gemini") {
      const help = geminiKeyHelp(e);
      if (help) return `${help}${code}`;
    }
    if (e.status === 401 || e.status === 403 || /api key|invalid.*key|unauthori/i.test(e.message))
      return `${name} 키가 올바르지 않거나 만료되었습니다. ‘AI 연결’에서 다시 연결해 주세요. (${e.message})`;
    if (e.status === 429 || /quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(e.message))
      return `${name} 무료 사용량 한도에 도달했습니다. 잠시 후 다시 시도하거나, 문항 수를 줄이거나, ‘AI 연결’에서 다른 모델·제공자를 고르세요.${e.provider === "mistral" ? " Mistral 무료 플랜은 초당 1회만 요청할 수 있습니다." : ""} (${e.message})`;
    if (e.status === 402) return `${name} 크레딧이 부족합니다. 무료 모델([무료] 표시)을 고르거나 크레딧을 충전하세요.`;
    if (e.status === 404 || /not found|does not exist|not supported/i.test(e.message))
      return `${name}에서 선택한 모델을 찾을 수 없습니다. ‘AI 연결’에서 모델을 다시 고르세요. (${e.message})`;
    return `${name} 오류: ${e.message}${code}`;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/Failed to fetch|NetworkError/i.test(msg)) return "네트워크 오류로 AI 제공자에 연결하지 못했습니다. 인터넷 연결을 확인하세요.";
  return msg;
}

function requireModel(kind: "gen" | "review"): { ref: ModelRef; key: string; label: string } {
  const s = getSettings();
  const ref = s[kind];
  const key = ref ? s.keys[ref.provider] : undefined;
  if (!ref || !key) throw new Error("AI가 연결되지 않았습니다. 상단 ‘AI 연결’에서 AI 하나(Gemini·OpenRouter·Groq·Mistral·Cloudflare)를 연결하세요.");
  return { ref, key, label: labelOf(ref) };
}

const labelOf = (r: ModelRef) => `${PROVIDERS[r.provider].name} · ${r.model}`;

/**
 * 한도 초과 시 이어서 시도할 모델 순서:
 * 1) 지정한 모델 → 2) 같은 AI 의 다른 역할 모델(모델별 한도가 따로라서) → 3) 연결된 다른 AI 의 모델
 */
export function fallbackCandidates(kind: "gen" | "review"): { ref: ModelRef; key: string; label: string }[] {
  const s = getSettings();
  const primary = requireModel(kind);
  if (s.autoFallback === false) return [primary];
  const other = kind === "gen" ? s.review : s.gen;
  const refs: ModelRef[] = [primary.ref];
  if (other && other.provider === primary.ref.provider) refs.push(other);
  for (const p of Object.keys(s.keys) as ProviderId[]) {
    if (p === primary.ref.provider || !s.keys[p]) continue;
    if (other && other.provider === p) refs.push(other);
    refs.push({ provider: p, model: kind === "gen" ? PROVIDERS[p].defaultGen : PROVIDERS[p].defaultReview });
  }
  const seen = new Set<string>();
  return refs
    .filter((r) => {
      const k = `${r.provider}|${r.model}`;
      if (seen.has(k) || !s.keys[r.provider]) return false;
      seen.add(k);
      return true;
    })
    .map((ref) => ({ ref, key: s.keys[ref.provider]!, label: labelOf(ref) }));
}

export interface CallHooks {
  /** 화면에 보여 줄 안내(대기·전환) */
  onNotice?: (msg: string) => void;
  signal?: AbortSignal;
}

/** 이 시간 안에 풀리는 한도라면 기다렸다가 다시 시도 */
export const MAX_WAIT_MS = 65_000;
const DEFAULT_WAIT_MS = 20_000;

function sleep(ms: number, signal?: AbortSignal, onTick?: (left: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = Date.now() + ms;
    const tick = () => onTick?.(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const iv = setInterval(tick, 1000);
    const t = setTimeout(done, ms);
    function done() {
      clearInterval(iv);
      clearTimeout(t);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }
    function onAbort() {
      clearInterval(iv);
      clearTimeout(t);
      reject(new ProviderError("gemini", 499, "사용자가 중지했습니다.", "ABORTED"));
    }
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** 한도·크레딧·일시 과부하처럼 ‘다른 모델로 바꾸면 될’ 오류인가 */
function isSwitchable(e: ProviderError): boolean {
  return e.status === 429 || e.status === 402 || e.status === 503 || e.reason === "RESOURCE_EXHAUSTED";
}

/** 출력 상한을 이만큼도 줄 수 없으면 요청이 너무 큰 것으로 본다 */
const MIN_OUT = 700;
const MAX_WAITS = 5;

function tooLargeError(p: ProviderId, need: number, budget: number): ProviderError {
  const e = new ProviderError(p, 413, `요청이 분당 토큰 한도보다 큽니다(필요 약 ${need} / 한도 약 ${budget}).`, "TOO_LARGE");
  e.tooLarge = true;
  return e;
}

/**
 * AI 호출 + 한도 대응
 * (가) 분당 한도(요청 수·토큰 수)면 서버가 알려 준 시간만큼 기다렸다 다시 시도(여러 번)
 * (나) 하루 한도·크레딧 부족·과부하면 다음 모델/AI 로 전환
 * 분당 토큰 제한이 있는 제공자는 ‘입력 + 출력 상한’이 한도를 넘지 않게 출력 상한을 맞추고,
 * 그래도 너무 크면(canSplit) 호출한 쪽이 문항을 나눠 다시 보낸다.
 */
export async function callAI(
  kind: "gen" | "review",
  req: ChatRequest,
  hooks: CallHooks & { canSplit?: boolean } = {},
): Promise<{ res: ChatResult; label: string; switchedFrom?: string }> {
  const cands = fallbackCandidates(kind);
  let lastErr: unknown;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    if (i > 0) hooks.onNotice?.(`${cands[i - 1].label} 한도 초과 → ${c.label}(으)로 전환해 계속합니다.`);
    let waits = 0;
    for (;;) {
      try {
        const budget = tokenBudget(c.ref.provider);
        let maxOutputTokens: number | undefined;
        if (budget < Infinity) {
          const inTok = estimateTokens(req.system + req.user + (req.schema ? JSON.stringify(req.schema) : ""));
          const room = budget - inTok;
          if (room < MIN_OUT) throw tooLargeError(c.ref.provider, inTok + (req.maxOutputTokens ?? MIN_OUT), budget);
          maxOutputTokens = Math.min(req.maxOutputTokens ?? room, room);
        }
        const res = await chat(c.ref, c.key, { ...req, maxOutputTokens, signal: hooks.signal ?? req.signal });
        if (i > 0 || waits > 0) hooks.onNotice?.("");
        return { res, label: c.label, switchedFrom: i > 0 ? cands[0].label : undefined };
      } catch (e) {
        if (!(e instanceof ProviderError) || e.reason === "ABORTED") throw e;
        lastErr = e;
        if (e.tooLarge) {
          if (hooks.canSplit) throw e; // 나눠서 다시
          if (i < cands.length - 1) break; // 한 문항도 안 들어가면 다른 모델로
          throw e;
        }
        const wait = e.retryAfterMs ?? DEFAULT_WAIT_MS;
        if (e.status === 429 && !e.daily && waits < MAX_WAITS && wait <= MAX_WAIT_MS) {
          waits++;
          const what = e.reason === "TPM" || /tokens per minute/i.test(e.message) ? "분당 토큰 한도" : "분당 한도";
          await sleep(wait + 500, hooks.signal, (left) =>
            hooks.onNotice?.(`${c.label} ${what}에 걸렸습니다. ${left}초 후 다시 시도합니다.`),
          );
          continue;
        }
        if (isSwitchable(e) && i < cands.length - 1) break; // 다음 후보로
        throw e;
      }
    }
  }
  throw lastErr;
}

/** 문항 생성 */
export async function generateQuestions(opts: {
  subject: Subject;
  topics: QuestionTopic[];
  count: number;
  difficulty: Difficulty;
  formats: QuestionFormat[];
  avoidStems: string[];
  extraRequest: string;
  onProgress?: (done: number, total: number) => void;
  /** 실시간 진행(생각 중/작성 중, 글자 수) */
  onLive?: (p: StreamProgress) => void;
  onNotice?: (msg: string) => void;
  signal?: AbortSignal;
}): Promise<Question[]> {
  const plan = buildPlan(opts.topics, opts.count, opts.formats);
  if (DEMO_MODE) return demoGenerate(opts.subject, plan, opts.difficulty);

  requireModel("gen");

  const out: Question[] = [];
  const avoid = [...opts.avoidStems];
  const genProvider = getSettings().gen?.provider;
  const tight = !!genProvider && tokenBudget(genProvider) < Infinity;
  const size = batchSize(genProvider);
  const queue: PlanItem[][] = [];
  for (let s = 0; s < plan.length; s += size) queue.push(plan.slice(s, s + size));
  let done = 0;
  const split = (chunk: PlanItem[]) => {
    const h = Math.ceil(chunk.length / 2);
    queue.unshift(chunk.slice(0, h), chunk.slice(h));
    opts.onNotice?.("요청이 커서 문항을 나눠 보냅니다…");
  };
  while (queue.length) {
    const chunk = queue.shift()!;
    opts.onProgress?.(done, plan.length);
    let res: ChatResult;
    let label: string;
    try {
      ({ res, label } = await callAI(
        "gen",
        {
          system: generationSystemPrompt(opts.subject),
          // 토큰이 빡빡하면 중복 회피 목록을 줄인다
          user: generationUserPrompt(chunk, opts.difficulty, avoid.slice(tight ? -8 : -40), opts.extraRequest),
          schema: generationSchema,
          temperature: 0.9,
          purpose: "gen",
          onProgress: opts.onLive,
          maxOutputTokens: wantOut("gen", chunk.length),
        },
        { onNotice: opts.onNotice, signal: opts.signal, canSplit: chunk.length > 1 },
      ));
    } catch (e) {
      if (e instanceof ProviderError && e.tooLarge && chunk.length > 1) {
        split(chunk);
        continue;
      }
      throw e;
    }
    let parsed: { questions: (Partial<QuestionCore> & { index: number })[] };
    try {
      parsed = parseJsonLoose(res.text);
      if (!Array.isArray(parsed.questions)) throw new Error("형식 오류");
    } catch {
      // 출력이 잘렸거나 형식이 틀림: 여러 문항이면 나눠서 다시
      if (chunk.length > 1) {
        split(chunk);
        continue;
      }
      throw new Error("모델 응답 형식이 올바르지 않습니다(답이 중간에 잘렸을 수 있음). 다시 시도하거나 다른 모델을 고르세요.");
    }
    chunk.forEach((p, pos) => {
      const raw = parsed.questions.find((q) => q.index === p.index) ?? parsed.questions[pos];
      const core = normalizeCore(raw);
      if (!core) return;
      out.push({
        ...core,
        id: uid(),
        subjectId: opts.subject.id,
        subjectName: opts.subject.name,
        topic: p.topic,
        difficulty: opts.difficulty,
        format: p.format,
        model: label,
        createdAt: Date.now(),
      });
      avoid.push(core.stem.slice(0, 80));
    });
    done += chunk.length;
  }
  opts.onProgress?.(plan.length, plan.length);
  if (!out.length) throw new Error("문항을 만들지 못했습니다. 다시 시도해 주세요.");
  return out;
}

interface BlindResult {
  index: number;
  answer: number;
  flag: "ok" | "multiple" | "none";
  reason: string;
}
interface ReviewResult {
  index: number;
  status: "pass" | "revise" | "reject";
  checks: Verification["checks"];
  issues: string[];
  revised?: Partial<QuestionCore> | null;
}

/**
 * 검증: (1) 정답을 가린 채 다른 모델이 직접 풀어 보고(블라인드 풀이),
 *       (2) 정답·해설을 보여 주고 5개 항목을 검수한다(필요하면 Google 검색으로 법령 최신성 확인).
 * 두 결과를 합쳐 pass / revise / reject 를 정한다.
 */
export async function verifyQuestions(
  subject: Subject,
  qs: Question[],
  useSearch: boolean,
  onProgress?: (done: number, total: number) => void,
  live?: { onLive?: (p: StreamProgress) => void; onNotice?: (msg: string) => void; signal?: AbortSignal },
): Promise<Question[]> {
  if (DEMO_MODE) return demoVerify(qs);
  const rv = requireModel("review");
  const quick = getSettings().verifyMode === "quick";
  const search = useSearch && PROVIDERS[rv.ref.provider].supportsSearch;
  // 분당 토큰 제한이 빡빡하면 블라인드 풀이와 검수를 동시에 보내지 않고 차례로 보낸다
  const tight = tokenBudget(rv.ref.provider) < Infinity || !!PROVIDERS[rv.ref.provider].sequential;
  const size = batchSize(rv.ref.provider);
  const results = new Map<string, Question>();
  const queue: Question[][] = [];
  for (let s = 0; s < qs.length; s += size) queue.push(qs.slice(s, s + size));
  let done = 0;

  while (queue.length) {
    const chunk = queue.shift()!;
    onProgress?.(done, qs.length);
    try {
      const checked = await verifyChunk(chunk);
      checked.forEach((q) => results.set(q.id, q));
      done += chunk.length;
    } catch (e) {
      if (e instanceof ProviderError && e.tooLarge && chunk.length > 1) {
        const h = Math.ceil(chunk.length / 2);
        queue.unshift(chunk.slice(0, h), chunk.slice(h));
        live?.onNotice?.("요청이 커서 문항을 나눠 검증합니다…");
        continue;
      }
      throw e;
    }
  }
  onProgress?.(qs.length, qs.length);
  return qs.map((q) => results.get(q.id) ?? q);

  async function verifyChunk(chunk: Question[]): Promise<Question[]> {
    const hooks = { onNotice: live?.onNotice, signal: live?.signal, canSplit: chunk.length > 1 };
    const blindText = chunk.map((q, i) => renderQuestion(q, i, false)).join("\n\n");
    const reviewText = chunk.map((q, i) => renderQuestion(q, i, true, q)).join("\n\n");

    const prog = { blind: { phase: "waiting", chars: 0 } as StreamProgress, review: { phase: "waiting", chars: 0 } as StreamProgress };
    const report = () => {
      const phases = [prog.blind.phase, prog.review.phase];
      live?.onLive?.({
        phase: phases.includes("writing") ? "writing" : phases.includes("thinking") ? "thinking" : "waiting",
        chars: prog.blind.chars + prog.review.chars,
      });
    };

    // 검수(정밀: 정답·해설을 보여 주고 검수 / 간단: 먼저 스스로 푼 뒤 검수까지 한 번에)
    const reviewCall = () =>
      callAI(
        "review",
        {
          system: reviewSystemPrompt(subject, search, quick),
          user: quick
            ? `다음 ${chunk.length}개 문항을 검수하라.\n\n[1부 문제]\n\n${blindText}\n\n[2부 출제자 정답·해설]\n\n${reviewText}`
            : `다음 ${chunk.length}개 문항을 검수하라.\n\n${reviewText}`,
          schema: search ? undefined : quick ? quickReviewSchema() : reviewSchema,
          search,
          temperature: 0,
          purpose: "review",
          onProgress: (p) => ((prog.review = p), report()),
          maxOutputTokens: wantOut(quick ? "quick" : "review", chunk.length),
        },
        hooks,
      );
    const blindCall = () =>
      quick
        ? Promise.resolve(null)
        : callAI(
            "review",
            {
              system: blindSystemPrompt(subject.name),
              user: `다음 ${chunk.length}개 문항을 풀어라.\n\n${blindText}`,
              schema: blindSchema,
              temperature: 0,
              purpose: "blind",
              onProgress: (p) => ((prog.blind = p), report()),
              maxOutputTokens: wantOut("blind", chunk.length),
            },
            hooks,
          );

    const settle = <T,>(p: Promise<T>) =>
      p.then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      );
    let blindRes, reviewRes;
    if (tight) {
      blindRes = await settle(blindCall());
      reviewRes = await settle(reviewCall());
    } else {
      [blindRes, reviewRes] = await Promise.all([settle(blindCall()), settle(reviewCall())]);
    }

    for (const r of [blindRes, reviewRes])
      if (r.status === "rejected" && r.reason instanceof ProviderError && (r.reason.reason === "ABORTED" || (r.reason.tooLarge && chunk.length > 1)))
        throw r.reason;

    let blind: BlindResult[] = [];
    if (blindRes.status === "fulfilled" && blindRes.value) {
      try {
        blind = parseJsonLoose<{ results: BlindResult[] }>(blindRes.value.res.text).results;
      } catch {
        /* 블라인드 풀이 실패는 검수 결과만으로 판정 */
      }
    }
    let reviews: (ReviewResult & { blindAnswer?: number; blindFlag?: BlindResult["flag"]; blindReason?: string })[] = [];
    let sources: { title: string; uri: string }[] = [];
    let reviewError = "";
    let label = rv.label;
    if (reviewRes.status === "fulfilled") {
      sources = reviewRes.value.res.sources;
      label = reviewRes.value.label + (quick ? " (간단 검증)" : "");
      try {
        reviews = parseJsonLoose<{ reviews: typeof reviews }>(reviewRes.value.res.text).reviews;
      } catch (e) {
        // 출력이 잘렸을 수 있음: 여러 문항이면 나눠서 다시
        if (chunk.length > 1) {
          const err = new ProviderError(rv.ref.provider, 413, "검수 응답이 잘렸습니다.", "TOO_LARGE");
          err.tooLarge = true;
          throw err;
        }
        reviewError = friendlyError(e);
      }
    } else {
      reviewError = friendlyError(reviewRes.reason);
    }
    if (quick)
      blind = reviews
        .filter((r) => typeof r.blindAnswer === "number")
        .map((r) => ({ index: r.index, answer: r.blindAnswer!, flag: r.blindFlag || "ok", reason: r.blindReason || "" }));

    return chunk.map((q, i) => {
      const r = reviews.find((x) => x.index === i);
      const b = blind.find((x) => x.index === i);
      return { ...q, verification: mergeVerification(q, r, b, sources, reviewError, label) };
    });
  }
}

const RANK = { pass: 0, revise: 1, reject: 2, error: 3 } as const;

export function mergeVerification(
  q: QuestionCore,
  r: ReviewResult | undefined,
  b: BlindResult | undefined,
  sources: { title: string; uri: string }[],
  reviewError: string,
  model: string,
): Verification {
  if (!r) {
    return {
      status: "error",
      checks: { singleAnswer: false, factual: false, explanationConsistent: false, inScope: false, clearWording: false },
      issues: [reviewError || "검수 결과를 받지 못했습니다. 다시 검증해 주세요."],
      sources,
      model,
      checkedAt: Date.now(),
    };
  }
  let status: Verification["status"] = r.status;
  const issues = [...(r.issues || [])];
  const checks = { ...r.checks };
  let blindInfo: Verification["blind"];
  if (b) {
    const matches = b.flag === "ok" && b.answer === q.answer;
    blindInfo = { answer: b.answer || null, flag: b.flag, reason: b.reason, matches };
    if (!matches) {
      const what =
        b.flag === "multiple"
          ? "복수 정답 가능성"
          : b.flag === "none"
            ? "정답 없음 가능성"
            : `검토 모델은 ${CIRCLED[b.answer - 1] ?? "?"}을(를) 정답으로 판단`;
      issues.unshift(`블라인드 풀이 불일치: ${what} — ${b.reason}`);
      if (b.flag !== "ok") checks.singleAnswer = false;
      if (RANK[status] < RANK.revise) status = "revise";
    }
  }
  const revised = normalizeCore(r.revised ?? null) ?? undefined;
  return { status, checks, issues, blind: blindInfo, revised, sources, model, checkedAt: Date.now() };
}
