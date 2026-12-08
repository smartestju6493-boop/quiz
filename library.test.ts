import { describe, it, expect, beforeEach, vi } from "vitest";

/* ---- 브라우저 흉내 ---- */
const ls: Record<string, string> = {};
(globalThis as any).localStorage = {
  getItem: (k: string) => ls[k] ?? null,
  setItem: (k: string, v: string) => (ls[k] = String(v)),
  removeItem: (k: string) => delete ls[k],
};
(globalThis as any).sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
(globalThis as any).location = { origin: "https://x.github.io", pathname: "/app/", search: "", hash: "" };
(globalThis as any).history = { replaceState: () => {} };

/* ---- 가짜 Google Drive ---- */
interface F { id: string; name: string; kind?: string; parents?: string[]; content: string; version: number; folder?: boolean }
const files = new Map<string, F>();
let nextId = 1;
let calls: string[] = [];
function json(o: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => o };
}
(globalThis as any).fetch = vi.fn(async (url: string, init: any = {}) => {
  const u = new URL(url);
  calls.push(`${init.method || "GET"} ${u.pathname}`);
  if (!String(init.headers?.Authorization || "").startsWith("Bearer tok")) return json({ error: { message: "unauth" } }, 401);
  const meta = (f: F) => ({ id: f.id, version: String(f.version), modifiedTime: "t" });
  if (u.pathname === "/drive/v3/files" && (init.method || "GET") === "GET") {
    const kind = /value='(\w+)'/.exec(u.searchParams.get("q") || "")?.[1];
    return json({ files: [...files.values()].filter((f) => f.kind === kind).map(meta) });
  }
  if (u.pathname === "/drive/v3/files" && init.method === "POST") {
    const b = JSON.parse(init.body);
    const f: F = { id: `f${nextId++}`, name: b.name, kind: b.appProperties.gq, content: "", version: 1, folder: true };
    files.set(f.id, f);
    return json({ id: f.id });
  }
  if (u.pathname === "/upload/drive/v3/files" && init.method === "POST") {
    const parts = String(init.body).split(/--gq\w+/).filter((p) => p.includes("{"));
    const m = JSON.parse(parts[0].slice(parts[0].indexOf("{")));
    const content = parts[1].slice(parts[1].indexOf("\r\n\r\n") + 4).trim();
    const f: F = { id: `f${nextId++}`, name: m.name, kind: m.appProperties.gq, parents: m.parents, content, version: 1 };
    files.set(f.id, f);
    return json(meta(f));
  }
  const up = /^\/upload\/drive\/v3\/files\/(\w+)$/.exec(u.pathname);
  if (up && init.method === "PATCH") {
    const f = files.get(up[1]);
    if (!f) return json({}, 404);
    f.content = init.body;
    f.version++;
    return json(meta(f));
  }
  const get = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname);
  if (get) {
    const f = files.get(get[1]);
    if (!f) return json({}, 404);
    return u.searchParams.get("alt") === "media" ? json(JSON.parse(f.content)) : json(meta(f));
  }
  throw new Error("unexpected " + url);
});

import { mergeLibraries, type LibraryDoc } from "./library";
import type { Question } from "./types";

const q = (id: string, t: number, stem = id): Question =>
  ({ savedId: id, id, stem, options: ["a", "b", "c", "d"], answer: 1, createdAt: t, updatedAt: t, boxItems: [], explanation: "", optionNotes: ["", "", "", ""], keyConcepts: [], basis: "", subjectId: "s", subjectName: "행정학", topic: { partId: "p", partTitle: "", chapterId: "c", chapterTitle: "", topic: "" }, difficulty: "9급 기본", format: "옳은 것", model: "m" }) as Question;
const docOf = (qs: Question[], deleted: Record<string, number> = {}): LibraryDoc => ({ app: "gq", version: 1, questions: qs, deleted });

describe("mergeLibraries", () => {
  const now = 1_000_000;
  it("양쪽 문항을 합치고 더 최근 수정본을 고른다", () => {
    const m = mergeLibraries(docOf([q("a", 10, "old"), q("b", 20)]), docOf([q("a", 30, "new"), q("c", 5)]), now);
    expect(m.questions.map((x) => x.savedId).sort()).toEqual(["a", "b", "c"]);
    expect(m.questions.find((x) => x.savedId === "a")!.stem).toBe("new");
  });
  it("삭제 기록이 더 최근이면 지운다, 삭제 후 다시 고친 문항은 살린다", () => {
    const m = mergeLibraries(docOf([q("a", 10), q("b", 50)]), docOf([], { a: 20, b: 40 }), now);
    expect(m.questions.map((x) => x.savedId)).toEqual(["b"]);
    expect(m.deleted).toEqual({ a: 20, b: 40 });
  });
  it("오래된 삭제 기록은 정리한다", () => {
    const m = mergeLibraries(docOf([], { a: 1 }), docOf([]), 1 + 200 * 86400_000);
    expect(m.deleted).toEqual({});
  });
});

describe("Drive 동기화 (두 기기)", () => {
  beforeEach(() => {
    files.clear();
    calls = [];
    for (const k of Object.keys(ls)) delete ls[k];
    vi.resetModules();
  });

  async function device(name: string) {
    // 기기마다 모듈 상태를 새로 만들고, 같은 Drive·같은 계정을 쓴다(브라우저 저장소는 기기별로 분리)
    vi.resetModules();
    for (const k of Object.keys(ls)) delete ls[k];
    Object.assign(ls, deviceStore[name] || {});
    ls.gq_profile = JSON.stringify({ uid: "u1", displayName: "U", email: "u@x" });
    ls.gq_token = JSON.stringify({ v: "tok", exp: Date.now() + 3600_000, scope: "openid https://www.googleapis.com/auth/drive.file" });
    const google = await import("./google");
    await google.initAuth(false);
    const lib = await import("./library");
    const settings = await import("./settings");
    settings.loadSettingsFor("u1");
    await lib.loadLibrary("u1");
    await lib.syncNow();
    return {
      lib,
      settings,
      save: () => (deviceStore[name] = { ...ls }),
    };
  }
  const deviceStore: Record<string, Record<string, string>> = {};

  it("A에서 저장 → Drive 생성, B에서 받아오고, B 삭제가 A에 반영된다. 설정(키)도 따라간다", async () => {
    // IndexedDB 가 없으므로 localStorage 대체 경로를 쓴다
    const A = await device("A");
    A.settings.connectProvider("gemini", "AIzaKEY");
    await A.lib.saveQuestions([q("x", Date.now()), q("y", Date.now())].map((x) => ({ ...x, savedId: undefined })));
    await A.lib.syncNow();
    expect([...files.values()].map((f) => f.name).sort()).toEqual(["questions.json", "settings.json", "공무원 시험 문제 생성기"]);
    const libFile = [...files.values()].find((f) => f.name === "questions.json")!;
    expect(JSON.parse(libFile.content).questions).toHaveLength(2);
    A.save();

    const B = await device("B");
    const bState = B.lib.useLibrary ? (await import("./library")) : null;
    expect(bState).toBeTruthy();
    const bQs = JSON.parse(ls["idb_library_u1"]).questions as Question[];
    expect(bQs).toHaveLength(2);
    expect(B.settings.getSettings().keys.gemini).toBe("AIzaKEY"); // 키가 다른 기기로 따라옴
    await B.lib.deleteQuestions([bQs[0].savedId!]);
    await B.lib.syncNow();
    B.save();

    const A2 = await device("A");
    const aQs = JSON.parse(ls["idb_library_u1"]).questions as Question[];
    expect(aQs.map((x) => x.savedId)).toEqual([bQs[1].savedId]);
    expect(A2).toBeTruthy();
  });

  it("키 동기화를 끄면 Drive 에 키가 올라가지 않는다", async () => {
    const A = await device("C");
    A.settings.setSyncKeys(false);
    A.settings.connectProvider("groq", "gsk_SECRET");
    await A.lib.syncNow();
    const sf = [...files.values()].find((f) => f.name === "settings.json")!;
    expect(sf.content).not.toContain("gsk_SECRET");
  });

  it("토큰 만료(401)면 다시 연결 필요로 표시하고 로컬에는 남는다", async () => {
    const A = await device("D");
    ls.gq_token = JSON.stringify({ v: "expired", exp: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/drive.file" });
    await A.lib.saveQuestions([{ ...q("z", Date.now()), savedId: undefined }]);
    await A.lib.syncNow();
    const google = await import("./google");
    expect(google.getAuth().driveReady).toBe(false);
    expect(JSON.parse(ls["idb_library_u1"]).questions).toHaveLength(1);
  });
});
