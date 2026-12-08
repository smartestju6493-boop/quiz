/**
 * 내 문제함 + 설정 동기화.
 * - 이 브라우저(IndexedDB)에 먼저 저장하고, Google Drive 의 ‘공무원 시험 문제 생성기’ 폴더에 동기화한다.
 *   · questions.json : 저장한 문제(삭제 기록 포함)
 *   · settings.json  : AI 연결 키·모델 선택(키 동기화를 켠 경우)
 * - 여러 기기에서 쓰면 문항별로 더 최근에 바뀐 쪽이 이긴다.
 */
import { useSyncExternalStore } from "react";
import { DEMO_MODE } from "./config";
import * as drive from "./drive";
import { getAuth } from "./google";
import { idbGet, idbSet } from "./idb";
import { applyRemoteSettings, onSettingsChanged, syncableSettings, type AISettings } from "./settings";
import type { Question } from "./types";

export interface LibraryDoc {
  app: "gq";
  version: 1;
  questions: Question[];
  /** savedId → 삭제 시각 */
  deleted: Record<string, number>;
}

export type SyncStatus =
  | { kind: "local"; note: string }
  | { kind: "needs-auth"; note: string }
  | { kind: "syncing" }
  | { kind: "synced"; at: number }
  | { kind: "error"; note: string };

interface LibState {
  loaded: boolean;
  questions: Question[];
  status: SyncStatus;
}

const TOMBSTONE_TTL = 120 * 86400_000;

let uid = "";
let doc: LibraryDoc = emptyDoc();
let state: LibState = { loaded: false, questions: [], status: { kind: "local", note: "" } };
const listeners = new Set<() => void>();

function emptyDoc(): LibraryDoc {
  return { app: "gq", version: 1, questions: [], deleted: {} };
}
function emit() {
  listeners.forEach((l) => l());
}
function setState(p: Partial<LibState>) {
  state = { ...state, ...p };
  emit();
}

export function useLibrary(): LibState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

/* ---------- 병합(순수 함수, 테스트 대상) ---------- */

export function mergeLibraries(a: LibraryDoc, b: LibraryDoc, now = Date.now()): LibraryDoc {
  const deleted: Record<string, number> = {};
  for (const src of [a.deleted, b.deleted])
    for (const [id, t] of Object.entries(src || {})) if (now - t < TOMBSTONE_TTL) deleted[id] = Math.max(deleted[id] || 0, t);
  const byId = new Map<string, Question>();
  for (const q of [...(a.questions || []), ...(b.questions || [])]) {
    if (!q.savedId) continue;
    const prev = byId.get(q.savedId);
    if (!prev || (q.updatedAt || q.createdAt) > (prev.updatedAt || prev.createdAt)) byId.set(q.savedId, q);
  }
  const questions = [...byId.values()]
    .filter((q) => !(deleted[q.savedId!] && deleted[q.savedId!] >= (q.updatedAt || q.createdAt)))
    .sort((x, y) => (y.updatedAt || y.createdAt) - (x.updatedAt || x.createdAt));
  return { app: "gq", version: 1, questions, deleted };
}

function sameDoc(x: LibraryDoc, y: LibraryDoc): boolean {
  return JSON.stringify(x) === JSON.stringify(y);
}

/* ---------- 로컬 ---------- */

const localKey = () => `library_${uid}`;
const metaKey = () => `gq_sync_${uid}`;

interface SyncMeta {
  folderId?: string;
  lib?: { id: string; version: string };
  set?: { id: string; version: string };
  /** 아직 Drive 에 올리지 못한 변경이 있음 */
  libDirty?: boolean;
  setDirty?: boolean;
}
function readMeta(): SyncMeta {
  try {
    return JSON.parse(localStorage.getItem(metaKey()) || "{}");
  } catch {
    return {};
  }
}
function writeMeta(m: SyncMeta) {
  localStorage.setItem(metaKey(), JSON.stringify(m));
}

/** 동기화 도중 생긴 변경을 놓치지 않기 위한 변경 카운터 */
const seq = { library: 0, settings: 0 };

async function commitLocal(next: LibraryDoc, markDirty: boolean) {
  doc = next;
  setState({ questions: doc.questions });
  await idbSet(localKey(), doc);
  if (markDirty) {
    seq.library++;
    writeMeta({ ...readMeta(), libDirty: true });
    scheduleSync();
  }
}

export async function loadLibrary(userId: string): Promise<void> {
  uid = userId;
  doc = (await idbGet<LibraryDoc>(localKey())) || emptyDoc();
  setState({ loaded: true, questions: doc.questions });
  onSettingsChanged(() => {
    seq.settings++;
    writeMeta({ ...readMeta(), setDirty: true });
    scheduleSync();
  });
  void syncNow();
}

export function resetLibrary() {
  uid = "";
  doc = emptyDoc();
  setState({ loaded: false, questions: [], status: { kind: "local", note: "" } });
}

/* ---------- 변경 API ---------- */

function newId(): string {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function saveQuestions(qs: Question[]): Promise<Question[]> {
  const now = Date.now();
  const saved = qs.map((q, i) => ({ ...q, savedId: q.savedId || newId(), updatedAt: now + i }));
  const ids = new Set(saved.map((q) => q.savedId));
  await commitLocal({ ...doc, questions: [...saved, ...doc.questions.filter((q) => !ids.has(q.savedId ?? ""))] }, true);
  return saved;
}

export async function updateQuestion(savedId: string, patch: Partial<Question>): Promise<void> {
  await commitLocal(
    {
      ...doc,
      questions: doc.questions.map((q) => (q.savedId === savedId ? { ...q, ...patch, updatedAt: Date.now() } : q)),
    },
    true,
  );
}

export async function deleteQuestions(savedIds: string[]): Promise<void> {
  const now = Date.now();
  const ids = new Set(savedIds);
  const deleted = { ...doc.deleted };
  savedIds.forEach((id) => (deleted[id] = now));
  await commitLocal({ ...doc, questions: doc.questions.filter((q) => !ids.has(q.savedId ?? "")), deleted }, true);
}

/** 파일에서 불러오기(내보낸 JSON 백업 복원) */
export async function importLibrary(json: string): Promise<number> {
  const data = JSON.parse(json) as Partial<LibraryDoc> | Question[];
  const incoming: LibraryDoc = Array.isArray(data)
    ? { ...emptyDoc(), questions: data }
    : { ...emptyDoc(), questions: data.questions || [], deleted: {} };
  incoming.questions = incoming.questions.filter((q) => q && q.stem && Array.isArray(q.options)).map((q) => ({ ...q, savedId: q.savedId || newId() }));
  const before = doc.questions.length;
  await commitLocal(mergeLibraries(doc, incoming), true);
  return doc.questions.length - before;
}

export function exportLibraryJSON(): string {
  return JSON.stringify({ app: "gq", version: 1, questions: doc.questions, deleted: {} }, null, 2);
}

/* ---------- Drive 동기화 ---------- */

let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let again = false;

function scheduleSync() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), 1500);
}

export async function syncNow(): Promise<void> {
  if (!uid) return;
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function syncOnce() {
  if (DEMO_MODE) return setState({ status: { kind: "local", note: "데모 모드: 이 브라우저에만 저장됩니다." } });
  const auth = getAuth();
  if (!auth.driveReady) {
    return setState({
      status: auth.driveNote
        ? { kind: "needs-auth", note: auth.driveNote }
        : { kind: "local", note: "이 브라우저에 저장됨" },
    });
  }
  setState({ status: { kind: "syncing" } });
  try {
    await syncFile("library");
    await syncFile("settings");
    setState({ status: { kind: "synced", at: Date.now() } });
  } catch (e) {
    if (e instanceof drive.DriveAuthError) {
      setState({ status: { kind: "needs-auth", note: getAuth().driveNote || e.message } });
    } else {
      setState({ status: { kind: "error", note: e instanceof Error ? e.message : String(e) } });
    }
  }
}

async function ensureFolder(meta: SyncMeta): Promise<string> {
  if (meta.folderId) return meta.folderId;
  const id = await drive.ensureFolder();
  writeMeta({ ...readMeta(), folderId: id });
  return id;
}

async function syncFile(kind: "library" | "settings", retried = false): Promise<void> {
  const meta = readMeta();
  const slot = kind === "library" ? "lib" : "set";
  const dirtyKey = kind === "library" ? "libDirty" : "setDirty";
  const fileName = kind === "library" ? "questions.json" : "settings.json";
  const localData = () => (kind === "library" ? doc : syncableSettings());
  const startSeq = seq[kind];
  const stillDirty = () => seq[kind] !== startSeq;

  try {
    let cached = meta[slot];
    if (!cached) {
      const found = await drive.findFile(kind);
      if (!found) {
        const folderId = await ensureFolder(meta);
        const created = await drive.createJSON(kind, fileName, folderId, localData());
        writeMeta({ ...readMeta(), [slot]: { id: created.id, version: created.version }, [dirtyKey]: stillDirty() });
        if (stillDirty()) again = true;
        return;
      }
      cached = { id: found.id, version: "" }; // 처음 보는 파일: 내려받아 병합
    }

    const remoteMeta = await drive.getMeta(cached.id);
    let needUpload = !!readMeta()[dirtyKey];

    if (remoteMeta.version !== cached.version) {
      if (kind === "library") {
        const remote = await drive.download<LibraryDoc>(cached.id);
        const merged = mergeLibraries(doc, remote);
        if (!sameDoc(merged, doc)) await commitLocal(merged, false);
        needUpload = !sameDoc(merged, mergeLibraries(remote, emptyDoc()));
      } else {
        const remote = await drive.download<AISettings>(cached.id);
        needUpload = applyRemoteSettings(remote).needUpload || needUpload;
      }
    }

    let version = remoteMeta.version;
    if (needUpload) {
      const up = await drive.updateJSON(cached.id, localData());
      version = up.version;
    }
    writeMeta({ ...readMeta(), [slot]: { id: cached.id, version }, [dirtyKey]: stillDirty() });
    if (stillDirty()) again = true;
  } catch (e) {
    // 사용자가 Drive 에서 파일·폴더를 지운 경우: 기억한 ID 를 버리고 한 번 다시 만든다
    if (e instanceof drive.DriveNotFound && !retried) {
      const m = readMeta();
      delete m[slot];
      delete m.folderId;
      writeMeta({ ...m, [dirtyKey]: true });
      return syncFile(kind, true);
    }
    throw e;
  }
}
