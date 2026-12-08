import type { Subject } from "../subjects";
import { DEMO_MODE } from "./config";
import { chat, PROVIDERS, ProviderError, type ModelRef } from "./providers";
import { getSettings } from "./settings";
import {
  blindSchema,
  blindSystemPrompt,
  CIRCLED,
  generationSchema,
  generationSystemPrompt,
  generationUserPrompt,
  renderQuestion,
  reviewSchema,
  reviewSystemPrompt,
  type PlanItem,
} from "./prompts";
import type { Difficulty, Question, QuestionCore, QuestionFormat, QuestionTopic, Verification } from "./types";
import { demoGenerate, demoVerify } from "./demo";

export const BATCH = 8;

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

export function friendlyError(e: unknown): string {
  if (e instanceof ProviderError) {
    const name = PROVIDERS[e.provider].name;
    if (e.status === 401 || e.status === 403 || /api key|invalid.*key|unauthori/i.test(e.message))
      return `${name} 키가 올바르지 않거나 만료되었습니다. ‘AI 연결’에서 다시 연결해 주세요. (${e.message})`;
    if (e.status === 429 || /quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(e.message))
      return `${name} 무료 사용량 한도에 도달했습니다. 잠시 후 다시 시도하거나, 문항 수를 줄이거나, ‘AI 연결’에서 다른 모델·제공자를 고르세요. (${e.message})`;
    if (e.status === 402) return `${name} 크레딧이 부족합니다. 무료 모델([무료] 표시)을 고르거나 크레딧을 충전하세요.`;
    if (e.status === 404 || /not found|does not exist|not supported/i.test(e.message))
      return `${name}에서 선택한 모델을 찾을 수 없습니다. ‘AI 연결’에서 모델을 다시 고르세요. (${e.message})`;
    return `${name} 오류: ${e.message}`;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/Failed to fetch|NetworkError/i.test(msg)) return "네트워크 오류로 AI 제공자에 연결하지 못했습니다. 인터넷 연결을 확인하세요.";
  return msg;
}

function requireModel(kind: "gen" | "review"): { ref: ModelRef; key: string; label: string } {
  const s = getSettings();
  const ref = s[kind];
  const key = ref ? s.keys[ref.provider] : undefined;
  if (!ref || !key) throw new Error("AI가 연결되지 않았습니다. 상단 ‘AI 연결’에서 Gemini·OpenRouter·Groq 중 하나를 연결하세요.");
  return { ref, key, label: `${PROVIDERS[ref.provider].name} · ${ref.model}` };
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
}): Promise<Question[]> {
  const plan = buildPlan(opts.topics, opts.count, opts.formats);
  if (DEMO_MODE) return demoGenerate(opts.subject, plan, opts.difficulty);

  const gen = requireModel("gen");

  const out: Question[] = [];
  const avoid = [...opts.avoidStems];
  for (let s = 0; s < plan.length; s += BATCH) {
    const chunk = plan.slice(s, s + BATCH);
    opts.onProgress?.(s, plan.length);
    const res = await chat(gen.ref, gen.key, {
      system: generationSystemPrompt(opts.subject),
      user: generationUserPrompt(chunk, opts.difficulty, avoid, opts.extraRequest),
      schema: generationSchema,
      temperature: 0.9,
      purpose: "gen",
    });
    const parsed = parseJsonLoose<{ questions: (Partial<QuestionCore> & { index: number })[] }>(res.text);
    if (!Array.isArray(parsed.questions)) throw new Error("모델 응답 형식이 올바르지 않습니다. 다시 시도하거나 다른 모델을 고르세요.");
    for (const p of chunk) {
      const raw = parsed.questions.find((q) => q.index === p.index) ?? parsed.questions[p.index - s];
      const core = normalizeCore(raw);
      if (!core) continue;
      out.push({
        ...core,
        id: uid(),
        subjectId: opts.subject.id,
        subjectName: opts.subject.name,
        topic: p.topic,
        difficulty: opts.difficulty,
        format: p.format,
        model: gen.label,
        createdAt: Date.now(),
      });
      avoid.push(core.stem.slice(0, 80));
    }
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
): Promise<Question[]> {
  if (DEMO_MODE) return demoVerify(qs);
  const rv = requireModel("review");
  const search = useSearch && PROVIDERS[rv.ref.provider].supportsSearch;
  const result: Question[] = [];
  for (let s = 0; s < qs.length; s += BATCH) {
    onProgress?.(s, qs.length);
    const chunk = qs.slice(s, s + BATCH);
    const blindText = chunk.map((q, i) => renderQuestion(q, i, false)).join("\n\n");
    const reviewText = chunk.map((q, i) => renderQuestion(q, i, true, q)).join("\n\n");

    const [blindRes, reviewRes] = await Promise.allSettled([
      chat(rv.ref, rv.key, {
        system: blindSystemPrompt(subject.name),
        user: `다음 ${chunk.length}개 문항을 풀어라.\n\n${blindText}`,
        schema: blindSchema,
        temperature: 0,
        purpose: "blind",
      }),
      chat(rv.ref, rv.key, {
        system: reviewSystemPrompt(subject, search),
        user: `다음 ${chunk.length}개 문항을 검수하라.\n\n${reviewText}`,
        schema: search ? undefined : reviewSchema,
        search,
        temperature: 0,
        purpose: "review",
      }),
    ]);

    let blind: BlindResult[] = [];
    if (blindRes.status === "fulfilled") {
      try {
        blind = parseJsonLoose<{ results: BlindResult[] }>(blindRes.value.text).results;
      } catch {
        /* 블라인드 풀이 실패는 검수 결과만으로 판정 */
      }
    }
    let reviews: ReviewResult[] = [];
    let sources: { title: string; uri: string }[] = [];
    let reviewError = "";
    if (reviewRes.status === "fulfilled") {
      sources = reviewRes.value.sources;
      try {
        reviews = parseJsonLoose<{ reviews: ReviewResult[] }>(reviewRes.value.text).reviews;
      } catch (e) {
        reviewError = friendlyError(e);
      }
    } else {
      reviewError = friendlyError(reviewRes.reason);
    }

    chunk.forEach((q, i) => {
      const r = reviews.find((x) => x.index === i);
      const b = blind.find((x) => x.index === i);
      result.push({ ...q, verification: mergeVerification(q, r, b, sources, reviewError, rv.label) });
    });
  }
  onProgress?.(qs.length, qs.length);
  return result;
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
