import { useSyncExternalStore } from "react";
import { DEMO_MODE } from "./config";
import { PROVIDERS, type ModelRef, type ProviderId } from "./providers";

/**
 * 사용자별 AI 연결 설정. 이 브라우저의 localStorage 에만 저장된다(서버로 보내지 않음).
 * 같은 브라우저를 여러 구글 계정이 쓰더라도 섞이지 않게 uid 별로 나눈다.
 */
export interface AISettings {
  keys: Partial<Record<ProviderId, string>>;
  gen?: ModelRef;
  review?: ModelRef;
  /** 키를 내 Google Drive 에도 저장해 다른 기기에서 자동 연결 (기본 켬) */
  syncKeys?: boolean;
  /** 한도 초과 시 연결된 다른 모델·AI 로 자동 전환 (기본 켬) */
  autoFallback?: boolean;
  /** 검증 방식: full = 블라인드 풀이 + 검수(요청 2회), quick = 한 번에(요청 1회) */
  verifyMode?: "full" | "quick";
  updatedAt?: number;
}

/** 설정이 바뀌면 호출(Drive 동기화 예약용) */
let onChange: (() => void) | null = null;
export function onSettingsChanged(cb: () => void) {
  onChange = cb;
}

let uid = "anon";
let state: AISettings = { keys: {} };
const listeners = new Set<() => void>();
const storageKey = () => `gq_ai_${uid}`;

function emit() {
  listeners.forEach((l) => l());
}

export function loadSettingsFor(userId: string) {
  uid = userId;
  try {
    state = JSON.parse(localStorage.getItem(storageKey()) || "") as AISettings;
  } catch {
    state = { keys: {} };
  }
  if (!state.keys) state.keys = {};
  if (DEMO_MODE && !Object.keys(state.keys).length) {
    state = {
      keys: { gemini: "demo" },
      gen: { provider: "gemini", model: PROVIDERS.gemini.defaultGen },
      review: { provider: "gemini", model: PROVIDERS.gemini.defaultReview },
    };
  }
  emit();
}

function save(next: AISettings, fromRemote = false) {
  state = fromRemote ? next : { ...next, updatedAt: Date.now() };
  localStorage.setItem(storageKey(), JSON.stringify(state));
  emit();
  if (!fromRemote) onChange?.();
}

export function setAutoFallback(on: boolean) {
  save({ ...state, autoFallback: on });
}

export function setVerifyMode(mode: "full" | "quick") {
  save({ ...state, verifyMode: mode });
}

export function setSyncKeys(on: boolean) {
  save({ ...state, syncKeys: on });
}

/** Drive 에 올릴 설정(키 동기화를 끈 경우 키는 빼고 올린다) */
export function syncableSettings(): AISettings {
  const syncKeys = state.syncKeys !== false;
  return { ...state, keys: syncKeys ? state.keys : {}, syncKeys };
}

/** Drive 에서 받은 설정을 반영. 더 최근 것이 이기고, 이 기기에만 있는 키는 유지한다. 바뀌었으면 true */
export function applyRemoteSettings(remote: AISettings): { changed: boolean; needUpload: boolean } {
  const localNewer = (state.updatedAt || 0) >= (remote.updatedAt || 0);
  const base = localNewer ? state : { ...remote, syncKeys: remote.syncKeys ?? state.syncKeys };
  const keys = localNewer ? { ...remote.keys, ...state.keys } : { ...state.keys, ...remote.keys };
  // 키 동기화를 끈 상태면 원격 키를 받아오지 않는다
  const merged: AISettings = { ...base, keys: base.syncKeys === false ? state.keys : keys, updatedAt: Math.max(state.updatedAt || 0, remote.updatedAt || 0) };
  const changed = JSON.stringify(merged) !== JSON.stringify(state);
  if (changed) save(merged, true);
  return { changed, needUpload: localNewer && JSON.stringify(syncableSettings()) !== JSON.stringify(remote) };
}

export function getSettings(): AISettings {
  return state;
}

export function useAISettings(): AISettings {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}

/** 키 저장. 출제/검증 모델이 비어 있으면 이 제공자의 추천 모델로 채운다. */
export function connectProvider(p: ProviderId, key: string, picks?: { gen: string; review: string }) {
  const info = PROVIDERS[p];
  save({
    ...state,
    keys: { ...state.keys, [p]: key.trim() },
    gen: state.gen && state.keys[state.gen.provider] ? state.gen : { provider: p, model: picks?.gen || info.defaultGen },
    review: state.review && state.keys[state.review.provider] ? state.review : { provider: p, model: picks?.review || info.defaultReview },
  });
}

export function disconnectProvider(p: ProviderId) {
  const keys = { ...state.keys };
  delete keys[p];
  const first = Object.keys(keys)[0] as ProviderId | undefined;
  const fallback = (kind: "defaultGen" | "defaultReview"): ModelRef | undefined =>
    first ? { provider: first, model: PROVIDERS[first][kind] } : undefined;
  save({
    ...state,
    keys,
    gen: state.gen?.provider === p ? fallback("defaultGen") : state.gen,
    review: state.review?.provider === p ? fallback("defaultReview") : state.review,
  });
}

export function setModel(kind: "gen" | "review", ref: ModelRef) {
  save({ ...state, [kind]: ref });
}

export function isReady(s: AISettings): boolean {
  return !!(s.gen && s.review && s.keys[s.gen.provider] && s.keys[s.review.provider]);
}
