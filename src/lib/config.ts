/**
 * 배포 설정. 서버도 DB도 없다:
 * - 사이트: GitHub Pages(정적 파일)
 * - 로그인: Google 계정(OAuth) — 배포자는 Google Cloud 에서 OAuth 클라이언트 ID 하나만 만든다
 * - 저장: 각 사용자 본인의 Google Drive
 * - AI: 각 사용자가 연결한 본인 계정(Gemini·OpenRouter·Groq·Mistral·Cloudflare)
 */
const env = import.meta.env;

/** VITE_DEMO_MODE=true 이면 로그인·AI 없이 화면만 둘러볼 수 있다(샘플 문제·브라우저 저장). */
export const DEMO_MODE = env.VITE_DEMO_MODE === "true";

export const GOOGLE_CLIENT_ID: string = env.VITE_GOOGLE_CLIENT_ID || "";

export const isConfigured = Boolean(GOOGLE_CLIENT_ID);

/** Drive 에 만들 폴더 이름 */
export const DRIVE_FOLDER_NAME = "공무원 시험 문제 생성기";

/** Cloudflare Workers AI 중계 Worker 주소(배포자가 설정, 없으면 Cloudflare 연결 비활성) */
export const CF_RELAY_URL: string = env.VITE_CF_RELAY_URL || "";
