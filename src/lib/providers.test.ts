import { describe, it, expect, vi, beforeEach } from "vitest";

const store: Record<string, string> = {};
(globalThis as any).localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => (store[k] = v), removeItem: (k: string) => delete store[k] };
(globalThis as any).location = { origin: "https://app.example", pathname: "/" };

import { generateQuestions, verifyQuestions, friendlyError } from "./ai";
import { loadSettingsFor, connectProvider, setModel } from "./settings";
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
    return { ok: out.status ? out.status < 400 : true, status: out.status ?? 200, json: async () => out.json };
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
    expect(calls[0].url).toContain("gemini-3.8-flash:generateContent");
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
