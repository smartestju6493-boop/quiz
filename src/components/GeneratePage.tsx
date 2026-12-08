import { useEffect, useMemo, useRef, useState } from "react";
import { subjects, type Subject } from "../subjects";
import { batchSize, friendlyError, generateQuestions, verifyQuestions } from "../lib/ai";
import { summarizeToday, useUsage } from "../lib/usage";
import { download, toMarkdown } from "../lib/export";
import { PROVIDERS, type ProviderId, type StreamProgress } from "../lib/providers";
import { isReady, setVerifyMode, useAISettings } from "../lib/settings";
import { ALL_FORMATS, DIFFICULTIES, type Difficulty, type Question, type QuestionFormat } from "../lib/types";
import { QuestionCard } from "./QuestionCard";
import { SyllabusTree, topicsFromKeys } from "./SyllabusTree";

interface Props {
  subject: Subject;
  onSubjectChange: (s: Subject) => void;
  selected: Set<string>;
  onSelectedChange: (s: Set<string>) => void;
  savedStems: string[];
  onSave: (qs: Question[]) => Promise<Question[]>;
  onOpenConnect: () => void;
  onOpenUsage: () => void;
}

export function GeneratePage(p: Props) {
  const [count, setCount] = useState(5);
  const [difficulty, setDifficulty] = useState<Difficulty>("9급 기본");
  const [formats, setFormats] = useState<Set<QuestionFormat>>(new Set(["옳지 않은 것", "옳은 것", "보기 조합형"]));
  const [autoVerify, setAutoVerify] = useState(true);
  const [useSearch, setUseSearch] = useState(true);
  const [extra, setExtra] = useState("");
  const [results, setResults] = useState<Question[]>([]);
  const [busy, setBusy] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [solveMode, setSolveMode] = useState(false);
  const [live, setLive] = useState<StreamProgress | null>(null);
  const [notice, setNotice] = useState("");
  const [startedAt, setStartedAt] = useState(0);
  const [, setTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  // 진행 중에는 1초마다 경과 시간을 갱신
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  const ai = useAISettings();
  const ready = isReady(ai);
  const usage = useUsage();
  const searchable = !!ai.review && PROVIDERS[ai.review.provider].supportsSearch;
  const topics = useMemo(() => topicsFromKeys(p.subject, p.selected), [p.subject, p.selected]);
  const chapterCount = new Set(topics.map((t) => t.chapterId)).size;

  const summary = useMemo(() => {
    const c = { pass: 0, revise: 0, reject: 0, error: 0, none: 0 };
    results.forEach((q) => c[q.verification?.status ?? "none"]++);
    return c;
  }, [results]);

  const replace = (updated: Question[]) =>
    setResults((prev) => prev.map((q) => updated.find((u) => u.id === q.id) ?? q));

  async function run() {
    setError("");
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const stageStart = (label: string) => {
      setStatus(label);
      setLive({ phase: "waiting", chars: 0 });
      setStartedAt(Date.now());
    };
    try {
      stageStart(`문항 ${count}개를 만드는 중`);
      const made = await generateQuestions({
        subject: p.subject,
        topics,
        count,
        difficulty,
        formats: [...formats],
        avoidStems: [...p.savedStems, ...results.map((r) => r.stem)],
        extraRequest: extra,
        onProgress: (d, t) => d > 0 && d < t && stageStart(`문항을 만드는 중 (${d}/${t} 완료)`),
        onLive: setLive,
        onNotice: setNotice,
        signal: ctrl.signal,
      });
      setResults(made);
      if (autoVerify) {
        stageStart("검증 중: 다른 모델이 정답을 가린 채 풀고, 해설·사실관계를 검수");
        const checked = await verifyQuestions(p.subject, made, useSearch && searchable, undefined, {
          onLive: setLive,
          onNotice: setNotice,
          signal: ctrl.signal,
        });
        setResults(checked);
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setStatus("");
      setLive(null);
      setNotice("");
      abortRef.current = null;
      setBusy(false);
    }
  }

  async function verifySome(qs: Question[]) {
    setError("");
    setBusyIds((s) => new Set([...s, ...qs.map((q) => q.id)]));
    try {
      replace(await verifyQuestions(p.subject, qs, useSearch && searchable, undefined, { onNotice: setNotice }));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setNotice("");
      setBusyIds((s) => {
        const n = new Set(s);
        qs.forEach((q) => n.delete(q.id));
        return n;
      });
    }
  }

  function applyRevision(q: Question) {
    const r = q.verification?.revised;
    if (!r) return;
    const next: Question = { ...q, ...r, revisedApplied: true, verification: undefined, savedId: undefined };
    replace([next]);
    void verifySome([next]);
  }

  async function save(qs: Question[]) {
    setError("");
    try {
      replace(await p.onSave(qs));
    } catch (e) {
      setError(friendlyError(e));
    }
  }

  function Estimate() {
    const batches = Math.ceil(count / batchSize(ai.gen!.provider));
    const vBatches = Math.ceil(count / batchSize(ai.review!.provider));
    const need = new Map<ProviderId, number>();
    need.set(ai.gen!.provider, batches);
    const vPer = ai.verifyMode === "quick" ? 1 : 2;
    if (autoVerify) need.set(ai.review!.provider, (need.get(ai.review!.provider) || 0) + vBatches * vPer);
    const rows = [...need.entries()].map(([prov, n]) => {
      const t = summarizeToday(usage, prov);
      return { prov, n, t, short: t.remaining !== undefined && n > t.remaining };
    });
    const total = rows.reduce((a, r) => a + r.n, 0);
    return (
      <div className={`estimate ${rows.some((r) => r.short) ? "short" : ""}`}>
        <div>
          예상 요청 <b>{total}회</b>{" "}
          <span className="dim">
            (출제 {batches}{autoVerify ? ` + 검증 ${vBatches * vPer}` : ""})
          </span>
        </div>
        {rows.map((r) => (
          <div key={r.prov} className="dim">
            {PROVIDERS[r.prov].name} 오늘 남은 한도:{" "}
            {r.t.remaining !== undefined ? `${r.t.remaining}회` : `한도 미입력 (오늘 ${r.t.used}회 사용)`}
            {r.short && <span className="st crit"> ⚠ 부족할 수 있음</span>}
          </div>
        ))}
        <button className="link" onClick={p.onOpenUsage}>
          사용량 자세히
        </button>
      </div>
    );
  }

  const unsaved = results.filter((q) => !q.savedId);
  const unsavedPass = unsaved.filter((q) => q.verification?.status === "pass");

  return (
    <div className="gen-layout">
      <aside className="panel settings">
        <div className="field">
          <label>과목</label>
          <div className="seg">
            {subjects.map((s) => (
              <button
                key={s.id}
                className={s.id === p.subject.id ? "on" : ""}
                disabled={!s.enabled}
                onClick={() => p.onSubjectChange(s)}
                title={s.enabled ? "" : "준비 중"}
              >
                {s.name}
                {!s.enabled && <small> 준비 중</small>}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <div className="label-row">
            <label>출제 범위</label>
            <span className="dim">
              {chapterCount}개 단원 · {topics.length}개 주제
            </span>
          </div>
          <div className="mini-actions">
            <button
              className="link"
              onClick={() =>
                p.onSelectedChange(
                  new Set(p.subject.parts.flatMap((pt) => pt.chapters.flatMap((c) => c.topics.map((t) => `${c.id}::${t}`)))),
                )
              }
            >
              전체 선택
            </button>
            <button className="link" onClick={() => p.onSelectedChange(new Set())}>
              선택 해제
            </button>
          </div>
          <SyllabusTree subject={p.subject} selected={p.selected} onChange={p.onSelectedChange} />
        </div>

        <div className="field">
          <div className="label-row">
            <label htmlFor="count">문항 수</label>
            <b>{count}문항</b>
          </div>
          <input id="count" type="range" min={1} max={20} value={count} onChange={(e) => setCount(+e.target.value)} />
        </div>

        <div className="field">
          <label>난이도</label>
          <div className="seg">
            {DIFFICULTIES.map((d) => (
              <button key={d} className={d === difficulty ? "on" : ""} onClick={() => setDifficulty(d)}>
                {d}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>문항 유형</label>
          <div className="chips">
            {ALL_FORMATS.map((f) => (
              <button
                key={f}
                className={`chip-btn ${formats.has(f) ? "on" : ""}`}
                onClick={() => {
                  const n = new Set(formats);
                  if (n.has(f)) n.delete(f);
                  else n.add(f);
                  setFormats(n);
                }}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label>검증</label>
          <label className="check">
            <input type="checkbox" checked={autoVerify} onChange={(e) => setAutoVerify(e.target.checked)} />
            생성 직후 자동 검증
          </label>
          <label className="check" title={searchable ? "" : "검증 모델이 Gemini 일 때만 사용할 수 있습니다"}>
            <input
              type="checkbox"
              checked={useSearch && searchable}
              disabled={!searchable}
              onChange={(e) => setUseSearch(e.target.checked)}
            />
            Google 검색으로 법령·사실 확인{!searchable && <small className="dim"> (Gemini 검증 시)</small>}
          </label>
          <div className="seg small-seg" role="radiogroup" aria-label="검증 방식">
            <button className={ai.verifyMode !== "quick" ? "on" : ""} onClick={() => setVerifyMode("full")}>
              정밀 검증 <small>요청 2회</small>
            </button>
            <button className={ai.verifyMode === "quick" ? "on" : ""} onClick={() => setVerifyMode("quick")}>
              간단 검증 <small>요청 1회</small>
            </button>
          </div>
          <p className="hint">
            {ai.verifyMode === "quick"
              ? "한 번의 요청으로 직접 풀어 보기와 검수를 함께 합니다. 한도를 아끼지만 정답을 완전히 가리고 풀지는 못합니다."
              : "정답을 가린 채 따로 풀어 본 뒤 검수합니다. 더 정확하지만 요청이 2회 듭니다."}
          </p>
        </div>

        <div className="field">
          <label htmlFor="extra">추가 요청 (선택)</label>
          <textarea
            id="extra"
            rows={2}
            placeholder="예: 학자-이론 연결 문제 위주로, 최근 개정 법령 반영"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
          />
        </div>

        <div className="gen-cta">
          {!ready && (
          <div className="alert">
            AI가 아직 연결되지 않았습니다.{" "}
            <button className="link" onClick={p.onOpenConnect}>
              AI 연결하기
            </button>
          </div>
        )}
        {ready && <Estimate />}
        <button className="btn primary block" onClick={run} disabled={!ready || busy || topics.length === 0 || formats.size === 0}>
            {busy ? "진행 중…" : `${count}문항 생성하기`}
          </button>
          {topics.length === 0 && <p className="hint">출제 범위에서 단원이나 주제를 선택하세요.</p>}
        </div>
      </aside>

      <section className="results">
        {status && (
          <div className="status live">
            <span className="spinner" />
            <div className="live-text">
              <b>{status}</b>
              <span>
                {live?.phase === "writing"
                  ? `AI가 작성하는 중… ${live.chars.toLocaleString("ko-KR")}자`
                  : live?.phase === "thinking"
                    ? "AI가 생각하는 중…"
                    : "AI 응답을 기다리는 중…"}{" "}
                · {Math.max(0, Math.round((Date.now() - startedAt) / 1000))}초
              </span>
              {notice && <span className="notice">⏳ {notice}</span>}
              {Date.now() - startedAt > 40_000 && live?.phase !== "writing" && !notice && (
                <small>생각을 오래 하는 모델은 1~2분 걸릴 수 있어요. 너무 길면 중지하고 더 가벼운 모델을 골라 보세요.</small>
              )}
            </div>
            {abortRef.current && (
              <button className="btn ghost small push" onClick={() => abortRef.current?.abort()}>
                중지
              </button>
            )}
          </div>
        )}
        {notice && !status && <div className="status">⏳ {notice}</div>}
        {error && <div className="alert">{error}</div>}

        {results.length === 0 && !busy ? (
          <div className="empty">
            <h2>왼쪽에서 범위를 고르고 문항을 생성하세요</h2>
            <ol>
              <li>목차에서 편·단원·세부 주제를 선택합니다.</li>
              <li>문항 수, 난이도, 유형을 정합니다.</li>
              <li>생성된 문항은 다른 모델이 정답을 가린 채 풀어 보고, 해설과 사실관계를 검수합니다.</li>
              <li>마음에 드는 문항을 저장하면 ‘내 문제함’에 보관됩니다.</li>
            </ol>
          </div>
        ) : (
          results.length > 0 && (
            <>
              <div className="results-bar">
                <div className="summary">
                  <span className="badge pass">통과 {summary.pass}</span>
                  <span className="badge revise">수정 {summary.revise}</span>
                  <span className="badge reject">폐기 {summary.reject}</span>
                  {summary.error > 0 && <span className="badge error">오류 {summary.error}</span>}
                  {summary.none > 0 && <span className="badge none">미검증 {summary.none}</span>}
                </div>
                <div className="bar-actions">
                  <label className="check">
                    <input type="checkbox" checked={solveMode} onChange={(e) => setSolveMode(e.target.checked)} />
                    풀이 모드
                  </label>
                  <button className="btn ghost small" onClick={() => verifySome(results)} disabled={busy || busyIds.size > 0}>
                    전체 다시 검증
                  </button>
                  <button
                    className="btn ghost small"
                    onClick={() => download(`${p.subject.name}_문제_${Date.now()}.md`, toMarkdown(results, `${p.subject.name} 생성 문제`))}
                  >
                    내려받기
                  </button>
                  <button className="btn small" onClick={() => save(unsavedPass)} disabled={unsavedPass.length === 0}>
                    통과 문항 저장 ({unsavedPass.length})
                  </button>
                  <button className="btn ghost small" onClick={() => save(unsaved)} disabled={unsaved.length === 0}>
                    전체 저장
                  </button>
                </div>
              </div>
              <div className="cards" key={solveMode ? "solve" : "view"}>
                {results.map((q, i) => (
                  <QuestionCard
                    key={q.id + (q.verification?.checkedAt ?? "")}
                    q={q}
                    no={i + 1}
                    solveMode={solveMode}
                    busy={busy || busyIds.has(q.id)}
                    onReverify={() => verifySome([q])}
                    onApplyRevision={() => applyRevision(q)}
                    onSave={() => save([q])}
                  />
                ))}
              </div>
            </>
          )
        )}
      </section>
    </div>
  );
}
