import { describe, it, expect, vi, beforeEach } from "vitest";

const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v), removeItem: (k: string) => delete store[k] };
(globalThis as any).location = { origin: "https://app.example", pathname: "/" };

vi.mock("./config", async (orig) => ({ ...(await orig<typeof import("./config")>()), CF_RELAY_URL: "https://relay.example/" }));

import { generateQuestions, verifyQuestions, friendlyError } from "./ai";
import { loadSettingsFor, connectProvider, setModel } from "./settings";
import { listModels, pickDefaults, visibleModels } from "./providers";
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

const CF_ACC = "0123456789abcdef0123456789abcdef";
const opts = { subject: subj, topics, count: 2, difficulty: "9급 기본", formats: ["옳은 것"], avoidStems: [] as string[], extraRequest: "" };

describe("Mistral · Cloudflare · Gemini AQ 키", () => {
  beforeEach(() => { calls.length = 0; loadSettingsFor("u-new"); });

  it("Gemini: ‘AQ.’ 키도 앞글자 검사 없이 x-goog-api-key 로 보낸다", async () => {
    mockFetch(() => ({ json: { models: [{ name: "models/gemini-3.8-flash", supportedGenerationMethods: ["generateContent"] }] } }));
    const list = await listModels("gemini", "AQ.Ab8RN6TEST");
    expect(calls[0].headers["x-goog-api-key"]).toBe("AQ.Ab8RN6TEST");
    expect(list[0].id).toBe("gemini-3.8-flash");
  });

  it("Gemini: ACCESS_TOKEN_TYPE_UNSUPPORTED 는 Google 쪽 문제로 안내", async () => {
    connectProvider("gemini", "AQ.TEST");
    mockFetch(() => ({ status: 401, json: { error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "ACCESS_TOKEN_TYPE_UNSUPPORTED" }] } } }));
    await expect(generateQuestions(opts)).rejects.toSatisfy((e: any) => friendlyError(e).includes("Google 쪽 응답"));
  });

  it("Mistral: 엔드포인트·Bearer, 별칭 포함 모델 목록, 추천 기본값", async () => {
    mockFetch(() => ({ json: { data: [{ id: "mistral-small-2603", aliases: ["mistral-small-latest"] }, { id: "mistral-large-2512", aliases: ["mistral-large-latest"] }, { id: "codestral-2508", aliases: [] }] } }));
    const list = await listModels("mistral", "mkey");
    expect(calls[0].url).toBe("https://api.mistral.ai/v1/models");
    expect(calls[0].headers.Authorization).toBe("Bearer mkey");
    expect(pickDefaults("mistral", list)).toEqual({ gen: "mistral-small-latest", review: "mistral-large-latest" });
    // 화면에는 추천 모델만(목록에 없는 ministral 은 숨김)
    expect(visibleModels("mistral", list).map((m) => m.id)).toEqual(["mistral-small-latest", "mistral-large-latest"]);

    calls.length = 0;
    connectProvider("mistral", "mkey");
    setModel("gen", { provider: "mistral", model: "mistral-small-latest" });
    mockFetch(() => ({ json: { choices: [{ message: { content: JSON.stringify(genOut(2)) } }] } }));
    const qs = await generateQuestions(opts);
    expect(qs).toHaveLength(2);
    expect(calls[0].url).toBe("https://api.mistral.ai/v1/chat/completions");
    expect(calls[0].body.response_format).toEqual({ type: "json_object" });
  });

  it("Mistral: 429 를 대기 시간 없이 받아도 짧게 기다렸다 다시 시도", async () => {
    vi.useFakeTimers();
    try {
      connectProvider("mistral", "mkey");
      setModel("gen", { provider: "mistral", model: "mistral-small-latest" });
      let n = 0;
      mockFetch(() => (n++ === 0 ? { status: 429, json: { message: "Requests rate limit exceeded" } } : { json: { choices: [{ message: { content: JSON.stringify(genOut(2)) } }] } }));
      const p = generateQuestions(opts);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await p).toHaveLength(2);
      expect(calls.filter((c) => c.url.includes("mistral"))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Cloudflare: 계정ID:토큰 → 중계 주소, 토큰만 Bearer 로", async () => {
    const key = `${CF_ACC}:cftoken`;
    mockFetch(() => ({ json: { success: true, result: [{ name: "@cf/google/gemma-4-26b-a4b-it" }, { name: "@cf/openai/gpt-oss-120b" }] } }));
    const list = await listModels("cloudflare", key);
    expect(calls[0].url).toBe(`https://relay.example/client/v4/accounts/${CF_ACC}/ai/models/search?task=Text%20Generation&per_page=200`);
    expect(calls[0].headers.Authorization).toBe("Bearer cftoken");
    expect(pickDefaults("cloudflare", list)).toEqual({ gen: "@cf/google/gemma-4-26b-a4b-it", review: "@cf/openai/gpt-oss-120b" });

    calls.length = 0;
    connectProvider("cloudflare", key);
    setModel("gen", { provider: "cloudflare", model: "@cf/google/gemma-4-26b-a4b-it" });
    mockFetch(() => ({ json: { choices: [{ message: { content: JSON.stringify(genOut(2)) } }] } }));
    expect(await generateQuestions(opts)).toHaveLength(2);
    expect(calls[0].url).toBe(`https://relay.example/client/v4/accounts/${CF_ACC}/ai/v1/chat/completions`);
    expect(calls[0].body.model).toBe("@cf/google/gemma-4-26b-a4b-it");
  });

  it("Cloudflare: 계정 ID 형식이 틀리면 요청 전에 안내, 401 은 권한 안내", async () => {
    await expect(listModels("cloudflare", "abc:tok")).rejects.toSatisfy((e: any) => friendlyError(e).includes("32자리"));
    connectProvider("cloudflare", `${CF_ACC}:bad`);
    setModel("gen", { provider: "cloudflare", model: "@cf/openai/gpt-oss-20b" });
    mockFetch(() => ({ status: 401, json: { success: false, errors: [{ code: 10000, message: "Authentication error" }] } }));
    await expect(generateQuestions(opts)).rejects.toSatisfy((e: any) => friendlyError(e).includes("Workers AI"));
  });

  it("Gemini 3: 온도를 보내지 않고 생각 수준 low + 생각 요약을 받으며, 생각 요약은 결과에 섞이지 않는다", async () => {
    connectProvider("gemini", "AQ.TEST");
    setModel("gen", { provider: "gemini", model: "gemini-3.8-flash" });
    mockFetch(() => ({ json: { candidates: [{ content: { parts: [{ text: "문항 구성을 생각 중", thought: true }, { text: JSON.stringify(genOut(2)) }] } }] } }));
    const qs = await generateQuestions(opts);
    expect(qs).toHaveLength(2);
    const cfg = calls[0].body.generationConfig;
    expect(cfg.temperature).toBeUndefined();
    expect(cfg.thinkingConfig).toEqual({ thinkingLevel: "low", includeThoughts: true });
  });

  it("Gemini: 생각 설정을 거부(400)하면 생각 설정 없이 다시 보낸다", async () => {
    connectProvider("gemini", "AQ.TEST");
    setModel("gen", { provider: "gemini", model: "gemini-3.8-flash" });
    mockFetch((url, body) =>
      body.generationConfig.thinkingConfig
        ? { status: 400, json: { error: { code: 400, message: "Thinking level is not supported for this model.", status: "INVALID_ARGUMENT" } } }
        : { json: { candidates: [{ content: { parts: [{ text: JSON.stringify(genOut(2)) }] } }] } },
    );
    expect(await generateQuestions(opts)).toHaveLength(2);
    expect(calls[1].body.generationConfig.temperature).toBe(0.9);
  });
});
