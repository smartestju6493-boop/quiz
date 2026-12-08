import { useState } from "react";
import { CIRCLED } from "../lib/prompts";
import type { Question } from "../lib/types";

const STATUS = {
  pass: { label: "검증 통과", cls: "pass" },
  revise: { label: "수정 필요", cls: "revise" },
  reject: { label: "폐기 권고", cls: "reject" },
  error: { label: "검증 오류", cls: "error" },
} as const;

const CHECK_LABELS: [keyof NonNullable<Question["verification"]>["checks"], string][] = [
  ["singleAnswer", "정답 유일성"],
  ["factual", "사실관계·법령"],
  ["explanationConsistent", "해설 일치"],
  ["inScope", "출제범위"],
  ["clearWording", "표현 명확성"],
];

interface Props {
  q: Question;
  no: number;
  /** 정답·해설 기본 숨김(풀이 모드) */
  solveMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  onApplyRevision?: () => void;
  onReverify?: () => void;
  onSave?: () => void;
  onDelete?: () => void;
  onToggleUserChecked?: () => void;
  onMemo?: (memo: string) => void;
  busy?: boolean;
}

export function QuestionCard(p: Props) {
  const { q } = p;
  const [picked, setPicked] = useState<number | null>(null);
  const [showKey, setShowKey] = useState(!p.solveMode);
  const [showVerify, setShowVerify] = useState(q.verification?.status !== "pass");
  const [showRevision, setShowRevision] = useState(false);
  const v = q.verification;
  const revealed = showKey || picked !== null;

  return (
    <article className={`qcard ${p.selected ? "is-selected" : ""}`}>
      <header className="qcard-head">
        {p.onToggleSelect && (
          <input type="checkbox" checked={!!p.selected} onChange={p.onToggleSelect} aria-label="문항 선택" />
        )}
        <span className="qno">{p.no}</span>
        <span className="crumb">
          {q.topic.chapterTitle} <span className="dim">· {q.topic.topic}</span>
        </span>
        <span className="tags">
          <span className="tag">{q.difficulty}</span>
          <span className="tag">{q.format}</span>
          {q.revisedApplied && <span className="tag tag-info">수정안 적용됨</span>}
          {q.userChecked && <span className="tag tag-ok">직접 확인</span>}
          {v ? (
            <button className={`badge ${STATUS[v.status].cls}`} onClick={() => setShowVerify((s) => !s)}>
              {STATUS[v.status].label}
            </button>
          ) : (
            <span className="badge none">미검증</span>
          )}
        </span>
      </header>

      <p className="stem">{q.stem}</p>
      {q.boxItems.length > 0 && (
        <div className="boxitems">
          <div className="boxitems-label">&lt;보기&gt;</div>
          {q.boxItems.map((b, k) => (
            <div key={k}>
              <b>{"ㄱㄴㄷㄹㅁㅂ"[k]}.</b> {b}
            </div>
          ))}
        </div>
      )}
      <ol className="options">
        {q.options.map((o, k) => {
          const n = k + 1;
          const state = revealed ? (n === q.answer ? "correct" : picked === n ? "wrong" : "") : picked === n ? "picked" : "";
          return (
            <li key={k}>
              <button className={`opt ${state}`} onClick={() => setPicked(n)} disabled={revealed && picked !== null}>
                <span className="circ">{CIRCLED[k]}</span>
                <span>{o}</span>
              </button>
            </li>
          );
        })}
      </ol>

      {!revealed ? (
        <button className="link" onClick={() => setShowKey(true)}>
          정답·해설 보기
        </button>
      ) : (
        <section className="explain">
          <div className="answer-line">
            정답 <b>{CIRCLED[q.answer - 1]}</b>
            {picked !== null && (
              <span className={picked === q.answer ? "ok" : "no"}>{picked === q.answer ? " · 맞혔어요" : " · 틀렸어요"}</span>
            )}
          </div>
          <p>{q.explanation}</p>
          <ul className="notes">
            {q.optionNotes.map((n, k) => (
              <li key={k} className={k + 1 === q.answer ? "is-answer" : ""}>
                <span className="circ">{CIRCLED[k]}</span> {n}
              </li>
            ))}
          </ul>
          {(q.basis || q.keyConcepts.length > 0) && (
            <div className="meta-line">
              {q.basis && <span>근거: {q.basis}</span>}
              {q.keyConcepts.length > 0 && (
                <span>
                  {q.keyConcepts.map((c) => (
                    <span key={c} className="chip">
                      {c}
                    </span>
                  ))}
                </span>
              )}
            </div>
          )}
        </section>
      )}

      {v && showVerify && (
        <section className={`verify ${STATUS[v.status].cls}`}>
          <div className="checks">
            {CHECK_LABELS.map(([k, label]) => (
              <span key={k} className={v.checks[k] ? "ck ok" : "ck no"}>
                {v.checks[k] ? "✓" : "✕"} {label}
              </span>
            ))}
            {v.blind && (
              <span className={v.blind.matches ? "ck ok" : "ck no"}>
                {v.blind.matches ? "✓" : "✕"} 블라인드 풀이 {v.blind.matches ? "일치" : "불일치"}
              </span>
            )}
          </div>
          {v.issues.length > 0 && (
            <ul className="issues">
              {v.issues.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
          )}
          {v.sources.length > 0 && (
            <div className="sources">
              검색 근거:{" "}
              {v.sources.slice(0, 5).map((s) => (
                <a key={s.uri} href={s.uri} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
              ))}
            </div>
          )}
          {v.revised && !q.revisedApplied && (
            <div className="revision">
              <button className="link" onClick={() => setShowRevision((s) => !s)}>
                {showRevision ? "수정안 접기" : "검토 모델의 수정안 보기"}
              </button>
              {showRevision && (
                <div className="revision-body">
                  <p className="stem">{v.revised.stem}</p>
                  {v.revised.boxItems.length > 0 && (
                    <div className="boxitems">
                      {v.revised.boxItems.map((b, k) => (
                        <div key={k}>
                          <b>{"ㄱㄴㄷㄹㅁㅂ"[k]}.</b> {b}
                        </div>
                      ))}
                    </div>
                  )}
                  <ol className="options plain">
                    {v.revised.options.map((o, k) => (
                      <li key={k} className={k + 1 === v.revised!.answer ? "is-answer" : ""}>
                        {CIRCLED[k]} {o}
                      </li>
                    ))}
                  </ol>
                  <p className="dim">{v.revised.explanation}</p>
                </div>
              )}
              {p.onApplyRevision && (
                <button className="btn small" onClick={p.onApplyRevision} disabled={p.busy}>
                  수정안 적용 후 재검증
                </button>
              )}
            </div>
          )}
          <div className="verify-foot dim">
            검토 모델 {v.model} · {new Date(v.checkedAt).toLocaleString("ko-KR")}
          </div>
        </section>
      )}

      {p.onMemo && q.savedId && (
        <MemoField value={q.memo || ""} onSave={p.onMemo} />
      )}

      <footer className="qcard-actions">
        {p.onReverify && (
          <button className="btn ghost small" onClick={p.onReverify} disabled={p.busy}>
            {v ? "다시 검증" : "검증하기"}
          </button>
        )}
        {p.onToggleUserChecked && (
          <button className="btn ghost small" onClick={p.onToggleUserChecked} disabled={p.busy}>
            {q.userChecked ? "직접 확인 해제" : "직접 확인 완료"}
          </button>
        )}
        {p.onSave && (
          <button className="btn small" onClick={p.onSave} disabled={p.busy || !!q.savedId}>
            {q.savedId ? "저장됨" : "저장"}
          </button>
        )}
        {p.onDelete && (
          <button className="btn danger small" onClick={p.onDelete} disabled={p.busy}>
            삭제
          </button>
        )}
      </footer>
    </article>
  );
}

function MemoField({ value, onSave }: { value: string; onSave: (s: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <div className="memo">
      <input
        value={text}
        placeholder="메모 (예: 오답노트, 출처 확인 필요 등)"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text !== value && onSave(text)}
      />
    </div>
  );
}
