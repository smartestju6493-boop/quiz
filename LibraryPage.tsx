import { useMemo, useState } from "react";
import { getSubject } from "../subjects";
import { friendlyError, verifyQuestions } from "../lib/ai";
import { download, toMarkdown } from "../lib/export";
import { exportLibraryJSON, importLibrary, type SyncStatus } from "../lib/library";
import type { Question } from "../lib/types";
import { QuestionCard } from "./QuestionCard";

interface Props {
  saved: Question[];
  loading: boolean;
  status: SyncStatus;
  onReconnect: () => void;
  onUpdate: (q: Question, patch: Partial<Question>) => Promise<void>;
  onDelete: (qs: Question[]) => Promise<void>;
}

const STATUS_OPTS = [
  ["all", "전체 상태"],
  ["pass", "검증 통과"],
  ["revise", "수정 필요"],
  ["reject", "폐기 권고"],
  ["none", "미검증"],
] as const;

function shuffled<T>(a: T[]): T[] {
  return [...a].sort(() => Math.random() - 0.5);
}

export function LibraryPage({ saved, loading, status: sync, onReconnect, onUpdate, onDelete }: Props) {
  const [subjectId, setSubjectId] = useState("all");
  const [partId, setPartId] = useState("all");
  const [status, setStatus] = useState<(typeof STATUS_OPTS)[number][0]>("all");
  const [onlyUnchecked, setOnlyUnchecked] = useState(false);
  const [q, setQ] = useState("");
  const [solveMode, setSolveMode] = useState(false);
  const [order, setOrder] = useState<"recent" | "random">("recent");
  const [seed, setSeed] = useState(0);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  const subjectsInUse = useMemo(
    () => [...new Map(saved.map((s) => [s.subjectId, s.subjectName])).entries()],
    [saved],
  );
  const parts = useMemo(
    () =>
      [...new Map(saved.filter((s) => subjectId === "all" || s.subjectId === subjectId).map((s) => [s.topic.partId, s.topic.partTitle])).entries()].sort(),
    [saved, subjectId],
  );

  const list = useMemo(() => {
    const kw = q.trim();
    const filtered = saved.filter(
      (x) =>
        (subjectId === "all" || x.subjectId === subjectId) &&
        (partId === "all" || x.topic.partId === partId) &&
        (status === "all" || (x.verification?.status ?? "none") === status) &&
        (!onlyUnchecked || !x.userChecked) &&
        (!kw ||
          [x.stem, ...x.options, x.topic.chapterTitle, x.topic.topic, ...x.keyConcepts, x.memo || ""].some((t) =>
            t.includes(kw),
          )),
    );
    return order === "random" ? shuffled(filtered) : filtered;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved, subjectId, partId, status, onlyUnchecked, q, order, seed]);

  const selected = list.filter((x) => sel.has(x.savedId!));
  const target = selected.length ? selected : list;

  async function reverify(item: Question) {
    const subject = getSubject(item.subjectId);
    if (!subject) return;
    setError("");
    setBusyIds((s) => new Set(s).add(item.savedId!));
    try {
      const [checked] = await verifyQuestions(subject, [item], true);
      await onUpdate(item, { verification: checked.verification });
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusyIds((s) => {
        const n = new Set(s);
        n.delete(item.savedId!);
        return n;
      });
    }
  }

  async function applyRevision(item: Question) {
    const r = item.verification?.revised;
    if (!r) return;
    const next = { ...item, ...r, revisedApplied: true, verification: undefined };
    await onUpdate(item, { ...r, revisedApplied: true, verification: undefined });
    await reverify(next);
  }

  const storageLine = (
    <div className={`storage-line ${sync.kind === "needs-auth" || sync.kind === "error" ? "warn" : ""}`}>
      {sync.kind === "synced" || sync.kind === "syncing"
        ? "저장 위치: 내 Google Drive › ‘공무원 시험 문제 생성기’ 폴더 › questions.json (이 브라우저에도 사본 보관)"
        : sync.kind === "needs-auth"
          ? "Google Drive 연결이 끊겨 지금은 이 브라우저에만 저장됩니다. 다시 연결하면 자동으로 합쳐집니다."
          : sync.kind === "error"
            ? `Drive 동기화 실패: ${sync.note}`
            : "이 브라우저에만 저장됩니다."}
      {sync.kind === "needs-auth" && (
        <button className="link" onClick={onReconnect}>
          Drive 다시 연결
        </button>
      )}
      <span className="push">
        <button className="link" onClick={() => download(`내문제함_백업_${new Date().toLocaleDateString("sv")}.json`, exportLibraryJSON(), "application/json")}>
          백업 파일 받기
        </button>
        <label className="link file-link">
          백업 불러오기
          <input
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const n = await importLibrary(await f.text());
                setError(n > 0 ? "" : "새로 추가된 문항이 없습니다(이미 있는 문항).");
              } catch {
                setError("백업 파일을 읽을 수 없습니다.");
              }
            }}
          />
        </label>
      </span>
    </div>
  );

  if (loading) return <div className="status">불러오는 중…</div>;

  if (!saved.length)
    return (
      <div className="library">
        {storageLine}
        {error && <div className="alert">{error}</div>}
        <div className="empty">
          <h2>아직 저장한 문제가 없습니다</h2>
          <p>‘문제 생성’에서 문항을 만든 뒤 저장하면 이곳에 모입니다. 구글 계정별로 본인 Drive 에 보관됩니다.</p>
        </div>
      </div>
    );

  return (
    <div className="library">
      {storageLine}
      <div className="filters panel">
        <select value={subjectId} onChange={(e) => (setSubjectId(e.target.value), setPartId("all"))}>
          <option value="all">전체 과목</option>
          {subjectsInUse.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select value={partId} onChange={(e) => setPartId(e.target.value)}>
          <option value="all">전체 편</option>
          {parts.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {STATUS_OPTS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <input className="search" placeholder="검색 (발문·선지·개념·메모)" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="check">
          <input type="checkbox" checked={onlyUnchecked} onChange={(e) => setOnlyUnchecked(e.target.checked)} />
          직접 확인 안 한 것만
        </label>
      </div>

      <div className="results-bar">
        <div className="dim">
          {list.length}문항 {selected.length > 0 && `· ${selected.length}개 선택`}
        </div>
        <div className="bar-actions">
          <label className="check">
            <input type="checkbox" checked={solveMode} onChange={(e) => setSolveMode(e.target.checked)} />
            풀이 모드
          </label>
          <button
            className="btn ghost small"
            onClick={() => (order === "random" ? setSeed(seed + 1) : setOrder("random"))}
          >
            {order === "random" ? "다시 섞기" : "섞기"}
          </button>
          {order === "random" && (
            <button className="btn ghost small" onClick={() => setOrder("recent")}>
              최신순
            </button>
          )}
          <button
            className="btn ghost small"
            onClick={() => setSel(sel.size ? new Set() : new Set(list.map((x) => x.savedId!)))}
          >
            {sel.size ? "선택 해제" : "모두 선택"}
          </button>
          <button
            className="btn ghost small"
            onClick={() => download(`내문제함_${target.length}문항.md`, toMarkdown(target, "내 문제함"))}
          >
            {selected.length ? "선택 내려받기" : "전체 내려받기"}
          </button>
          {selected.length > 0 && (
            <button
              className="btn danger small"
              onClick={async () => {
                if (!confirm(`선택한 ${selected.length}문항을 삭제할까요? 되돌릴 수 없습니다.`)) return;
                await onDelete(selected);
                setSel(new Set());
              }}
            >
              선택 삭제
            </button>
          )}
        </div>
      </div>
      {error && <div className="alert">{error}</div>}

      <div className="cards" key={`${solveMode}-${seed}-${order}`}>
        {list.map((item, i) => (
          <QuestionCard
            key={item.savedId! + (item.verification?.checkedAt ?? "") + (item.revisedApplied ? "r" : "")}
            q={item}
            no={i + 1}
            solveMode={solveMode}
            selected={sel.has(item.savedId!)}
            onToggleSelect={() => {
              const n = new Set(sel);
              if (n.has(item.savedId!)) n.delete(item.savedId!);
              else n.add(item.savedId!);
              setSel(n);
            }}
            busy={busyIds.has(item.savedId!)}
            onReverify={() => reverify(item)}
            onApplyRevision={() => applyRevision(item)}
            onToggleUserChecked={() => onUpdate(item, { userChecked: !item.userChecked })}
            onMemo={(memo) => onUpdate(item, { memo })}
            onDelete={async () => {
              if (confirm("이 문항을 삭제할까요? 되돌릴 수 없습니다.")) await onDelete([item]);
            }}
          />
        ))}
      </div>
    </div>
  );
}
