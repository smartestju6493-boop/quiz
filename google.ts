/**
 * Google 로그인 (OAuth 2.0, 브라우저 전용 토큰 방식).
 * 팝업 대신 페이지 이동(redirect)을 써서 팝업 차단에 걸리지 않는다.
 * - 처음: 계정 선택 → Drive(앱이 만든 파일만) 권한 동의 → 돌아오면 토큰 저장
 * - 토큰(1시간) 만료 후: 화면 이동 한 번으로 조용히(prompt=none) 새 토큰을 받는다
 */
import { useSyncExternalStore } from "react";
import { DEMO_MODE, GOOGLE_CLIENT_ID } from "./config";
import type { AppUser } from "./types";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const SCOPES = ["openid", "email", "profile", DRIVE_SCOPE].join(" ");

const PROFILE_KEY = "gq_profile";
const TOKEN_KEY = "gq_token";
const STATE_KEY = "gq_oauth_state";
const SILENT_TRIED = "gq_silent_tried";

interface Token {
  v: string;
  exp: number;
  scope: string;
}

interface AuthState {
  user: AppUser | null;
  /** Drive 를 쓸 수 있는 유효한 토큰이 있는지 */
  driveReady: boolean;
  /** Drive 권한을 거절했거나(체크 해제) 다시 로그인이 필요한 경우의 안내 */
  driveNote: string;
}

const DEMO_USER: AppUser = { uid: "demo-user", displayName: "데모 사용자", email: "demo@example.com" };

let state: AuthState = { user: null, driveReady: false, driveNote: "" };
const listeners = new Set<() => void>();
function set(next: Partial<AuthState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

export function useAuth(): AuthState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}
export function getAuth(): AuthState {
  return state;
}

function readJSON<T>(k: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") as T;
  } catch {
    return null;
  }
}

/** Google 콘솔에 등록한 ‘승인된 리디렉션 URI’와 정확히 같아야 한다(…/index.html 로 열어도 폴더 주소로 맞춤). */
export function redirectUri(): string {
  return location.origin + location.pathname.replace(/index\.html$/, "");
}

function goToGoogle(opts: { silent: boolean; hint?: string }) {
  const st = crypto.getRandomValues(new Uint32Array(4)).join("-");
  sessionStorage.setItem(STATE_KEY, st);
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", GOOGLE_CLIENT_ID);
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("response_type", "token");
  u.searchParams.set("scope", SCOPES);
  u.searchParams.set("include_granted_scopes", "true");
  u.searchParams.set("state", st);
  u.searchParams.set("prompt", opts.silent ? "none" : "select_account");
  if (opts.hint) u.searchParams.set("login_hint", opts.hint);
  location.assign(u.toString());
}

/** 로그인 버튼 */
export function signIn() {
  if (DEMO_MODE) {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(DEMO_USER));
    set({ user: DEMO_USER, driveReady: false, driveNote: "데모 모드: 이 브라우저에만 저장됩니다." });
    return;
  }
  goToGoogle({ silent: false });
}

/** ‘Drive 다시 연결’ 버튼 (만료·거절 후) */
export function reconnectDrive() {
  goToGoogle({ silent: false, hint: state.user?.email });
}

export function getToken(): string | null {
  const t = readJSON<Token>(TOKEN_KEY);
  if (!t || t.exp < Date.now() + 30_000) return null;
  return t.v;
}

/** API 가 401 을 돌려줬을 때: 토큰을 버리고 다시 연결이 필요하다고 표시 */
export function markTokenExpired() {
  localStorage.removeItem(TOKEN_KEY);
  set({ driveReady: false, driveNote: "Google 로그인 시간이 만료되었습니다. ‘Drive 다시 연결’을 눌러 주세요." });
}

/**
 * 앱 시작 시 한 번 호출.
 * - Google 에서 돌아온 경우(#access_token=…) 토큰·프로필을 저장
 * - 저장된 프로필이 있으면 로그인 상태로 시작하고, 토큰이 만료됐으면 한 번 조용히 새로 받아 온다
 * @param allowSilentRedirect 다른 리디렉션 처리(예: OpenRouter 연결) 중이면 false
 */
export async function initAuth(allowSilentRedirect: boolean): Promise<void> {
  if (DEMO_MODE) {
    const p = readJSON<AppUser>(PROFILE_KEY);
    set({ user: p, driveReady: false, driveNote: "데모 모드: 이 브라우저에만 저장됩니다." });
    return;
  }

  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (hash.has("access_token") || hash.has("error")) {
    const expected = sessionStorage.getItem(STATE_KEY);
    sessionStorage.removeItem(STATE_KEY);
    history.replaceState(null, "", location.pathname + location.search);
    if (hash.get("state") !== expected) {
      set({ user: readJSON<AppUser>(PROFILE_KEY), driveNote: "로그인 응답을 확인할 수 없어 무시했습니다. 다시 시도해 주세요." });
      return;
    }
    const err = hash.get("error");
    if (err) {
      const profile = readJSON<AppUser>(PROFILE_KEY);
      set({
        user: profile,
        driveReady: false,
        driveNote: profile
          ? "Google Drive 연결이 끊겼습니다. 문제는 이 브라우저에 저장되며, ‘Drive 다시 연결’을 누르면 동기화됩니다."
          : err === "access_denied"
            ? "로그인이 취소되었습니다."
            : `로그인 오류: ${err}`,
      });
      return;
    }
    const token: Token = {
      v: hash.get("access_token")!,
      exp: Date.now() + (Number(hash.get("expires_in")) || 3600) * 1000,
      scope: hash.get("scope") || "",
    };
    localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
    sessionStorage.removeItem(SILENT_TRIED);
    const profile = await fetchProfile(token.v).catch(() => readJSON<AppUser>(PROFILE_KEY));
    if (profile) localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    const hasDrive = token.scope.split(" ").includes(DRIVE_SCOPE);
    set({
      user: profile,
      driveReady: hasDrive,
      driveNote: hasDrive
        ? ""
        : "Google Drive 권한이 허용되지 않아 문제가 이 브라우저에만 저장됩니다. 다른 기기와 동기화하려면 ‘Drive 다시 연결’에서 Drive 항목을 체크해 주세요.",
    });
    return;
  }

  const profile = readJSON<AppUser>(PROFILE_KEY);
  if (!profile) return set({ user: null });
  const t = readJSON<Token>(TOKEN_KEY);
  if (getToken() && t) {
    const hasDrive = t.scope.split(" ").includes(DRIVE_SCOPE);
    return set({ user: profile, driveReady: hasDrive, driveNote: hasDrive ? "" : "Google Drive 권한이 없어 이 브라우저에만 저장됩니다." });
  }
  // 토큰 만료: 세션당 한 번만 조용히 재발급 시도(무한 이동 방지)
  if (allowSilentRedirect && !sessionStorage.getItem(SILENT_TRIED)) {
    sessionStorage.setItem(SILENT_TRIED, "1");
    goToGoogle({ silent: true, hint: profile.email });
    return new Promise(() => {}); // 페이지가 이동하므로 끝나지 않음
  }
  set({ user: profile, driveReady: false, driveNote: "Google Drive 와 다시 연결이 필요합니다. 그동안 문제는 이 브라우저에 저장됩니다." });
}

async function fetchProfile(token: string): Promise<AppUser> {
  const res = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`프로필 조회 실패 (${res.status})`);
  const j = await res.json();
  return { uid: j.sub, displayName: j.name || j.email, email: j.email || "", photoURL: j.picture };
}

export async function signOut(): Promise<void> {
  const t = readJSON<Token>(TOKEN_KEY);
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(PROFILE_KEY);
  sessionStorage.removeItem(SILENT_TRIED);
  set({ user: null, driveReady: false, driveNote: "" });
  if (t && !DEMO_MODE) {
    // 이 앱에 준 권한을 취소(실패해도 무시)
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.v)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    }).catch(() => {});
  }
}
