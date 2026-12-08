import type { SyncStatus } from "../lib/library";

function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  return new Date(t).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
}

/** 상단의 Drive 동기화 상태 표시 */
export function SyncBadge({
  status,
  onReconnect,
  onRetry,
}: {
  status: SyncStatus;
  onReconnect: () => void;
  onRetry: () => void;
}) {
  switch (status.kind) {
    case "synced":
      return (
        <span className="sync ok" title={`Google Drive 에 저장됨 · ${new Date(status.at).toLocaleString("ko-KR")}`}>
          ✓ Drive 저장됨 <span className="dim">{ago(status.at)}</span>
        </span>
      );
    case "syncing":
      return (
        <span className="sync">
          <span className="spinner" /> Drive 동기화 중
        </span>
      );
    case "needs-auth":
      return (
        <button className="sync warn" onClick={onReconnect} title={status.note}>
          ⚠ Drive 다시 연결
        </button>
      );
    case "error":
      return (
        <button className="sync warn" onClick={onRetry} title={status.note}>
          ⚠ 동기화 실패 · 다시 시도
        </button>
      );
    default:
      return (
        <span className="sync" title={status.note}>
          이 브라우저에 저장
        </span>
      );
  }
}
