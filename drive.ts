/**
 * Google Drive REST 최소 구현 (drive.file 권한: 이 앱이 만든 파일만 보고 고칠 수 있음).
 * 사용자의 Drive 에 폴더 하나를 만들고 그 안에 JSON 파일을 둔다.
 */
import { DRIVE_FOLDER_NAME } from "./config";
import { getToken, markTokenExpired } from "./google";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const APP_TAG = "gq";

export class DriveAuthError extends Error {}
export class DriveNotFound extends Error {}

export interface DriveFileMeta {
  id: string;
  version: string;
  modifiedTime: string;
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  const token = getToken();
  if (!token) throw new DriveAuthError("Google Drive 연결이 필요합니다.");
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    markTokenExpired();
    throw new DriveAuthError("Google 로그인 시간이 만료되었습니다.");
  }
  if (res.status === 404) throw new DriveNotFound("Drive 파일을 찾을 수 없습니다.");
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.json())?.error?.message || msg;
    } catch {
      /* 본문 없음 */
    }
    throw new Error(`Google Drive 오류: ${msg}`);
  }
  return res;
}

const FIELDS = "id,version,modifiedTime";

/** appProperties 로 이 앱이 만든 파일을 찾는다(사용자가 이름을 바꿔도 찾을 수 있게). */
async function findByTag(kind: string): Promise<DriveFileMeta | null> {
  const q = `appProperties has { key='${APP_TAG}' and value='${kind}' } and trashed=false`;
  const res = await call(`${API}?q=${encodeURIComponent(q)}&fields=files(${FIELDS})&spaces=drive&pageSize=10`);
  const files: DriveFileMeta[] = (await res.json()).files || [];
  return files[0] ?? null;
}

export async function ensureFolder(): Promise<string> {
  const found = await findByTag("folder");
  if (found) return found.id;
  const res = await call(`${API}?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: DRIVE_FOLDER_NAME,
      mimeType: "application/vnd.google-apps.folder",
      appProperties: { [APP_TAG]: "folder" },
    }),
  });
  return (await res.json()).id;
}

export async function findFile(kind: string): Promise<DriveFileMeta | null> {
  return findByTag(kind);
}

export async function getMeta(id: string): Promise<DriveFileMeta> {
  return (await call(`${API}/${id}?fields=${FIELDS},trashed`)).json();
}

export async function download<T>(id: string): Promise<T> {
  return (await call(`${API}/${id}?alt=media`)).json();
}

export async function createJSON(kind: string, name: string, folderId: string, data: unknown): Promise<DriveFileMeta> {
  const boundary = "gq" + Math.random().toString(36).slice(2);
  const meta = { name, parents: [folderId], mimeType: "application/json", appProperties: { [APP_TAG]: kind } };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(data)}\r\n--${boundary}--`;
  const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

export async function updateJSON(id: string, data: unknown): Promise<DriveFileMeta> {
  const res = await call(`${UPLOAD}/${id}?uploadType=media&fields=${FIELDS}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(data),
  });
  return res.json();
}
