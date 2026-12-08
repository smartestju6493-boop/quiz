import { describe, it, expect, vi, beforeEach } from "vitest";

const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v), removeItem: (k: string) => delete store[k] };
(globalThis as any).location = { origin: "https://app.example", pathname: "/" };

import { generateQuestions, verifyQuestions, friendlyError } from "./ai";
import { loadSettingsFor, connectProvider, setModel, setAutoFallback, setVerifyMode } from "./settings";
import { publicAdministration as subj } from "../subjects/public-administration";

const topics = subj.parts[1].chapters[4].topics.map((t) => ({ partId: "p2", partTitle: "정책론", chapterId: "p2c5", chapterTitle: "정책결정모형", topic: t }));
const genOut = (n: number) => ({ questions: Array.from({ length: n }, (_, i) => ({ index: i, stem: `발문${i}`, boxItems: [], options: ["① 가", "나", "다", "라"], answer: 2, explanation: "e", optionNotes: ["a", "b", "c", "d"], keyConcepts: ["k"], basis: "b" })) });
const calls: any[] = [];

function mockFetch(handler: (url: string, body: any, headers: any) => any) {
  (globalThis as any).fetch = vi.fn(async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    for (const v of Object.values(init.headers || {})) if (/[^\x00-\xff]/.test(String(v))) throw new TypeError("non ISO-8859-1 header");
    calls.push({ url, body, headers: init.headers });
    const out = handler(url, body, init.headers);
    const ok = out.status ? out.status < 400 : true;
    // 성공 응답은 실제 API 처럼 SSE 스트림으로 보낸다(나눠서 보내 조각 처리도 확인)
    let sse = "";
    if (ok && out.json) {
      const j = out.json;
      if (j.choices?.[0]?.message) {
        const content: string = j.choices[0].message.content;
        const half = Math.floor(content.length / 2);
        sse =
          `data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(0, half) } }] })}\n\n` +
          `: keep-alive\n\n` +
          `data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(half) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20 } })}\n\n` +
          `data: [DONE]\n\n`;
      } else sse = `data: ${JSON.stringify(j)}\r\n\r\n`;
    }
    const bytes = new TextEncoder().encode(sse);
    const body2 = new ReadableStream({
      start(c) {
        c.enqueue(bytes.slice(0, 7));
        c.enqueue(bytes.slice(7));
        c.close();
      },
    });
    return { ok, status: out.status ?? 200, json: async () => out.json, body: body2, headers: new Headers() };
  });
}

describe("providers", () => {
  beforeEach(() => { calls.length = 0; loadSettingsFor("u1"); });

  it("Gemini: 생성 + 검증(검색 포함)", async () => {
    connectProvider("gemini", "AIzaTEST");
    mockFetch((url, body) => {
      const sys = body.systemInstruction.parts[0].text;
      if (sys.includes("출제위원입니다")) return { json: { candidates: [{ content: { parts: [{ text: JSON.stringify(genOut(3)) }] } }] } };
      if (sys.includes("직접 풀어")) return { json: { candidates: [{ content: { parts: [{ text: JSON.stringify({ results: [0,1,2].map(i=>({index:i,answer:i===1?3:2,flag:"ok",reason:"r"})) }) }] } }] } };
      return { json: { candidates: [{ content: { parts: [{ text: "```json\n" + JSON.stringify({ reviews: [0,1,2].map(i=>({index:i,status:"pass",checks:{singleAnswer:true,factual:true,explanationConsistent:true,inScope:true,clearWording:true},issues:[],revised:null})) }) + "\n```" }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://law.go.kr", title: "법령" } }] } }] } };
    });
    const qs = await generateQuestions({ subject: subj, topics, count: 3, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [], extraRequest: "" });
    expect(qs).toHaveLength(3);
    expect(qs[0].options[0]).toBe("가");
    expect(calls[0].url).toContain("gemini-3.8-flash:streamGenerateContent?alt=sse");
    expect(calls[0].body.generationConfig.responseJsonSchema).toBeTruthy();
    const v = await verifyQuestions(subj, qs, true);
    const review = calls.find((c) => c.body.tools);
    expect(review.body.tools[0]).toHaveProperty("google_search");
    expect(review.body.generationConfig.responseJsonSchema).toBeUndefined();
    expect(v[0].verification!.status).toBe("pass");
    expect(v[1].verification!.status).toBe("revise"); // 블라인드 불일치
    expect(v[0].verification!.sources[0].uri).toBe("https://law.go.kr");
  });

  it("OpenRouter: json_object, 헤더, think 제거, 400 시 재시도", async () => {
    connectProvider("openrouter", "sk-or-TEST");
    setModel("gen", { provider: "openrouter", model: "google/gemma-4-31b-it:free" });
    let first = true;
    mockFetch((url, body) => {
      if (body.response_format && first) { first = false; return { status: 400, json: { error: { message: "response_format not supported" } } }; }
      return { json: { choices: [{ message: { content: "<think>{생각}</think>" + JSON.stringify(genOut(2)) } }] } };
    });
    const qs = await generateQuestions({ subject: subj, topics, count: 2, difficulty: "7급", formats: ["보기 조합형"], avoidStems: [], extraRequest: "" });
    expect(qs).toHaveLength(2);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0].headers["HTTP-Referer"]).toBe("https://app.example");
    expect(calls[1].body.response_format).toBeUndefined();
  });

  it("Groq: 401 → 한국어 오류", async () => {
    connectProvider("groq", "gsk_TEST");
    setModel("gen", { provider: "groq", model: "openai/gpt-oss-120b" });
    mockFetch(() => ({ status: 401, json: { error: { message: "Invalid API Key" } } }));
    await expect(generateQuestions({ subject: subj, topics, count: 1, difficulty: "7급", formats: ["옳은 것"], avoidStems: [], extraRequest: "" })).rejects.toSatisfy((e: any) => friendlyError(e).includes("Groq 키가 올바르지"));
  });
});

describe("Gemini 키 오류 안내", () => {
  const err = (status: number, reason: string, message: string, metadata: Record<string, string> = {}) => ({
    status,
    json: { error: { code: status, message, status: "X", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, metadata }] } },
  });
  const cases: [ReturnType<typeof err>, string][] = [
    [err(400, "API_KEY_INVALID", "API key not valid. Please pass a valid API key."), "키가 올바르지 않습니다"],
    [err(403, "SERVICE_DISABLED", "Generative Language API has not been used in project 123", { activationUrl: "https://console.developers.google.com/apis/api/generativelanguage.googleapis.com/overview?project=123" }), "activationUrl".length ? "overview?project=123" : ""],
    [err(403, "API_KEY_HTTP_REFERRER_BLOCKED", "Requests from referer https://app.example/ are blocked."), "https://app.example/*"],
    [err(403, "API_KEY_SERVICE_BLOCKED", "Requests to this API generativelanguage.googleapis.com method ... are blocked."), "API 제한사항"],
  ];
  for (const [res, expectText] of cases) {
    it(res.json.error.details[0].reason, async () => {
      loadSettingsFor("u-err");
      connectProvider("gemini", "AIzaTEST");
      mockFetch(() => res);
      await expect(
        generateQuestions({ subject: subj, topics, count: 1, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [], extraRequest: "" }),
      ).rejects.toSatisfy((e: any) => friendlyError(e).includes(expectText));
    });
  }
});

describe("스트리밍·중지", () => {
  it("진행 상황을 알리고, 중지하면 ABORTED 로 끝난다", async () => {
    loadSettingsFor("u-stream");
    connectProvider("gemini", "AIzaTEST");
    // 응답이 끝나지 않는 스트림
    (globalThis as any).fetch = vi.fn(async (_u: string, init: any) => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "{ questions:" }] } }] })}\n\n`));
          init.signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      }),
    }));
    const ctrl = new AbortController();
    const seen: string[] = [];
    const p = generateQuestions({
      subject: subj, topics, count: 1, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [], extraRequest: "",
      onLive: (x) => seen.push(`${x.phase}:${x.chars}`),
      signal: ctrl.signal,
    });
    await new Promise((r) => setTimeout(r, 20));
    ctrl.abort();
    await expect(p).rejects.toSatisfy((e: any) => friendlyError(e) === "중지했습니다.");
    expect(seen).toContain("waiting:0");
    expect(seen.some((x) => x.startsWith("writing:"))).toBe(true);
  });
});

describe("한도 초과 대응", () => {
  beforeEach(() => {
    calls.length = 0;
  });
  const quota = (retryDelay: string | null, daily: boolean) => ({
    status: 429,
    json: {
      error: {
        code: 429,
        message: "You exceeded your current quota",
        status: "RESOURCE_EXHAUSTED",
        details: [
          { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: daily ? "GenerateRequestsPerDayPerProjectPerModel-FreeTier" : "GenerateRequestsPerMinutePerProjectPerModel-FreeTier" }] },
          ...(retryDelay ? [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }] : []),
        ],
      },
    },
  });
  const run = (onNotice?: (m: string) => void) =>
    generateQuestions({ subject: subj, topics, count: 1, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [], extraRequest: "", onNotice });

  it("(가) 분당 한도면 retryDelay 만큼 기다렸다가 같은 모델로 다시 시도", async () => {
    loadSettingsFor("u-q1");
    connectProvider("gemini", "AIzaTEST");
    let n = 0;
    mockFetch(() => (n++ === 0 ? quota("0.05s", false) : { json: { candidates: [{ content: { parts: [{ text: JSON.stringify(genOut(1)) }] } }] } }));
    const notes: string[] = [];
    const qs = await run((m) => notes.push(m));
    expect(qs).toHaveLength(1);
    expect(calls.filter((c) => c.url.includes("gemini-3.8-flash"))).toHaveLength(2);
    expect(notes.some((m) => m.includes("분당 한도"))).toBe(true);
  });

  it("(나) 하루 한도면 기다리지 않고 같은 AI 의 다른 모델 → 다른 AI 로 전환", async () => {
    loadSettingsFor("u-q2");
    connectProvider("gemini", "AIzaTEST");
    connectProvider("groq", "gsk_TEST");
    mockFetch((url) =>
      url.includes("generativelanguage") ? quota(null, true) : { json: { choices: [{ message: { content: JSON.stringify(genOut(1)) } }] } },
    );
    const notes: string[] = [];
    const qs = await run((m) => notes.push(m));
    expect(qs[0].model).toContain("Groq");
    const order = calls.map((c) => (c.url.includes("generativelanguage") ? c.url.split("/models/")[1].split(":")[0] : "groq"));
    expect(order).toEqual(["gemini-3.8-flash", "gemini-3.6-flash", "groq"]);
    expect(notes.some((m) => m.includes("전환"))).toBe(true);
  });

  it("(나) 자동 전환을 끄면 바로 오류", async () => {
    loadSettingsFor("u-q3");
    connectProvider("gemini", "AIzaTEST");
    connectProvider("groq", "gsk_TEST");
    setAutoFallback(false);
    mockFetch((url) => (url.includes("generativelanguage") ? quota(null, true) : { json: {} }));
    await expect(run()).rejects.toSatisfy((e: any) => friendlyError(e).includes("한도"));
    expect(calls.every((c) => c.url.includes("generativelanguage"))).toBe(true);
  });

  it("(다) 간단 검증은 요청 1회로 블라인드 답까지 받는다", async () => {
    loadSettingsFor("u-q4");
    connectProvider("gemini", "AIzaTEST");
    setVerifyMode("quick");
    mockFetch(() => ({ json: { candidates: [{ content: { parts: [{ text: JSON.stringify({ reviews: [{ index: 0, blindAnswer: 3, blindFlag: "ok", blindReason: "r", status: "pass", checks: { singleAnswer: true, factual: true, explanationConsistent: true, inScope: true, clearWording: true }, issues: [] }] }) }] } }] } }));
    const q = { ...(genOut(1).questions[0] as any), id: "x", answer: 2, subjectId: "s", subjectName: "행정학", topic: topics[0], difficulty: "9급 기본", format: "옳은 것", model: "m", createdAt: 1 };
    const [v] = await verifyQuestions(subj, [q], false);
    expect(calls).toHaveLength(1);
    expect(calls[0].body.systemInstruction.parts[0].text).toContain("간단 검증 절차");
    expect(v.verification!.blind!.answer).toBe(3);
    expect(v.verification!.status).toBe("revise"); // 스스로 푼 답(3)이 출제자 정답(2)과 달라서
  });
});

describe("Groq 분당 토큰(TPM) 대응", () => {
  beforeEach(() => {
    calls.length = 0;
  });
  const genFor = (body: any) => {
    // 요청에 들어 있는 문항 index 들만큼 응답
    const ids = [...String(body.messages[1].content).matchAll(/문항 index (\d+)/g)].map((m) => +m[1]);
    return { json: { choices: [{ message: { content: JSON.stringify({ questions: ids.map((i) => ({ ...genOut(1).questions[0], index: i })) }) } }] } };
  };
  const run = (count: number, onNotice?: (m: string) => void) =>
    generateQuestions({ subject: subj, topics, count, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [], extraRequest: "", onNotice });

  it("3문항씩 나눠 보내고, 입력+출력 상한이 한도 안에 들어가며, gpt-oss 는 추론을 짧게", async () => {
    loadSettingsFor("u-t1");
    connectProvider("groq", "gsk_TEST");
    setModel("gen", { provider: "groq", model: "openai/gpt-oss-120b" });
    mockFetch((_u, body) => genFor(body));
    const qs = await run(7);
    expect(qs).toHaveLength(7);
    expect(calls).toHaveLength(3); // 3 + 3 + 1
    for (const c of calls) {
      expect(c.body.max_completion_tokens).toBeGreaterThan(600);
      expect(c.body.max_completion_tokens).toBeLessThanOrEqual(6800);
      expect(c.body.reasoning_effort).toBe("low");
    }
  });

  it("서버가 413(요청이 너무 큼)이면 문항을 반으로 나눠 다시 보낸다", async () => {
    loadSettingsFor("u-t2");
    connectProvider("groq", "gsk_TEST");
    setModel("gen", { provider: "groq", model: "openai/gpt-oss-120b" });
    mockFetch((_u, body) => {
      const n = [...String(body.messages[1].content).matchAll(/문항 index (\d+)/g)].length;
      return n > 1
        ? { status: 413, json: { error: { message: "Request too large for model openai/gpt-oss-120b on tokens per minute (TPM): Limit 8000, Requested 9100, please reduce your message size and try again." } } }
        : genFor(body);
    });
    const notes: string[] = [];
    const qs = await run(3, (m) => notes.push(m));
    expect(qs).toHaveLength(3);
    expect(notes.some((m) => m.includes("나눠"))).toBe(true);
  });

  it("분당 토큰 한도(429, try again in)면 알려 준 시간만큼 기다렸다 여러 번 다시 시도", async () => {
    loadSettingsFor("u-t3");
    connectProvider("groq", "gsk_TEST");
    setModel("gen", { provider: "groq", model: "openai/gpt-oss-120b" });
    let n = 0;
    mockFetch((_u, body) =>
      n++ < 2
        ? { status: 429, json: { error: { message: "Rate limit reached for model openai/gpt-oss-120b on tokens per minute (TPM): Limit 8000, Used 7000, Requested 3000. Please try again in 0.05s." } } }
        : genFor(body),
    );
    const notes: string[] = [];
    const qs = await run(1, (m) => notes.push(m));
    expect(qs).toHaveLength(1);
    expect(calls).toHaveLength(3);
    expect(notes.some((m) => m.includes("분당 토큰 한도"))).toBe(true);
  });
});
